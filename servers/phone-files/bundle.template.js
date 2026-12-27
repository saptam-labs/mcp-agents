// Phone Files MCP server. build.mjs concatenates the core and the shared host
// pieces into this file and writes the single file people run. No npm.
//
// Command line:
//   node files-mcp.mjs [--root DIR ...] [--state DIR]
// Every path it touches must sit inside one of the roots; the default root is
// your home directory.

import fs from 'node:fs';
import nodePath from 'node:path';
import os from 'node:os';
import readline from 'node:readline';

// __CORE__

// __HOST__

function argValues(name) {
  const args = process.argv.slice(2);
  const out = [];
  args.forEach((arg, index) => {
    if (arg === '--' + name && args[index + 1]) out.push(args[index + 1]);
    if (arg.startsWith('--' + name + '=')) out.push(arg.slice(name.length + 3));
  });
  return out;
}

const ROOTS = (argValues('root').length ? argValues('root') : [os.homedir()]).map(expandHome);

function inside(target) {
  const full = nodePath.resolve(expandHome(target));
  const allowed = ROOTS.some((root) => full === root || full.startsWith(root.endsWith(nodePath.sep) ? root : root + nodePath.sep));
  if (!allowed) {
    const refusal = new Error('That path is outside the folders this server may touch (' + ROOTS.join(', ') + '): ' + target);
    refusal.forbidden = true;
    throw refusal;
  }
  return full;
}

function walk(dir, recursive, limit, out) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    throw new Error('Could not list ' + dir + ': ' + String((err && err.message) || err));
  }
  for (const entry of entries) {
    if (out.length >= limit) return out;
    const full = nodePath.join(dir, entry.name);
    let info = null;
    try {
      info = fs.statSync(full);
    } catch (err) {
      continue;
    }
    out.push({ name: entry.name, path: full, isFile: info.isFile(), isDirectory: info.isDirectory(), size: info.size, modified: info.mtimeMs });
    if (recursive && entry.isDirectory()) walk(full, recursive, limit, out);
    if (out.length >= limit) return out;
  }
  return out;
}

const files = {
  stat: async (target) => {
    const full = inside(target);
    const info = fs.statSync(full);
    return { path: full, size: info.size, modified: info.mtimeMs, isFile: info.isFile() };
  },
  read: async (target, encoding) => fs.readFileSync(inside(target), encoding === 'base64' ? 'base64' : 'utf8'),
  write: async ({ path: target, data, encoding, append }) => {
    const full = inside(target);
    fs.mkdirSync(nodePath.dirname(full), { recursive: true });
    const payload = encoding === 'base64' ? Buffer.from(String(data), 'base64') : String(data);
    if (append) fs.appendFileSync(full, payload);
    else fs.writeFileSync(full, payload);
    return { path: full };
  },
  list: async (target, options) => {
    const opts = options || {};
    const full = inside(target);
    return walk(full, Boolean(opts.recursive), Number(opts.limit) || 200, []);
  }
};

const STATE = resolveStateDir('phone-files');
const store = createStore(nodePath.join(STATE, 'state.json'));

configure({ files: files, storage: store });

const SERVICE = { name: 'phone-files', version: '0.3.0', tools: TOOLS, call: callTool };

// __TRANSPORT__
