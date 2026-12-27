// AntiGem plugin worker: fetch a web page and return its readable text.
// Contract: the app delivers {type:"mcp_tool_call", tool, args} through
// runtime.onMessage; we reply with an MCP content result (or {isError:true}).

const DEFAULT_MAX_CHARS = 20000;
const HARD_MAX_CHARS = 60000;
const TIMEOUT_MS = 30000;

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  ndash: '\u2013', mdash: '\u2014', hellip: '\u2026', rsquo: '\u2019',
  lsquo: '\u2018', ldquo: '\u201c', rdquo: '\u201d', middot: '\u00b7'
};

function decodeEntities(input) {
  return input.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, body) => {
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

async function fetchPageText(args) {
  const url = args && args.url;
  if (typeof url !== 'string' || !/^https?:\/\/[^\s]+$/i.test(url.trim())) {
    throw new Error('url must be an absolute http:// or https:// address');
  }

  let maxChars = Number(args.max_chars);
  if (!Number.isFinite(maxChars) || maxChars <= 0) maxChars = DEFAULT_MAX_CHARS;
  maxChars = Math.min(Math.floor(maxChars), HARD_MAX_CHARS);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response;
  try {
    response = await fetch(url.trim(), {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
        'user-agent': 'AntiGem-plugin-webpage-reader/0.1'
      }
    });
  } catch (err) {
    if (err && err.name === 'AbortError') throw new Error('request timed out after ' + TIMEOUT_MS + ' ms');
    throw new Error('request failed: ' + String((err && err.message) || err));
  } finally {
    clearTimeout(timer);
  }

  const contentType = (response.headers && response.headers.get && response.headers.get('content-type')) || '';
  const raw = await response.text();
  const looksLikeHtml = /html|xml/i.test(contentType) || /^\s*</.test(raw.slice(0, 200));
  const fullText = looksLikeHtml ? htmlToText(raw) : raw.trim();
  const truncated = fullText.length > maxChars;

  return {
    url: response.url || url.trim(),
    status: response.status,
    ok: Boolean(response.ok),
    content_type: contentType,
    title: looksLikeHtml ? titleOf(raw) : '',
    chars: fullText.length,
    truncated: truncated,
    text: truncated ? fullText.slice(0, maxChars) : fullText
  };
}

function textResult(payload) {
  return { content: [{ type: 'text', text: JSON.stringify(payload) }] };
}

function errorResult(message) {
  return { isError: true, content: [{ type: 'text', text: message }] };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.type !== 'mcp_tool_call') return false;

  if (message.tool !== 'fetch_page_text') {
    sendResponse(errorResult('unknown tool: ' + String(message.tool)));
    return false;
  }

  fetchPageText(message.args || {})
    .then((result) => sendResponse(textResult(result)))
    .catch((err) => sendResponse(errorResult(String((err && err.message) || err))));

  return true; // keep the channel open for the async reply
});
