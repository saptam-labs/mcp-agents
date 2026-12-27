// AntiGem plugin worker: JSON query, shape and validate, with no network.
// Built for context economy: read one field or the shape of a document
// instead of pasting the whole thing into the conversation.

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
    const position = message.match(/position (\d+)/i);
    return { valid: false, error: message, position: position ? Number(position[1]) : undefined };
  }
}

const TOOLS = { json_query: jsonQuery, json_shape: jsonShape, json_validate: jsonValidate };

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
