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
