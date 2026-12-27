// AntiGem plugin worker: file access on the phone through chrome.antigem.
// Requires the antigemFiles permission. Paths must live inside the terminal
// home, ~/ or /sdcard; the app enforces that, and this worker refuses ".."
// on top of it.
//
// Safety rules this worker enforces itself:
// - write_file does not replace an existing file unless overwrite:true;
// - every write records its intent first and its completion after, so a
//   read can tell a finished file from one whose write was interrupted.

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
    throw new Error('That path contains "..", which this plugin will not follow: ' + trimmed);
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
  const stored = await chrome.storage.local.get(RECORD_KEY);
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
    await chrome.storage.local.set({ [RECORD_KEY]: trimmed });
    return;
  }
  await chrome.storage.local.set({ [RECORD_KEY]: records });
}

// ---------- tools ----------

async function listFiles(args) {
  const path = typeof args.path === 'string' && args.path.trim() ? args.path.trim() : '~';
  let entries;
  try {
    entries = await chrome.antigem.listFiles({ path: path, recursive: Boolean(args.recursive), limit: clampLimit(args.limit) });
  } catch (err) {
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
    info = await chrome.antigem.stat({ path: path });
  } catch (err) {
    throw new Error('No file at ' + path + '. Use list_files to see what is there');
  }
  if (info.isFile === false) throw new Error('That path is a directory, not a file: ' + path);
  const cap = encoding === 'base64' ? MAX_READ_BASE64_BYTES : MAX_READ_BYTES;
  if (info.size > cap) {
    throw new Error('That file is ' + info.size + ' bytes, over the ' + cap + ' byte limit for ' + encoding + ' reads. Read a smaller file');
  }

  let content;
  try {
    content = await chrome.antigem.readFile({ path: path, encoding: encoding });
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
      ? 'A write to this file by this plugin did not finish, so what is here may be truncated. Check the content before relying on it'
      : 'The last write to this file by this plugin failed partway, so what is here may be truncated. Check the content before relying on it';
  } else if (record && record.status === 'complete') {
    const actualHash = cheapHash(String(content));
    if (record.size !== info.size || record.hash !== actualHash) {
      integrity = 'mismatch';
      warning = 'This file does not match the last write this plugin made (expected ' + record.size + ' bytes, found ' + info.size + '). It may have been truncated or changed elsewhere';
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
      existing = await chrome.antigem.stat({ path: path });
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
      written = await chrome.antigem.writeFile({ path: path, data: args.data, encoding: encoding, append: append });
    } catch (err) {
      await putRecord(path, { path: path, status: 'failed', size: 0, at: Date.now(), error: String((err && err.message) || err) });
      throw new Error('The write to ' + path + ' failed: ' + String((err && err.message) || err) + '. Anything already in the file may be incomplete');
    }

    let after = null;
    try {
      after = await chrome.antigem.stat({ path: written.path });
    } catch (err) {
      after = null;
    }

    if (after) {
      let verify = null;
      try {
        verify = await chrome.antigem.readFile({ path: written.path, encoding: encoding });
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
    info = await chrome.antigem.stat({ path: path });
  } catch (err) {
    throw new Error('No file or directory at ' + path + '. Use list_files to see what is there');
  }
  const records = await readRecords();
  const record = records[info.path] || records[path] || null;
  return {
    path: info.path,
    size: info.size,
    modified: info.modified,
    is_file: Boolean(info.isFile),
    last_write_by_this_plugin: record ? { status: record.status, size: record.size, at: record.at } : null
  };
}

const TOOLS = {
  list_files: listFiles,
  read_file: readFile,
  write_file: writeFile,
  file_info: fileInfo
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
