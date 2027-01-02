#!/usr/bin/env node
// youtube-studio MCP server. Generated from packages/youtube-core/index.js by build.mjs.
// Single file, no dependencies, no npm install. Run it with: node youtube-mcp.mjs
// State lives in one directory, by default ~/.youtube-studio, and can be changed with --state DIR.
// YouTube Studio MCP server. build.mjs concatenates the core and the shared
// host pieces into this file and writes the single file people run. No npm.
//
// Command line:
//   node youtube-mcp.mjs --client client_secret.json --token token.json [--video FILE] [--state DIR]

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


// YouTube Studio core: a channel on the YouTube Data API.
//
// Rules this file enforces itself, not the prompt:
// - every upload is private; public and unlisted are refused outright;
// - no tool can change a video's privacy;
// - deletion needs the video's exact current title, one video at a time;
// - scheduling a publish time is the single deliberate exception, and it
//   needs the title echoed plus a separate confirmation word.
//
// The host supplies four things:
//   host.storage.get/set/remove        durable state, including the tokens
//   host.files.stat/read/readBase64    the video and the thumbnail
//   host.files.list(path, limit)       only for finding a downloaded client file
//   host.fetch(url, options)
// plus optional defaultClientPath and defaultVideoPath from the command line.

let HOST = null;

function configure(host) {
  const supplied = host || {};
  if (!supplied.storage || !supplied.files) throw new Error('YouTube Studio needs a host with storage and files');
  HOST = {
    storage: supplied.storage,
    files: supplied.files,
    fetch: supplied.fetch || ((url, options) => globalThis.fetch(url, options)),
    defaultClientPath: supplied.defaultClientPath || '',
    defaultVideoPath: supplied.defaultVideoPath || ''
  };
  return HOST;
}

function host() {
  if (!HOST) throw new Error('YouTube Studio was used before a host was configured');
  return HOST;
}

const API = 'https://www.googleapis.com/youtube/v3';
const UPLOAD_API = 'https://www.googleapis.com/upload/youtube/v3';
const OAUTH_DEVICE = 'https://oauth2.googleapis.com/device/code';
const OAUTH_TOKEN = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/youtube';
const DEVICE_URL = 'https://www.google.com/device';

const K_CLIENT = 'yt_client';
const K_TOKENS = 'yt_tokens';
const K_DEVICE = 'yt_device';
const K_UPLOAD = 'yt_upload';
const K_DELETED = 'yt_deletions';

const MAX_VIDEO_BYTES = 256 * 1024 * 1024;
const WARN_VIDEO_BYTES = 64 * 1024 * 1024;
const MAX_THUMB_BYTES = 50 * 1024 * 1024;
const CHUNK_BYTES = 4 * 1024 * 1024;
const UPLOAD_BUDGET_MS = 140000;
const TITLE_MAX = 100;
const PUBLISH_CONFIRM_WORD = 'yes-publish-at-this-time';
const DELETION_LOG_LIMIT = 50;

// ---------- small helpers ----------

function sentence(text) {
  const raw = String(text === undefined || text === null ? '' : text).trim();
  if (!raw) return 'Something went wrong, and YouTube did not say what.';
  const capped = raw.charAt(0).toUpperCase() + raw.slice(1);
  return /[.!?]$/.test(capped) ? capped : capped + '.';
}

function fail(text) {
  throw new Error(sentence(text));
}

function mb(bytes) {
  const value = Number(bytes) || 0;
  if (value >= 1024 * 1024) return (value / (1024 * 1024)).toFixed(1) + ' MB';
  if (value >= 1024) return Math.round(value / 1024) + ' KB';
  return value + ' bytes';
}

function needString(args, field, label) {
  const value = args ? args[field] : undefined;
  if (typeof value !== 'string' || !value.trim()) fail('A ' + (label || field) + ' is required');
  return value.trim();
}

function optionalString(args, field) {
  const value = args ? args[field] : undefined;
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') fail('The ' + field + ' must be text');
  return value;
}

function normaliseTags(value) {
  if (value === undefined || value === null) return undefined;
  const list = Array.isArray(value) ? value : String(value).split(',');
  const out = [];
  const seen = {};
  list.forEach((entry) => {
    const tag = String(entry === undefined || entry === null ? '' : entry).trim();
    if (!tag) return;
    const key = tag.toLowerCase();
    if (seen[key]) return;
    seen[key] = true;
    out.push(tag);
  });
  return out;
}

function parseDuration(text) {
  const match = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(String(text || ''));
  if (!match) return null;
  const days = Number(match[1] || 0);
  const hours = Number(match[2] || 0);
  const minutes = Number(match[3] || 0);
  const seconds = Number(match[4] || 0);
  return (((days * 24) + hours) * 60 + minutes) * 60 + seconds;
}

function base64ToBytes(base64) {
  const binary = atob(String(base64 || ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function serial(fn) {
  const run = chain.then(() => fn(), () => fn());
  chain = run.then(() => {}, () => {});
  return run;
}

let chain = Promise.resolve();

// ---------- HTTP ----------

async function httpRequest(url, options) {
  const opts = options || {};
  const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : HTTP_POLICY.totalMs;
  let response;
  try {
    response = await httpFetch(url, {
      method: opts.method || 'GET',
      headers: opts.headers || {},
      body: opts.body
    }, { totalMs: timeoutMs });
  } catch (err) {
    fail(String((err && err.message) || err));
  }
  let text = '';
  try {
    text = await response.text();
  } catch (err) {
    text = '';
  }
  let json = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch (err) {
      json = null;
    }
  }
  return { ok: response.ok, status: response.status, headers: response.headers, text: text, json: json };
}

function googleError(response) {
  const payload = response && response.json;
  const error = payload && payload.error;
  if (error && typeof error === 'object') {
    const message = error.message || (Array.isArray(error.errors) && error.errors[0] && error.errors[0].message) || 'no reason given';
    return sentence(message + ' (HTTP ' + response.status + ')');
  }
  if (typeof error === 'string') return sentence(error + ' (HTTP ' + response.status + ')');
  const raw = String((response && response.text) || '').trim();
  if (raw && raw.length <= 200 && raw.charAt(0) !== '<') return sentence(raw + ' (HTTP ' + response.status + ')');
  return sentence('YouTube answered HTTP ' + response.status + ' and gave no reason');
}

function formBody(values) {
  const params = new URLSearchParams();
  Object.keys(values).forEach((key) => {
    if (values[key] !== undefined && values[key] !== null) params.set(key, String(values[key]));
  });
  return params.toString();
}

// ---------- auth ----------

async function getClient() {
  const stored = await host().storage.get(K_CLIENT);
  const client = stored && stored[K_CLIENT];
  if (!client || !client.client_id || !client.client_secret) {
    fail('YouTube is not set up yet: run auth_setup so this server can read the client file you downloaded from the Google Cloud console');
  }
  return client;
}

async function getTokens() {
  const stored = await host().storage.get(K_TOKENS);
  return (stored && stored[K_TOKENS]) || null;
}

async function accessToken() {
  const tokens = await getTokens();
  if (!tokens || !tokens.refresh_token) {
    fail('This server is not connected to YouTube yet: run auth_begin, approve the code on ' + DEVICE_URL + ', then run auth_check');
  }
  const now = Date.now();
  if (tokens.access_token && tokens.expires_at && tokens.expires_at - now > 90000) return tokens.access_token;
  const client = await getClient();
  const response = await httpRequest(OAUTH_TOKEN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: formBody({
      client_id: client.client_id,
      client_secret: client.client_secret,
      refresh_token: tokens.refresh_token,
      grant_type: 'refresh_token'
    })
  });
  if (!response.ok) {
    const code = response.json && response.json.error;
    if (code === 'invalid_grant') {
      await host().storage.remove(K_TOKENS);
      fail('Google no longer accepts the saved YouTube connection, so it was cleared: run auth_begin and approve a new code');
    }
    fail('Google would not refresh the YouTube connection: ' + ((response.json && response.json.error_description) || googleError(response)));
  }
  const data = response.json || {};
  if (!data.access_token) fail('Google answered the token refresh without an access token');
  const next = {
    refresh_token: tokens.refresh_token,
    access_token: data.access_token,
    expires_at: now + ((Number(data.expires_in) || 3600) * 1000),
    scope: data.scope || tokens.scope || SCOPE,
    channel: tokens.channel || null,
    connected_at: tokens.connected_at || now
  };
  await host().storage.set({ [K_TOKENS]: next });
  return next.access_token;
}

async function apiCall(path, params, options) {
  const opts = options || {};
  const token = await accessToken();
  const url = new URL(API + path);
  Object.keys(params || {}).forEach((key) => {
    const value = params[key];
    if (value === undefined || value === null) return;
    if (Array.isArray(value)) url.searchParams.set(key, value.join(','));
    else url.searchParams.set(key, String(value));
  });
  const headers = Object.assign({ Authorization: 'Bearer ' + token }, opts.headers || {});
  let body = opts.body;
  if (body !== undefined && body !== null && typeof body !== 'string') {
    body = JSON.stringify(body);
    headers['Content-Type'] = 'application/json; charset=UTF-8';
  }
  const response = await httpRequest(url.toString(), {
    method: opts.method || 'GET',
    headers: headers,
    body: body,
    timeoutMs: opts.timeoutMs
  });
  if (!response.ok) fail(googleError(response));
  return response.json || {};
}

async function myChannel(parts) {
  const data = await apiCall('/channels', { part: parts || 'snippet,statistics,contentDetails', mine: 'true' });
  const items = Array.isArray(data.items) ? data.items : [];
  if (!items.length) fail('This Google account has no YouTube channel, so there is nothing to manage');
  return items[0];
}

async function videosById(ids, parts) {
  const list = (ids || []).filter(Boolean);
  if (!list.length) return [];
  const out = [];
  for (let i = 0; i < list.length; i += 50) {
    const batch = list.slice(i, i + 50);
    const data = await apiCall('/videos', { part: parts || 'snippet,status,statistics,contentDetails', id: batch });
    (data.items || []).forEach((item) => out.push(item));
  }
  return out;
}

// ---------- file access ----------

async function statFile(path) {
  let info = null;
  try {
    info = await host().files.stat(path);
  } catch (err) {
    fail('There is no file at that path on this phone: ' + path);
  }
  if (!info || !info.isFile) fail('That path is a folder, not a file: ' + path);
  return info;
}

async function readBytes(path, capBytes) {
  const info = await statFile(path);
  if (capBytes && info.size > capBytes) {
    fail('That file is ' + mb(info.size) + ', over the ' + mb(capBytes) + ' this server will read in one go');
  }
  let base64 = '';
  try {
    base64 = await host().files.readBase64(info.path);
  } catch (err) {
    fail('The phone would not read that file: ' + info.path);
  }
  if (typeof base64 !== 'string' || !base64) fail('The file came back empty: ' + info.path);
  return { bytes: base64ToBytes(base64), size: info.size, path: info.path };
}

// ---------- tools: connection ----------

async function authSetup(args) {
  const explicit = optionalString(args, 'path') || host().defaultClientPath;
  let file = null;
  if (explicit) {
    file = explicit;
  } else {
    const roots = ['/sdcard/Download', '~/Download', '~/Downloads', '~', '/sdcard'];
    const candidates = [];
    for (let i = 0; i < roots.length; i += 1) {
      let listing = null;
      try {
        listing = await host().files.list(roots[i], 200);
      } catch (err) {
        listing = null;
      }
      (listing || []).forEach((entry) => {
        if (!entry || !entry.isFile) return;
        if (!/^client_secret.*\.json$/i.test(entry.name || '')) return;
        candidates.push({ path: entry.path, modified: Number(entry.modified) || 0 });
      });
      if (candidates.length) break;
    }
    if (!candidates.length) {
      fail('No client_secret JSON file was found in Downloads. Download it from the Google Cloud console Credentials page, then run auth_setup again, or run auth_setup with the full path to that file');
    }
    candidates.sort((a, b) => b.modified - a.modified);
    file = candidates[0].path;
  }

  const info = await statFile(file);
  let text = '';
  try {
    text = await host().files.read(info.path);
  } catch (err) {
    fail('The phone would not read that file: ' + info.path);
  }
  let parsed = null;
  try {
    parsed = JSON.parse(String(text || ''));
  } catch (err) {
    fail('That file is not JSON, so it cannot be the OAuth client file: ' + info.path);
  }
  const block = parsed && (parsed.installed || parsed.web || parsed.tvlimited || parsed);
  const clientId = block && block.client_id;
  const clientSecret = block && block.client_secret;
  if (!clientId || !clientSecret) {
    fail('That JSON has no client_id and client_secret, so it is not an OAuth client file: ' + info.path);
  }
  if (!/\.apps\.googleusercontent\.com$/.test(String(clientId))) {
    fail('That client_id does not look like a Google OAuth client, so it was not saved');
  }
  await host().storage.set({
    [K_CLIENT]: { client_id: String(clientId), client_secret: String(clientSecret), source: info.path, saved_at: Date.now() }
  });
  return {
    saved: true,
    source: info.path,
    client_id_tail: String(clientId).slice(-24),
    next: 'auth_begin',
    note: 'The client is saved on the phone. The secret is never sent anywhere except Google.'
  };
}

async function authBegin() {
  const client = await getClient();
  const response = await httpRequest(OAUTH_DEVICE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: formBody({ client_id: client.client_id, scope: SCOPE })
  });
  if (!response.ok) fail('Google would not start the connection: ' + googleError(response));
  const data = response.json || {};
  if (!data.device_code || !data.user_code) fail('Google started the connection without returning a code');
  const verificationUrl = data.verification_url || data.verification_uri || DEVICE_URL;
  const interval = Number(data.interval) || 5;
  const expiresIn = Number(data.expires_in) || 1800;
  await host().storage.set({
    [K_DEVICE]: {
      device_code: data.device_code,
      user_code: data.user_code,
      verification_url: verificationUrl,
      interval: interval,
      expires_at: Date.now() + (expiresIn * 1000),
      last_poll_at: 0
    }
  });
  return {
    step: 'approve',
    url: verificationUrl,
    code: data.user_code,
    expires_in_minutes: Math.round(expiresIn / 60),
    next: 'auth_check',
    note: sentence('Open ' + verificationUrl + ' on any device, type the code ' + data.user_code + ' and approve, then run auth_check')
  };
}

async function authCheck() {
  const stored = await host().storage.get(K_DEVICE);
  const device = stored && stored[K_DEVICE];
  if (!device || !device.device_code) fail('There is no pending connection: run auth_begin first');
  if (device.expires_at && Date.now() > device.expires_at) {
    await host().storage.remove(K_DEVICE);
    fail('That code expired before it was approved: run auth_begin for a new one');
  }
  const waitMs = Math.max(0, (Number(device.interval) || 5) * 1000 - (Date.now() - (Number(device.last_poll_at) || 0)));
  if (waitMs > 0) {
    return { pending: true, wait_seconds: Math.ceil(waitMs / 1000), note: 'Google asks for one check every few seconds; run auth_check again after the wait.' };
  }
  const client = await getClient();
  const response = await httpRequest(OAUTH_TOKEN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: formBody({
      client_id: client.client_id,
      client_secret: client.client_secret,
      device_code: device.device_code,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code'
    })
  });
  await host().storage.set({ [K_DEVICE]: Object.assign({}, device, { last_poll_at: Date.now() }) });

  if (!response.ok) {
    const code = (response.json && response.json.error) || '';
    if (code === 'authorization_pending') {
      return { pending: true, wait_seconds: Number(device.interval) || 5, note: 'The code has not been approved yet. Approve it on ' + (device.verification_url || DEVICE_URL) + ', then run auth_check again.' };
    }
    if (code === 'slow_down') {
      return { pending: true, wait_seconds: (Number(device.interval) || 5) + 5, note: 'Google asked for slower checks; wait a little longer, then run auth_check again.' };
    }
    if (code === 'access_denied') {
      await host().storage.remove(K_DEVICE);
      fail('The request was declined on the Google screen, so nothing was connected: run auth_begin if that was a mistake');
    }
    if (code === 'expired_token') {
      await host().storage.remove(K_DEVICE);
      fail('That code expired before it was approved: run auth_begin for a new one');
    }
    fail('Google would not complete the connection: ' + googleError(response));
  }

  const data = response.json || {};
  if (!data.access_token || !data.refresh_token) fail('Google approved the connection but did not return the tokens this server needs');
  await host().storage.remove(K_DEVICE);
  await host().storage.set({
    [K_TOKENS]: {
      refresh_token: data.refresh_token,
      access_token: data.access_token,
      expires_at: Date.now() + ((Number(data.expires_in) || 3600) * 1000),
      scope: data.scope || SCOPE,
      connected_at: Date.now(),
      channel: null
    }
  });
  const channel = await myChannel('snippet,statistics');
  const tokens = await getTokens();
  await host().storage.set({
    [K_TOKENS]: Object.assign({}, tokens, {
      channel: { id: channel.id, title: channel.snippet && channel.snippet.title, subscribers: channel.statistics && channel.statistics.subscriberCount }
    })
  });
  return {
    connected: true,
    channel: {
      id: channel.id,
      title: (channel.snippet && channel.snippet.title) || '',
      subscribers: (channel.statistics && channel.statistics.subscriberCount) || '0',
      videos: (channel.statistics && channel.statistics.videoCount) || '0'
    },
    next: 'channel_overview'
  };
}

async function authStatus() {
  const clientStored = await host().storage.get(K_CLIENT);
  const client = clientStored && clientStored[K_CLIENT];
  const tokens = await getTokens();
  if (!tokens || !tokens.refresh_token) {
    return {
      connected: false,
      client_saved: Boolean(client),
      next: client ? 'auth_begin' : 'auth_setup',
      note: client ? 'The client is saved; the account is not connected yet.' : 'No Google client is saved yet, so nothing can connect.'
    };
  }
  let live = null;
  try {
    await accessToken();
    const channel = await myChannel('snippet,statistics');
    live = {
      id: channel.id,
      title: (channel.snippet && channel.snippet.title) || '',
      subscribers: (channel.statistics && channel.statistics.subscriberCount) || '0',
      videos: (channel.statistics && channel.statistics.videoCount) || '0',
      views: (channel.statistics && channel.statistics.viewCount) || '0'
    };
  } catch (err) {
    return {
      connected: false,
      client_saved: Boolean(client),
      problem: sentence(err && err.message),
      next: 'auth_begin'
    };
  }
  return { connected: true, client_saved: true, channel: live, scope: tokens.scope || SCOPE, connected_at: tokens.connected_at || null };
}

async function authForget(args) {
  await host().storage.remove(K_TOKENS);
  await host().storage.remove(K_DEVICE);
  const forgetClient = Boolean(args && args.forget_client);
  if (forgetClient) await host().storage.remove(K_CLIENT);
  return {
    forgotten: true,
    client_kept: !forgetClient,
    note: forgetClient ? 'The connection and the saved client are both gone; auth_setup is needed again.' : 'The YouTube connection is cleared. The saved client is still there, so auth_begin is enough to connect again.'
  };
}

// ---------- tools: reading the channel ----------

async function channelOverview(args) {
  const recentCount = Math.min(Math.max(Number(args && args.recent) || 10, 1), 50);
  const channel = await myChannel('snippet,statistics,contentDetails,brandingSettings');
  const uploads = channel.contentDetails && channel.contentDetails.relatedPlaylists && channel.contentDetails.relatedPlaylists.uploads;
  let recent = [];
  if (uploads) {
    const page = await apiCall('/playlistItems', { part: 'contentDetails', playlistId: uploads, maxResults: recentCount });
    const ids = (page.items || []).map((item) => item.contentDetails && item.contentDetails.videoId).filter(Boolean);
    const videos = await videosById(ids, 'snippet,status,statistics,contentDetails');
    recent = videos.map((video) => ({
      video_id: video.id,
      title: (video.snippet && video.snippet.title) || '',
      published: (video.snippet && video.snippet.publishedAt) || '',
      privacy: (video.status && video.status.privacyStatus) || '',
      views: Number((video.statistics && video.statistics.viewCount) || 0),
      likes: Number((video.statistics && video.statistics.likeCount) || 0),
      comments: Number((video.statistics && video.statistics.commentCount) || 0),
      duration_seconds: parseDuration(video.contentDetails && video.contentDetails.duration)
    }));
  }
  const totals = channel.statistics || {};
  const average = recent.length ? Math.round(recent.reduce((sum, item) => sum + item.views, 0) / recent.length) : 0;
  return {
    channel: {
      id: channel.id,
      title: (channel.snippet && channel.snippet.title) || '',
      description: (channel.snippet && channel.snippet.description) || '',
      created: (channel.snippet && channel.snippet.publishedAt) || '',
      country: (channel.snippet && channel.snippet.country) || '',
      subscribers: Number(totals.subscriberCount || 0),
      views: Number(totals.viewCount || 0),
      videos: Number(totals.videoCount || 0)
    },
    recent: recent,
    recent_average_views: average,
    note: recent.length ? 'Average of the ' + recent.length + ' most recent uploads: ' + average + ' views each.' : 'This channel has no uploads yet.'
  };
}

async function listVideos(args) {
  const query = optionalString(args, 'query');
  const limit = Math.min(Math.max(Number(args && args.limit) || 20, 1), 100);
  const scan = Math.min(Math.max(Number(args && args.scan) || 200, 1), 500);
  const channel = await myChannel('contentDetails');
  const uploads = channel.contentDetails && channel.contentDetails.relatedPlaylists && channel.contentDetails.relatedPlaylists.uploads;
  if (!uploads) fail('This channel has no uploads playlist, so there is nothing to list');

  const ids = [];
  let pageToken = '';
  while (ids.length < scan) {
    const params = { part: 'contentDetails', playlistId: uploads, maxResults: 50 };
    if (pageToken) params.pageToken = pageToken;
    const page = await apiCall('/playlistItems', params);
    const batch = (page.items || []).map((item) => item.contentDetails && item.contentDetails.videoId).filter(Boolean);
    batch.forEach((id) => { if (ids.indexOf(id) === -1) ids.push(id); });
    pageToken = page.nextPageToken || '';
    if (!pageToken || !batch.length) break;
  }

  const videos = await videosById(ids.slice(0, scan), 'snippet,status,statistics,contentDetails');
  const needle = query ? query.toLowerCase() : '';
  const matched = videos.filter((video) => {
    if (!needle) return true;
    const title = String((video.snippet && video.snippet.title) || '').toLowerCase();
    const description = String((video.snippet && video.snippet.description) || '').toLowerCase();
    return title.indexOf(needle) !== -1 || description.indexOf(needle) !== -1;
  });

  return {
    query: query || null,
    scanned: videos.length,
    matched: matched.length,
    returned: Math.min(matched.length, limit),
    videos: matched.slice(0, limit).map((video) => ({
      video_id: video.id,
      title: (video.snippet && video.snippet.title) || '',
      published: (video.snippet && video.snippet.publishedAt) || '',
      privacy: (video.status && video.status.privacyStatus) || '',
      views: Number((video.statistics && video.statistics.viewCount) || 0),
      likes: Number((video.statistics && video.statistics.likeCount) || 0),
      comments: Number((video.statistics && video.statistics.commentCount) || 0),
      duration_seconds: parseDuration(video.contentDetails && video.contentDetails.duration)
    })),
    note: query ? 'Searched the titles and descriptions of the ' + videos.length + ' most recent uploads, not all of YouTube.' : 'Newest first, straight from the uploads playlist.'
  };
}

async function getVideo(args) {
  const id = needString(args, 'video_id', 'video_id');
  const videos = await videosById([id], 'snippet,status,statistics,contentDetails,topicDetails');
  if (!videos.length) fail('No video on this channel has the id ' + id);
  const video = videos[0];
  const snippet = video.snippet || {};
  return {
    video_id: video.id,
    title: snippet.title || '',
    description: snippet.description || '',
    tags: snippet.tags || [],
    category_id: snippet.categoryId || '',
    default_language: snippet.defaultLanguage || '',
    published: snippet.publishedAt || '',
    channel_title: snippet.channelTitle || '',
    privacy: (video.status && video.status.privacyStatus) || '',
    publish_at: (video.status && video.status.publishAt) || null,
    upload_status: (video.status && video.status.uploadStatus) || '',
    made_for_kids: (video.status && video.status.madeForKids) === true,
    views: Number((video.statistics && video.statistics.viewCount) || 0),
    likes: Number((video.statistics && video.statistics.likeCount) || 0),
    comments: Number((video.statistics && video.statistics.commentCount) || 0),
    duration_seconds: parseDuration(video.contentDetails && video.contentDetails.duration),
    thumbnail_url: (snippet.thumbnails && snippet.thumbnails.maxres && snippet.thumbnails.maxres.url) || (snippet.thumbnails && snippet.thumbnails.high && snippet.thumbnails.high.url) || '',
    studio_url: 'https://studio.youtube.com/video/' + video.id + '/edit'
  };
}

// ---------- tools: uploading ----------

function privacyRefusal(requested) {
  const value = String(requested || '').toLowerCase().trim();
  if (!value || value === 'private') return 'private';
  if (value === 'public' || value === 'unlisted') {
    fail('This server only uploads private videos, and "' + value + '" was refused. Upload it private and publish it yourself, or use schedule_publish if you want a time set');
  }
  fail('Unknown privacy value "' + requested + '". This server only uploads private videos');
  return 'private';
}

function videoTypeFromPath(path) {
  const name = String(path || '').toLowerCase();
  if (/\.(mp4|m4v)$/.test(name)) return 'video/mp4';
  if (/\.mov$/.test(name)) return 'video/quicktime';
  if (/\.webm$/.test(name)) return 'video/webm';
  if (/\.mkv$/.test(name)) return 'video/x-matroska';
  if (/\.avi$/.test(name)) return 'video/x-msvideo';
  if (/\.3gp$/.test(name)) return 'video/3gpp';
  return 'video/*';
}

function imageTypeFromPath(path) {
  const name = String(path || '').toLowerCase();
  if (/\.png$/.test(name)) return 'image/png';
  if (/\.webp$/.test(name)) return 'image/webp';
  if (/\.gif$/.test(name)) return 'image/gif';
  return 'image/jpeg';
}

async function startUploadSession(meta, size, contentType) {
  const token = await accessToken();
  const url = UPLOAD_API + '/videos?uploadType=resumable&part=snippet,status';
  const response = await httpRequest(url, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': contentType,
      'X-Upload-Content-Length': String(size)
    },
    body: JSON.stringify(meta)
  });
  if (!response.ok) fail('YouTube would not start the upload: ' + googleError(response));
  const location = response.headers && typeof response.headers.get === 'function' ? response.headers.get('location') : null;
  if (!location) fail('YouTube started the upload without returning a session address, so nothing was sent');
  return location;
}

function bytesReceivedFrom(response, fallback) {
  const range = response.headers && typeof response.headers.get === 'function' ? response.headers.get('range') : null;
  if (range) {
    const match = /bytes=(\d+)-(\d+)/.exec(range);
    if (match) return Number(match[2]) + 1;
  }
  return fallback;
}

async function querySession(sessionUri, total) {
  const response = await httpRequest(sessionUri, {
    method: 'PUT',
    headers: { 'Content-Range': 'bytes */' + total },
    body: new Uint8Array(0),
    timeoutMs: 60000
  });
  if (response.status === 200 || response.status === 201) return { complete: true, json: response.json || null };
  if (response.status === 308) return { complete: false, received: bytesReceivedFrom(response, 0) };
  if (response.status === 404 || response.status === 410) fail('That upload session has expired, so the upload has to start again with upload_video');
  fail('YouTube would not say how far that upload got: ' + googleError(response));
  return { complete: false, received: 0 };
}

async function pushChunks(state, bytes) {
  const started = Date.now();
  let offset = Number(state.bytes_sent) || 0;
  const total = Number(state.size);
  while (offset < total) {
    if (offset > 0 && Date.now() - started > UPLOAD_BUDGET_MS) {
      return { done: false, offset: offset, reason: 'time' };
    }
    const end = Math.min(offset + CHUNK_BYTES, total);
    const slice = bytes.subarray(offset, end);
    const response = await httpRequest(state.session_uri, {
      method: 'PUT',
      headers: {
        'Content-Type': state.content_type || 'video/*',
        'Content-Range': 'bytes ' + offset + '-' + (end - 1) + '/' + total
      },
      body: slice,
      timeoutMs: 120000
    });
    if (response.status === 200 || response.status === 201) {
      return { done: true, json: response.json || null };
    }
    if (response.status === 308) {
      offset = bytesReceivedFrom(response, end);
      await host().storage.set({ [K_UPLOAD]: Object.assign({}, state, { bytes_sent: offset, updated_at: Date.now() }) });
      continue;
    }
    if (response.status === 404 || response.status === 410) {
      await host().storage.remove(K_UPLOAD);
      fail('YouTube dropped that upload session, so it has to start again with upload_video. Nothing was published');
    }
    fail('YouTube stopped the upload at ' + mb(offset) + ' of ' + mb(total) + ': ' + googleError(response));
  }
  return { done: false, offset: offset, reason: 'loop' };
}

async function verifyPrivacy(videoId) {
  const videos = await videosById([videoId], 'status');
  const status = (videos[0] && videos[0].status) || {};
  return { privacy: status.privacyStatus || '', upload_status: status.uploadStatus || '' };
}

async function finishUpload(state, resultJson) {
  const videoId = (resultJson && resultJson.id) || (state && state.video_id) || null;
  await host().storage.remove(K_UPLOAD);
  if (!videoId) {
    const recovered = await recoverByTitle(state && state.title);
    if (!recovered) {
      return {
        uploaded: 'unknown',
        note: 'The upload finished but YouTube did not return a video id, so it is not clear whether the video exists. Check the channel in Studio before uploading again.'
      };
    }
    return finishUpload(Object.assign({}, state, { video_id: recovered }), { id: recovered });
  }
  let privacy = '';
  let verified = false;
  let corrected = false;
  try {
    const check = await verifyPrivacy(videoId);
    privacy = check.privacy;
    if (privacy !== 'private') {
      await apiCall('/videos', { part: 'status' }, { method: 'PUT', body: { id: videoId, status: { privacyStatus: 'private' } } });
      corrected = true;
      const again = await verifyPrivacy(videoId);
      privacy = again.privacy;
    }
    verified = privacy === 'private';
  } catch (err) {
    return {
      uploaded: true,
      video_id: videoId,
      privacy_verified: false,
      problem: sentence(err && err.message),
      studio_url: 'https://studio.youtube.com/video/' + videoId + '/edit',
      note: 'The video exists. Do not upload it again: open the link and check its privacy is Private.'
    };
  }
  return {
    uploaded: true,
    video_id: videoId,
    privacy: privacy || 'private',
    privacy_verified: verified,
    privacy_corrected: corrected,
    studio_url: 'https://studio.youtube.com/video/' + videoId + '/edit',
    watch_url: 'https://youtu.be/' + videoId,
    note: verified ? 'Private, and read back from YouTube to confirm it. Nothing is public.' : 'Uploaded, but the privacy could not be confirmed. Open the link and set it to Private yourself.'
  };
}

async function recoverByTitle(title) {
  if (!title) return null;
  try {
    const channel = await myChannel('contentDetails');
    const uploads = channel.contentDetails && channel.contentDetails.relatedPlaylists && channel.contentDetails.relatedPlaylists.uploads;
    if (!uploads) return null;
    const page = await apiCall('/playlistItems', { part: 'contentDetails', playlistId: uploads, maxResults: 5 });
    const ids = (page.items || []).map((item) => item.contentDetails && item.contentDetails.videoId).filter(Boolean);
    const videos = await videosById(ids, 'snippet');
    const found = videos.find((video) => String((video.snippet && video.snippet.title) || '') === String(title));
    return found ? found.id : null;
  } catch (err) {
    return null;
  }
}

async function uploadVideo(args) {
  privacyRefusal(optionalString(args, 'privacy'));
  const sneaky = ['privacyStatus', 'privacy_status', 'status', 'publish_at', 'publishAt'].find((key) => args && args[key] !== undefined);
  if (sneaky) fail('This server sets the privacy itself and ignores "' + sneaky + '". Uploads are always private');
  const chosen = optionalString(args, 'path') || host().defaultVideoPath;
  if (!chosen || !String(chosen).trim()) fail('A video path is required: pass path, or start the server with --video FILE');
  const path = String(chosen).trim();
  const title = needString(args, 'title', 'title');
  if (title.length > TITLE_MAX) fail('That title is ' + title.length + ' characters; YouTube allows ' + TITLE_MAX);
  const description = optionalString(args, 'description') || '';
  const tags = normaliseTags(args && args.tags);
  const categoryId = optionalString(args, 'category_id');
  const madeForKids = Boolean(args && args.made_for_kids);
  const thumbnailPath = optionalString(args, 'thumbnail_path');

  const existing = await host().storage.get(K_UPLOAD);
  const pending = existing && existing[K_UPLOAD];
  if (pending && pending.session_uri) {
    fail('An upload is already in progress (' + mb(pending.bytes_sent || 0) + ' of ' + mb(pending.size || 0) + '). Run upload_status, then upload_continue to finish it');
  }

  const info = await statFile(path);
  if (info.size > MAX_VIDEO_BYTES) fail('That video is ' + mb(info.size) + '; this server will not read more than ' + mb(MAX_VIDEO_BYTES) + ' in one upload');
  if (info.size === 0) fail('That video file is empty');

  const snippet = { title: title, description: description };
  if (tags && tags.length) snippet.tags = tags;
  if (categoryId) snippet.categoryId = categoryId;
  const meta = { snippet: snippet, status: { privacyStatus: 'private', selfDeclaredMadeForKids: madeForKids, embeddable: true } };

  const contentType = videoTypeFromPath(info.path);
  const sessionUri = await startUploadSession(meta, info.size, contentType);
  const state = {
    session_uri: sessionUri,
    path: info.path,
    size: info.size,
    bytes_sent: 0,
    title: title,
    content_type: contentType,
    started_at: Date.now(),
    updated_at: Date.now(),
    thumbnail_path: thumbnailPath || null
  };
  await host().storage.set({ [K_UPLOAD]: state });

  const read = await readBytes(info.path, MAX_VIDEO_BYTES);
  const pushed = await pushChunks(state, read.bytes);

  if (!pushed.done) {
    return {
      uploading: true,
      bytes_sent: pushed.offset,
      total: info.size,
      progress: Math.round((pushed.offset / info.size) * 100) + '%',
      next: 'upload_continue',
      note: sentence('The upload is still going: ' + mb(pushed.offset) + ' of ' + mb(info.size) + ' is on YouTube\'s side. Run upload_continue and it picks up from there, not from the start')
    };
  }

  const result = await finishUpload(state, pushed.json);
  if (result.uploaded && result.video_id && thumbnailPath) {
    try {
      const thumb = await setThumbnail({ video_id: result.video_id, path: thumbnailPath });
      result.thumbnail = thumb;
    } catch (err) {
      result.thumbnail = { set: false, problem: sentence(err && err.message) };
    }
  }
  if (result.uploaded && info.size > WARN_VIDEO_BYTES) {
    result.note = sentence((result.note || '') + ' That file is ' + mb(info.size) + ', so the next one this size may need two calls');
  }
  return result;
}

async function uploadContinue() {
  const stored = await host().storage.get(K_UPLOAD);
  const state = stored && stored[K_UPLOAD];
  if (!state || !state.session_uri) fail('There is no upload in progress to continue');
  const probe = await querySession(state.session_uri, state.size);
  if (probe.complete) {
    return finishUpload(state, probe.json);
  }
  const from = Number(probe.received) || Number(state.bytes_sent) || 0;
  const next = Object.assign({}, state, { bytes_sent: from });
  await host().storage.set({ [K_UPLOAD]: next });
  const read = await readBytes(state.path, MAX_VIDEO_BYTES);
  if (read.bytes.length !== Number(state.size)) {
    await host().storage.remove(K_UPLOAD);
    fail('The file changed since the upload started, so it was stopped. Run upload_video again with the current file');
  }
  const pushed = await pushChunks(next, read.bytes);
  if (!pushed.done) {
    return {
      uploading: true,
      bytes_sent: pushed.offset,
      total: state.size,
      progress: Math.round((pushed.offset / state.size) * 100) + '%',
      next: 'upload_continue',
      note: sentence('Still going: ' + mb(pushed.offset) + ' of ' + mb(state.size) + '. Run upload_continue again')
    };
  }
  const result = await finishUpload(next, pushed.json);
  if (result.uploaded && result.video_id && state.thumbnail_path) {
    try {
      result.thumbnail = await setThumbnail({ video_id: result.video_id, path: state.thumbnail_path });
    } catch (err) {
      result.thumbnail = { set: false, problem: sentence(err && err.message) };
    }
  }
  return result;
}

async function uploadStatus() {
  const stored = await host().storage.get(K_UPLOAD);
  const state = stored && stored[K_UPLOAD];
  if (!state || !state.session_uri) return { uploading: false, note: 'No upload is in progress.' };
  const probe = await querySession(state.session_uri, state.size);
  if (probe.complete) {
    return { uploading: false, complete: true, note: 'YouTube has the whole file. Run upload_continue to finish and confirm the video.', session: { path: state.path, size: state.size } };
  }
  return {
    uploading: true,
    bytes_sent: probe.received,
    total: state.size,
    progress: state.size ? Math.round((probe.received / state.size) * 100) + '%' : '0%',
    file: state.path,
    started_at: state.started_at,
    next: 'upload_continue'
  };
}

// ---------- tools: editing ----------

async function updateVideo(args) {
  const id = needString(args, 'video_id', 'video_id');
  const forbidden = ['privacy', 'privacy_status', 'privacyStatus', 'publish_at', 'publishAt'];
  const attempted = forbidden.find((key) => args && args[key] !== undefined);
  if (attempted) {
    fail('This server does not change privacy or publish times here: "' + attempted + '" was refused. Use schedule_publish if you want a publish time, or Studio for anything else');
  }

  const videos = await videosById([id], 'snippet,status');
  if (!videos.length) fail('No video on this channel has the id ' + id);
  const current = videos[0];
  const snippet = Object.assign({}, current.snippet || {});
  const before = {
    title: snippet.title || '',
    description: snippet.description || '',
    tags: snippet.tags || [],
    category_id: snippet.categoryId || '',
    default_language: snippet.defaultLanguage || ''
  };

  const changes = [];
  if (args && args.title !== undefined) {
    const title = needString(args, 'title', 'title');
    if (title.length > TITLE_MAX) fail('That title is ' + title.length + ' characters; YouTube allows ' + TITLE_MAX);
    snippet.title = title;
    changes.push('title');
  }
  if (args && args.description !== undefined) {
    snippet.description = optionalString(args, 'description') || '';
    changes.push('description');
  }
  if (args && args.tags !== undefined) {
    snippet.tags = normaliseTags(args.tags) || [];
    changes.push('tags');
  }
  if (args && args.category_id !== undefined) {
    snippet.categoryId = needString(args, 'category_id', 'category_id');
    changes.push('category_id');
  }
  if (args && args.default_language !== undefined) {
    snippet.defaultLanguage = needString(args, 'default_language', 'default_language');
    changes.push('default_language');
  }
  if (!changes.length) fail('Nothing to change: pass a title, description, tags, category_id or default_language');

  const payload = { id: id, snippet: { title: snippet.title || '', description: snippet.description || '' } };
  if (snippet.tags) payload.snippet.tags = snippet.tags;
  if (snippet.categoryId) payload.snippet.categoryId = snippet.categoryId;
  if (snippet.defaultLanguage) payload.snippet.defaultLanguage = snippet.defaultLanguage;
  if (snippet.categoryId === undefined && before.category_id) payload.snippet.categoryId = before.category_id;

  const data = await apiCall('/videos', { part: 'snippet' }, { method: 'PUT', body: payload });
  const updated = (data.items && data.items[0] && data.items[0].snippet) || payload.snippet;
  const after = {
    title: updated.title || '',
    description: updated.description || '',
    tags: updated.tags || [],
    category_id: updated.categoryId || '',
    default_language: updated.defaultLanguage || ''
  };
  return {
    updated: true,
    video_id: id,
    changed: changes,
    before: before,
    after: after,
    studio_url: 'https://studio.youtube.com/video/' + id + '/edit',
    note: 'Title, description and tags are changed. Privacy was not touched.'
  };
}

async function setThumbnail(args) {
  const id = needString(args, 'video_id', 'video_id');
  const path = needString(args, 'path', 'path');
  const read = await readBytes(path, MAX_THUMB_BYTES);
  const token = await accessToken();
  const url = UPLOAD_API + '/thumbnails/set?videoId=' + encodeURIComponent(id);
  const response = await httpRequest(url, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': imageTypeFromPath(read.path)
    },
    body: read.bytes,
    timeoutMs: 90000
  });
  if (!response.ok) fail('YouTube would not take that thumbnail: ' + googleError(response));
  return {
    set: true,
    video_id: id,
    image: read.path,
    size: read.bytes.length,
    note: 'The thumbnail is set. It can take a minute to show everywhere.'
  };
}

async function schedulePublish(args) {
  const id = needString(args, 'video_id', 'video_id');
  const publishAt = needString(args, 'publish_at', 'publish_at');
  const confirmTitle = needString(args, 'confirm_title', 'confirm_title');
  const confirmWord = optionalString(args, 'confirm_publish');
  if (confirmWord !== PUBLISH_CONFIRM_WORD) {
    fail('Scheduling is the one thing here that lets YouTube publish on its own, so it needs the confirmation word "' + PUBLISH_CONFIRM_WORD + '" in confirm_publish, plus the video\'s exact current title in confirm_title');
  }
  if (!/[zZ]|[+-]\d\d:?\d\d$/.test(publishAt)) {
    fail('The publish time needs a time zone, for example 2026-12-28T18:00:00+05:30');
  }
  const when = new Date(publishAt);
  if (Number.isNaN(when.getTime())) fail('That publish time is not a date I can read: ' + publishAt);
  if (when.getTime() < Date.now() + 5 * 60 * 1000) fail('That publish time is in the past or too close to now; it must be at least five minutes ahead');

  const videos = await videosById([id], 'snippet,status');
  if (!videos.length) fail('No video on this channel has the id ' + id);
  const video = videos[0];
  const actualTitle = (video.snippet && video.snippet.title) || '';
  if (confirmTitle.trim() !== actualTitle) {
    fail('That confirmation title does not match the video. The current title is: ' + actualTitle);
  }
  const privacy = (video.status && video.status.privacyStatus) || '';
  if (privacy === 'public') fail('That video is already public, so there is no publish time to set');
  if (privacy !== 'private') fail('Scheduling only works on a private video, and this one is ' + (privacy || 'in an unknown state'));

  await apiCall('/videos', { part: 'status' }, {
    method: 'PUT',
    body: { id: id, status: { privacyStatus: 'private', publishAt: when.toISOString() } }
  });
  let confirmed = null;
  try {
    const check = await videosById([id], 'status');
    confirmed = (check[0] && check[0].status && check[0].status.publishAt) || null;
  } catch (err) {
    confirmed = null;
  }
  return {
    scheduled: true,
    video_id: id,
    title: actualTitle,
    publish_at: when.toISOString(),
    publish_at_local: when.toString(),
    confirmed_by_youtube: confirmed,
    studio_url: 'https://studio.youtube.com/video/' + id + '/edit',
    note: 'YouTube will make this video public at that time on its own, with nobody touching it. Until then it stays private. To stop it, clear the schedule in Studio.'
  };
}

async function deleteVideo(args) {
  const raw = args && args.video_id;
  if (raw === undefined || raw === null) fail('A video_id is required');
  if (Array.isArray(raw)) fail('This server deletes one video per call, and a list was passed instead');
  const id = String(raw).trim();
  if (!id) fail('A video_id is required');
  if (/[\s,]/.test(id)) fail('This server deletes one video per call, and "' + id + '" looks like more than one');
  if (args && (args.video_ids !== undefined || args.ids !== undefined || args.all === true || args.bulk === true)) {
    fail('This server deletes one video per call, and a bulk request was refused');
  }
  const confirmTitle = needString(args, 'confirm_title', 'confirm_title');

  const videos = await videosById([id], 'snippet');
  if (!videos.length) fail('No video on this channel has the id ' + id);
  const actualTitle = (videos[0].snippet && videos[0].snippet.title) || '';
  if (confirmTitle.trim() !== actualTitle) {
    fail('That confirmation title does not match, so nothing was deleted. The current title is: ' + actualTitle);
  }

  await apiCall('/videos', { id: id }, { method: 'DELETE' });
  const deletedAt = new Date().toISOString();
  const stored = await host().storage.get(K_DELETED);
  const log = Array.isArray(stored && stored[K_DELETED]) ? stored[K_DELETED] : [];
  log.unshift({ video_id: id, title: actualTitle, deleted_at: deletedAt });
  await host().storage.set({ [K_DELETED]: log.slice(0, DELETION_LOG_LIMIT) });

  return {
    deleted: true,
    video_id: id,
    title: actualTitle,
    deleted_at: deletedAt,
    note: 'Deleted from the channel. YouTube keeps deleted videos in the trash in Studio for a while if this was a mistake.'
  };
}

// ---------- tools: audit ----------

function auditVideo(video, findings) {
  const snippet = video.snippet || {};
  const status = video.status || {};
  const statistics = video.statistics || {};
  const title = snippet.title || '';
  const description = snippet.description || '';
  const tags = Array.isArray(snippet.tags) ? snippet.tags : [];
  const duration = parseDuration(video.contentDetails && video.contentDetails.duration);
  const base = { video_id: video.id, title: title };

  const add = (issue, fix) => findings.push(Object.assign({}, base, { issue: issue, fix: fix }));

  if (title.length > 70) add('The title is ' + title.length + ' characters, so it is cut off in search and on a TV.', 'Keep the title to 70 characters or fewer, with the search term first.');
  if (title.length < 20) add('The title is only ' + title.length + ' characters and carries no search term.', 'Write a title with what someone would type to find this: the teams, the competition, the moment.');
  const letters = title.replace(/[^A-Za-z]/g, '');
  if (letters.length >= 8 && letters === letters.toUpperCase()) add('The title is in capitals.', 'Use sentence case; all capitals reads as shouting and gets fewer clicks.');
  if (!title.match(/[0-9]/) && !/\bvs\b|\bgoal|\bsave|\bskill|\bhighlight/i.test(title)) add('The title has no number and no obvious football search word.', 'Add the detail a fan searches for: a score, a minute, a player, or the word goals or skills.');

  const firstLine = description.split('\n')[0].trim();
  if (!firstLine) add('The description is empty.', 'Write two lines: one sentence that sells the video, then what happens in it.');
  else if (firstLine.length < 40) add('The first line of the description is only ' + firstLine.length + ' characters.', 'The first line is what search shows; make it a full sentence that says what the viewer gets.');
  if (description.length > 0 && description.length < 200) add('The description is ' + description.length + ' characters.', 'Aim for 300 or more characters with the key phrase in the first two lines.');
  if (description && !/https?:\/\//.test(description)) add('The description has no link.', 'Add one link: your channel, a playlist, or a related video.');

  if (!tags.length) add('No tags are set.', 'Add 8 to 12 tags: team names, player names, competition, and the phrase in the title.');
  const seen = {};
  const repeats = [];
  tags.forEach((tag) => {
    const key = String(tag).toLowerCase().trim();
    if (seen[key] && repeats.indexOf(key) === -1) repeats.push(key);
    seen[key] = true;
  });
  if (repeats.length) add('Tags repeat: ' + repeats.slice(0, 5).join(', ') + '.', 'Remove the repeats; they waste the 500 character limit.');
  const tagLength = tags.join(',').length;
  if (tagLength > 500) add('The tags are ' + tagLength + ' characters in total.', 'YouTube allows 500; cut the weakest ones.');
  if (tags.length && tags.length < 5) add('Only ' + tags.length + ' tags are set.', 'Add up to 12; each one is another way to be found.');

  if (!snippet.categoryId || String(snippet.categoryId) === '22') add('The category is the default, People and Blogs.', 'Set a category that matches: Sports for football.');
  if (duration !== null && duration > 180) add('The video runs ' + duration + ' seconds, so it is not a Short.', 'Shorts stop at 3 minutes; anything longer will not appear in the Shorts feed.');
  if (duration !== null && duration < 8) add('The video runs only ' + duration + ' seconds.', 'Very short videos are easy to scroll past; give it at least 15 seconds.');
  const thumbnails = snippet.thumbnails || {};
  if (!thumbnails.maxres) add('There is no high-resolution thumbnail. The API cannot tell a custom thumbnail from an automatic one, so check it in Studio.', 'Pick a frame with the ball and the player in it; automatic frames are usually the weakest.');
  if (!Number(statistics.viewCount || 0)) add('No views yet.', 'Share the link once in a community post or a short comment thread; the first hundred views decide the next ones.');
}

async function auditChannel(args) {
  const limit = Math.min(Math.max(Number(args && args.limit) || 50, 1), 200);
  const channel = await myChannel('snippet,statistics,contentDetails,brandingSettings');
  const uploads = channel.contentDetails && channel.contentDetails.relatedPlaylists && channel.contentDetails.relatedPlaylists.uploads;
  const channelFindings = [];
  const channelSnippet = channel.snippet || {};
  const branding = channel.brandingSettings || {};
  if (!String(channelSnippet.description || '').trim()) channelFindings.push({ issue: 'The channel has no description.', fix: 'Write two sentences on what the channel is and who it is for; it shows on the channel page and in search.' });
  if (!String((branding.channel && branding.channel.keywords) || '').trim()) channelFindings.push({ issue: 'The channel has no keywords.', fix: 'Add 5 to 10 channel keywords in Studio: football, shorts, highlights, and the leagues you cover.' });
  if (!String((branding.image && branding.image.bannerExternalUrl) || '').trim()) channelFindings.push({ issue: 'The channel has no banner.', fix: 'Add a banner in Studio; it is the first thing a new visitor sees.' });

  let videos = [];
  if (uploads) {
    const ids = [];
    let pageToken = '';
    while (ids.length < limit) {
      const params = { part: 'contentDetails', playlistId: uploads, maxResults: 50 };
      if (pageToken) params.pageToken = pageToken;
      const page = await apiCall('/playlistItems', params);
      const batch = (page.items || []).map((item) => item.contentDetails && item.contentDetails.videoId).filter(Boolean);
      batch.forEach((id) => { if (ids.indexOf(id) === -1) ids.push(id); });
      pageToken = page.nextPageToken || '';
      if (!pageToken || !batch.length) break;
    }
    videos = await videosById(ids.slice(0, limit), 'snippet,status,statistics,contentDetails');
  }

  const findings = [];
  videos.forEach((video) => auditVideo(video, findings));
  const privateCount = videos.filter((video) => (video.status && video.status.privacyStatus) === 'private').length;
  const byVideo = {};
  findings.forEach((finding) => {
    byVideo[finding.video_id] = (byVideo[finding.video_id] || 0) + 1;
  });
  const worst = Object.keys(byVideo)
    .map((id) => ({ video_id: id, issues: byVideo[id] }))
    .sort((a, b) => b.issues - a.issues)
    .slice(0, 5);

  const statistics = channel.statistics || {};
  return {
    channel: {
      title: channelSnippet.title || '',
      subscribers: Number(statistics.subscriberCount || 0),
      videos: Number(statistics.videoCount || 0),
      views: Number(statistics.viewCount || 0)
    },
    checked: videos.length,
    private_videos: privateCount,
    channel_findings: channelFindings,
    finding_count: findings.length,
    findings: findings.slice(0, 120),
    findings_omitted: Math.max(0, findings.length - 120),
    most_issues: worst,
    note: findings.length
      ? 'Each finding names one video and one fix. Work down most_issues first: those videos need the most help.'
      : 'Nothing to fix in the ' + videos.length + ' videos checked.'
  };
}

// ---------- dispatch ----------

const HANDLERS = {
  auth_setup: authSetup,
  auth_begin: authBegin,
  auth_check: authCheck,
  auth_status: authStatus,
  auth_forget: authForget,
  channel_overview: channelOverview,
  list_videos: listVideos,
  get_video: getVideo,
  upload_video: uploadVideo,
  upload_continue: uploadContinue,
  upload_status: uploadStatus,
  update_video: updateVideo,
  set_thumbnail: setThumbnail,
  schedule_publish: schedulePublish,
  delete_video: deleteVideo,
  audit_channel: auditChannel
};

const TOOLS = [
  {
    "name": "auth_setup",
    "description": "Find the OAuth client JSON that was downloaded from the Google Cloud console and save its client id and secret on the phone. Looks in Downloads for a client_secret*.json file unless a path is given. Run this once, before auth_begin.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "path": {
          "type": "string",
          "description": "Full path to the client_secret JSON, if it is not in Downloads."
        }
      },
      "additionalProperties": false
    }
  },
  {
    "name": "auth_begin",
    "description": "Start connecting to YouTube and return a short code and the page to enter it on. The person opens the page on any device, types the code and approves; then run auth_check.",
    "inputSchema": {
      "type": "object",
      "properties": {},
      "additionalProperties": false
    }
  },
  {
    "name": "auth_check",
    "description": "Check once whether the code from auth_begin has been approved. Returns pending while it has not, and the channel once it has. Safe to call again; it respects Google's polling interval.",
    "inputSchema": {
      "type": "object",
      "properties": {},
      "additionalProperties": false
    }
  },
  {
    "name": "auth_status",
    "description": "Report whether YouTube is connected, which channel it is, and whether the saved connection still works. Use it when a call fails with a connection error.",
    "inputSchema": {
      "type": "object",
      "properties": {},
      "additionalProperties": false
    }
  },
  {
    "name": "auth_forget",
    "description": "Disconnect YouTube by deleting the saved tokens. Set forget_client to also delete the saved Google client, which means running auth_setup again.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "forget_client": {
          "type": "boolean",
          "description": "Also delete the saved client id and secret. Default false."
        }
      },
      "additionalProperties": false
    }
  },
  {
    "name": "channel_overview",
    "description": "Channel totals (subscribers, views, video count) plus the most recent uploads with views, likes, comments, duration and privacy, and the average views of those uploads.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "recent": {
          "type": "integer",
          "description": "How many recent uploads to include, 1 to 50. Default 10."
        }
      },
      "additionalProperties": false
    }
  },
  {
    "name": "list_videos",
    "description": "List the channel's videos, newest first, optionally filtered by a word in the title or description. Searches the channel's own uploads, not all of YouTube, so it stays cheap.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "query": {
          "type": "string",
          "description": "Word or phrase to match in the title or description. Case does not matter."
        },
        "limit": {
          "type": "integer",
          "description": "How many matches to return, 1 to 100. Default 20."
        },
        "scan": {
          "type": "integer",
          "description": "How many recent uploads to look through, 1 to 500. Default 200."
        }
      },
      "additionalProperties": false
    }
  },
  {
    "name": "get_video",
    "description": "Everything about one video: title, description, tags, category, privacy, publish time, views, likes, comments, duration and links to watch and edit it.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "video_id": {
          "type": "string",
          "description": "The video id, as returned by list_videos or channel_overview."
        }
      },
      "required": [
        "video_id"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "upload_video",
    "description": "Upload a video file from the phone as a private video, with title, description, tags, category and an optional thumbnail. Refuses any privacy other than private. If the upload is too big for one call it returns uploading:true and the next call is upload_continue, which resumes rather than restarting.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "path": {
          "type": "string",
          "description": "Video file on the phone, for example /sdcard/Download/clip.mp4."
        },
        "title": {
          "type": "string",
          "description": "Video title, 100 characters at most."
        },
        "description": {
          "type": "string",
          "description": "Description. The first line is what search shows."
        },
        "tags": {
          "type": "array",
          "items": {
            "type": "string"
          },
          "description": "Tags, up to 500 characters in total when joined."
        },
        "category_id": {
          "type": "string",
          "description": "YouTube category id. 17 is Sports."
        },
        "thumbnail_path": {
          "type": "string",
          "description": "Image on the phone to use as the thumbnail, JPEG or PNG."
        },
        "made_for_kids": {
          "type": "boolean",
          "description": "Whether YouTube should mark this as made for kids. Default false."
        }
      },
      "required": [
        "path",
        "title"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "upload_continue",
    "description": "Resume the upload that upload_video left unfinished. It asks YouTube how much arrived and continues from there, so nothing is sent twice. Run it until the reply says uploaded.",
    "inputSchema": {
      "type": "object",
      "properties": {},
      "additionalProperties": false
    }
  },
  {
    "name": "upload_status",
    "description": "Report how far an unfinished upload has got, in bytes and percent, without sending anything.",
    "inputSchema": {
      "type": "object",
      "properties": {},
      "additionalProperties": false
    }
  },
  {
    "name": "update_video",
    "description": "Change a video's title, description, tags, category or default language, and return the before and after. It cannot change privacy: any privacy or publish-time argument is refused.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "video_id": {
          "type": "string",
          "description": "The video to edit."
        },
        "title": {
          "type": "string",
          "description": "New title, 100 characters at most."
        },
        "description": {
          "type": "string",
          "description": "New description."
        },
        "tags": {
          "type": "array",
          "items": {
            "type": "string"
          },
          "description": "New tags. This replaces the old list."
        },
        "category_id": {
          "type": "string",
          "description": "New category id. 17 is Sports."
        },
        "default_language": {
          "type": "string",
          "description": "Language code for the title and description, for example en."
        }
      },
      "required": [
        "video_id"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "set_thumbnail",
    "description": "Set a video's custom thumbnail from an image on the phone. JPEG or PNG, up to 50 MB.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "video_id": {
          "type": "string",
          "description": "The video to set the thumbnail on."
        },
        "path": {
          "type": "string",
          "description": "Image file on the phone."
        }
      },
      "required": [
        "video_id",
        "path"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "schedule_publish",
    "description": "Set a time at which YouTube will publish a private video by itself. This is the only tool here that leads to a video going public, so it needs the video's exact current title and the confirmation word yes-publish-at-this-time. The reply states plainly that YouTube will publish it at that minute.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "video_id": {
          "type": "string",
          "description": "The private video to schedule."
        },
        "publish_at": {
          "type": "string",
          "description": "ISO 8601 date and time with a time zone offset, for example 2026-12-28T18:00:00+05:30. Must be at least five minutes ahead."
        },
        "confirm_title": {
          "type": "string",
          "description": "The video's exact current title, as read from get_video."
        },
        "confirm_publish": {
          "type": "string",
          "description": "Must be exactly yes-publish-at-this-time."
        }
      },
      "required": [
        "video_id",
        "publish_at",
        "confirm_title",
        "confirm_publish"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "delete_video",
    "description": "Permanently delete one video. Requires the video's exact current title as confirmation and returns the id and title it deleted. Refuses lists and bulk requests.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "video_id": {
          "type": "string",
          "description": "The single video to delete."
        },
        "confirm_title": {
          "type": "string",
          "description": "The video's exact current title, as read from get_video."
        }
      },
      "required": [
        "video_id",
        "confirm_title"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "audit_channel",
    "description": "Check the channel and its recent videos for concrete, fixable problems: titles too long, short or all capitals, descriptions with no selling first line, missing or repeated tags, the default category, videos over three minutes that will not be Shorts, missing high-resolution thumbnails, and channel description, keywords and banner. Returns one issue and one fix per line, worst videos first.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "limit": {
          "type": "integer",
          "description": "How many recent videos to check, 1 to 200. Default 50."
        }
      },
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


function argValue(name) {
  const args = process.argv.slice(2);
  const inline = args.find((arg) => arg.startsWith('--' + name + '='));
  const index = args.indexOf('--' + name);
  if (inline) return inline.slice(name.length + 3);
  if (index !== -1 && args[index + 1]) return args[index + 1];
  return '';
}

const STATE = resolveStateDir('youtube-studio');
const TOKEN_FILE = argValue('token') ? expandHome(argValue('token')) : nodePath.join(STATE, 'token.json');
const CLIENT_FILE = argValue('client') ? expandHome(argValue('client')) : '';
const VIDEO_FILE = argValue('video') ? expandHome(argValue('video')) : '';

const stateStore = createStore(nodePath.join(STATE, 'state.json'));
const tokenStore = createStore(TOKEN_FILE);
const TOKEN_KEYS = ['yt_client', 'yt_tokens', 'yt_device'];

function splitKeys(keys) {
  const list = Array.isArray(keys) ? keys : [keys];
  return {
    secret: list.filter((key) => TOKEN_KEYS.indexOf(key) !== -1),
    ordinary: list.filter((key) => TOKEN_KEYS.indexOf(key) === -1)
  };
}

const storage = {
  get: async (keys) => {
    if (keys === undefined || keys === null) {
      return Object.assign({}, await stateStore.get(null), await tokenStore.get(null));
    }
    const parts = splitKeys(keys);
    const out = {};
    if (parts.secret.length) Object.assign(out, await tokenStore.get(parts.secret));
    if (parts.ordinary.length) Object.assign(out, await stateStore.get(parts.ordinary));
    return out;
  },
  set: async (values) => {
    const secret = {};
    const ordinary = {};
    Object.keys(values || {}).forEach((key) => {
      if (TOKEN_KEYS.indexOf(key) !== -1) secret[key] = values[key];
      else ordinary[key] = values[key];
    });
    if (Object.keys(secret).length) await tokenStore.set(secret);
    if (Object.keys(ordinary).length) await stateStore.set(ordinary);
  },
  remove: async (keys) => {
    const parts = splitKeys(keys);
    if (parts.secret.length) await tokenStore.remove(parts.secret);
    if (parts.ordinary.length) await stateStore.remove(parts.ordinary);
  }
};

const files = Object.assign(createFiles(), {
  readBase64: async (target) => fs.readFileSync(expandHome(target)).toString('base64'),
  list: async (target, limit) => {
    const dir = expandHome(target);
    if (!fs.existsSync(dir)) throw new Error('No such directory: ' + dir);
    return fs.readdirSync(dir, { withFileTypes: true }).slice(0, limit || 500).map((entry) => {
      const full = nodePath.join(dir, entry.name);
      const info = fs.statSync(full);
      return { name: entry.name, path: full, isFile: entry.isFile(), isDirectory: entry.isDirectory(), size: info.size, modified: info.mtimeMs };
    });
  }
});

configure({
  storage: storage,
  files: files,
  fetch: (url, options) => globalThis.fetch(url, options),
  defaultClientPath: CLIENT_FILE,
  defaultVideoPath: VIDEO_FILE
});

const SERVICE = { name: 'youtube-studio', version: '0.2.0', tools: TOOLS, call: callTool };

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

