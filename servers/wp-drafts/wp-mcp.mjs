#!/usr/bin/env node
// wp-drafts MCP server. Generated from packages/wp-core/index.js by build.mjs.
// Single file, no dependencies, no npm install. Run it with: node wp-mcp.mjs
// State lives in one directory, by default ~/.wp-drafts, and can be changed with --state DIR.
// WordPress Drafts MCP server. build.mjs concatenates the core and the shared
// host pieces into this file and writes the single file people run. No npm.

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


// WordPress Drafts core: a plain-text draft in, a WordPress draft out.
// There is no publish path in this file: the only status it ever sends is
// "draft", and every created post is read back.
//
// The host supplies three things:
//   host.storage.get(keys) / host.storage.set(object) / host.storage.remove(key)
//   host.files.stat(path) / host.files.read(path)
//   host.fetch(url, options)

let HOST = null;

function configure(host) {
  const supplied = host || {};
  if (!supplied.storage) throw new Error('WordPress Drafts needs a host with storage');
  HOST = {
    storage: supplied.storage,
    files: supplied.files || { stat: async () => { throw new Error('This host has no files'); }, read: async () => { throw new Error('This host has no files'); } },
    fetch: supplied.fetch || ((url, options) => globalThis.fetch(url, options))
  };
  return HOST;
}

function host() {
  if (!HOST) throw new Error('WordPress Drafts was used before a host was configured');
  return HOST;
}

const CONFIG_KEY = 'wp_config';
const DEFAULT_LIST_LIMIT = 10;
const MAX_LIST_LIMIT = 50;
const MAX_DRAFT_BYTES = 256 * 1024;
const RULE = /^-{20,}$/;

// ---------- small utilities ----------

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(Math.floor(n), min), max);
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function slugify(text) {
  const slug = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return slug || 'draft';
}

function oneLine(text, cap) {
  const flat = String(text || '').replace(/\s+/g, ' ').trim();
  return flat.length > cap ? flat.slice(0, cap) + '\u2026' : flat;
}

function adminLink(siteUrl, id) {
  return String(siteUrl).replace(/\/+$/, '') + '/wp-admin/post.php?post=' + id + '&action=edit';
}

// One writer at a time: two creates must not race past the duplicate check.
let chain = Promise.resolve();
function serial(task) {
  const next = chain.then(task, task);
  chain = next.catch(() => {});
  return next;
}

// ---------- credentials ----------

async function readConfig() {
  const stored = await host().storage.get(CONFIG_KEY);
  const config = stored[CONFIG_KEY];
  if (!config || typeof config !== 'object') return null;
  if (!config.site_url || !config.username) return null;
  if (!config.app_password && !config.app_password_file) return null;
  return config;
}

// A password kept in a file is read on every request, so it never sits in the
// state file and can be rotated without running setup again.
async function requireConfig() {
  const config = await readConfig();
  if (!config) {
    throw new Error('No WordPress credentials are stored yet. Run wp_setup with site_url, username and app_password or app_password_file. Nothing was sent anywhere.');
  }
  if (config.app_password) return config;
  let secret = '';
  try {
    secret = String(await host().files.read(config.app_password_file)).trim();
  } catch (err) {
    throw new Error('The application password file at ' + config.app_password_file + ' could not be read. Put it back, or run wp_setup again. Nothing was sent anywhere');
  }
  if (!secret) throw new Error('The application password file at ' + config.app_password_file + ' is empty. Run wp_setup again. Nothing was sent anywhere');
  return Object.assign({}, config, { app_password: secret });
}

function base64(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function authHeader(config) {
  return 'Basic ' + base64(config.username + ':' + config.app_password);
}

function apiBase(siteUrl) {
  return String(siteUrl).replace(/\/+$/, '') + '/wp-json/wp/v2';
}

// ---------- HTTP ----------

class WpError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

async function wpRequest(config, path, options) {
  const settings = options || {};
  let response;
  try {
    response = await httpFetch(apiBase(config.site_url) + path, {
      method: settings.method || 'GET',
      redirect: 'follow',
      headers: Object.assign({
        authorization: authHeader(config),
        accept: 'application/json',
        'user-agent': 'antigem-wp-drafts/0.3'
      }, settings.body ? { 'content-type': 'application/json' } : {}),
      body: settings.body ? JSON.stringify(settings.body) : undefined
    });
  } catch (err) {
    throw new WpError(String((err && err.message) || err), 0);
  }

  const raw = await response.text();
  let json = null;
  try {
    json = raw ? JSON.parse(raw) : null;
  } catch (err) {
    json = null;
  }

  if (!response.ok) {
    if (response.status === 401) {
      throw new WpError('The site rejected the credentials (401). Check the username and the application password; some hosts switch application passwords off.', 401);
    }
    if (response.status === 403) {
      throw new WpError('This account is not allowed to do that (403): ' + oneLine((json && json.message) || raw, 200), 403);
    }
    if (response.status === 404) {
      throw new WpError('No REST endpoint at ' + apiBase(config.site_url) + path + ' (404). Check the site URL and that the REST API is switched on.', 404);
    }
    throw new WpError('WordPress returned HTTP ' + response.status + ': ' + oneLine((json && json.message) || raw, 200), response.status);
  }
  return json;
}

// ---------- draft file ----------

function parseDraftFile(text, path) {
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  const header = {};
  let index = 0;
  let sawRule = false;

  for (; index < lines.length; index += 1) {
    const line = lines[index];
    if (RULE.test(line.trim())) {
      sawRule = true;
      index += 1;
      break;
    }
    const match = line.match(/^([A-Za-z][A-Za-z ]{0,30}):\s*(.*)$/);
    if (match) header[match[1].trim().toLowerCase()] = match[2].trim();
  }

  const body = lines.slice(index).join('\n').trim();
  if (!header.headline && !header.title && !sawRule) {
    throw new Error('This does not look like a News Studio draft: there is no "Headline:" line and no header rule in ' + path);
  }
  if (!body) throw new Error('The draft file has no body below the header rule: ' + path);
  return { header: header, body: body, hadRule: sawRule };
}

function bodyToHtml(body) {
  const blocks = String(body).replace(/\r\n/g, '\n').split(/\n{2,}/);
  const html = [];
  for (const block of blocks) {
    const lines = block.split('\n').map((line) => line.trim()).filter(Boolean);
    if (!lines.length) continue;

    const heading = lines[0].match(/^#{1,6}\s+(.*)$/);
    if (heading && lines.length === 1) {
      html.push('<h2>' + escapeHtml(heading[1].trim()) + '</h2>');
      continue;
    }
    if (lines.every((line) => /^[-*]\s+/.test(line))) {
      const items = lines.map((line) => '<li>' + escapeHtml(line.replace(/^[-*]\s+/, '')) + '</li>');
      html.push('<ul>\n' + items.join('\n') + '\n</ul>');
      continue;
    }
    html.push('<p>' + lines.map((line) => escapeHtml(line)).join('<br />') + '</p>');
  }
  return html.join('\n\n');
}

// ---------- tags ----------

async function resolveTag(config, name) {
  const slug = slugify(name);
  try {
    const found = await wpRequest(config, '/tags?slug=' + encodeURIComponent(slug) + '&per_page=1');
    if (Array.isArray(found) && found.length) return { id: found[0].id, name: name, created: false };
  } catch (err) {
    return { id: null, name: name, error: String((err && err.message) || err) };
  }
  try {
    const created = await wpRequest(config, '/tags', { method: 'POST', body: { name: name, slug: slug } });
    if (created && created.id) return { id: created.id, name: name, created: true };
    return { id: null, name: name, error: 'the site returned no tag id' };
  } catch (err) {
    return { id: null, name: name, error: String((err && err.message) || err) };
  }
}

// ---------- tools ----------

async function wpSetup(args) {
  const siteUrl = typeof args.site_url === 'string' ? args.site_url.trim().replace(/\/+$/, '') : '';
  const username = typeof args.username === 'string' ? args.username.trim() : '';
  if (!/^https?:\/\/[^\s]+$/i.test(siteUrl)) throw new Error('site_url must be an absolute http:// or https:// address');
  if (!username) throw new Error('A username is required');

  let password = typeof args.app_password === 'string' ? args.app_password.trim() : '';
  let source = 'argument';
  const filePath = typeof args.app_password_file === 'string' ? args.app_password_file.trim() : '';
  if (!password && filePath) {
    try {
      password = String(await host().files.read(filePath)).trim();
    } catch (err) {
      throw new Error('Could not read the password file at ' + filePath + '. Check the path, then run wp_setup again');
    }
    source = 'file:' + filePath;
  }
  if (!password) throw new Error('Give app_password or app_password_file. Nothing was stored');

  const config = { site_url: siteUrl, username: username, saved_at: Date.now(), password_source: source };
  if (source === 'argument') config.app_password = password;
  else config.app_password_file = filePath;
  await host().storage.set({ [CONFIG_KEY]: config });

  return {
    configured: true,
    site_url: siteUrl,
    username: username,
    password_source: source,
    warning: source === 'argument'
      ? 'That password was passed in the open and is now stored in this server\'s state file, which only its owner can read. If that matters, revoke it in WordPress, create a new one, and run wp_setup again with app_password_file.'
      : undefined,
    note: source === 'argument'
      ? 'This server can only create drafts; it has no publish path.'
      : 'Only the path to the password file is stored, never the password itself. This server can only create drafts; it has no publish path.'
  };
}

async function wpStatus() {
  const stored = await readConfig();
  if (!stored) {
    return { configured: false, note: 'Run wp_setup with site_url, username and app_password or app_password_file first.' };
  }
  try {
    // The password may live in a file, and readConfig does not load it. Going
    // through requireConfig is what puts it in the Authorization header; without
    // this the site answers 401 and the status call blames the user's password.
    const config = await requireConfig();
    const me = await wpRequest(config, '/users/me?context=edit');
    return {
      configured: true,
      site_url: config.site_url,
      username: config.username,
      password_source: config.password_source,
      reachable: true,
      user_id: me && me.id,
      display_name: me && me.name,
      can_create_posts: Boolean(me && me.capabilities && me.capabilities.edit_posts),
      can_publish: Boolean(me && me.capabilities && me.capabilities.publish_posts),
      note: 'This server only ever creates drafts, whatever the account is allowed to do.'
    };
  } catch (err) {
    return { configured: true, site_url: stored.site_url, username: stored.username, password_source: stored.password_source, reachable: false, error: String((err && err.message) || err) };
  }
}

async function wpCreateDraft(args) {
  const draftPath = typeof args.draft_path === 'string' ? args.draft_path.trim() : '';
  if (!draftPath) throw new Error('A draft_path is required');
  const categories = Array.isArray(args.categories) ? args.categories.filter((id) => Number.isInteger(id)) : [];

  const config = await requireConfig();

  let info;
  try {
    info = await host().files.stat(draftPath);
  } catch (err) {
    throw new Error('No file at ' + draftPath + '. Check the path with the Phone Files server if unsure');
  }
  if (info.isFile === false) throw new Error('That path is a directory, not a draft file: ' + draftPath);
  if (info.size > MAX_DRAFT_BYTES) throw new Error('That draft file is ' + info.size + ' bytes, over the ' + MAX_DRAFT_BYTES + ' byte limit. Split it or shorten it');

  const text = await host().files.read(draftPath);
  const parsed = parseDraftFile(text, draftPath);

  const headline = parsed.header.headline || parsed.header.title || '';
  if (!headline) throw new Error('The draft header has no "Headline:" line, and News Studio always writes one');
  const slug = slugify(headline);

  return serial(async () => {
    const existing = await wpRequest(config, '/posts?slug=' + encodeURIComponent(slug) + '&status=any&per_page=5');
    if (Array.isArray(existing) && existing.length) {
      const first = existing[0];
      return {
        created: false,
        reason: 'A post with this slug already exists, so nothing was created. Open it rather than making a second one',
        existing: { id: first.id, status: first.status, slug: first.slug, link: first.link, edit_link: adminLink(config.site_url, first.id), title: first.title && (first.title.raw || first.title.rendered) }
      };
    }

    const tagNames = String(parsed.header.tags || '')
      .split(',')
      .map((tag) => tag.trim())
      .filter((tag) => tag && tag.toLowerCase() !== 'none yet');

    const tagReport = [];
    const tagIds = [];
    for (const name of tagNames.slice(0, 20)) {
      const resolved = await resolveTag(config, name);
      tagReport.push(resolved);
      if (resolved.id) tagIds.push(resolved.id);
    }
    const tagsFailed = tagReport.filter((tag) => !tag.id);

    const payload = {
      title: headline,
      content: bodyToHtml(parsed.body),
      status: 'draft',
      slug: slug
    };
    if (tagIds.length) payload.tags = tagIds;
    if (categories.length) payload.categories = categories;

    let created;
    try {
      created = await wpRequest(config, '/posts', { method: 'POST', body: payload });
    } catch (err) {
      const status = err && err.status;
      if (status === 0) {
        // The request may have reached the site. Never invite a second post.
        return {
          created: 'unknown',
          slug: slug,
          title: headline,
          check: 'The create request did not come back, so the site may or may not have made the draft. Run wp_list_drafts and look for this slug before doing anything else. Nothing was retried automatically.',
          list_link: String(config.site_url).replace(/\/+$/, '') + '/wp-admin/edit.php?post_status=draft&post_type=post',
          error: String((err && err.message) || err)
        };
      }
      throw err;
    }

    if (!created || !created.id) {
      throw new Error('The site accepted the request but returned no post id, so the draft cannot be confirmed. Check the site\'s draft list before trying again');
    }

    const editLink = adminLink(config.site_url, created.id);
    let check = null;
    let verifyError = '';
    try {
      check = await wpRequest(config, '/posts/' + created.id + '?context=edit');
    } catch (err) {
      verifyError = String((err && err.message) || err);
    }

    const status = check && check.status;

    if (verifyError) {
      return {
        created: true,
        verified: false,
        id: created.id,
        slug: slug,
        title: headline,
        edit_link: editLink,
        tags: tagReport,
        tags_failed: tagsFailed,
        warning: 'The draft was created (id ' + created.id + ') but reading it back failed, so I could not confirm it is still a draft. Do not create it again: open the edit link and check it there. Read-back error: ' + verifyError
      };
    }

    if (status !== 'draft') {
      throw new Error('A post was created but its status reads "' + status + '", not draft. Open ' + editLink + ' and check it yourself. This server never sends any status other than draft');
    }

    return {
      created: true,
      verified: true,
      id: created.id,
      status: status,
      title: headline,
      slug: slug,
      link: (check && check.link) || created.link,
      edit_link: editLink,
      tags: tagReport,
      tags_failed: tagsFailed,
      words: parsed.header.words ? Number(parsed.header.words) : undefined,
      image_caption_in_header: parsed.header.image || undefined,
      notes_in_header: parsed.header.notes || undefined,
      note: 'It is a draft and it was read back as a draft. Publishing is yours to do in WordPress; this server has no publish path.'
    };
  });
}

async function wpListDrafts(args) {
  const limit = clampInt(args.limit, 1, MAX_LIST_LIMIT, DEFAULT_LIST_LIMIT);
  const config = await requireConfig();
  const posts = await wpRequest(config, '/posts?status=draft&per_page=' + limit + '&orderby=modified&order=desc&context=edit');
  const rows = (Array.isArray(posts) ? posts : []).map((post) => ({
    id: post.id,
    title: post.title && (post.title.raw || post.title.rendered),
    slug: post.slug,
    status: post.status,
    modified: post.modified,
    link: post.link,
    edit_link: adminLink(config.site_url, post.id)
  }));
  return { count: rows.length, drafts: rows };
}

async function wpForget() {
  await host().storage.remove(CONFIG_KEY);
  return { forgotten: true, note: 'The stored site URL, username and application password are gone from the phone.' };
}

const HANDLERS = { wp_setup: wpSetup, wp_status: wpStatus, wp_create_draft: wpCreateDraft, wp_list_drafts: wpListDrafts, wp_forget: wpForget };

const TOOLS = [
  {
    "name": "wp_setup",
    "description": "Store the site URL, username and application password the studio uses. The password can be given directly or read from a file on the phone with app_password_file, which keeps it out of the conversation. Nothing is baked into the package; without this the other tools stop and say so.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "site_url": {
          "type": "string",
          "description": "Site root, for example https://example.com."
        },
        "username": {
          "type": "string",
          "description": "WordPress username for the REST API."
        },
        "app_password": {
          "type": "string",
          "description": "Application password. It will appear in this conversation; prefer app_password_file."
        },
        "app_password_file": {
          "type": "string",
          "description": "Path to a file on the phone holding the application password, read with read access to ~/ or /sdcard."
        }
      },
      "required": [
        "site_url",
        "username"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "wp_status",
    "description": "Check the stored settings and whether the site answers: configured or not, reachable or not, and which WordPress user the credentials belong to. Run this before any draft work.",
    "inputSchema": {
      "type": "object",
      "properties": {},
      "additionalProperties": false
    }
  },
  {
    "name": "wp_create_draft",
    "description": "Read a .txt draft written by News Studio and create it in WordPress as a draft: headline becomes the title, the body becomes HTML with h2 sections and lists, tags are resolved or created. Refuses if a draft with the same slug already exists, and refuses any status other than draft. Never publishes.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "draft_path": {
          "type": "string",
          "description": "Path of the .txt draft, for example ~/news-drafts/2026-12-27-headline.txt."
        },
        "categories": {
          "type": "array",
          "items": {
            "type": "integer"
          },
          "description": "Optional category ids to attach."
        }
      },
      "required": [
        "draft_path"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "wp_list_drafts",
    "description": "List the drafts already on the site, newest first, so a run can see what is waiting and what it has already created.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "limit": {
          "type": "integer",
          "description": "How many drafts, 1 to 50. Default 10."
        }
      },
      "additionalProperties": false
    }
  },
  {
    "name": "wp_forget",
    "description": "Remove the stored site URL, username and application password from the phone.",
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


const STATE = resolveStateDir('wp-drafts');
const store = createStore(nodePath.join(STATE, 'state.json'));

configure({
  storage: store,
  files: createFiles(),
  fetch: (url, options) => globalThis.fetch(url, options)
});

const SERVICE = { name: 'wp-drafts', version: '0.3.1', tools: TOOLS, call: callTool };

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

