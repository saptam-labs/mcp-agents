#!/usr/bin/env node
// json-tools MCP server. Generated from packages/json-core/index.js by build.mjs.
// Single file, no dependencies, no npm install. Run it with: node json-mcp.mjs
// State lives in one directory, by default ~/.json-tools, and can be changed with --state DIR.
// JSON Tools MCP server. build.mjs concatenates the core into this file and
// writes the single file people run. Nothing here needs npm, and nothing here
// needs a host: no files, no network, no storage.

import readline from 'node:readline';

// JSON Tools core: query, shape and validate, with no host at all.
//
// This one needs nothing from a platform: no files, no network, no storage.
// It is pure functions over a string, which is why it is the cheapest server
// here to run anywhere.

const MAX_RESULT_CHARS = 20000;
const MAX_DEPTH = 6;
const MAX_JSON_CHARS = 5000000;

function parseDocument(text) {
  if (typeof text !== 'string') throw new Error('text must be a JSON string');
  if (text.length > MAX_JSON_CHARS) throw new Error('That document is ' + text.length + ' characters, over the ' + MAX_JSON_CHARS + ' character limit');
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error('That is not valid JSON: ' + String((err && err.message) || err));
  }
}

function parsePath(path) {
  if (typeof path !== 'string') throw new Error('path must be a string');
  const trimmed = path.trim();
  if (!trimmed) return [];
  const segments = [];
  let buffer = '';
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed.charAt(i);
    if (ch === '.') {
      if (buffer) { segments.push(buffer); buffer = ''; }
      continue;
    }
    if (ch === '[') {
      if (buffer) { segments.push(buffer); buffer = ''; }
      const close = trimmed.indexOf(']', i);
      if (close === -1) throw new Error('The path has an unclosed [ in it');
      const inner = trimmed.slice(i + 1, close).trim();
      if (inner === '') throw new Error('The path has an empty [] in it');
      segments.push(/^\d+$/.test(inner) ? Number(inner) : inner.replace(/^['"]|['"]$/g, ''));
      i = close;
      continue;
    }
    buffer += ch;
  }
  if (buffer) segments.push(buffer);
  return segments;
}

function valueAt(document, path) {
  const segments = parsePath(path);
  let current = document;
  const walked = [];
  for (const segment of segments) {
    walked.push(segment);
    if (current === null || typeof current !== 'object') {
      throw new Error('The path stopped at "' + walked.join('.') + '": that value is ' + (current === null ? 'null' : typeof current));
    }
    if (Array.isArray(current) && typeof segment !== 'number') {
      throw new Error('"' + segment + '" is not an array index at ' + walked.join('.'));
    }
    if (Array.isArray(current) && typeof segment === 'number' && (segment < 0 || segment >= current.length)) {
      throw new Error('The array at ' + (walked.slice(0, -1).join('.') || '(root)') + ' has ' + current.length + ' items, so index ' + segment + ' is out of range');
    }
    if (!Object.prototype.hasOwnProperty.call(current, segment)) {
      throw new Error('There is no key "' + segment + '" at ' + (walked.slice(0, -1).join('.') || '(root)'));
    }
    current = current[segment];
  }
  return current;
}

function jsonQuery(args) {
  const document = parseDocument(args.text);
  const value = valueAt(document, args.path || '');
  let serialised = JSON.stringify(value);
  if (serialised === undefined) serialised = 'null';
  const truncated = serialised.length > MAX_RESULT_CHARS;
  return {
    path: args.path || '',
    type: Array.isArray(value) ? 'array' : (value === null ? 'null' : typeof value),
    chars: serialised.length,
    truncated: truncated,
    value: truncated ? serialised.slice(0, MAX_RESULT_CHARS) : value
  };
}

function shapeOf(value, depth, level) {
  if (value === null) return 'null';
  if (Array.isArray(value)) {
    if (level >= depth) return 'array(' + value.length + ')';
    return {
      type: 'array',
      length: value.length,
      sample: value.length ? shapeOf(value[0], depth, level + 1) : 'empty'
    };
  }
  if (typeof value === 'object') {
    if (level >= depth) return 'object(' + Object.keys(value).length + ' keys)';
    const out = {};
    for (const key of Object.keys(value).slice(0, 50)) out[key] = shapeOf(value[key], depth, level + 1);
    const keyCount = Object.keys(value).length;
    if (keyCount > 50) out['\u2026'] = (keyCount - 50) + ' more keys not shown';
    return { type: 'object', keys: out };
  }
  return typeof value;
}

function jsonShape(args) {
  const document = parseDocument(args.text);
  const depth = Math.min(Math.max(Math.floor(Number(args.depth) || 3), 1), MAX_DEPTH);
  return { depth: depth, shape: shapeOf(document, depth, 0) };
}


// A small structural scanner, used only when the engine's own error carries no
// position. It returns the offset where the document stops being valid JSON.
function firstErrorOffset(text) {
  const n = text.length;
  let i = 0;
  const ws = () => { while (i < n && (text[i] === ' ' || text[i] === '\t' || text[i] === '\n' || text[i] === '\r')) i += 1; };
  function string() {
    i += 1;
    while (i < n) {
      const c = text[i];
      if (c === '\\') { i += 2; continue; }
      if (c === '"') { i += 1; return; }
      i += 1;
    }
    throw n;
  }
  function number() {
    const start = i;
    if (text[i] === '-') i += 1;
    while (i < n && text[i] >= '0' && text[i] <= '9') i += 1;
    if (text[i] === '.') { i += 1; while (i < n && text[i] >= '0' && text[i] <= '9') i += 1; }
    if (text[i] === 'e' || text[i] === 'E') { i += 1; if (text[i] === '+' || text[i] === '-') i += 1; while (i < n && text[i] >= '0' && text[i] <= '9') i += 1; }
    if (i === start || (i === start + 1 && text[start] === '-')) throw start;
  }
  function object() {
    i += 1; ws();
    if (text[i] === '}') { i += 1; return; }
    for (;;) {
      ws();
      if (text[i] !== '"') throw i;
      string(); ws();
      if (text[i] !== ':') throw i;
      i += 1; value(); ws();
      if (text[i] === ',') { i += 1; continue; }
      if (text[i] === '}') { i += 1; return; }
      throw i;
    }
  }
  function array() {
    i += 1; ws();
    if (text[i] === ']') { i += 1; return; }
    for (;;) {
      value(); ws();
      if (text[i] === ',') { i += 1; continue; }
      if (text[i] === ']') { i += 1; return; }
      throw i;
    }
  }
  function value() {
    ws();
    if (i >= n) throw i;
    const c = text[i];
    if (c === '{') return object();
    if (c === '[') return array();
    if (c === '"') return string();
    if (c === '-' || (c >= '0' && c <= '9')) return number();
    if (text.startsWith('true', i)) { i += 4; return; }
    if (text.startsWith('false', i)) { i += 5; return; }
    if (text.startsWith('null', i)) { i += 4; return; }
    throw i;
  }
  try {
    value(); ws();
    return i < n ? i : null;
  } catch (err) {
    return typeof err === 'number' ? err : null;
  }
}

function jsonValidate(args) {
  const text = args.text;
  if (typeof text !== 'string') return { valid: false, error: 'text must be a string' };
  try {
    const value = JSON.parse(text);
    return {
      valid: true,
      type: Array.isArray(value) ? 'array' : (value === null ? 'null' : typeof value),
      chars: text.length
    };
  } catch (err) {
    const message = String((err && err.message) || err);
    const reported = message.match(/position (\d+)/i);
    const computed = reported ? Number(reported[1]) : firstErrorOffset(text);
    return { valid: false, error: message, position: computed === null || computed === undefined ? undefined : computed };
  }
}

const HANDLERS = { json_query: jsonQuery, json_shape: jsonShape, json_validate: jsonValidate };

const TOOLS = [
  {
    "name": "json_query",
    "description": "Return one value from a JSON document by path, for example items[0].name or config.retries. Accepts dot and bracket paths. The result is capped at 20000 characters with a truncation flag.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "text": {
          "type": "string",
          "description": "The JSON document as a string."
        },
        "path": {
          "type": "string",
          "description": "Path to the value: keys separated by dots, arrays with [index]. Empty string returns the whole document."
        }
      },
      "required": [
        "text",
        "path"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "json_shape",
    "description": "Describe the structure of a JSON document instead of its content: keys and their types, array lengths, and one sample element per array. Use it to understand a large payload cheaply.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "text": {
          "type": "string",
          "description": "The JSON document as a string."
        },
        "depth": {
          "type": "integer",
          "description": "How deep to describe, 1 to 6. Default 3."
        }
      },
      "required": [
        "text"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "json_validate",
    "description": "Check that a string is valid JSON and report the parse error and its position when it is not.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "text": {
          "type": "string",
          "description": "The text to check."
        }
      },
      "required": [
        "text"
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
  module.exports = { callTool: callTool, TOOLS: TOOLS, HANDLERS: HANDLERS };
}


const SERVICE = { name: 'json-tools', version: '0.3.0', tools: TOOLS, call: callTool };

// Shared stdio transport. build.mjs injects this into every server bundle, so
// the protocol handling exists once. The bundle provides:
//   SERVICE = { name, version, tools, call }
// where tools is the MCP tool array and call(name, args) runs one tool.

function sendMessage(message) {
  process.stdout.write(JSON.stringify(message) + '\n');
}

function sendResult(id, payload) {
  sendMessage({ jsonrpc: '2.0', id: id, result: payload });
}

function sendError(id, code, message) {
  sendMessage({ jsonrpc: '2.0', id: id, error: { code: code, message: message } });
}

function textResult(payload) {
  return { content: [{ type: 'text', text: JSON.stringify(payload) }] };
}

async function handleRequest(request) {
  const method = request.method;
  const params = request.params || {};
  const id = request.id;

  if (method === 'initialize') {
    return sendResult(id, {
      protocolVersion: (params && params.protocolVersion) || '2024-11-05',
      capabilities: { tools: {} },
      serverInfo: { name: SERVICE.name, version: SERVICE.version }
    });
  }
  if (method === 'ping') return sendResult(id, {});
  if (method === 'tools/list') return sendResult(id, { tools: SERVICE.tools });
  if (method === 'tools/call') {
    try {
      const payload = await SERVICE.call(params.name, params.arguments || {});
      return sendResult(id, textResult(payload));
    } catch (err) {
      return sendResult(id, { isError: true, content: [{ type: 'text', text: String((err && err.message) || err) }] });
    }
  }
  if (method === 'resources/list') return sendResult(id, { resources: [] });
  if (method === 'prompts/list') return sendResult(id, { prompts: [] });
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
      sendError(null, -32700, 'That line was not JSON');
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
