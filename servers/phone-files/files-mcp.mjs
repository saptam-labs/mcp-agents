#!/usr/bin/env node
// phone-files MCP server. Generated from packages/files-core/index.js by build.mjs.
// Single file, no dependencies, no npm install. Run it with: node files-mcp.mjs
// State lives in one directory, by default ~/.phone-files, and can be changed with --state DIR.
// Phone Files MCP server. build.mjs concatenates the core and the shared host
// pieces into this file and writes the single file people run. No npm.
//
// Command line:
//   node files-mcp.mjs [--root DIR ...] [--state DIR]
// Every path it touches must sit inside one of the roots; the default root is
// your home directory.

import fs from 'node:fs';
import nodePath from 'node:path';
import os from 'node:os';
import readline from 'node:readline';

// Phone Files core: list, read, write and inspect files, with two rules that
// matter more than the features:
// - a write never replaces an existing file unless it is told to;
// - every write records its intent first and its completion after, so a read
//   can tell a finished file from one whose write was interrupted.
//
// The host supplies the filesystem and a place to keep the write records:
//   host.files.list(path, {recursive, limit})
//   host.files.stat(path) / host.files.read(path, encoding)
//   host.files.write({path, data, encoding, append})
//   host.storage.get(keys) / host.storage.set(object)
// The host also owns the path policy: it resolves a path and refuses anything
// outside the roots it was given.

let HOST = null;

function configure(host) {
  const supplied = host || {};
  if (!supplied.files || !supplied.storage) throw new Error('Phone Files needs a host with files and storage');
  HOST = { files: supplied.files, storage: supplied.storage };
  return HOST;
}

function host() {
  if (!HOST) throw new Error('Phone Files was used before a host was configured');
  return HOST;
}

const MAX_READ_BYTES = 512 * 1024;
const MAX_READ_BASE64_BYTES = 128 * 1024;
const DEFAULT_LIST_LIMIT = 200;
const HARD_LIST_LIMIT = 2000;
const RECORD_KEY = 'writes';

// ---------- utilities ----------

function needPath(args, field) {
  const value = args && args[field];
  if (typeof value !== 'string' || !value.trim()) throw new Error('A ' + field + ' is required');
  const trimmed = value.trim();
  if (trimmed.split('/').indexOf('..') !== -1) {
    throw new Error('That path contains "..", which this server will not follow: ' + trimmed);
  }
  return trimmed;
}

function clampLimit(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_LIST_LIMIT;
  return Math.min(Math.floor(n), HARD_LIST_LIMIT);
}

function cheapHash(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

// One writer at a time: intent records and writes must not interleave.
let chain = Promise.resolve();
function serial(task) {
  const next = chain.then(task, task);
  chain = next.catch(() => {});
  return next;
}

// ---------- write records ----------

async function readRecords() {
  const stored = await host().storage.get(RECORD_KEY);
  const records = stored[RECORD_KEY];
  return records && typeof records === 'object' ? records : {};
}

async function putRecord(path, record) {
  const records = await readRecords();
  records[path] = record;
  const keys = Object.keys(records);
  if (keys.length > 500) {
    // Keep the newest 500 records.
    const sorted = keys.map((key) => records[key]).filter(Boolean).sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 500);
    const trimmed = {};
    for (const row of sorted) trimmed[row.path] = row;
    await host().storage.set({ [RECORD_KEY]: trimmed });
    return;
  }
  await host().storage.set({ [RECORD_KEY]: records });
}

// ---------- tools ----------

async function listFiles(args) {
  const path = typeof args.path === 'string' && args.path.trim() ? args.path.trim() : '~';
  let entries;
  try {
    entries = await host().files.list(path, { recursive: Boolean(args.recursive), limit: clampLimit(args.limit) });
  } catch (err) {
    if (err && err.forbidden) throw err;
    throw new Error('Could not list ' + path + ': ' + String((err && err.message) || err));
  }
  return {
    path: path,
    count: entries.length,
    entries: entries.map((entry) => ({
      name: entry.name,
      path: entry.path,
      directory: Boolean(entry.isDirectory),
      size: entry.size,
      modified: entry.modified
    }))
  };
}

async function readFile(args) {
  const path = needPath(args, 'path');
  const encoding = args.encoding === 'base64' ? 'base64' : 'utf8';

  let info;
  try {
    info = await host().files.stat(path);
  } catch (err) {
    if (err && err.forbidden) throw err;
    throw new Error('No file at ' + path + '. Use list_files to see what is there');
  }
  if (info.isFile === false) throw new Error('That path is a directory, not a file: ' + path);
  const cap = encoding === 'base64' ? MAX_READ_BASE64_BYTES : MAX_READ_BYTES;
  if (info.size > cap) {
    throw new Error('That file is ' + info.size + ' bytes, over the ' + cap + ' byte limit for ' + encoding + ' reads. Read a smaller file');
  }

  let content;
  try {
    content = await host().files.read(path, encoding);
  } catch (err) {
    throw new Error('Could not read ' + path + ': ' + String((err && err.message) || err));
  }

  const records = await readRecords();
  const record = records[info.path] || records[path] || null;
  let integrity = 'unrecorded';
  let warning;
  if (record && (record.status === 'writing' || record.status === 'failed')) {
    integrity = 'incomplete';
    warning = record.status === 'writing'
      ? 'A write to this file by this server did not finish, so what is here may be truncated. Check the content before relying on it'
      : 'The last write to this file by this server failed partway, so what is here may be truncated. Check the content before relying on it';
  } else if (record && record.status === 'complete') {
    const actualHash = cheapHash(String(content));
    if (record.size !== info.size || record.hash !== actualHash) {
      integrity = 'mismatch';
      warning = 'This file does not match the last write this server made (expected ' + record.size + ' bytes, found ' + info.size + '). It may have been truncated or changed elsewhere';
    } else {
      integrity = 'ok';
    }
  }

  return {
    path: info.path,
    size: info.size,
    modified: info.modified,
    encoding: encoding,
    integrity: integrity,
    warning: warning,
    content: content
  };
}

async function writeFile(args) {
  const path = needPath(args, 'path');
  if (typeof args.data !== 'string') throw new Error('data must be a string');
  const encoding = args.encoding === 'base64' ? 'base64' : 'utf8';
  const append = Boolean(args.append);
  const overwrite = Boolean(args.overwrite);

  return serial(async () => {
    let existing = null;
    try {
      existing = await host().files.stat(path);
    } catch (err) {
      existing = null;
    }
    if (existing && existing.isFile === false) {
      throw new Error('That path is a directory, not a file: ' + path);
    }
    if (existing && !append && !overwrite) {
      throw new Error('A file already exists at ' + path + ' (' + existing.size + ' bytes). Pass overwrite:true to replace it, or append:true to add to it');
    }

    const before = append && existing ? existing.size : 0;
    await putRecord(path, {
      path: path,
      status: 'writing',
      size: before + args.data.length,
      at: Date.now(),
      append: append
    });

    let written;
    try {
      written = await host().files.write({ path: path, data: args.data, encoding: encoding, append: append });
    } catch (err) {
      if (err && err.forbidden) throw err;
      await putRecord(path, { path: path, status: 'failed', size: 0, at: Date.now(), error: String((err && err.message) || err) });
      throw new Error('The write to ' + path + ' failed: ' + String((err && err.message) || err) + '. Anything already in the file may be incomplete');
    }

    let after = null;
    try {
      after = await host().files.stat(written.path);
    } catch (err) {
      after = null;
    }

    if (after) {
      let verify = null;
      try {
        verify = await host().files.read(written.path, encoding);
      } catch (err) {
        verify = null;
      }
      await putRecord(written.path, {
        path: written.path,
        status: 'complete',
        size: after.size,
        hash: verify === null ? undefined : cheapHash(String(verify)),
        at: Date.now()
      });
      return {
        path: written.path,
        size: after.size,
        appended: append,
        replaced: Boolean(existing) && !append,
        verified: verify !== null
      };
    }

    await putRecord(written.path, { path: written.path, status: 'complete', size: 0, at: Date.now(), unverified: true });
    return { path: written.path, size: null, appended: append, replaced: Boolean(existing) && !append, verified: false };
  });
}

async function fileInfo(args) {
  const path = needPath(args, 'path');
  let info;
  try {
    info = await host().files.stat(path);
  } catch (err) {
    if (err && err.forbidden) throw err;
    throw new Error('No file or directory at ' + path + '. Use list_files to see what is there');
  }
  const records = await readRecords();
  const record = records[info.path] || records[path] || null;
  return {
    path: info.path,
    size: info.size,
    modified: info.modified,
    is_file: Boolean(info.isFile),
    last_write_by_this_server: record ? { status: record.status, size: record.size, at: record.at } : null
  };
}

const HANDLERS = { list_files: listFiles, read_file: readFile, write_file: writeFile, file_info: fileInfo };

const TOOLS = [
  {
    "name": "list_files",
    "description": "List a directory on the phone. Paths are inside the terminal home, ~/ or /sdcard. Returns name, full path, whether it is a directory, size in bytes and modification time, up to 2000 entries.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "path": {
          "type": "string",
          "description": "Directory to list. Defaults to ~."
        },
        "recursive": {
          "type": "boolean",
          "description": "Walk subdirectories. Default false."
        },
        "limit": {
          "type": "integer",
          "description": "Maximum entries, 1 to 2000. Default 200."
        }
      },
      "additionalProperties": false
    }
  },
  {
    "name": "read_file",
    "description": "Read a text file on the phone and return its content, size and modification time. Refuses files over 512 KB so a large file cannot flood the conversation; read a smaller file or use list_files to find one.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "path": {
          "type": "string",
          "description": "File to read, inside terminal home, ~/ or /sdcard."
        },
        "encoding": {
          "type": "string",
          "enum": [
            "utf8",
            "base64"
          ],
          "description": "utf8 (default) or base64 for binary data."
        }
      },
      "required": [
        "path"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "write_file",
    "description": "Write text to a file on the phone, creating parent folders. Overwrites by default; set append to add to the end instead. Use it to keep notes, logs or generated output on disk.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "path": {
          "type": "string",
          "description": "File to write, inside terminal home, ~/ or /sdcard."
        },
        "data": {
          "type": "string",
          "description": "Content to write."
        },
        "append": {
          "type": "boolean",
          "description": "Append instead of overwriting. Default false."
        },
        "encoding": {
          "type": "string",
          "enum": [
            "utf8",
            "base64"
          ],
          "description": "utf8 (default) or base64."
        }
      },
      "required": [
        "path",
        "data"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "file_info",
    "description": "Get the size, modification time and type of a file or directory on the phone without reading it.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "path": {
          "type": "string",
          "description": "Path to inspect."
        }
      },
      "required": [
        "path"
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


function argValues(name) {
  const args = process.argv.slice(2);
  const out = [];
  args.forEach((arg, index) => {
    if (arg === '--' + name && args[index + 1]) out.push(args[index + 1]);
    if (arg.startsWith('--' + name + '=')) out.push(arg.slice(name.length + 3));
  });
  return out;
}

const ROOTS = (argValues('root').length ? argValues('root') : [os.homedir()]).map(expandHome);

function inside(target) {
  const full = nodePath.resolve(expandHome(target));
  const allowed = ROOTS.some((root) => full === root || full.startsWith(root.endsWith(nodePath.sep) ? root : root + nodePath.sep));
  if (!allowed) {
    const refusal = new Error('That path is outside the folders this server may touch (' + ROOTS.join(', ') + '): ' + target);
    refusal.forbidden = true;
    throw refusal;
  }
  return full;
}

function walk(dir, recursive, limit, out) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    throw new Error('Could not list ' + dir + ': ' + String((err && err.message) || err));
  }
  for (const entry of entries) {
    if (out.length >= limit) return out;
    const full = nodePath.join(dir, entry.name);
    let info = null;
    try {
      info = fs.statSync(full);
    } catch (err) {
      continue;
    }
    out.push({ name: entry.name, path: full, isFile: info.isFile(), isDirectory: info.isDirectory(), size: info.size, modified: info.mtimeMs });
    if (recursive && entry.isDirectory()) walk(full, recursive, limit, out);
    if (out.length >= limit) return out;
  }
  return out;
}

const files = {
  stat: async (target) => {
    const full = inside(target);
    const info = fs.statSync(full);
    return { path: full, size: info.size, modified: info.mtimeMs, isFile: info.isFile() };
  },
  read: async (target, encoding) => fs.readFileSync(inside(target), encoding === 'base64' ? 'base64' : 'utf8'),
  write: async ({ path: target, data, encoding, append }) => {
    const full = inside(target);
    fs.mkdirSync(nodePath.dirname(full), { recursive: true });
    const payload = encoding === 'base64' ? Buffer.from(String(data), 'base64') : String(data);
    if (append) fs.appendFileSync(full, payload);
    else fs.writeFileSync(full, payload);
    return { path: full };
  },
  list: async (target, options) => {
    const opts = options || {};
    const full = inside(target);
    return walk(full, Boolean(opts.recursive), Number(opts.limit) || 200, []);
  }
};

const STATE = resolveStateDir('phone-files');
const store = createStore(nodePath.join(STATE, 'state.json'));

configure({ files: files, storage: store });

const SERVICE = { name: 'phone-files', version: '0.3.0', tools: TOOLS, call: callTool };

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

