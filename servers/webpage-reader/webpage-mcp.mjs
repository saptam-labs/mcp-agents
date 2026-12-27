#!/usr/bin/env node
// webpage-reader MCP server. Generated from packages/webpage-core/index.js by build.mjs.
// Single file, no dependencies, no npm install. Run it with: node webpage-mcp.mjs
// State lives in one directory, by default ~/.webpage-reader, and can be changed with --state DIR.
// Webpage Reader MCP server. build.mjs concatenates the core into this file and
// writes the single file people run. Nothing here needs npm.

import readline from 'node:readline';

// Webpage Reader core: a URL in, readable text out, with no host APIs in it.
//
// The host supplies one thing: host.fetch(url, options). Everything else, the
// charset handling, the HTML to text conversion, the binary refusal and the
// short-page warning, lives here.

const DEFAULT_MAX_CHARS = 20000;
const HARD_MAX_CHARS = 60000;
const MIN_MAX_CHARS = 2000;
const TIMEOUT_MS = 25000;
const SHORT_PAGE_CHARS = 80;

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  ndash: '\u2013', mdash: '\u2014', hellip: '\u2026', rsquo: '\u2019',
  lsquo: '\u2018', ldquo: '\u201c', rdquo: '\u201d', middot: '\u00b7'
};

const BINARY_TYPES = /^(application\/pdf|image\/|audio\/|video\/|application\/octet-stream|application\/zip)/i;

let HOST = null;

function configure(host) {
  const supplied = host || {};
  HOST = {
    fetch: supplied.fetch || ((url, options) => globalThis.fetch(url, options))
  };
  return HOST;
}

function host() {
  if (!HOST) configure(null);
  return HOST;
}

function decodeEntities(input) {
  return String(input).replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, body) => {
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
    return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, key) ? NAMED_ENTITIES[key] : match;
  });
}

function htmlToText(html) {
  let text = html;
  text = text.replace(/<!--[\s\S]*?-->/g, ' ');
  text = text.replace(/<(script|style|noscript|template|svg|iframe)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  text = text.replace(/<br\s*\/?>/gi, '\n');
  text = text.replace(/<li\b[^>]*>/gi, '\n- ');
  text = text.replace(/<\/(p|div|section|article|main|header|footer|li|tr|h[1-6]|blockquote|pre|table|ul|ol)\s*>/gi, '\n');
  text = text.replace(/<[^>]+>/g, ' ');
  text = decodeEntities(text);
  text = text.replace(/[ \t\f\v\u00a0]+/g, ' ');
  text = text.replace(/ *\n */g, '\n');
  text = text.replace(/\n{3,}/g, '\n\n');
  return text.trim();
}

function titleOf(html) {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title\s*>/i);
  if (!match) return '';
  return decodeEntities(match[1]).replace(/\s+/g, ' ').trim();
}

function headAsLatin1(bytes) {
  const slice = bytes.slice(0, 2048);
  if (typeof Buffer !== 'undefined') return Buffer.from(slice).toString('latin1');
  let out = '';
  for (let i = 0; i < slice.length; i += 1) out += String.fromCharCode(slice[i]);
  return out;
}

function charsetFromContentType(contentType) {
  const match = String(contentType || '').match(/charset\s*=\s*["']?([^;"'\s]+)/i);
  return match ? match[1].trim().toLowerCase() : '';
}

function charsetFromHead(bytes) {
  const head = headAsLatin1(bytes);
  const meta = head.match(/<meta[^>]+charset\s*=\s*["']?([^"'\s/>]+)/i);
  return meta ? meta[1].trim().toLowerCase() : '';
}

function decodeBody(buffer, contentType) {
  const bytes = new Uint8Array(buffer);
  let charset = charsetFromContentType(contentType) || charsetFromHead(bytes) || 'utf-8';
  if (charset === 'iso-8859-1' || charset === 'latin1') charset = 'windows-1252';
  try {
    return new TextDecoder(charset, { fatal: false }).decode(bytes);
  } catch (err) {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  }
}

function clampChars(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_MAX_CHARS;
  return Math.min(Math.max(Math.floor(n), MIN_MAX_CHARS), HARD_MAX_CHARS);
}

async function fetchPageText(args) {
  const url = args && args.url;
  if (typeof url !== 'string' || !/^https?:\/\/[^\s]+$/i.test(url.trim())) {
    throw new Error('The url must be an absolute http:// or https:// address');
  }
  const maxChars = clampChars(args.max_chars);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response;
  try {
    response = await host().fetch(url.trim(), {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
        'user-agent': 'antigem-webpage-reader/0.3'
      }
    });
  } catch (err) {
    if (err && err.name === 'AbortError') throw new Error('The page did not answer within ' + TIMEOUT_MS + ' ms');
    throw new Error('Could not reach ' + url.trim() + ': ' + String((err && err.message) || err));
  } finally {
    clearTimeout(timer);
  }

  const contentType = (response.headers && response.headers.get && response.headers.get('content-type')) || '';

  if (!response.ok) {
    throw new Error('The page returned HTTP ' + response.status + '. There is no article text to read at ' + (response.url || url.trim()));
  }
  if (BINARY_TYPES.test(contentType)) {
    throw new Error('That address returned ' + contentType.split(';')[0] + ', which is not text. This tool only reads pages');
  }

  const buffer = await response.arrayBuffer();
  const raw = decodeBody(buffer, contentType);
  const looksLikeHtml = /html|xml/i.test(contentType) || /^\s*</.test(raw.slice(0, 200));
  const fullText = looksLikeHtml ? htmlToText(raw) : raw.trim();
  const truncated = fullText.length > maxChars;

  return {
    url: response.url || url.trim(),
    status: response.status,
    ok: true,
    content_type: contentType,
    charset_used: charsetFromContentType(contentType) || charsetFromHead(new Uint8Array(buffer)) || 'utf-8',
    title: looksLikeHtml ? titleOf(raw) : '',
    chars: fullText.length,
    truncated: truncated,
    warning: fullText.length < SHORT_PAGE_CHARS
      ? 'This page returned almost no text. It probably builds its content in the browser, so open it in a browser instead'
      : undefined,
    text: truncated ? fullText.slice(0, maxChars) : fullText
  };
}

const HANDLERS = { fetch_page_text: fetchPageText };

const TOOLS = [
  {
    "name": "fetch_page_text",
    "description": "Fetch an http(s) URL and return its readable text: page title, HTTP status, character count and the text itself, truncated to max_chars (default 20000, maximum 60000). Use it to read an article, a release note or a documentation page as plain text. It does not execute JavaScript on the page, so a page that builds its content in the browser may come back nearly empty.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "url": {
          "type": "string",
          "description": "Absolute http:// or https:// address to fetch."
        },
        "max_chars": {
          "type": "integer",
          "description": "Maximum characters of text to return. Default 20000, maximum 60000."
        }
      },
      "required": [
        "url"
      ],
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


configure({ fetch: (url, options) => globalThis.fetch(url, options) });

const SERVICE = { name: 'webpage-reader', version: '0.3.0', tools: TOOLS, call: callTool };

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

