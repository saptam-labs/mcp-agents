// AntiGem plugin worker: file access on the phone through chrome.antigem.
// Requires the antigemFiles permission. Paths must live inside the terminal
// home, ~/ or /sdcard; the app enforces that, this worker does not widen it.

const MAX_READ_BYTES = 512 * 1024;
const DEFAULT_LIST_LIMIT = 200;
const HARD_LIST_LIMIT = 2000;

function needPath(args, field) {
  const value = args && args[field];
  if (typeof value !== 'string' || !value.trim()) throw new Error(field + ' must be a non-empty path');
  return value.trim();
}

function clampLimit(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_LIST_LIMIT;
  return Math.min(Math.floor(n), HARD_LIST_LIMIT);
}

async function listFiles(args) {
  const path = typeof args.path === 'string' && args.path.trim() ? args.path.trim() : '~';
  const entries = await chrome.antigem.listFiles({
    path: path,
    recursive: Boolean(args.recursive),
    limit: clampLimit(args.limit)
  });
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
  const info = await chrome.antigem.stat({ path: path });
  if (info.isFile === false) throw new Error('not a file: ' + path);
  if (info.size > MAX_READ_BYTES) {
    throw new Error('file is ' + info.size + ' bytes, over the ' + MAX_READ_BYTES + ' byte limit; read a smaller file');
  }
  const encoding = args.encoding === 'base64' ? 'base64' : 'utf8';
  const content = await chrome.antigem.readFile({ path: path, encoding: encoding });
  return {
    path: info.path,
    size: info.size,
    modified: info.modified,
    encoding: encoding,
    content: content
  };
}

async function writeFile(args) {
  const path = needPath(args, 'path');
  if (typeof args.data !== 'string') throw new Error('data must be a string');
  const encoding = args.encoding === 'base64' ? 'base64' : 'utf8';
  const written = await chrome.antigem.writeFile({
    path: path,
    data: args.data,
    encoding: encoding,
    append: Boolean(args.append)
  });
  const info = await chrome.antigem.stat({ path: written.path });
  return {
    path: written.path,
    size: info.size,
    appended: Boolean(args.append)
  };
}

async function fileInfo(args) {
  const path = needPath(args, 'path');
  const info = await chrome.antigem.stat({ path: path });
  return {
    path: info.path,
    size: info.size,
    modified: info.modified,
    is_file: Boolean(info.isFile)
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
    sendResponse(failure('unknown tool: ' + String(message.tool)));
    return false;
  }
  Promise.resolve()
    .then(() => handler(message.args || {}))
    .then((result) => sendResponse(reply(result)))
    .catch((err) => sendResponse(failure(String((err && err.message) || err))));
  return true;
});
