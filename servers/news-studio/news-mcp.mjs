#!/usr/bin/env node
// news-studio MCP server. Generated from packages/news-core/index.js by build.mjs.
// Single file, no dependencies, no npm install. Run it with: node news-mcp.mjs
// State lives in one directory, by default ~/.news-studio, and can be changed with --state DIR.
// News Studio MCP server. This is a template: build.mjs concatenates the core
// into it and writes news-mcp.mjs, which is the file people run.
//
// Nothing in here needs npm. The only thing it asks for is a state directory,
// and it has a default for that.

import fs from 'node:fs';
import nodePath from 'node:path';
import os from 'node:os';
import readline from 'node:readline';

const SERVER_NAME = 'news-studio';
const SERVER_VERSION = '0.3.1';

// ---------- HTTP policy ----------
// Sized for a phone on a slow network: 15 seconds to connect, 30 seconds to
// read, 45 seconds for the whole call, and one retry when a timeout or a reset
// cuts the call short. Every failure names the stage that failed.

const HTTP_POLICY = { connectMs: 15000, readMs: 30000, totalMs: 45000, retryDelayMs: 400 };

function httpCode(err) {
  const seen = new Set();
  const codes = [];
  const collect = (value, depth) => {
    if (!value || depth > 3 || seen.has(value)) return;
    seen.add(value);
    if (typeof value.code === 'string') codes.push(value.code);
    if (Array.isArray(value.errors)) value.errors.forEach((one) => collect(one, depth + 1));
    if (value.cause) collect(value.cause, depth + 1);
  };
  collect(err, 0);
  collect((err && err.cause) || null, 0);
  const priority = ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNRESET', 'EPIPE', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET', 'EHOSTUNREACH', 'ENETUNREACH'];
  const found = priority.find((code) => codes.includes(code));
  return found || codes[0] || '';
}

function httpStageOf(err) {
  const code = httpCode(err);
  const name = String((err && err.name) || '');
  if (code === 'UND_ERR_CONNECT_TIMEOUT') return 'connect';
  if (name === 'AbortError' || name === 'TimeoutError') return 'waiting for the reply';
  if (code === 'UND_ERR_HEADERS_TIMEOUT' || code === 'UND_ERR_BODY_TIMEOUT') return 'waiting for the reply';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'name resolution';
  if (code === 'ECONNREFUSED' || code === 'EHOSTUNREACH' || code === 'ENETUNREACH') return 'connect';
  if (code === 'ECONNRESET' || code === 'EPIPE' || code === 'UND_ERR_SOCKET') return 'connection reset';
  if (/CERT|TLS|SSL/i.test(code)) return 'TLS';
  return '';
}

function httpRetryable(err) {
  const stage = httpStageOf(err);
  return stage === 'waiting for the reply' || stage === 'connection reset' || stage === 'connect';
}

function httpFailText(stage, target, err) {
  const code = httpCode(err);
  const detail = String((err && err.message) || err || '').trim();
  const total = Math.round(HTTP_POLICY.totalMs / 1000);
  if (stage === 'name resolution') return 'Could not resolve the host in ' + target + '. Check the address and the connection.';
  if (stage === 'connect' && code === 'ECONNREFUSED') return 'The connection to ' + target + ' was refused: nothing is listening on that address and port.';
  if (stage === 'connect') return 'Could not open a connection to ' + target + ' within ' + Math.round(HTTP_POLICY.connectMs / 1000) + ' seconds. The host is not reachable from here.';
  if (stage === 'TLS') return 'The secure connection to ' + target + ' failed' + (code ? ' (' + code + ')' : '') + '. A proxy or an outdated certificate on the network is the usual cause.';
  if (stage === 'connection reset') return 'The connection to ' + target + ' was reset before the reply arrived, twice.';
  if (stage === 'waiting for the reply') return target + ' accepted the connection and then did not reply within ' + total + ' seconds, twice.';
  return 'The request to ' + target + ' failed' + (detail ? ': ' + detail : '') + '.';
}

async function httpFetch(url, options, policy) {
  const settings = Object.assign({}, options || {});
  const limits = Object.assign({}, HTTP_POLICY, policy || {});
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), limits.totalMs);
    try {
      return await host().fetch(url, Object.assign({}, settings, { signal: controller.signal }));
    } catch (err) {
      lastError = err;
      if (attempt === 0 && httpRetryable(err)) {
        clearTimeout(timer);
        await new Promise((resolve) => setTimeout(resolve, limits.retryDelayMs));
        continue;
      }
      const error = new Error(httpFailText(httpStageOf(err), url, err));
      error.stage = httpStageOf(err) || 'request';
      error.cause = err;
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(httpFailText(httpStageOf(lastError), url, lastError));
}


// News Studio core: the whole news workflow, with no host APIs in it.
//
// This file is the single source of truth for the behaviour. It is a plain
// script on purpose: the AntiGem plugin build concatenates it into a worker,
// and the stdio server requires it directly. Neither needs a bundler.
//
// The host supplies the three things that differ per platform:
//   host.storage.get(keys) / host.storage.set(object)   durable key-value state
//   host.files.stat(path) / host.files.write({path,data})  the filesystem
//   host.fetch(url, options)                            network, optional
//
// Everything else, the feed parsing, the ranking, the queue, the draft file
// layout and every guard, lives here.

const SOURCES_KEY = 'sources';
const ITEMS_KEY = 'items';
const SEEN_KEY = 'seen';
const ITEM_CAP = 400;
const SEEN_CAP = 3000;
const MAX_SOURCES = 20;
const DEFAULT_MAX_AGE_HOURS = 36;
const SUMMARY_CHARS = 400;
const BRIEF_SUMMARY_CHARS = 160;
const STATUSES = ['new', 'read', 'drafted', 'skipped', 'published'];

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

let HOST = null;

function configure(host) {
  if (!host || !host.storage || !host.files) {
    throw new Error('News Studio needs a host with storage and files');
  }
  HOST = {
    storage: host.storage,
    files: host.files,
    fetch: host.fetch || ((url, options) => globalThis.fetch(url, options)),
    draftDir: typeof host.draftDir === 'string' && host.draftDir ? host.draftDir : '~/news-drafts'
  };
  return HOST;
}

function host() {
  if (!HOST) throw new Error('News Studio was used before a host was configured');
  return HOST;
}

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
    await host().files.stat(path);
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
  const stored = await host().storage.get(SOURCES_KEY);
  const list = stored && Array.isArray(stored[SOURCES_KEY]) ? stored[SOURCES_KEY] : [];
  return list.filter((row) => row && typeof row.url === 'string');
}

async function writeSources(list) {
  await host().storage.set({ [SOURCES_KEY]: list.slice(0, MAX_SOURCES) });
}

async function readState() {
  const stored = (await host().storage.get([ITEMS_KEY, SEEN_KEY])) || {};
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
  await host().storage.set({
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
  const response = await httpFetch(url, {
    redirect: 'follow',
    headers: {
      accept: 'application/rss+xml,application/atom+xml,application/xml,text/xml;q=0.9,text/html;q=0.8,*/*;q=0.5',
      'user-agent': 'antigem-news-studio/0.3'
    }
  });
  const text = await response.text();
  return { ok: response.ok, status: response.status, url: response.url || url, contentType: (response.headers.get('content-type') || ''), text: text };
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

    const baseName = host().draftDir + '/' + isoDay(now) + '-' + slugify(headline);
    let path = baseName + '.txt';
    let attempt = 2;
    while (await fileExists(path)) {
      path = baseName + '-' + attempt + '.txt';
      attempt += 1;
      if (attempt > 50) throw new Error('Could not find a free draft file name for this headline');
    }

    const written = await host().files.write({ path: path, data: header + body + '\n', encoding: 'utf8' });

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

// Is this subject already on the site? Public pages only: the post feed and the
// site's own search. No credentials, nothing written, nothing changed.
async function newsSiteCheck(args) {
  const query = typeof args.query === 'string' ? args.query.trim() : '';
  const site = typeof args.site === 'string' ? args.site.trim().replace(/\/+$/, '') : '';
  if (!query) throw new Error('Give a query: a few words of the subject, for example "OpenAI cuts API prices"');
  if (!/^https?:\/\//i.test(site)) {
    throw new Error('Give the site to check as a full address, for example https://example.com. Nothing was sent anywhere.');
  }

  const STOP = new Set(('the a an and or but of for to in on at by with from as is are was were be been being this that these those it its into over after before about against between during under above new says said say will would can could may might not no more most than then them they their his her he she you your we our us also just now today report reports reported according update updates live latest news breaking').split(' '));
  const wordsOf = (text) => String(text || '')
    .toLowerCase()
    .replace(/&#x27;|&#39;|\u2019/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[^a-z0-9'\s-]/g, ' ')
    .split(/\s+/)
    .filter((word) => word.length > 2 && !STOP.has(word));
  const decode = (text) => String(text || '')
    .replace(/<!\[CDATA\[(.*?)\]\]>/gs, '$1')
    .replace(/&#x27;|&#39;|\u2019/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const feed = await fetchText(site + '/feed/');
  const search = await fetchText(site + '/?s=' + encodeURIComponent(query));
  const candidates = [];
  for (const block of (feed.text || '').match(/<item>[\s\S]*?<\/item>/g) || []) {
    const title = decode((block.match(/<title>([\s\S]*?)<\/title>/) || [])[1]);
    const link = decode((block.match(/<link>([\s\S]*?)<\/link>/) || [])[1]);
    const date = decode((block.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1]);
    if (title) candidates.push({ title: title, link: link, date: date, from: 'feed' });
  }
  for (const block of (search.text || '').match(/<h3[^>]*>[\s\S]*?<\/h3>/g) || []) {
    const title = decode(block.replace(/<[^>]+>/g, ' '));
    if (title && title.split(/\s+/).length > 3) candidates.push({ title: title, link: '', date: '', from: 'search' });
  }

  if (!candidates.length) {
    throw new Error('Could not check the site: the feed and the search page both came back without usable titles (feed HTTP ' + feed.status + ', search HTTP ' + search.status + '). Do not draft an unchecked subject');
  }

  const queryWords = Array.from(new Set(wordsOf(query)));
  const matches = [];
  const seen = new Set();
  for (const item of candidates) {
    const titleWords = new Set(wordsOf(item.title));
    const shared = Array.from(new Set(queryWords.filter((word) => titleWords.has(word))));
    const jaccard = shared.length / Math.max(1, new Set(queryWords.concat(Array.from(titleWords))).size);
    if ((shared.length >= 3 || jaccard >= 0.45) && !seen.has(item.title)) {
      seen.add(item.title);
      matches.push({ title: item.title, link: item.link, date: item.date, shared: shared, from: item.from });
    }
  }
  matches.sort((a, b) => b.shared.length - a.shared.length);

  return {
    site: site,
    query: query,
    titles_checked: candidates.length,
    clear: matches.length === 0,
    matched: matches.slice(0, 5),
    note: matches.length
      ? 'The site already covers this. Do not draft it again: find an angle it has not covered, or pick another story.'
      : 'Nothing on the site covers this subject. Public pages only: the feed and the site search.'
  };
}

const HANDLERS = {
  news_sources: newsSources,
  news_pull: newsPull,
  news_brief: newsBrief,
  news_read: newsRead,
  news_draft: newsDraft,
  news_queue: newsQueue,
  news_mark: newsMark,
  news_site_check: newsSiteCheck
};

// The tool surface, in one place, so the plugin manifest and the stdio server
// cannot drift apart.
const NEWS_TOOLS = [
  {
    "name": "news_sources",
    "description": "List, add or remove the feeds this studio watches. Each source has a name and a weight (default 1); a higher weight lifts its items in the freshness ranking. Start here before the first pull.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "action": {
          "type": "string",
          "enum": [
            "list",
            "add",
            "remove"
          ],
          "description": "What to do. Default list."
        },
        "url": {
          "type": "string",
          "description": "Feed URL for add or remove."
        },
        "name": {
          "type": "string",
          "description": "Short label shown in the brief, for add."
        },
        "weight": {
          "type": "number",
          "description": "Ranking weight for add, 0.1 to 5. Default 1."
        }
      },
      "additionalProperties": false
    }
  },
  {
    "name": "news_pull",
    "description": "Fetch every source, keep the items not seen before, and store them in the queue. Returns the freshest ones ranked by age and source weight, with age in minutes, so one call gives the current picture across all sources.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "limit": {
          "type": "integer",
          "description": "How many ranked items to return, 1 to 50. Default 10."
        },
        "max_age_hours": {
          "type": "number",
          "description": "Ignore items older than this. Default 36 hours."
        },
        "per_source": {
          "type": "integer",
          "description": "Items to read from each feed per pull, 1 to 50. Default 10."
        }
      },
      "additionalProperties": false
    }
  },
  {
    "name": "news_brief",
    "description": "The cheap start of a run: no network, just the queue as it stands. Returns the freshest undrafted items with id, source, age and a one-line summary, so the agent can choose without re-fetching anything.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "count": {
          "type": "integer",
          "description": "How many items, 1 to 50. Default 8."
        },
        "status": {
          "type": "string",
          "enum": [
            "new",
            "read",
            "drafted",
            "skipped",
            "published",
            "all"
          ],
          "description": "Which queue state to show. Default new."
        }
      },
      "additionalProperties": false
    }
  },
  {
    "name": "news_read",
    "description": "Fetch one queued item's page and return its readable text, title, HTTP status and character count, and mark the item read. This is the fact pack for the draft: everything the article may claim should come from here.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string",
          "description": "Item id from news_pull or news_brief."
        },
        "max_chars": {
          "type": "integer",
          "description": "Text cap, 2000 to 60000. Default 12000."
        }
      },
      "required": [
        "id"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "news_draft",
    "description": "Save a finished draft as a plain-text file on the phone (readable in any text viewer, no Markdown app needed): a labelled header with headline, source, link, tags, dates and notes, then the body. Marks the item drafted. The worker stores the draft, it does not write the prose.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string",
          "description": "Item id the draft is based on."
        },
        "headline": {
          "type": "string",
          "description": "Headline as it should be published."
        },
        "body": {
          "type": "string",
          "description": "The article body in Markdown, with its H2 sections."
        },
        "tags": {
          "type": "array",
          "items": {
            "type": "string"
          },
          "description": "Tags for the CMS."
        },
        "image_caption": {
          "type": "string",
          "description": "Caption and credit for the image, if one is chosen."
        },
        "notes": {
          "type": "string",
          "description": "What is unverified or still needs a check. Kept in the file, never published."
        }
      },
      "required": [
        "id",
        "headline",
        "body"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "news_queue",
    "description": "The queue with counts by state and the oldest and newest item, so an unattended run knows what is pending and what it already did.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "status": {
          "type": "string",
          "enum": [
            "new",
            "read",
            "drafted",
            "skipped",
            "published",
            "all"
          ],
          "description": "Filter. Default all."
        },
        "limit": {
          "type": "integer",
          "description": "Maximum items to list, 1 to 100. Default 20."
        }
      },
      "additionalProperties": false
    }
  },
  {
    "name": "news_mark",
    "description": "Set one item's state, for example skipped when it is not worth drafting or published when it has gone out. Keeps the unattended loop honest about what it has already handled.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "id": {
          "type": "string",
          "description": "Item id."
        },
        "status": {
          "type": "string",
          "enum": [
            "new",
            "read",
            "drafted",
            "skipped",
            "published"
          ],
          "description": "New state."
        }
      },
      "required": [
        "id",
        "status"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "news_site_check",
    "description": "Check whether the site already covers a subject before drafting it. Reads only public pages, the post feed and the site's own search: no credentials, nothing written. Returns clear true or the posts that match, with what they share.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "query": {
          "type": "string",
          "description": "A few words of the subject, for example \"OpenAI cuts API prices\"."
        },
        "site": {
          "type": "string",
          "description": "The site to check, as a full address, for example https://example.com."
        }
      },
      "required": [
        "query",
        "site"
      ],
      "additionalProperties": false
    }
  },
];

async function callTool(name, args) {
  const handler = HANDLERS[name];
  if (!handler) throw new Error('Unknown tool: ' + String(name));
  return handler(args || {});
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { configure: configure, callTool: callTool, NEWS_TOOLS: NEWS_TOOLS, HANDLERS: HANDLERS };
}


// Shared Node host pieces. build.mjs injects this into every server bundle
// that needs a filesystem or durable state, so the store and the state
// directory are written once. Expects fs, nodePath and os to be imported by
// the bundle.

function expandHome(target) {
  const text = String(target);
  if (text === '~') return os.homedir();
  if (text.startsWith('~/')) return nodePath.join(os.homedir(), text.slice(2));
  return nodePath.resolve(text);
}

// --state DIR, then <NAME>_STATE, then ~/.<name>
function resolveStateDir(serverName) {
  const args = process.argv.slice(2);
  const inline = args.find((arg) => arg.startsWith('--state='));
  const flagIndex = args.indexOf('--state');
  const fromFlag = flagIndex !== -1 ? args[flagIndex + 1] : null;
  const envName = serverName.toUpperCase().replace(/[^A-Z0-9]+/g, '_') + '_STATE';
  const chosen = (inline ? inline.slice('--state='.length) : null) || fromFlag || process.env[envName] || nodePath.join(os.homedir(), '.' + serverName);
  return expandHome(chosen);
}

// One JSON file, written atomically, one write at a time.
function createStore(stateFile) {
  let cache = null;
  let writeChain = Promise.resolve();

  function load() {
    if (cache) return cache;
    try {
      const parsed = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
      cache = parsed && typeof parsed === 'object' ? parsed : {};
    } catch (err) {
      cache = {};
    }
    return cache;
  }

  function persist() {
    const snapshot = JSON.stringify(cache, null, 2);
    writeChain = writeChain.then(() => {
      fs.mkdirSync(nodePath.dirname(stateFile), { recursive: true });
      const temp = stateFile + '.' + process.pid + '.tmp';
      fs.writeFileSync(temp, snapshot, { mode: 0o600 });
      fs.chmodSync(temp, 0o600);
      fs.renameSync(temp, stateFile);
    }, () => {});
    return writeChain;
  }

  return {
    get: async (keys) => {
      const state = load();
      const wanted = Array.isArray(keys) ? keys : [keys];
      const out = {};
      wanted.forEach((key) => {
        if (state[key] !== undefined) out[key] = JSON.parse(JSON.stringify(state[key]));
      });
      return out;
    },
    set: async (values) => {
      const state = load();
      Object.keys(values || {}).forEach((key) => {
        state[key] = JSON.parse(JSON.stringify(values[key]));
      });
      await persist();
    },
    remove: async (keys) => {
      const state = load();
      const wanted = Array.isArray(keys) ? keys : [keys];
      wanted.forEach((key) => { delete state[key]; });
      await persist();
    }
  };
}

function createFiles() {
  return {
    stat: async (target) => {
      const full = expandHome(target);
      const info = fs.statSync(full);
      return { path: full, size: info.size, modified: info.mtimeMs, isFile: info.isFile() };
    },
    read: async (target) => fs.readFileSync(expandHome(target), 'utf8'),
    write: async ({ path: target, data }) => {
      const full = expandHome(target);
      fs.mkdirSync(nodePath.dirname(full), { recursive: true });
      fs.writeFileSync(full, data, 'utf8');
      return { path: full };
    }
  };
}


const STATE = resolveStateDir('news-studio');
const store = createStore(nodePath.join(STATE, 'state.json'));
const DRAFT_DIR = nodePath.join(STATE, 'drafts');

configure({
  storage: store,
  files: createFiles(),
  fetch: (url, options) => globalThis.fetch(url, options),
  draftDir: DRAFT_DIR
});

fs.mkdirSync(DRAFT_DIR, { recursive: true });

const SERVICE = { name: SERVER_NAME, version: SERVER_VERSION, tools: NEWS_TOOLS, call: callTool };

// Shared stdio transport. build.mjs injects this into every server bundle, so
// the protocol handling exists once. The bundle provides:
//   SERVICE = { name, version, tools, call }
// where tools is the MCP tool array and call(name, args) runs one tool.
//
// It speaks both eras of the protocol:
// - legacy handshake revisions (2025-11-25 and earlier) through initialize,
// - the modern per-request-metadata revision (2026-07-28) through the version
//   in _meta, plus server/discover, which the specification requires.

const PROTOCOL_VERSIONS = ['2026-07-28', '2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const LATEST_LEGACY = '2025-11-25';
const MODERN_VERSIONS = ['2026-07-28'];
const VERSION_META_KEY = 'io.modelcontextprotocol/protocolVersion';
const SERVER_INFO_META_KEY = 'io.modelcontextprotocol/serverInfo';
const UNSUPPORTED_VERSION_CODE = -32022;

function sendMessage(message) {
  process.stdout.write(JSON.stringify(message) + '\n');
}

function sendResult(id, payload) {
  sendMessage({ jsonrpc: '2.0', id: id, result: payload });
}

function sendError(id, code, message, data) {
  const error = { code: code, message: message };
  if (data !== undefined) error.data = data;
  sendMessage({ jsonrpc: '2.0', id: id, error: error });
}

function textResult(payload, modern) {
  const result = { content: [{ type: 'text', text: JSON.stringify(payload) }] };
  if (modern) result.resultType = 'complete';
  return result;
}

function requestedVersion(request) {
  const params = request && request.params;
  const meta = params && params._meta;
  if (meta && typeof meta[VERSION_META_KEY] === 'string') return meta[VERSION_META_KEY];
  return null;
}

function capabilities() {
  return { tools: {} };
}

function discoverResult() {
  return {
    resultType: 'complete',
    supportedVersions: PROTOCOL_VERSIONS,
    capabilities: capabilities(),
    _meta: { [SERVER_INFO_META_KEY]: { name: SERVICE.name, version: SERVICE.version } },
    instructions: SERVICE.instructions || undefined,
    ttlMs: 3600000,
    cacheScope: 'public'
  };
}

function legacyVersionFor(asked) {
  if (typeof asked === 'string' && PROTOCOL_VERSIONS.indexOf(asked) !== -1 && MODERN_VERSIONS.indexOf(asked) === -1) return asked;
  return LATEST_LEGACY;
}

async function handleRequest(request) {
  const method = request.method;
  const params = request.params || {};
  const id = request.id;
  const declared = requestedVersion(request);

  // A request that declares a version we do not speak is refused with the
  // error the specification defines, so a modern client can retry.
  if (declared && PROTOCOL_VERSIONS.indexOf(declared) === -1) {
    return sendError(id, UNSUPPORTED_VERSION_CODE, 'Unsupported protocol version', {
      supported: PROTOCOL_VERSIONS,
      requested: declared
    });
  }
  const modern = declared !== null && MODERN_VERSIONS.indexOf(declared) !== -1;

  if (method === 'server/discover') return sendResult(id, discoverResult());
  if (method === 'initialize') {
    return sendResult(id, {
      protocolVersion: legacyVersionFor(params.protocolVersion),
      capabilities: capabilities(),
      serverInfo: { name: SERVICE.name, version: SERVICE.version },
      instructions: SERVICE.instructions || undefined
    });
  }
  if (method === 'ping') return sendResult(id, {});
  if (method === 'tools/list') {
    const result = { tools: SERVICE.tools };
    if (modern) result.resultType = 'complete';
    return sendResult(id, result);
  }
  if (method === 'tools/call') {
    if (typeof params.name !== 'string' || !params.name) {
      return sendError(id, -32602, 'Invalid params: tools/call needs a tool name');
    }
    if (params.arguments !== undefined && (params.arguments === null || typeof params.arguments !== 'object' || Array.isArray(params.arguments))) {
      return sendError(id, -32602, 'Invalid params: arguments must be an object');
    }
    if (!SERVICE.tools.some((tool) => tool.name === params.name)) {
      return sendError(id, -32602, 'Invalid params: no tool named ' + params.name);
    }
    try {
      const payload = await SERVICE.call(params.name, params.arguments || {});
      return sendResult(id, textResult(payload, modern));
    } catch (err) {
      const result = { isError: true, content: [{ type: 'text', text: String((err && err.message) || err) }] };
      if (modern) result.resultType = 'complete';
      return sendResult(id, result);
    }
  }
  if (method === 'notifications/initialized' || method === 'notifications/cancelled') return null;
  if (id === undefined || id === null) return null;
  return sendError(id, -32601, 'Unknown method: ' + String(method));
}

const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let queue = Promise.resolve();

input.on('line', (line) => {
  const text = String(line || '').trim();
  if (!text) return;
  queue = queue.then(async () => {
    let request = null;
    try {
      request = JSON.parse(text);
    } catch (err) {
      sendError(null, -32700, 'Parse error: that line was not JSON');
      return;
    }
    if (Array.isArray(request)) {
      for (const single of request) await handleRequest(single);
      return;
    }
    await handleRequest(request);
  }).catch((err) => {
    sendError(request && request.id, -32603, String((err && err.message) || err));
  });
});

input.on('close', () => {
  process.exit(0);
});

process.on('uncaughtException', (err) => {
  process.stderr.write(SERVICE.name + ': ' + String((err && err.message) || err) + '\n');
  process.exit(1);
});

