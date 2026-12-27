// AntiGem plugin worker: WordPress Drafts.
// Reads a .txt draft written by News Studio and creates it in WordPress as a
// DRAFT through the REST API. There is no publish path in this file: the only
// status it ever sends is "draft", and every created post is read back.
// If a create request is ambiguous (network cut, timeout) it says so and tells
// the user how to check, rather than inviting a second post.

const CONFIG_KEY = 'wp_config';
const TIMEOUT_MS = 20000;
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
  const stored = await chrome.storage.local.get(CONFIG_KEY);
  const config = stored[CONFIG_KEY];
  if (!config || typeof config !== 'object') return null;
  if (!config.site_url || !config.username || !config.app_password) return null;
  return config;
}

async function requireConfig() {
  const config = await readConfig();
  if (!config) {
    throw new Error('No WordPress credentials are stored yet. Run wp_setup with site_url, username and app_password or app_password_file. Nothing was sent anywhere.');
  }
  return config;
}

function authHeader(config) {
  const pair = config.username + ':' + config.app_password;
  return 'Basic ' + btoa(unescape(encodeURIComponent(pair)));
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
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response;
  try {
    response = await fetch(apiBase(config.site_url) + path, {
      method: settings.method || 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: Object.assign({
        authorization: authHeader(config),
        accept: 'application/json',
        'user-agent': 'AntiGem-plugin-wp-drafts/0.2'
      }, settings.body ? { 'content-type': 'application/json' } : {}),
      body: settings.body ? JSON.stringify(settings.body) : undefined
    });
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new WpError('The site did not answer within ' + TIMEOUT_MS + ' ms', 0);
    }
    throw new WpError('Could not reach ' + config.site_url + ': ' + String((err && err.message) || err), 0);
  } finally {
    clearTimeout(timer);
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
      password = String(await chrome.antigem.readFile({ path: filePath, encoding: 'utf8' })).trim();
    } catch (err) {
      throw new Error('Could not read the password file at ' + filePath + '. Check the path, then run wp_setup again');
    }
    source = 'file:' + filePath;
  }
  if (!password) throw new Error('Give app_password or app_password_file. Nothing was stored');

  const config = { site_url: siteUrl, username: username, app_password: password, saved_at: Date.now(), password_source: source };
  await chrome.storage.local.set({ [CONFIG_KEY]: config });

  return {
    configured: true,
    site_url: siteUrl,
    username: username,
    password_source: source,
    warning: source === 'argument'
      ? 'The password was passed through this conversation. If that matters, revoke that application password in WordPress, create a new one, and run wp_setup again with app_password_file.'
      : undefined,
    note: 'Stored on the phone in this plugin\'s own storage. This plugin can only create drafts; it has no publish path.'
  };
}

async function wpStatus() {
  const config = await readConfig();
  if (!config) {
    return { configured: false, note: 'Run wp_setup with site_url, username and app_password or app_password_file first.' };
  }
  try {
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
      note: 'This plugin only ever creates drafts, whatever the account is allowed to do.'
    };
  } catch (err) {
    return { configured: true, site_url: config.site_url, username: config.username, reachable: false, error: String((err && err.message) || err) };
  }
}

async function wpCreateDraft(args) {
  const draftPath = typeof args.draft_path === 'string' ? args.draft_path.trim() : '';
  if (!draftPath) throw new Error('A draft_path is required');
  const categories = Array.isArray(args.categories) ? args.categories.filter((id) => Number.isInteger(id)) : [];

  const config = await requireConfig();

  let info;
  try {
    info = await chrome.antigem.stat({ path: draftPath });
  } catch (err) {
    throw new Error('No file at ' + draftPath + '. Check the path with the Phone Files plugin if unsure');
  }
  if (info.isFile === false) throw new Error('That path is a directory, not a draft file: ' + draftPath);
  if (info.size > MAX_DRAFT_BYTES) throw new Error('That draft file is ' + info.size + ' bytes, over the ' + MAX_DRAFT_BYTES + ' byte limit. Split it or shorten it');

  const text = await chrome.antigem.readFile({ path: draftPath, encoding: 'utf8' });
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
      throw new Error('A post was created but its status reads "' + status + '", not draft. Open ' + editLink + ' and check it yourself. This plugin never sends any status other than draft');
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
      note: 'It is a draft and it was read back as a draft. Publishing is yours to do in WordPress; this plugin has no publish path.'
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
  await chrome.storage.local.remove(CONFIG_KEY);
  return { forgotten: true, note: 'The stored site URL, username and application password are gone from the phone.' };
}

const TOOLS = {
  wp_setup: wpSetup,
  wp_status: wpStatus,
  wp_create_draft: wpCreateDraft,
  wp_list_drafts: wpListDrafts,
  wp_forget: wpForget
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
