// YouTube Studio MCP server. build.mjs concatenates the core and the shared
// host pieces into this file and writes the single file people run. No npm.
//
// Command line:
//   node youtube-mcp.mjs --client client_secret.json --token token.json [--video FILE] [--state DIR]

import fs from 'node:fs';
import nodePath from 'node:path';
import os from 'node:os';
import readline from 'node:readline';

// __HTTP__

// __CORE__

// __HOST__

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

// __TRANSPORT__
