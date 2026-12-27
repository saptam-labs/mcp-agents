// AntiGem plugin worker: read RSS/Atom feeds without a DOM.
// fetch_feed returns items; check_feed returns only items it has not seen
// before, using chrome.storage.local so the state survives reloads.
// Supports RSS 2.0, RSS 1.0 (RDF) and Atom, resolves relative links against
// the feed address, and drops duplicate items inside one feed.

const DEFAULT_LIMIT = 20;
const HARD_LIMIT = 100;
const SEEN_CAP = 300;
const SUMMARY_CHARS = 400;
const FEED_INDEX_KEY = 'feeds';
const TIMEOUT_MS = 15000;

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

// One writer at a time: seen-state is a read-modify-write.
let chain = Promise.resolve();
function serial(task) {
  const next = chain.then(task, task);
  chain = next.catch(() => {});
  return next;
}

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

function plainText(html) {
  let text = unwrapCdata(String(html || ''));
  text = text.replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  text = text.replace(/<[^>]+>/g, ' ');
  text = decodeEntities(text);
  return text.replace(/\s+/g, ' ').trim();
}

function oneLine(text, cap) {
  const flat = String(text || '').replace(/\s+/g, ' ').trim();
  return flat.length > cap ? flat.slice(0, cap) + '\u2026' : flat;
}

function tagText(block, names) {
  for (const name of names) {
    const pattern = new RegExp('<' + name + '\\b[^>]*>([\\s\\S]*?)<\\/' + name + '\\s*>', 'i');
    const match = block.match(pattern);
    if (match) return plainText(match[1]);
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

function resolveLink(link, base) {
  const value = String(link || '').trim();
  if (!value) return '';
  try {
    return new URL(value, base).toString();
  } catch (err) {
    return value;
  }
}

function itemId(item) {
  return item.id || item.link || (item.title + '|' + item.published);
}

function parseFeed(xml, limit, baseUrl) {
  const rssBlocks = xml.match(/<item\b[\s\S]*?<\/item\s*>/gi) || [];
  const atomBlocks = xml.match(/<entry\b[\s\S]*?<\/entry\s*>/gi) || [];
  const blocks = rssBlocks.length ? rssBlocks : atomBlocks;

  const head = blocks.length ? xml.slice(0, xml.indexOf(blocks[0])) : xml;
  const title = tagText(head, ['title']);

  const seenIds = new Set();
  const items = [];
  for (const block of blocks) {
    if (items.length >= limit) break;
    const published = tagText(block, ['pubDate', 'published', 'updated', 'dc:date']);
    const summary = tagText(block, ['description', 'summary', 'content:encoded', 'content']);
    const rawLink = tagText(block, ['link']) || atomLink(block);
    const item = {
      title: oneLine(tagText(block, ['title']), 200),
      link: resolveLink(rawLink, baseUrl),
      published: published,
      id: tagText(block, ['guid', 'id']),
      summary: summary.length > SUMMARY_CHARS ? summary.slice(0, SUMMARY_CHARS) + '\u2026' : summary
    };
    if (!item.id) item.id = item.link || item.title + '|' + item.published;
    if (seenIds.has(item.id)) continue;
    seenIds.add(item.id);
    items.push(item);
  }

  return { title: title, kind: rssBlocks.length ? 'rss' : (atomBlocks.length ? 'atom' : 'unknown'), items: items };
}

function clampLimit(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_LIMIT;
  return Math.min(Math.floor(n), HARD_LIMIT);
}

async function loadFeed(args) {
  const url = args && args.url;
  if (typeof url !== 'string' || !/^https?:\/\/[^\s]+$/i.test(url.trim())) {
    throw new Error('The url must be an absolute http:// or https:// address');
  }
  const limit = clampLimit(args.limit);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response;
  try {
    response = await fetch(url.trim(), {
      redirect: 'follow',
      signal: controller.signal,
      headers: { accept: 'application/rss+xml,application/atom+xml,application/rdf+xml,application/xml,text/xml;q=0.9,*/*;q=0.5', 'user-agent': 'AntiGem-plugin-feed-reader/0.2' }
    });
  } catch (err) {
    if (err && err.name === 'AbortError') throw new Error('The feed did not answer within ' + TIMEOUT_MS + ' ms');
    throw new Error('Could not reach ' + url.trim() + ': ' + String((err && err.message) || err));
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) throw new Error('The feed returned HTTP ' + response.status);
  const xml = await response.text();
  const parsed = parseFeed(xml, limit, url.trim());
  if (!parsed.items.length) {
    throw new Error('No RSS items or Atom entries found at ' + url.trim() + '. That address is not a feed, or the feed is empty');
  }
  return { url: response.url || url.trim(), feed_title: parsed.title, format: parsed.kind, items: parsed.items };
}

async function fetchFeed(args) {
  const feed = await loadFeed(args);
  return { url: feed.url, feed_title: feed.feed_title, format: feed.format, count: feed.items.length, items: feed.items };
}

async function rememberCheck(url, items) {
  const stored = await chrome.storage.local.get(FEED_INDEX_KEY);
  const index = Array.isArray(stored[FEED_INDEX_KEY]) ? stored[FEED_INDEX_KEY] : [];
  const entry = index.find((row) => row && row.url === url) || { url: url, checks: 0 };
  entry.checks = (entry.checks || 0) + 1;
  entry.last_checked = Date.now();
  entry.seen = items.length;
  const next = index.filter((row) => row && row.url !== url);
  next.unshift(entry);
  await chrome.storage.local.set({ [FEED_INDEX_KEY]: next.slice(0, 50) });
}

async function checkFeed(args) {
  const feed = await loadFeed(args);
  return serial(async () => {
    const key = 'seen:' + feed.url;
    const stored = await chrome.storage.local.get(key);
    const seen = new Set(Array.isArray(stored[key]) ? stored[key] : []);
    const firstRun = seen.size === 0;

    const fresh = feed.items.filter((item) => !seen.has(itemId(item)));
    const merged = Array.from(new Set(feed.items.map(itemId).concat(Array.from(seen)))).slice(0, SEEN_CAP);
    await chrome.storage.local.set({ [key]: merged });
    await rememberCheck(feed.url, merged);

    return {
      url: feed.url,
      feed_title: feed.feed_title,
      format: feed.format,
      first_run: firstRun,
      new_count: fresh.length,
      items: fresh,
      note: firstRun ? 'First check for this feed: everything it currently lists is new. Later checks return only items not seen before.' : undefined
    };
  });
}

async function listFeeds() {
  const stored = await chrome.storage.local.get(FEED_INDEX_KEY);
  const index = Array.isArray(stored[FEED_INDEX_KEY]) ? stored[FEED_INDEX_KEY] : [];
  return { count: index.length, feeds: index };
}

const TOOLS = { fetch_feed: fetchFeed, check_feed: checkFeed, list_feeds: listFeeds };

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
