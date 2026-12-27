// News Studio MCP server. This is a template: build.mjs concatenates the core
// into it and writes news-mcp.mjs, which is the file people run.
//
// Nothing in here needs npm. The only thing it asks for is a state directory,
// and it has a default for that.

import fs from 'node:fs';
import nodePath from 'node:path';
import os from 'node:os';
import readline from 'node:readline';

const SERVER_NAME = 'news-studio';
const SERVER_VERSION = '0.3.0';

// __CORE__

// ---------- state directory ----------

function stateDir() {
  const fromArg = process.argv.slice(2).find((arg) => arg.startsWith('--state='));
  const fromFlag = process.argv.indexOf('--state') !== -1 ? process.argv[process.argv.indexOf('--state') + 1] : null;
  const chosen = (fromArg ? fromArg.slice('--state='.length) : null) || fromFlag || process.env.NEWS_STUDIO_STATE || nodePath.join(os.homedir(), '.news-studio');
  if (!chosen || typeof chosen !== 'string') throw new Error('The state directory must be a path');
  const expanded = chosen === '~' ? os.homedir() : (chosen.startsWith('~/') ? nodePath.join(os.homedir(), chosen.slice(2)) : chosen);
  return nodePath.resolve(expanded);
}

const STATE = stateDir();
const STATE_FILE = nodePath.join(STATE, 'state.json');
const DRAFT_DIR = nodePath.join(STATE, 'drafts');

// ---------- host ----------

let cache = null;
let writeChain = Promise.resolve();

function loadState() {
  if (cache) return cache;
  try {
    const text = fs.readFileSync(STATE_FILE, 'utf8');
    const parsed = JSON.parse(text);
    cache = parsed && typeof parsed === 'object' ? parsed : {};
  } catch (err) {
    cache = {};
  }
  return cache;
}

function persist() {
  const snapshot = JSON.stringify(cache, null, 2);
  writeChain = writeChain.then(() => {
    fs.mkdirSync(STATE, { recursive: true });
    const temp = STATE_FILE + '.' + process.pid + '.tmp';
    fs.writeFileSync(temp, snapshot);
    fs.renameSync(temp, STATE_FILE);
  }, () => {});
  return writeChain;
}

const nodeHost = {
  storage: {
    get: async (keys) => {
      const state = loadState();
      const wanted = Array.isArray(keys) ? keys : [keys];
      const out = {};
      wanted.forEach((key) => {
        if (state[key] !== undefined) out[key] = JSON.parse(JSON.stringify(state[key]));
      });
      return out;
    },
    set: async (values) => {
      const state = loadState();
      Object.keys(values || {}).forEach((key) => {
        state[key] = JSON.parse(JSON.stringify(values[key]));
      });
      await persist();
    }
  },
  files: {
    stat: async (target) => {
      const info = fs.statSync(expand(target));
      return { path: info.isFile() ? expand(target) : expand(target), size: info.size, modified: info.mtimeMs, isFile: info.isFile() };
    },
    write: async ({ path: target, data }) => {
      const full = expand(target);
      fs.mkdirSync(nodePath.dirname(full), { recursive: true });
      fs.writeFileSync(full, data, 'utf8');
      return { path: full };
    }
  },
  fetch: (url, options) => globalThis.fetch(url, options),
  draftDir: DRAFT_DIR
};

function expand(target) {
  const text = String(target);
  if (text === '~') return os.homedir();
  if (text.startsWith('~/')) return nodePath.join(os.homedir(), text.slice(2));
  return nodePath.resolve(text);
}

configure(nodeHost);
fs.mkdirSync(DRAFT_DIR, { recursive: true });

const SERVICE = { name: SERVER_NAME, version: SERVER_VERSION, tools: NEWS_TOOLS, call: callTool };

// __TRANSPORT__
