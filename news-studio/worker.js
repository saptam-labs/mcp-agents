// AntiGem plugin worker: News Studio.
// Owns a whole workflow: sources -> freshness-ranked queue -> read one item ->
// save a draft file -> mark what was handled. State lives in chrome.storage.local
// and drafts are written to ~/news-drafts, so an unattended run resumes after a
// restart. No DOM, no browser automation: feeds and pages only.

const SOURCES_KEY = 'sources';
const ITEMS_KEY = 'items';
const SEEN_KEY = 'seen';
const ITEM_CAP = 400;
const SEEN_CAP = 3000;
const MAX_SOURCES = 20;
const FETCH_TIMEOUT_MS = 15000;
const DEFAULT_MAX_AGE_HOURS = 36;
const SUMMARY_CHARS = 400;
const BRIEF_SUMMARY_CHARS = 160;
const DRAFT_DIR = '~/news-drafts';
const STATUSES = ['new', 'read', 'drafted', 'skipped', 'published'];

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

// ---------- small utilities ----------

function decodeEntities(text) {
  return String(text).replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, body) => {
    if (body.charAt(0) === '#') {
      const hex = body.charAt(1) === 'x' || body.charAt(1) === 'X';
      const code = hex ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (!Number.isFinite(code)) return match;
      try {
        return String.fromCodePoint(code);
      } catch (err) {
        return match;
      }
    }
    const key = body.toLowerCase();
    return Object.prototype.hasOwnProperty.call(NAMED, key) ? NAMED[key] : match;
  });
}

function unwrapCdata(text) {
  const match = String(text).match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
  return match ? match[1] : String(text);
}

function stripTags(html) {
  let text = unwrapCdata(html);
  text = text.replace(/<(script|style|noscript|template|svg|iframe)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  text = text.replace(/<br\s*\/?>/gi, '\n');
  text = text.replace(/<\/(p|div|section|article|main|header|footer|li|tr|h[1-6]|blockquote|pre|table|ul|ol)\s*>/gi, '\n');
  text = text.replace(/<li\b[^>]*>/gi, '\n- ');
  text = text.replace(/<[^>]+>/g, ' ');
  text = decodeEntities(text);
  text = text.replace(/[ \t\f\v\u00a0]+/g, ' ');
  text = text.replace(/ *\n */g, '\n');
  text = text.replace(/\n{3,}/g, '\n\n');
  return text.trim();
}

function oneLine(text, cap) {
  const flat = String(text || '').replace(/\s+/g, ' ').trim();
  return flat.length > cap ? flat.slice(0, cap) + '\u2026' : flat;
}

function hashId(input) {
  let hash = 0x811c9dc5;
  const text = String(input);
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return 'i' + hash.toString(36);
}

function slugify(text) {
  const slug = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return slug || 'draft';
}

function isoDay(date) {
  return date.toISOString().slice(0, 10);
}

function parseDate(value) {
  if (!value) return 0;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : 0;
}

async function fileExists(path) {
  try {
    await chrome.antigem.stat({ path: path });
    return true;
  } catch (err) {
    return false;
  }
}

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(Math.floor(n), min), max);
}

function clampNumber(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}

// One writer at a time: storage read-modify-write is not atomic.
let chain = Promise.resolve();
function serial(task) {
  const next = chain.then(task, task);
  chain = next.catch(() => {});
  return next;
}

// ---------- storage ----------

async function readSources() {
  const stored = await chrome.storage.local.get(SOURCES_KEY);
  const list = Array.isArray(stored[SOURCES_KEY]) ? stored[SOURCES_KEY] : [];
  return list.filter((row) => row && typeof row.url === 'string');
}

async function writeSources(list) {
  await chrome.storage.local.set({ [SOURCES_KEY]: list.slice(0, MAX_SOURCES) });
}

async function readState() {
  const stored = await chrome.storage.local.get([ITEMS_KEY, SEEN_KEY]);
  const items = stored[ITEMS_KEY] && typeof stored[ITEMS_KEY] === 'object' ? stored[ITEMS_KEY] : {};
  const seen = Array.isArray(stored[SEEN_KEY]) ? stored[SEEN_KEY] : [];
  return { items: items, seen: seen };
}

async function writeState(items, seen) {
  const rows = Object.keys(items)
    .map((key) => items[key])
    .filter(Boolean)
    .sort((a, b) => (b.first_seen || 0) - (a.first_seen || 0))
    .slice(0, ITEM_CAP);
  const trimmed = {};
  for (const row of rows) trimmed[row.id] = row;
  await chrome.storage.local.set({
    [ITEMS_KEY]: trimmed,
    [SEEN_KEY]: seen.slice(0, SEEN_CAP)
  });
}

// ---------- feeds ----------

function tagText(block, names) {
  for (const name of names) {
    const pattern = new RegExp('<' + name + '\\b[^>]*>([\\s\\S]*?)<\\/' + name + '\\s*>', 'i');
    const match = block.match(pattern);
    if (match) return stripTags(match[1]);
  }
  return '';
}

function atomLink(block) {
  const links = block.match(/<link\b[^>]*>/gi) || [];
  let fallback = '';
  for (const link of links) {
    const href = link.match(/href\s*=\s*["']([^"']+)["']/i);
    if (!href) continue;
    if (/rel\s*=\s*["']alternate["']/i.test(link) || !/rel\s*=/i.test(link)) return decodeEntities(href[1]);
    if (!fallback) fallback = decodeEntities(href[1]);
  }
  return fallback;
}

function parseFeed(xml, limit) {
  const rssBlocks = xml.match(/<item\b[\s\S]*?<\/item\s*>/gi) || [];
  const atomBlocks = xml.match(/<entry\b[\s\S]*?<\/entry\s*>/gi) || [];
  const blocks = rssBlocks.length ? rssBlocks : atomBlocks;
  const head = blocks.length ? xml.slice(0, xml.indexOf(blocks[0])) : xml;
  const feedTitle = tagText(head, ['title']);

  const items = blocks.slice(0, limit).map((block) => {
    const published = tagText(block, ['pubDate', 'published', 'updated', 'dc:date']);
    const summary = tagText(block, ['description', 'summary', 'content:encoded', 'content']);
    return {
      title: oneLine(tagText(block, ['title']), 200),
      link: tagText(block, ['link']) || atomLink(block),
      published: published,
      summary: oneLine(summary, SUMMARY_CHARS)
    };
  });

  return { feedTitle: feedTitle, items: items, format: rssBlocks.length ? 'rss' : (atomBlocks.length ? 'atom' : 'unknown') };
}

async function fetchText(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        accept: 'application/rss+xml,application/atom+xml,application/xml,text/xml;q=0.9,text/html;q=0.8,*/*;q=0.5',
        'user-agent': 'AntiGem-plugin-news-studio/0.1'
      }
    });
    const text = await response.text();
    return { ok: response.ok, status: response.status, url: response.url || url, contentType: (response.headers.get('content-type') || ''), text: text };
  } catch (err) {
    if (err && err.name === 'AbortError') throw new Error('The request timed out after ' + FETCH_TIMEOUT_MS + ' ms');
    throw new Error('The request failed: ' + String((err && err.message) || err));
  } finally {
    clearTimeout(timer);
  }
}

// ---------- tools ----------

async function newsSources(args) {
  const action = typeof args.action === 'string' ? args.action : 'list';
  return serial(async () => {
    const list = await readSources();
    if (action === 'list') {
      return { count: list.length, sources: list };
    }
    const url = typeof args.url === 'string' ? args.url.trim() : '';
    if (!/^https?:\/\/[^\s]+$/i.test(url)) throw new Error('The url must be an absolute http:// or https:// address');

    if (action === 'remove') {
      const next = list.filter((row) => row.url !== url);
      if (next.length === list.length) throw new Error('That url is not in the source list');
      await writeSources(next);
      return { removed: url, count: next.length, sources: next };
    }

    if (action === 'add') {
      if (list.some((row) => row.url === url)) throw new Error('That url is already a source');
      if (list.length >= MAX_SOURCES) throw new Error('Source limit reached (' + MAX_SOURCES + '). Remove one before adding another');
      const entry = {
        url: url,
        name: oneLine(args.name || url.replace(/^https?:\/\//, '').split('/')[0], 40),
        weight: clampNumber(args.weight, 0.1, 5, 1),
        added: Date.now()
      };
      const next = list.concat([entry]);
      await writeSources(next);
      return { added: entry, count: next.length };
    }

    throw new Error('Action must be list, add or remove');
  });
}

function freshnessScore(item, weight, now) {
  const stamp = item.published_ts || item.first_seen || now;
  const ageHours = Math.max(0, (now - stamp) / 3600000);
  return Math.round((weight / Math.pow(1 + ageHours, 1.5)) * 10000) / 10000;
}

function describeItem(item, now) {
  const stamp = item.published_ts || item.first_seen || now;
  return {
    id: item.id,
    title: item.title,
    source: item.source_name,
    age_minutes: Math.max(0, Math.round((now - stamp) / 60000)),
    score: item.score,
    link: item.link,
    summary: oneLine(item.summary, BRIEF_SUMMARY_CHARS),
    status: item.status
  };
}

async function newsPull(args) {
  const limit = clampInt(args.limit, 1, 50, 10);
  const perSource = clampInt(args.per_source, 1, 50, 10);
  const maxAgeHours = clampNumber(args.max_age_hours, 0.5, 24 * 14, DEFAULT_MAX_AGE_HOURS);

  const sources = await readSources();
  if (!sources.length) {
    throw new Error('No sources yet: add one with news_sources {action:"add", url:"https://…", name:"…"}');
  }

  const now = Date.now();
  const results = await Promise.allSettled(sources.map(async (source) => {
    const response = await fetchText(source.url);
    if (!response.ok) throw new Error('The feed returned HTTP ' + response.status);
    const parsed = parseFeed(response.text, perSource);
    if (!parsed.items.length) throw new Error('No RSS items or Atom entries found: that address is not a feed, or the feed is empty');
    return { source: source, items: parsed.items, feedTitle: parsed.feedTitle };
  }));

  const failures = [];
  const harvested = [];
  results.forEach((result, index) => {
    if (result.status === 'fulfilled') {
      harvested.push(result.value);
    } else {
      failures.push({ url: sources[index].url, name: sources[index].name, error: String((result.reason && result.reason.message) || result.reason) });
    }
  });

  return serial(async () => {
    const state = await readState();
    const seen = new Set(state.seen);
    const fresh = [];

    for (const entry of harvested) {
      for (const item of entry.items) {
        const identity = item.link || (item.title + '|' + item.published);
        const id = hashId(identity);
        if (seen.has(id)) continue;
        const publishedTs = parseDate(item.published);
        const ageHours = publishedTs ? (now - publishedTs) / 3600000 : 0;
        if (publishedTs && ageHours > maxAgeHours) continue;
        if (!item.title || !item.link) continue;

        const record = {
          id: id,
          title: item.title,
          link: item.link,
          source_url: entry.source.url,
          source_name: entry.source.name,
          feed_title: entry.feedTitle,
          published: item.published,
          published_ts: publishedTs,
          summary: item.summary,
          first_seen: now,
          status: 'new'
        };
        record.score = freshnessScore(record, entry.source.weight, now);
        state.items[id] = record;
        seen.add(id);
        fresh.push(record);
      }
    }

    await writeState(state.items, Array.from(seen));

    const ranked = fresh
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((item) => describeItem(item, now));

    return {
      sources_ok: harvested.length,
      sources_failed: failures,
      new_items: fresh.length,
      returned: ranked.length,
      items: ranked
    };
  });
}

async function newsBrief(args) {
  const count = clampInt(args.count, 1, 50, 8);
  const status = typeof args.status === 'string' && args.status ? args.status : 'new';
  if (status !== 'all' && STATUSES.indexOf(status) === -1) throw new Error('Status must be one of ' + STATUSES.concat(['all']).join(', '));

  const state = await readState();
  const now = Date.now();
  const rows = Object.keys(state.items)
    .map((key) => state.items[key])
    .filter((item) => item && (status === 'all' || item.status === status))
    .sort((a, b) => (b.score || 0) - (a.score || 0));

  return {
    status: status,
    pending: rows.length,
    items: rows.slice(0, count).map((item) => describeItem(item, now))
  };
}

async function newsRead(args) {
  const id = typeof args.id === 'string' ? args.id.trim() : '';
  if (!id) throw new Error('An item id is required');
  const maxChars = clampInt(args.max_chars, 2000, 60000, 12000);

  const state = await readState();
  const item = state.items[id];
  if (!item) throw new Error('No queued item with id ' + id + '. Call news_brief to see the ids that are in the queue');

  const response = await fetchText(item.link);
  if (!response.ok) {
    throw new Error('The page returned HTTP ' + response.status + ' for ' + item.link + ', so there is no article text to work from');
  }
  const looksHtml = /html|xml/i.test(response.contentType) || /^\s*</.test(response.text.slice(0, 200));
  const fullText = looksHtml ? stripTags(response.text) : response.text.trim();
  const truncated = fullText.length > maxChars;
  const titleMatch = response.text.match(/<title[^>]*>([\s\S]*?)<\/title\s*>/i);

  await serial(async () => {
    const latest = await readState();
    if (latest.items[id]) {
      latest.items[id].status = latest.items[id].status === 'new' ? 'read' : latest.items[id].status;
      latest.items[id].read_at = Date.now();
      await writeState(latest.items, latest.seen);
    }
  });

  return {
    id: id,
    source: item.source_name,
    link: item.link,
    status: response.status,
    page_title: titleMatch ? oneLine(stripTags(titleMatch[1]), 200) : '',
    chars: fullText.length,
    truncated: truncated,
    text: truncated ? fullText.slice(0, maxChars) : fullText
  };
}

async function newsDraft(args) {
  const id = typeof args.id === 'string' ? args.id.trim() : '';
  if (!id) throw new Error('An item id is required');
  const headline = oneLine(args.headline, 300);
  if (!headline) throw new Error('A headline is required');
  const body = typeof args.body === 'string' ? args.body.trim() : '';
  if (!body) throw new Error('A body is required');
  const tags = Array.isArray(args.tags) ? args.tags.filter((tag) => typeof tag === 'string' && tag.trim()).slice(0, 20) : [];

  // Serialised as a whole: two drafts at once must not race for the same file name.
  return serial(async () => {
    const state = await readState();
    const item = state.items[id];
    if (!item) throw new Error('No queued item with id ' + id + '. Call news_brief to see the ids that are in the queue');

    const now = new Date();
    const words = body.split(/\s+/).filter(Boolean).length;
    const rule = '-'.repeat(60);
    const header = [
      'NEWS STUDIO DRAFT',
      '',
      'Headline: ' + headline,
      'Source: ' + (item.source_name || ''),
      'Feed: ' + (item.source_url || ''),
      'Item: ' + (item.link || ''),
      'Published: ' + (item.published || 'not given by the feed'),
      'Drafted: ' + now.toISOString(),
      'Tags: ' + (tags.length ? tags.join(', ') : 'none yet'),
      'Image: ' + (oneLine(args.image_caption || '', 300) || 'none chosen yet'),
      'Words: ' + words,
      'Notes: ' + (oneLine(args.notes || '', 600) || 'none'),
      rule,
      ''
    ].join('\n');

    const baseName = DRAFT_DIR + '/' + isoDay(now) + '-' + slugify(headline);
    let path = baseName + '.txt';
    let attempt = 2;
    while (await fileExists(path)) {
      path = baseName + '-' + attempt + '.txt';
      attempt += 1;
      if (attempt > 50) throw new Error('Could not find a free draft file name for this headline');
    }

    const written = await chrome.antigem.writeFile({ path: path, data: header + body + '\n', encoding: 'utf8' });

    const latest = await readState();
    if (latest.items[id]) {
      latest.items[id].status = 'drafted';
      latest.items[id].draft_path = written.path;
      latest.items[id].drafted_at = Date.now();
      await writeState(latest.items, latest.seen);
    }

    return {
      id: id,
      path: written.path,
      word_count: words,
      tags: tags,
      status: 'drafted'
    };
  });
}

async function newsQueue(args) {
  const status = typeof args.status === 'string' && args.status ? args.status : 'all';
  if (status !== 'all' && STATUSES.indexOf(status) === -1) throw new Error('Status must be one of ' + STATUSES.concat(['all']).join(', '));
  const limit = clampInt(args.limit, 1, 100, 20);

  const state = await readState();
  const now = Date.now();
  const all = Object.keys(state.items).map((key) => state.items[key]).filter(Boolean);
  const counts = {};
  for (const name of STATUSES) counts[name] = 0;
  for (const item of all) if (counts[item.status] !== undefined) counts[item.status] += 1;

  const filtered = all
    .filter((item) => status === 'all' || item.status === status)
    .sort((a, b) => (b.first_seen || 0) - (a.first_seen || 0));

  return {
    counts: counts,
    total: all.length,
    returned: Math.min(filtered.length, limit),
    items: filtered.slice(0, limit).map((item) => ({
      id: item.id,
      title: item.title,
      source: item.source_name,
      status: item.status,
      age_minutes: Math.max(0, Math.round((now - (item.published_ts || item.first_seen || now)) / 60000)),
      draft_path: item.draft_path || undefined
    }))
  };
}

async function newsMark(args) {
  const id = typeof args.id === 'string' ? args.id.trim() : '';
  const status = typeof args.status === 'string' ? args.status.trim() : '';
  if (!id) throw new Error('An item id is required');
  if (STATUSES.indexOf(status) === -1) throw new Error('Status must be one of ' + STATUSES.join(', '));

  return serial(async () => {
    const state = await readState();
    if (!state.items[id]) throw new Error('No queued item with id ' + id + '. Call news_brief to see the ids that are in the queue');
    state.items[id].status = status;
    state.items[id].status_changed_at = Date.now();
    await writeState(state.items, state.seen);
    return { id: id, status: status };
  });
}

const TOOLS = {
  news_sources: newsSources,
  news_pull: newsPull,
  news_brief: newsBrief,
  news_read: newsRead,
  news_draft: newsDraft,
  news_queue: newsQueue,
  news_mark: newsMark
};

function reply(payload) {
  return { content: [{ type: 'text', text: JSON.stringify(payload) }] };
}

function failure(message) {
  return { isError: true, content: [{ type: 'text', text: message }] };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.type !== 'mcp_tool_call') return false;
  const handler = TOOLS[message.tool];
  if (!handler) {
    sendResponse(failure('Unknown tool: ' + String(message.tool)));
    return false;
  }
  Promise.resolve()
    .then(() => handler(message.args || {}))
    .then((result) => sendResponse(reply(result)))
    .catch((err) => sendResponse(failure(String((err && err.message) || err))));
  return true;
});
