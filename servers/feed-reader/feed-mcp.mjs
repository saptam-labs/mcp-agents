#!/usr/bin/env node
// feed-reader MCP server. Generated from packages/feed-core/index.js by build.mjs.
// Single file, no dependencies, no npm install. Run it with: node feed-mcp.mjs
// State lives in one directory, by default ~/.feed-reader, and can be changed with --state DIR.
// Feed Reader MCP server. build.mjs concatenates the core and the shared host
// pieces into this file and writes the single file people run. No npm.

import fs from 'node:fs';
import nodePath from 'node:path';
import os from 'node:os';
import readline from 'node:readline';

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


// Feed Reader core: RSS, RDF and Atom as items, plus a check that reports only
// what is new. No host APIs in it.
//
// The host supplies two things:
//   host.storage.get(keys) / host.storage.set(object)   durable state
//   host.fetch(url, options)                            network, optional

const DEFAULT_LIMIT = 20;
const HARD_LIMIT = 100;
const SEEN_CAP = 300;
const SUMMARY_CHARS = 400;
const FEED_INDEX_KEY = 'feeds';

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

let HOST = null;

function configure(host) {
  const supplied = host || {};
  if (!supplied.storage) throw new Error('Feed Reader needs a host with storage');
  HOST = {
    storage: supplied.storage,
    fetch: supplied.fetch || ((url, options) => globalThis.fetch(url, options))
  };
  return HOST;
}

function host() {
  if (!HOST) throw new Error('Feed Reader was used before a host was configured');
  return HOST;
}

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
  const response = await httpFetch(url.trim(), {
    redirect: 'follow',
    headers: { accept: 'application/rss+xml,application/atom+xml,application/rdf+xml,application/xml,text/xml;q=0.9,*/*;q=0.5', 'user-agent': 'antigem-feed-reader/0.3' }
  });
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
  const stored = await host().storage.get(FEED_INDEX_KEY);
  const index = Array.isArray(stored[FEED_INDEX_KEY]) ? stored[FEED_INDEX_KEY] : [];
  const entry = index.find((row) => row && row.url === url) || { url: url, checks: 0 };
  entry.checks = (entry.checks || 0) + 1;
  entry.last_checked = Date.now();
  entry.seen = items.length;
  const next = index.filter((row) => row && row.url !== url);
  next.unshift(entry);
  await host().storage.set({ [FEED_INDEX_KEY]: next.slice(0, 50) });
}

async function checkFeed(args) {
  const feed = await loadFeed(args);
  return serial(async () => {
    const key = 'seen:' + feed.url;
    const stored = await host().storage.get(key);
    const seen = new Set(Array.isArray(stored[key]) ? stored[key] : []);
    const firstRun = seen.size === 0;

    const fresh = feed.items.filter((item) => !seen.has(itemId(item)));
    const merged = Array.from(new Set(feed.items.map(itemId).concat(Array.from(seen)))).slice(0, SEEN_CAP);
    await host().storage.set({ [key]: merged });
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
  const stored = await host().storage.get(FEED_INDEX_KEY);
  const index = Array.isArray(stored[FEED_INDEX_KEY]) ? stored[FEED_INDEX_KEY] : [];
  return { count: index.length, feeds: index };
}

const HANDLERS = { fetch_feed: fetchFeed, check_feed: checkFeed, list_feeds: listFeeds };

const TOOLS = [
  {
    "name": "fetch_feed",
    "description": "Fetch an RSS or Atom feed and return its title and items: title, link, published date, a short plain-text summary and an id. Up to 20 items by default, 100 maximum. Use it when you want the current contents of a feed.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "url": {
          "type": "string",
          "description": "Absolute http(s) address of the RSS or Atom feed."
        },
        "limit": {
          "type": "integer",
          "description": "Maximum items to return, 1 to 100. Default 20."
        }
      },
      "required": [
        "url"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "check_feed",
    "description": "Fetch a feed and return only the items that were not returned by an earlier check_feed for the same URL. Remembers what it has seen on the phone, so a repeated call reports genuinely new items. Use it for watching a source.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "url": {
          "type": "string",
          "description": "Absolute http(s) address of the RSS or Atom feed."
        },
        "limit": {
          "type": "integer",
          "description": "Maximum new items to return, 1 to 100. Default 20."
        }
      },
      "required": [
        "url"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "list_feeds",
    "description": "List the feeds this server has checked before, with the time of the last check and how many items it is remembering as seen.",
    "inputSchema": {
      "type": "object",
      "properties": {},
      "additionalProperties": false
    }
  }
];

async function callTool(name, args) {
  const handler = HANDLERS[name];
  if (!handler) throw new Error('Unknown tool: ' + String(name));
  return handler(args || {});
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { configure: configure, callTool: callTool, TOOLS: TOOLS, HANDLERS: HANDLERS };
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


const STATE = resolveStateDir('feed-reader');
const store = createStore(nodePath.join(STATE, 'state.json'));

configure({ storage: store, fetch: (url, options) => globalThis.fetch(url, options) });

const SERVICE = { name: 'feed-reader', version: '0.3.0', tools: TOOLS, call: callTool };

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

