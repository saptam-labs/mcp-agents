#!/usr/bin/env node
// mcp2cli MCP server. Generated from packages/cli-core/index.js by build.mjs.
// Single file, no dependencies, no npm install. Run it with: node mcp2cli.mjs
// No state directory: it writes only the files you ask it to write.
// mcp2cli. This is a template: build.mjs concatenates two cores into it and
// writes mcp2cli.mjs, which is the file people run.
//
// It reads an MCP server's tool list and writes a command line tool plus a
// SKILL.md. It needs no npm install and no build step on the user's side.
//
// The discovery half (where the client configs are, how to read them) is
// packages/doctor-core/index.js, inlined rather than copied: one machine, one
// idea of where a config lives.

import fs from 'node:fs';
import nodePath from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import readline from 'node:readline';

const SERVER_NAME = 'mcp2cli';
const CLI_VERSION_FOR_BANNER = '0.1.0';

// MCP Doctor core: find the MCP configs on a machine, check the servers they
// point at, and say what is broken, wasteful or unsafe about them.
//
// Why this exists: a December 2026 sweep of 23,142 public MCP configs found
// about 300 that start packages which do not exist on npm
// (https://github.com/modelcontextprotocol/servers/issues/6018). A config that
// is wrong does not fail loudly; the agent just loses the tool.
//
// No host APIs live here. The bundle supplies, through configure(host):
//   fs.readFile, fs.writeFile, fs.exists, fs.stat, fs.readdir
//   home()                       the home directory
//   platform                     'darwin' | 'win32' | 'linux'
//   env                          the process environment
//   which(bin)                   absolute path of a binary, or null
//   probe(entry, timeoutMs)      start the server, list its tools
//   packageExists(kind, name)    'npm' | 'pypi' -> true | false | null (unknown)
//   diff(oldText, newText, label) a unified diff, supplied by the bundle so the
//                                algorithm exists once

const VERSION = '0.1.0';
const CHARS_PER_TOKEN = 4;
const PROBE_TIMEOUT_MS = 8000;
const TOOL_TOKENS_WARN = 1200;
const SERVER_TOKENS_WARN = 4000;
const SERVER_TOKENS_FAIL = 12000;
const BASELINE_FILE = '.mcp-doctor.json';

// A tool that claims to be read-only but is named like a write is the kind of
// thing that turns an audit into a surprise. These are the verbs that count.
const MUTATING = /(^|[^a-z])(create|update|delete|remove|write|send|post|put|patch|upload|publish|move|rename|drop|insert|apply|commit|merge|close|archive|invite|revoke|set|run|execute|install|uninstall|start|stop|restart|kill|reset|clear|truncate)([^a-z]|$)/i;

// Client config locations. A project root is scanned as well, because half the
// configs people actually hit are committed next to the code.
const CLIENTS = [
  {
    id: 'claude-code',
    label: 'Claude Code',
    files: [{ path: '~/.claude.json', format: 'json', key: 'mcpServers' }],
    project: ['.mcp.json']
  },
  {
    id: 'claude-desktop',
    label: 'Claude Desktop',
    files: [{
      path: {
        darwin: '~/Library/Application Support/Claude/claude_desktop_config.json',
        win32: '~/AppData/Roaming/Claude/claude_desktop_config.json',
        linux: '~/.config/Claude/claude_desktop_config.json'
      },
      format: 'json',
      key: 'mcpServers'
    }],
    project: []
  },
  {
    id: 'cursor',
    label: 'Cursor',
    files: [{ path: '~/.cursor/mcp.json', format: 'json', key: 'mcpServers' }],
    project: ['.cursor/mcp.json']
  },
  {
    id: 'vscode',
    label: 'VS Code',
    files: [{
      path: {
        darwin: '~/Library/Application Support/Code/User/mcp.json',
        win32: '~/AppData/Roaming/Code/User/mcp.json',
        linux: '~/.config/Code/User/mcp.json'
      },
      format: 'json',
      key: 'servers'
    }],
    project: ['.vscode/mcp.json']
  },
  {
    id: 'windsurf',
    label: 'Windsurf',
    files: [{ path: '~/.codeium/windsurf/mcp_config.json', format: 'json', key: 'mcpServers' }],
    project: []
  },
  {
    id: 'codex',
    label: 'Codex',
    files: [{ path: '~/.codex/config.toml', format: 'toml', key: 'mcp_servers' }],
    project: []
  }
];

// The one class of fix that is unambiguous: a config starts an npm package that
// the project moved off npm. Each replacement is checked against the registry
// before it is applied, and only when the registry answers.
const KNOWN_REPLACEMENTS = {
  '@modelcontextprotocol/server-fetch': { runner: 'uvx', target: 'mcp-server-fetch' },
  '@modelcontextprotocol/server-git': { runner: 'uvx', target: 'mcp-server-git' },
  '@modelcontextprotocol/server-sqlite': { runner: 'uvx', target: 'mcp-server-sqlite' },
  '@modelcontextprotocol/server-time': { runner: 'uvx', target: 'mcp-server-time' },
  '@modelcontextprotocol/server-memory': { runner: 'uvx', target: 'mcp-server-memory' }
};

let HOST = null;

function configure(host) {
  const supplied = host || {};
  HOST = {
    fs: supplied.fs || {},
    home: supplied.home || (() => '.'),
    platform: supplied.platform || 'linux',
    env: supplied.env || {},
    which: supplied.which || (() => null),
    probe: supplied.probe || (async () => ({ ok: false, error: 'this build cannot start servers' })),
    packageExists: supplied.packageExists || (async () => null),
    stateDir: supplied.stateDir || '.',
    diff: supplied.diff || null
  };
  return HOST;
}

function host() {
  if (!HOST) configure(null);
  return HOST;
}

// ---------- paths ----------

function expandHome(target) {
  const text = String(target);
  const homeDir = host().home();
  if (text === '~') return homeDir;
  if (text.startsWith('~/')) return joinPath(homeDir, text.slice(2));
  return text;
}

function joinPath(base, rest) {
  const left = String(base || '');
  const right = String(rest || '');
  if (!left) return right;
  if (!right) return left;
  const sep = left.indexOf('\\') !== -1 && left.indexOf('/') === -1 ? '\\' : '/';
  return left.replace(/[\\/]+$/, '') + sep + right.replace(/^[\\/]+/, '');
}

function dirName(target) {
  const text = String(target);
  const index = Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\'));
  return index <= 0 ? text.slice(0, index + 1) || '.' : text.slice(0, index);
}

function baseName(target) {
  const text = String(target);
  const index = Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\'));
  return index === -1 ? text : text.slice(index + 1);
}

// ---------- config parsing ----------

function stripJsonComments(text) {
  // Configs in the wild carry // comments and trailing commas even though JSON
  // forbids both. Refusing them would make the tool useless on real machines.
  let out = '';
  let inString = false;
  let inLine = false;
  let inBlock = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];
    if (inLine) {
      if (ch === '\n') { inLine = false; out += ch; }
      continue;
    }
    if (inBlock) {
      if (ch === '*' && next === '/') { inBlock = false; i += 1; }
      continue;
    }
    if (inString) {
      out += ch;
      if (ch === '\\') { out += next === undefined ? '' : next; i += 1; continue; }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; out += ch; continue; }
    if (ch === '/' && next === '/') { inLine = true; i += 1; continue; }
    if (ch === '/' && next === '*') { inBlock = true; i += 1; continue; }
    out += ch;
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}

function normaliseServer(name, raw) {
  const entry = { name: name, command: '', args: [], env: {}, cwd: '', url: '', raw: raw };
  if (!raw || typeof raw !== 'object') return entry;
  if (typeof raw.command === 'string') entry.command = raw.command;
  if (Array.isArray(raw.args)) entry.args = raw.args.map((value) => String(value));
  if (raw.env && typeof raw.env === 'object' && !Array.isArray(raw.env)) {
    Object.keys(raw.env).forEach((key) => { entry.env[key] = String(raw.env[key]); });
  }
  if (typeof raw.cwd === 'string') entry.cwd = raw.cwd;
  if (typeof raw.url === 'string') entry.url = raw.url;
  if (typeof raw.serverUrl === 'string') entry.url = raw.serverUrl;
  if (!entry.command && raw.transport && typeof raw.transport === 'object') {
    if (typeof raw.transport.command === 'string') entry.command = raw.transport.command;
    if (Array.isArray(raw.transport.args)) entry.args = raw.transport.args.map((value) => String(value));
  }
  return entry;
}

function parseJsonConfig(text, key) {
  const parsed = JSON.parse(stripJsonComments(text));
  const block = (key && parsed && parsed[key]) || (parsed && parsed.mcpServers) || (parsed && parsed.servers) || {};
  if (!block || typeof block !== 'object' || Array.isArray(block)) return [];
  return Object.keys(block).map((name) => normaliseServer(name, block[name]));
}

// A deliberately small TOML reader: enough for Codex's [mcp_servers.name]
// tables, and honest about it. Anything it cannot read is reported, not guessed.
function parseTomlConfig(text, key) {
  const table = key || 'mcp_servers';
  const servers = [];
  const byName = {};
  let current = null;
  let currentKey = null;
  const lines = String(text).split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const header = trimmed.match(/^\[([^\]]+)\]$/);
    if (header) {
      const path = header[1].trim().split('.');
      if (path[0] === table && path.length >= 2) {
        const name = path[1].replace(/^["']|["']$/g, '');
        current = byName[name] || (byName[name] = { name: name, command: '', args: [], env: {}, cwd: '', url: '' });
        currentKey = path[2] || null;
        if (!servers.some((item) => item.name === name)) servers.push(current);
      } else {
        current = null;
        currentKey = null;
      }
      continue;
    }
    if (!current) continue;
    const pair = trimmed.match(/^([A-Za-z0-9_\-."']+)\s*=\s*(.+)$/);
    if (!pair) continue;
    const name = pair[1].replace(/^["']|["']$/g, '');
    let value = pair[2].trim();
    if (value.startsWith('[')) {
      const items = value.replace(/^\[|\]$/g, '').split(',').map((part) => part.trim()).filter(Boolean)
        .map((part) => part.replace(/^["']|["']$/g, ''));
      if (currentKey === 'env') current.env[name] = items.join(',');
      else current.args = items;
      continue;
    }
    value = value.replace(/\s+#.*$/, '').replace(/^["']|["']$/g, '');
    if (currentKey === 'env') current.env[name] = value;
    else if (name === 'command') current.command = value;
    else if (name === 'args') current.args = [value];
    else if (name === 'cwd') current.cwd = value;
    else if (name === 'url') current.url = value;
  }
  return servers;
}

// ---------- discovery ----------

function clientFiles(client) {
  return client.files.map((file) => {
    const target = typeof file.path === 'string' ? file.path : (file.path[host().platform] || file.path.linux || '');
    return { client: client.id, label: client.label, path: expandHome(target), format: file.format, key: file.key };
  });
}

async function discover(options) {
  const opts = options || {};
  const wanted = Array.isArray(opts.clients) && opts.clients.length
    ? CLIENTS.filter((client) => opts.clients.indexOf(client.id) !== -1)
    : CLIENTS;
  const roots = Array.isArray(opts.roots) ? opts.roots.slice() : [];
  const found = [];
  const missing = [];

  for (const client of wanted) {
    for (const file of clientFiles(client)) {
      const exists = await host().fs.exists(file.path);
      if (exists) found.push(Object.assign({ scope: 'user' }, file));
      else missing.push(Object.assign({ scope: 'user' }, file));
    }
    for (const relative of client.project || []) {
      for (const root of roots) {
        const full = joinPath(expandHome(root), relative);
        if (await host().fs.exists(full)) found.push({ client: client.id, label: client.label, path: full, format: 'json', key: client.id === 'vscode' ? 'servers' : 'mcpServers', scope: 'project' });
      }
    }
  }
  return { found: found, missing: missing };
}

async function readConfig(file) {
  const text = await host().fs.readFile(file.path);
  if (file.format === 'toml') return { text: text, servers: parseTomlConfig(text, file.key) };
  return { text: text, servers: parseJsonConfig(text, file.key) };
}

// ---------- package names ----------

function packageOf(entry) {
  const command = baseName(String(entry.command || '')).replace(/\.(cmd|exe|bat)$/i, '');
  if (command === 'npx' || command === 'npm' || command === 'pnpm' || command === 'yarn' || command === 'bunx') {
    const args = entry.args.slice();
    if (command === 'npm' && args[0] !== 'exec' && args[0] !== 'x') return null;
    let name = null;
    for (let i = 0; i < args.length; i += 1) {
      const arg = args[i];
      if (arg === 'exec' || arg === 'x' || arg === 'dlx') continue;
      if (arg === '-y' || arg === '--yes' || arg === '-q' || arg === '--quiet') continue;
      if (arg === '-p' || arg === '--package') { name = args[i + 1] || null; continue; }
      if (arg.startsWith('--package=')) { name = arg.slice('--package='.length); continue; }
      if (arg.startsWith('-')) continue;
      name = arg;
      break;
    }
    if (!name) return null;
    return { kind: 'npm', name: name.replace(/@[^@/]*$/, (match) => (match.length > 1 && name.indexOf('/') === -1 ? '' : (name.lastIndexOf('@') > 0 ? match : ''))) };
  }
  if (command === 'uvx' || command === 'uv' || command === 'pipx') {
    const args = entry.args.slice();
    let name = null;
    for (let i = 0; i < args.length; i += 1) {
      const arg = args[i];
      if (arg === 'run' || arg === 'tool' || arg === 'run-tool' || arg === '--from') continue;
      if (arg.startsWith('--from=')) { name = arg.slice('--from='.length); continue; }
      if (arg.startsWith('-')) continue;
      name = arg;
      break;
    }
    if (!name) return null;
    return { kind: 'pypi', name: name.replace(/\[.*\]$/, '').replace(/==.*$/, '').replace(/@.*$/, '') };
  }
  return null;
}

function npmNameOf(spec) {
  const text = String(spec || '');
  if (text.startsWith('@')) {
    const slash = text.indexOf('/');
    if (slash === -1) return text;
    const rest = text.slice(slash + 1);
    const at = rest.indexOf('@');
    return at === -1 ? text : text.slice(0, slash + 1 + at);
  }
  const at = text.indexOf('@');
  return at === -1 ? text : text.slice(0, at);
}

// ---------- checks ----------

function tokenEstimate(text) {
  return Math.ceil(String(text || '').length / CHARS_PER_TOKEN);
}

function toolTokens(tool) {
  return tokenEstimate(JSON.stringify(tool || {}));
}

function placeholderNames(text) {
  const names = [];
  const pattern = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Z][A-Z0-9_]*)/g;
  let match = pattern.exec(String(text || ''));
  while (match) {
    names.push(match[1] || match[2]);
    match = pattern.exec(String(text || ''));
  }
  return names;
}

function isReadOnlyClaim(tool) {
  const annotations = (tool && tool.annotations) || {};
  return annotations.readOnlyHint === true || annotations.readOnly === true;
}

function check(id, status, detail, extra) {
  return Object.assign({ id: id, status: status, detail: detail }, extra || {});
}

async function checkEntry(entry, context) {
  const ctx = context || {};
  const timeoutMs = ctx.timeoutMs || PROBE_TIMEOUT_MS;
  const checks = [];
  const pkg = packageOf(entry);

  // 1. Does the thing it starts exist at all?
  if (entry.url && !entry.command) {
    checks.push(check('remote-endpoint', 'pass', 'This entry is a remote URL, so there is no local package to check: ' + entry.url));
  } else if (!entry.command) {
    checks.push(check('command', 'fail', 'The entry has no command and no url, so nothing can start it'));
  } else if (pkg) {
    if (ctx.offline === true) {
      checks.push(check('package-exists', 'skip', 'Offline, so ' + pkg.name + ' was not checked against ' + pkg.kind + '. A missing package is the most common dead config, so run online when you can.'));
      return finishEntry(entry, checks, []);
    }
    const exists = await host().packageExists(pkg.kind, pkg.name);
    if (exists === true) checks.push(check('package-exists', 'pass', pkg.kind + ' package ' + pkg.name + ' exists'));
    else if (exists === false) {
      checks.push(check('package-exists', 'fail', pkg.kind + ' package ' + pkg.name + ' does not exist. This config starts nothing, and the agent loses the tool without an error.', { package: pkg }));
    } else checks.push(check('package-exists', 'skip', 'The registry could not be reached, so ' + pkg.name + ' was not checked (run again online)'));
  } else {
    const resolved = String(entry.command).indexOf('/') !== -1 || String(entry.command).indexOf('\\') !== -1
      ? (await host().fs.exists(expandHome(entry.command)) ? expandHome(entry.command) : null)
      : host().which(baseName(entry.command));
    if (resolved) checks.push(check('binary-exists', 'pass', 'Found ' + baseName(entry.command) + ' at ' + resolved));
    else checks.push(check('binary-exists', 'fail', 'The command ' + entry.command + ' is not on PATH and is not a file, so this server cannot start'));
  }

  // 2. Environment placeholders the config never fills in.
  const envText = [entry.args.join(' '), Object.keys(entry.env).map((key) => key + '=' + entry.env[key]).join(' ')].join(' ');
  const placeholders = placeholderNames(envText);
  const missingEnv = [];
  placeholders.forEach((name) => {
    const set = Object.prototype.hasOwnProperty.call(entry.env, name) && String(entry.env[name] || '').length > 0 && placeholderNames(entry.env[name]).indexOf(name) === -1;
    if (!set && !host().env[name]) missingEnv.push(name);
  });
  if (missingEnv.length) checks.push(check('missing-env', 'fail', 'These variables are referenced but empty: ' + missingEnv.join(', ') + '. The server starts and then fails on the first call.', { names: missingEnv }));
  else if (placeholders.length) checks.push(check('missing-env', 'pass', 'Every referenced variable has a value'));

  // 3. Start it and read the tool list. This is the check that catches a dead
  //    config that passes every static check.
  let tools = [];
  const shouldStart = ctx.start !== false;
  if (entry.command && !entry.url && shouldStart) {
    const probed = await host().probe(entry, timeoutMs);
    if (!probed.ok) {
      checks.push(check('starts', 'fail', probed.error || 'The server did not answer', { stderr: (probed.stderr || '').slice(-800) }));
    } else {
      tools = Array.isArray(probed.tools) ? probed.tools : [];
      checks.push(check('starts', 'pass', 'Started and answered in ' + (probed.ms || 0) + ' ms'));
      if (!tools.length) checks.push(check('tools-list', 'fail', 'It started but exposes no tools, so there is nothing for the agent to call'));
      else checks.push(check('tools-list', 'pass', tools.length + ' tool' + (tools.length === 1 ? '' : 's') + ' exposed'));
    }
  }

  // 4. Tool shapes: a tool the model cannot call correctly is a tool that does
  //    not exist, from the model's point of view.
  const badSchema = tools.filter((tool) => !tool || typeof tool.name !== 'string' || !tool.name
    || typeof tool.description !== 'string' || tool.description.trim().length < 12
    || !tool.inputSchema || tool.inputSchema.type !== 'object');
  if (tools.length) {
    if (badSchema.length) checks.push(check('tool-schema', 'fail', 'These tools have no usable name, description or object schema: ' + badSchema.map((tool) => (tool && tool.name) || '(unnamed)').join(', ')));
    else checks.push(check('tool-schema', 'pass', 'Every tool has a name, a description and an object schema'));
  }

  // 5. A tool that says read-only but is named like a write.
  const lies = tools.filter((tool) => isReadOnlyClaim(tool) && MUTATING.test(String(tool.name || '').replace(/_/g, ' ')));
  if (lies.length) checks.push(check('readonly-claim', 'warn', 'These tools declare readOnlyHint but are named like writes: ' + lies.map((tool) => tool.name).join(', ') + '. A client that trusts the hint may run them without asking.', { tools: lies.map((tool) => tool.name) }));
  else if (tools.length) checks.push(check('readonly-claim', 'pass', 'No tool contradicts its own readOnlyHint'));

  // 6. Token cost of the tool surface. This is what people feel as "the agent
  //    got dumber after I added a server".
  if (tools.length) {
    const total = tools.reduce((sum, tool) => sum + toolTokens(tool), 0);
    const expensive = tools.filter((tool) => toolTokens(tool) > TOOL_TOKENS_WARN).map((tool) => ({ name: tool.name, tokens: toolTokens(tool) }));
    if (total > SERVER_TOKENS_FAIL) checks.push(check('token-cost', 'fail', 'This server\'s tool definitions cost about ' + total + ' tokens on every request, before any result. Trim the descriptions or split the server.', { tokens: total, expensive: expensive }));
    else if (total > SERVER_TOKENS_WARN) checks.push(check('token-cost', 'warn', 'This server\'s tool definitions cost about ' + total + ' tokens on every request. That is a lot to carry for what it does.', { tokens: total, expensive: expensive }));
    else checks.push(check('token-cost', 'pass', 'Tool definitions cost about ' + total + ' tokens', { tokens: total, expensive: expensive }));
  }

  return finishEntry(entry, checks, tools);
}

function finishEntry(entry, checks, tools) {
  return {
    name: entry.name,
    command: entry.command,
    args: entry.args,
    url: entry.url,
    checks: checks,
    tools: tools.map((tool) => ({ name: tool.name, tokens: toolTokens(tool), read_only: isReadOnlyClaim(tool) }))
  };
}

function duplicateTools(entries) {
  const seen = {};
  entries.forEach((entry) => {
    (entry.tools || []).forEach((tool) => {
      const key = tool.name;
      if (!seen[key]) seen[key] = [];
      seen[key].push(entry.name);
    });
  });
  return Object.keys(seen).filter((key) => seen[key].length > 1).map((key) => ({ tool: key, servers: seen[key] }));
}

function summarise(entries) {
  const summary = { servers: entries.length, failures: 0, warnings: 0, skipped: 0 };
  entries.forEach((entry) => {
    (entry.checks || []).forEach((item) => {
      if (item.status === 'fail') summary.failures += 1;
      else if (item.status === 'warn') summary.warnings += 1;
      else if (item.status === 'skip') summary.skipped += 1;
    });
  });
  summary.verdict = summary.failures ? 'fail' : (summary.warnings ? 'warn' : 'pass');
  return summary;
}

async function checkAll(configs, options) {
  const opts = options || {};
  const out = [];
  for (const config of configs) {
    const parsed = await readConfig(config);
    const entries = [];
    for (const entry of parsed.servers) {
      entries.push(await checkEntry(entry, opts));
    }
    const duplicates = duplicateTools(entries);
    if (duplicates.length) {
      entries.forEach((entry) => {
        const mine = duplicates.filter((dupe) => dupe.servers.indexOf(entry.name) !== -1);
        if (mine.length) {
          entry.checks.push(check('duplicate-tools', 'warn', 'These tool names also exist in another server on this machine, so the model has to guess which one to call: ' + mine.map((dupe) => dupe.tool + ' (also in ' + dupe.servers.filter((name) => name !== entry.name).join(', ') + ')').join('; '), { duplicates: mine }));
        }
      });
    }
    out.push({ client: config.client, label: config.label, path: config.path, scope: config.scope, entries: entries, summary: summarise(entries) });
  }
  return out;
}

// ---------- drift against the last clean run ----------

// A baseline lives in the state directory, not next to the config: the config
// may be in a repository the person does not want a tool writing into. Pass
// --baseline PATH (or the baseline argument) to keep it beside the config.
function baselinePath(configPath, override) {
  if (override) return expandHome(override);
  const safe = String(configPath).replace(/[^A-Za-z0-9._-]+/g, '_').slice(-120);
  return joinPath(joinPath(host().stateDir, 'baselines'), safe + '.json');
}

async function readBaseline(configPath, override) {
  const file = baselinePath(configPath, override);
  if (!(await host().fs.exists(file))) return { file: file, servers: null };
  try {
    const parsed = JSON.parse(await host().fs.readFile(file));
    return { file: file, servers: (parsed && parsed.servers) || null };
  } catch (err) {
    return { file: file, servers: null, error: String((err && err.message) || err) };
  }
}

async function writeBaseline(configPath, results, override) {
  const file = baselinePath(configPath, override);
  const servers = {};
  results.forEach((entry) => {
    servers[entry.name] = (entry.tools || []).map((tool) => tool.name).sort();
  });
  await host().fs.writeFile(file, JSON.stringify({ version: 1, written_at: new Date().toISOString(), servers: servers }, null, 2) + '\n');
  return file;
}

function driftChecks(results, baseline) {
  if (!baseline || !baseline.servers) return [];
  const notes = [];
  results.forEach((entry) => {
    const before = baseline.servers[entry.name];
    if (!before) { notes.push(check('tool-drift', 'warn', 'This server is new since the last recorded run')); return; }
    const now = (entry.tools || []).map((tool) => tool.name);
    const removed = before.filter((name) => now.indexOf(name) === -1);
    const added = now.filter((name) => before.indexOf(name) === -1);
    if (removed.length || added.length) {
      notes.push(check('tool-drift', 'fail', 'The tools changed since the last recorded run: ' + (removed.length ? 'gone: ' + removed.join(', ') : '') + (removed.length && added.length ? '; ' : '') + (added.length ? 'new: ' + added.join(', ') : '') + '. Prompts and skills that name the old tools now fail.', { removed: removed, added: added }));
    } else {
      notes.push(check('tool-drift', 'pass', 'The tool list matches the last recorded run'));
    }
  });
  return notes;
}

// ---------- fixes ----------

function fixPlan(configText, config, results, options) {
  const opts = options || {};
  const plan = [];
  results.forEach((entry) => {
    const failed = (entry.checks || []).find((item) => item.id === 'package-exists' && item.status === 'fail');
    if (!failed || !failed.package) return;
    const replacement = KNOWN_REPLACEMENTS[failed.package.name];
    if (!replacement) return;
    const oldArgs = entry.args.slice();
    const newArgs = oldArgs.filter((arg) => arg !== '-y' && arg !== '--yes');
    // Drop the flags that ran the runner, then the package spec itself. What is
    // left is what the server was given, and that is what the fix keeps.
    while (newArgs.length && newArgs[0].startsWith('-')) newArgs.shift();
    if (newArgs.length) newArgs.shift();
    plan.push({
      server: entry.name,
      field: 'command',
      from: entry.command + ' ' + oldArgs.join(' '),
      to: replacement.runner + ' ' + [replacement.target].concat(newArgs).join(' '),
      reason: failed.package.name + ' does not exist; the same server is published as the ' + replacement.runner + ' package ' + replacement.target,
      replacement: replacement
    });
  });
  return plan;
}

// Find the { ... } object that belongs to a named server, string-aware so a
// brace inside a description cannot end it early.
function objectSliceFor(text, key) {
  const needle = '"' + key + '"';
  const at = text.indexOf(needle);
  if (at === -1) return null;
  const start = text.indexOf('{', at);
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return { start: start, end: i + 1 };
    }
  }
  return null;
}

function replaceArgsArray(slice, parts) {
  const match = slice.match(/"args"\s*:\s*\[/);
  if (!match) return slice;
  const start = match.index + match[0].length - 1;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < slice.length; i += 1) {
    const ch = slice[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === '[') depth += 1;
    else if (ch === ']') {
      depth -= 1;
      if (depth === 0) {
        const replacement = '[' + parts.map((part) => JSON.stringify(part)).join(', ') + ']';
        return slice.slice(0, start) + replacement + slice.slice(i + 1);
      }
    }
  }
  return slice;
}

function applyFixes(configText, config, plan) {
  let text = configText;
  if (config.format === 'toml') {
    // A TOML edit is a line rewrite per server. Kept narrow on purpose: only the
    // command line and the args array of the named table.
    plan.forEach((change) => {
      const parts = change.to.split(' ');
      const runner = parts.shift();
      const table = '[' + (config.key || 'mcp_servers') + '.' + change.server + ']';
      const start = text.indexOf(table);
      if (start === -1) return;
      const end = text.indexOf('\n[', start + table.length);
      const slice = text.slice(start, end === -1 ? text.length : end);
      const next = slice
        .replace(/^command\s*=.*$/m, 'command = "' + runner + '"')
        .replace(/^args\s*=.*$/m, 'args = [' + parts.map((part) => '"' + part + '"').join(', ') + ']');
      text = text.slice(0, start) + next + text.slice(end === -1 ? text.length : end);
    });
    return text;
  }
  // A JSON config is edited in place, not re-serialised: a two-line change
  // should show up as a two-line diff, and the person's formatting is theirs.
  plan.forEach((change) => {
    const slice = objectSliceFor(text, change.server);
    if (!slice) return;
    const parts = change.to.split(' ');
    const runner = parts.shift();
    let edited = text.slice(slice.start, slice.end);
    edited = edited.replace(/("command"\s*:\s*)"(?:[^"\\]|\\.)*"/, (match, prefix) => prefix + JSON.stringify(runner));
    edited = replaceArgsArray(edited, parts);
    text = text.slice(0, slice.start) + edited + text.slice(slice.end);
  });
  return text;
}

// ---------- report ----------

function lineForCheck(item) {
  const mark = item.status === 'fail' ? 'FAIL' : (item.status === 'warn' ? 'WARN' : (item.status === 'skip' ? 'SKIP' : 'ok'));
  return '  ' + mark.padEnd(4) + ' ' + item.id + ': ' + item.detail;
}

function reportLines(report) {
  const lines = [];
  lines.push('MCP Doctor ' + report.version + ' — ' + report.summary.servers + ' server(s) in ' + report.configs.length + ' config(s)');
  report.configs.forEach((config) => {
    lines.push('');
    lines.push(config.label + '  ' + config.path);
    if (!config.entries.length) { lines.push('  (no servers)'); return; }
    config.entries.forEach((entry) => {
      lines.push('  ' + entry.name + '  ' + (entry.command || entry.url || '(nothing to run)') + ' ' + (entry.args || []).join(' '));
      entry.checks.forEach((item) => lines.push(lineForCheck(item)));
    });
  });
  lines.push('');
  lines.push('Verdict: ' + report.summary.verdict.toUpperCase() + ' — ' + report.summary.failures + ' failure(s), ' + report.summary.warnings + ' warning(s), ' + report.summary.skipped + ' skipped');
  return lines;
}

// ---------- MCP tools ----------

const DOCTOR_TOOLS = [
  {
    name: 'doctor_scan',
    description: 'List the MCP config files on this machine and the servers each one starts. Use it first: it answers where the configs are and what is configured, without starting anything.',
    inputSchema: {
      type: 'object',
      properties: {
        roots: { type: 'array', items: { type: 'string' }, description: 'Extra project directories to look in, for .mcp.json, .cursor/mcp.json and .vscode/mcp.json. Defaults to the current directory.' },
        clients: { type: 'array', items: { type: 'string', enum: ['claude-code', 'claude-desktop', 'cursor', 'vscode', 'windsurf', 'codex'] }, description: 'Only look at these clients. Default: all of them.' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'doctor_check',
    description: 'Check the servers in the MCP configs: does the package exist, does the command run, does the server start and list tools, are the tools well described, do any claim to be read-only while named like a write, how many tokens the tool surface costs, and whether two servers expose the same tool. Starts each server once, so it is the check that catches a config that looks fine and is dead.',
    inputSchema: {
      type: 'object',
      properties: {
        config_path: { type: 'string', description: 'Check this one config file instead of every config found.' },
        clients: { type: 'array', items: { type: 'string' }, description: 'Only check these clients.' },
        roots: { type: 'array', items: { type: 'string' }, description: 'Project directories to look in for project-level configs.' },
        offline: { type: 'boolean', description: 'Do not contact npm or PyPI. Package existence is then reported as skipped, not guessed.' },
        timeout_ms: { type: 'number', description: 'How long to wait for one server to answer, in milliseconds. Default 8000.' },
        record_baseline: { type: 'boolean', description: 'Record the tool list as the baseline, so a later run reports which tools were added or removed.' },
        baseline: { type: 'string', description: 'Where the baseline file lives. Default: a file in the state directory, so nothing is written next to the config.' }
      },
      additionalProperties: false
    }
  },
  {
    name: 'doctor_fix',
    description: 'Plan the fixes that are unambiguous: a config that starts an npm package the project moved off npm. Prints a diff first and writes nothing unless apply is true. Anything it cannot decide is reported, never guessed.',
    inputSchema: {
      type: 'object',
      properties: {
        config_path: { type: 'string', description: 'The config file to fix.' },
        apply: { type: 'boolean', description: 'Write the change. Without it the tool only shows the diff. A .bak copy is written first.' },
        offline: { type: 'boolean', description: 'Do not contact the registry. A fix whose replacement cannot be verified is reported but not applied.' }
      },
      required: ['config_path'],
      additionalProperties: false
    }
  }
];

function validateArgs(tool, args) {
  const schema = tool.inputSchema;
  const value = args || {};
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('arguments must be an object');
  Object.keys(value).forEach((key) => {
    if (!Object.prototype.hasOwnProperty.call(schema.properties, key)) throw new Error('unknown argument: ' + key);
  });
  (schema.required || []).forEach((key) => {
    if (value[key] === undefined) throw new Error('missing required argument: ' + key);
  });
  Object.keys(value).forEach((key) => {
    const prop = schema.properties[key];
    if (value[key] === undefined || value[key] === null) return;
    if (prop.type === 'array' && !Array.isArray(value[key])) throw new Error(key + ' must be an array');
    if (prop.type === 'boolean' && typeof value[key] !== 'boolean') throw new Error(key + ' must be true or false');
    if (prop.type === 'number' && !Number.isFinite(Number(value[key]))) throw new Error(key + ' must be a number');
    if (prop.type === 'string' && typeof value[key] !== 'string') throw new Error(key + ' must be a string');
  });
  return value;
}

async function scanReport(args) {
  const opts = validateArgs(DOCTOR_TOOLS[0], args);
  const roots = Array.isArray(opts.roots) && opts.roots.length ? opts.roots : ['.'];
  const discovered = await discover({ clients: opts.clients, roots: roots });
  const configs = [];
  for (const file of discovered.found) {
    let servers = [];
    let error = null;
    try {
      const parsed = await readConfig(file);
      servers = parsed.servers;
    } catch (err) {
      error = String((err && err.message) || err);
    }
    configs.push({
      client: file.client,
      label: file.label,
      path: file.path,
      scope: file.scope,
      format: file.format,
      error: error,
      servers: servers.map((entry) => ({ name: entry.name, command: entry.command, args: entry.args, url: entry.url }))
    });
  }
  return {
    version: VERSION,
    roots: roots,
    configs: configs,
    not_found: discovered.missing.map((file) => ({ client: file.client, path: file.path })),
    note: configs.length ? undefined : 'No MCP config found. Pass roots for project-level configs, or clients to narrow the search.'
  };
}

async function checkReport(args) {
  const opts = validateArgs(DOCTOR_TOOLS[1], args);
  const roots = Array.isArray(opts.roots) && opts.roots.length ? opts.roots : ['.'];
  let configs = [];
  if (opts.config_path) {
    const path = expandHome(opts.config_path);
    if (!(await host().fs.exists(path))) throw new Error('No config file at ' + path);
    const format = /\.toml$/i.test(path) ? 'toml' : 'json';
    configs.push({ client: 'file', label: 'Config file', path: path, scope: 'file', format: format, key: format === 'toml' ? 'mcp_servers' : 'mcpServers' });
  } else {
    const discovered = await discover({ clients: opts.clients, roots: roots });
    configs = discovered.found;
  }
  if (!configs.length) throw new Error('No MCP config found to check');

  const results = await checkAll(configs, { timeoutMs: opts.timeout_ms || PROBE_TIMEOUT_MS, offline: opts.offline === true });

  // Drift is only meaningful against a baseline the person chose to record.
  for (const config of results) {
    const baseline = await readBaseline(config.path, opts.baseline);
    const notes = driftChecks(config.entries, baseline.servers ? baseline : null);
    notes.forEach((note, index) => {
      if (config.entries[index]) config.entries[index].checks.push(note);
    });
    if (opts.record_baseline) {
      config.baseline_written = await writeBaseline(config.path, config.entries, opts.baseline);
      config.summary = summarise(config.entries);
    }
  }

  const summary = { servers: 0, failures: 0, warnings: 0, skipped: 0, verdict: 'pass' };
  results.forEach((config) => {
    summary.servers += config.summary.servers;
    summary.failures += config.summary.failures;
    summary.warnings += config.summary.warnings;
    summary.skipped += config.summary.skipped;
  });
  summary.verdict = summary.failures ? 'fail' : (summary.warnings ? 'warn' : 'pass');
  return { version: VERSION, configs: results, summary: summary };
}

async function fixReport(args) {
  const opts = validateArgs(DOCTOR_TOOLS[2], args);
  const path = expandHome(opts.config_path);
  if (!(await host().fs.exists(path))) throw new Error('No config file at ' + path);
  const format = /\.toml$/i.test(path) ? 'toml' : 'json';
  const config = { client: 'file', label: 'Config file', path: path, scope: 'file', format: format, key: format === 'toml' ? 'mcp_servers' : 'mcpServers' };
  const text = await host().fs.readFile(path);

  // A fix only needs to know what the config points at, so it does not start
  // anything. That keeps it fast and safe on a machine whose servers hang, and
  // it means a fix has no side effects of its own.
  const results = await checkAll([config], { start: false, offline: opts.offline === true });
  const plan = fixPlan(text, config, results[0].entries, opts);

  if (!plan.length) {
    return { version: VERSION, path: path, changes: [], applied: false, diff: '', note: 'Nothing unambiguous to fix. Every failure here needs a human decision.' };
  }

  // A replacement is only applied when the registry confirmed the replacement
  // exists. Offline runs show the plan and say why they stopped.
  for (const change of plan) {
    if (opts.offline === true) { change.verified = false; continue; }
    const exists = await host().packageExists(change.replacement.runner === 'uvx' ? 'pypi' : 'npm', change.replacement.target);
    change.verified = exists === true;
  }

  const plannedAfter = applyFixes(text, config, plan);
  const diff = host().diff ? host().diff(text, plannedAfter, path) : '(this build cannot print a diff)';
  const allVerified = plan.every((change) => change.verified === true);

  let applied = false;
  let backup = null;
  if (opts.apply === true && allVerified) {
    backup = path + '.bak';
    await host().fs.writeFile(backup, text);
    await host().fs.writeFile(path, plannedAfter);
    applied = true;
  }

  const unverified = plan.filter((change) => change.verified !== true).map((change) => change.server);
  const note = applied
    ? 'Applied. The .bak file holds the previous content.'
    : (allVerified
      ? 'Not applied: pass apply true to write this diff.'
      : 'Not applied: the replacement for ' + unverified.join(', ') + ' could not be verified against its registry, so nothing was written.');

  return { version: VERSION, path: path, changes: plan, applied: applied, backup: backup, diff: diff, note: note };
}

async function callTool(name, args) {
  if (name === 'doctor_scan') return scanReport(args || {});
  if (name === 'doctor_check') return checkReport(args || {});
  if (name === 'doctor_fix') return fixReport(args || {});
  throw new Error('Unknown tool: ' + name);
}


// mcp2cli core: read an MCP server's tool list and write two things a person
// can use without an MCP client - a command line tool with one subcommand per
// tool, and a SKILL.md that describes the same tools for a client that only
// understands skills.
//
// Why this exists: a server is only useful to an agent that speaks MCP and is
// willing to carry its tool definitions in context. A CLI is usable by anyone
// with a terminal, and a skill is usable by a client that reads files. Both are
// generated from the same tool list, so they cannot drift from the server.
//
// This core does not talk to the protocol itself. It reuses the discovery and
// probe that packages/doctor-core/index.js already has (build.mjs inlines that
// core into this bundle), so there is one implementation of "find the configs"
// and one of "start a server and ask for its tools".
//
// No host APIs live here. The bundle supplies, through configure(host):
//   fs.readFile, fs.writeFile, fs.exists
//   home(), platform, env
//   probe(entry, timeoutMs)  start the server, list its tools
//   which(bin)

const CLI_VERSION = '0.1.0';
const CLI_PROBE_TIMEOUT_MS = 15000;
const DESTRUCTIVE_HINT = 'destructiveHint';
// Verbs that mean "this writes" when a tool carries no annotations at all. The
// doctor's list covers the usual ones; these are the ones a tool that saves or
// overwrites something tends to use, and they are added here rather than there
// so the doctor's own behaviour does not change under it.
const CLI_WRITE_VERBS = /(^|[^a-z])(save|store|record|overwrite|replace|modify|edit|schedule|cancel|reset|clear|upload|rename)([^a-z]|$)/i;

// ---------- small helpers ----------

// A command line typed by a person: "npx -y @scope/server --flag" and quotes
// that mean what they look like. No shell is involved, so nothing is expanded.
function splitCommand(text) {
  const parts = [];
  let current = '';
  let quote = null;
  const source = String(text || '');
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ' ' || ch === '\t') {
      if (current) { parts.push(current); current = ''; }
    } else {
      current += ch;
    }
  }
  if (current) parts.push(current);
  return parts;
}

function oneLine(text, limit) {
  const flat = String(text || '').replace(/\s+/g, ' ').trim();
  const max = limit || 160;
  return flat.length > max ? flat.slice(0, max - 1) + '…' : flat;
}

function isDestructive(tool) {
  const annotations = (tool && tool.annotations) || {};
  if (annotations[DESTRUCTIVE_HINT] === true) return true;
  if (annotations.readOnlyHint === true) return false;
  // No hint at all: fall back to the verb. A tool named delete_thing with no
  // annotations is exactly the case a guard is for.
  const spaced = String((tool && tool.name) || '').replace(/[_-]/g, ' ');
  return MUTATING.test(spaced) || CLI_WRITE_VERBS.test(spaced);
}

function toolArguments(tool) {
  const schema = (tool && tool.inputSchema) || {};
  const properties = (schema && schema.properties) || {};
  const required = Array.isArray(schema.required) ? schema.required : [];
  return Object.keys(properties).map((name) => {
    const prop = properties[name] || {};
    return {
      name: name,
      type: prop.type || (prop.anyOf ? 'any' : 'string'),
      required: required.indexOf(name) !== -1,
      description: oneLine(prop.description || '', 200)
    };
  });
}

function toolSummary(tool) {
  return {
    name: tool.name,
    description: oneLine(tool.description || '', 400),
    destructive: isDestructive(tool),
    arguments: toolArguments(tool),
    schema: tool.inputSchema || { type: 'object', properties: {} }
  };
}

// ---------- resolving which server to read ----------

async function findInConfigFile(pathToConfig, wantedName) {
  const file = { path: expandHome(pathToConfig), format: /\.toml$/i.test(pathToConfig) ? 'toml' : 'json', key: null };
  const read = await readConfig(file);
  const servers = read.servers || [];
  if (!servers.length) return { error: 'No MCP servers found in ' + file.path + '. The file is there, but nothing in it looks like a server entry.' };
  if (wantedName) {
    const match = servers.find((server) => server.name === wantedName);
    if (!match) return { error: 'No server named ' + wantedName + ' in ' + file.path + '. It has: ' + servers.map((server) => server.name).join(', ') + '.' };
    return { entry: match, source: file.path };
  }
  if (servers.length === 1) return { entry: servers[0], source: file.path };
  return { error: 'That config has ' + servers.length + ' servers, so name one with --name: ' + servers.map((server) => server.name).join(', ') + '.' };
}

async function findInClients(wantedName, clients) {
  const discovered = await discover({ clients: clients && clients.length ? clients : undefined, roots: [] });
  const hits = [];
  for (const file of discovered.found) {
    let read = null;
    try {
      read = await readConfig(file);
    } catch (err) {
      continue;
    }
    (read.servers || []).forEach((server) => {
      if (!wantedName || server.name === wantedName) hits.push({ entry: server, source: file.path, client: file.client });
    });
  }
  if (!hits.length) {
    return { error: wantedName
      ? 'No server named ' + wantedName + ' in any config found on this machine. Run with --scan to see what is there, or pass --config PATH.'
      : 'No MCP server found in any config on this machine. Pass --config PATH, or --server "command args".' };
  }
  if (hits.length === 1) return hits[0];
  return { error: 'That name appears in ' + hits.length + ' configs: ' + hits.map((hit) => hit.source).join(', ') + '. Pass --config PATH to pick one.' };
}

async function resolveEntry(options) {
  const opts = options || {};
  if (opts.server) {
    const parts = splitCommand(opts.server);
    if (!parts.length) return { error: '--server needs a command to run, for example: --server "node ./news-mcp.mjs".' };
    const fileArg = parts.slice(1).find((part) => !part.startsWith('-') && /[\\/]|\.(mjs|js|cjs|py|sh|rb)$/i.test(part));
    const derived = fileArg ? baseName(fileArg).replace(/\.[^.]+$/, '') : baseName(parts[0]).replace(/\.(exe|cmd|bat)$/i, '');
    return {
      entry: { name: opts.name || derived, command: parts[0], args: parts.slice(1), env: {}, cwd: '', url: '' },
      source: 'the --server value'
    };
  }
  if (opts.config) return findInConfigFile(opts.config, opts.name);
  return findInClients(opts.name, opts.clients);
}

// ---------- reading the tool list ----------

async function inspectEntry(entry, timeoutMs) {
  if (entry.url && !entry.command) {
    return { error: 'That server is a remote URL (' + entry.url + '). This generates a CLI by starting the server over stdio, and a remote HTTP server cannot be started that way. Point it at a command instead.' };
  }
  if (!entry.command) return { error: 'That entry has no command, so there is nothing to start.' };
  const limit = Number(timeoutMs) > 0 ? Number(timeoutMs) : CLI_PROBE_TIMEOUT_MS;
  const probed = await host().probe(entry, limit);
  if (!probed.ok) return { error: 'Could not read ' + [entry.command].concat(entry.args || []).join(' ') + ': ' + (probed.error || 'the server did not answer') };
  const tools = Array.isArray(probed.tools) ? probed.tools : [];
  if (!tools.length) return { error: 'The server started but exposes no tools, so there is nothing to generate.' };
  const unnamed = tools.filter((tool) => !tool || typeof tool.name !== 'string' || !tool.name);
  if (unnamed.length) return { error: 'The server returned ' + unnamed.length + ' tool(s) with no name, which cannot become subcommands.' };
  return { tools: tools, ms: probed.ms || 0 };
}

// ---------- the generated CLI ----------

// The generated file is a standalone program: no imports from this repository,
// no npm, one copyable file. Everything it needs about the server and the tools
// is written into it as JSON.
function buildCliSource(entry, tools, meta) {
  const info = meta || {};
  const payload = {
    server: { command: entry.command, args: entry.args, env: entry.env || {}, cwd: entry.cwd || '' },
    tools: tools.map(toolSummary)
  };
  const name = info.name || entry.name || 'mcp-cli';
  const lines = [];
  lines.push('#!/usr/bin/env node');
  lines.push('// ' + name + ': a command line tool for the MCP server ' + (entry.command || '') + ' ' + (entry.args || []).join(' '));
  lines.push('// Generated by mcp2cli ' + CLI_VERSION + ' on ' + (info.generatedAt || new Date().toISOString().slice(0, 10)) + '.');
  lines.push('// One subcommand per MCP tool. JSON in, JSON out. No dependencies.');
  lines.push('//');
  lines.push('//   node ' + name + '.mjs --list');
  lines.push('//   node ' + name + '.mjs <tool> --json \'{"key":"value"}\'');
  lines.push('//   node ' + name + '.mjs <tool> --schema');
  lines.push('//   node ' + name + '.mjs --version');
  lines.push('');
  lines.push('import { spawn } from \'node:child_process\';');
  lines.push('');
  lines.push('const MCP2CLI = ' + JSON.stringify({ generatedBy: 'mcp2cli', version: CLI_VERSION, generatedAt: info.generatedAt || new Date().toISOString() }, null, 2) + ';');
  lines.push('const SERVER = ' + JSON.stringify(payload.server, null, 2) + ';');
  lines.push('const TOOLS = ' + JSON.stringify(payload.tools, null, 2) + ';');
  lines.push('');
  lines.push(GENERATED_RUNTIME);
  return lines.join('\n') + '\n';
}

// The runtime half of the generated CLI. It is written as a plain string so the
// generator and the generated file cannot disagree about quoting.
const GENERATED_RUNTIME = [
  'function findTool(name) {',
  '  return TOOLS.find((tool) => tool.name === name) || null;',
  '}',
  '',
  'function usage() {',
  '  const rows = TOOLS.map((tool) => {',
  '    const args = tool.arguments.map((arg) => (arg.required ? \'<\' + arg.name + \'>\' : \'[\' + arg.name + \']\')).join(\' \');',
  '    return \'  \' + (tool.name + \' \' + args).padEnd(38) + \'  \' + (tool.destructive ? \'(changes things, needs --yes) \' : \'\') + tool.description;',
  '  });',
  '  return [',
  '    \'Usage: node \' + process.argv[1] + \' <tool> [options]\',',
  '    \'\',',
  '    \'Tools:\',',
  '  ].concat(rows, [',
  '    \'\',',
  '    \'Options:\',',
  '    \'  --json <object>    the tool arguments, as JSON (or - to read them from stdin)\',',
  '    \'  --arg key=value    one argument at a time, for values without quotes in them\',',
  '    \'  --schema           print this tool\\\'s argument schema instead of calling it\',',
  '    \'  --list             print every tool as JSON\',',
  '    \'  --raw              print the whole MCP result, not just the text\',',
  '    \'  --yes              allow a tool marked destructive to run\',',
  '    \'  --timeout <ms>     how long to wait for the server (default 60000)\',',
  '    \'  --help             this text\',',
  '    \'\',',
  '    \'Exit codes: 0 ok, 1 the tool failed, 2 the command was wrong.\'',
  '  ]).join(\'\\n\');',
  '}',
  '',
  'function parseArgs(argv) {',
  '  const out = { args: {}, json: null, schema: false, list: false, raw: false, yes: false, timeout: 60000, help: false, version: false, tool: null, problem: null };',
  '  for (let i = 0; i < argv.length; i += 1) {',
  '    const token = argv[i];',
  '    if (token === \'--list\') out.list = true;',
  '    else if (token === \'--schema\') out.schema = true;',
  '    else if (token === \'--raw\') out.raw = true;',
  '    else if (token === \'--yes\' || token === \'-y\') out.yes = true;',
  '    else if (token === \'--help\' || token === \'-h\') out.help = true;',
  '    else if (token === \'--version\' || token === \'-V\') out.version = true;',
  '    else if (token === \'--json\') { out.json = argv[i + 1] === undefined ? null : argv[i + 1]; i += 1; }',
  '    else if (token.startsWith(\'--json=\')) out.json = token.slice(7);',
  '    else if (token === \'--arg\') {',
  '      const pair = argv[i + 1] || \'\';',
  '      i += 1;',
  '      const at = pair.indexOf(\'=\');',
  '      if (at === -1) out.problem = \'--arg needs key=value, and got "\' + pair + \'"\';',
  '      else out.args[pair.slice(0, at)] = pair.slice(at + 1);',
  '    } else if (token === \'--timeout\') { out.timeout = Number(argv[i + 1]) || 60000; i += 1; }',
  '    else if (token.startsWith(\'-\') && token !== \'-\') out.problem = \'Unknown option: \' + token;',
  '    else if (!out.tool) out.tool = token;',
  '    else out.problem = \'Unexpected extra argument: \' + token;',
  '  }',
  '  return out;',
  '}',
  '',
  'function startServer() {',
  '  return new Promise((resolve, reject) => {',
  '    const isWindowsScript = process.platform === \'win32\' && /\\.(cmd|bat)$/i.test(SERVER.command || \'\');',
  '    let child = null;',
  '    try {',
  '      child = spawn(SERVER.command, SERVER.args, {',
  '        cwd: SERVER.cwd || undefined,',
  '        env: Object.assign({}, process.env, SERVER.env || {}),',
  '        stdio: [\'pipe\', \'pipe\', \'pipe\'],',
  '        shell: isWindowsScript',
  '      });',
  '    } catch (err) {',
  '      reject(new Error(\'Could not start \' + SERVER.command + \': \' + String((err && err.message) || err)));',
  '      return;',
  '    }',
  '    const pending = new Map();',
  '    let buffer = \'\';',
  '    let stderr = \'\';',
  '    let nextId = 1;',
  '    child.stderr.on(\'data\', (chunk) => { stderr = (stderr + chunk.toString()).slice(-2000); });',
  '    child.stdout.on(\'data\', (chunk) => {',
  '      buffer += chunk.toString();',
  '      let at = buffer.indexOf(\'\\n\');',
  '      while (at !== -1) {',
  '        const line = buffer.slice(0, at).trim();',
  '        buffer = buffer.slice(at + 1);',
  '        if (line) {',
  '          let message = null;',
  '          try { message = JSON.parse(line); } catch (err) { message = null; }',
  '          if (message && pending.has(message.id)) {',
  '            const settle = pending.get(message.id);',
  '            pending.delete(message.id);',
  '            settle(message);',
  '          }',
  '        }',
  '        at = buffer.indexOf(\'\\n\');',
  '      }',
  '    });',
  '    child.on(\'error\', (err) => {',
  '      const code = err && err.code;',
  '      const text = code === \'ENOENT\' ? \'The command \' + SERVER.command + \' does not exist on this machine.\' : String((err && err.message) || err);',
  '      pending.forEach((settle) => settle({ error: { message: text } }));',
  '      pending.clear();',
  '    });',
  '    child.on(\'exit\', (code) => {',
  '      const text = \'The server exited before answering (code \' + code + \')\' + (stderr ? \'. It said: \' + stderr.trim().split(\'\\n\').slice(-2).join(\' \') : \'\');',
  '      pending.forEach((settle) => settle({ error: { message: text } }));',
  '      pending.clear();',
  '    });',
  '    const ask = (method, params) => new Promise((settle) => {',
  '      const id = nextId++;',
  '      pending.set(id, settle);',
  '      try { child.stdin.write(JSON.stringify({ jsonrpc: \'2.0\', id: id, method: method, params: params }) + \'\\n\'); } catch (err) { settle({ error: { message: \'Could not write to the server: \' + String((err && err.message) || err) } }); }',
  '    });',
  '    const notify = (method, params) => { try { child.stdin.write(JSON.stringify({ jsonrpc: \'2.0\', method: method, params: params }) + \'\\n\'); } catch (err) { /* the exit handler reports it */ } };',
  '    resolve({ child: child, ask: ask, notify: notify, stop: () => { try { child.kill(); } catch (err) { /* already gone */ } } });',
  '  });',
  '}',
  '',
  'function printResult(result, raw) {',
  '  if (raw) { process.stdout.write(JSON.stringify(result, null, 2) + \'\\n\'); return 0; }',
  '  const content = result && Array.isArray(result.content) ? result.content : null;',
  '  if (!content) { process.stdout.write(JSON.stringify(result, null, 2) + \'\\n\'); return 0; }',
  '  const texts = content.filter((item) => item && item.type === \'text\').map((item) => item.text);',
  '  const stream = result.isError ? process.stderr : process.stdout;',
  '  if (texts.length === content.length) {',
  '    const joined = texts.join(\'\\n\');',
  '    let parsed = null;',
  '    try { parsed = JSON.parse(joined); } catch (err) { parsed = null; }',
  '    stream.write((parsed === null ? joined : JSON.stringify(parsed, null, 2)) + \'\\n\');',
  '  } else {',
  '    stream.write(JSON.stringify(result, null, 2) + \'\\n\');',
  '  }',
  '  return result.isError ? 1 : 0;',
  '}',
  '',
  'async function main() {',
  '  const parsed = parseArgs(process.argv.slice(2));',
  '  if (parsed.problem) { process.stderr.write(parsed.problem + \'\\n\\n\' + usage() + \'\\n\'); return 2; }',
  '  if (parsed.version) { process.stdout.write(MCP2CLI.version + \'\\n\'); return 0; }',
  '  if (parsed.list) { process.stdout.write(JSON.stringify(TOOLS, null, 2) + \'\\n\'); return 0; }',
  '  if (parsed.help || !parsed.tool) { process.stdout.write(usage() + \'\\n\'); return parsed.tool ? 0 : 2; }',
  '  const tool = findTool(parsed.tool);',
  '  if (!tool) { process.stderr.write(\'There is no tool called \' + parsed.tool + \' here. Run with --list to see them.\\n\'); return 2; }',
  '  if (parsed.schema) { process.stdout.write(JSON.stringify({ name: tool.name, description: tool.description, inputSchema: tool.schema }, null, 2) + \'\\n\'); return 0; }',
  '  let args = Object.assign({}, parsed.args);',
  '  if (parsed.json !== null) {',
  '    let text = parsed.json;',
  '    if (text === \'-\') {',
  '      const chunks = [];',
  '      for await (const chunk of process.stdin) chunks.push(chunk);',
  '      text = Buffer.concat(chunks).toString(\'utf8\');',
  '    }',
  '    if (!String(text).trim()) { process.stderr.write(\'--json was given nothing to read.\\n\'); return 2; }',
  '    try { args = JSON.parse(text); } catch (err) { process.stderr.write(\'Those arguments are not valid JSON: \' + String((err && err.message) || err) + \'\\n\'); return 2; }',
  '    if (!args || typeof args !== \'object\' || Array.isArray(args)) { process.stderr.write(\'The arguments must be a JSON object, like {"query":"x"}.\\n\'); return 2; }',
  '  }',
  '  if (tool.destructive && !parsed.yes) {',
  '    process.stderr.write(\'The tool \' + tool.name + \' is marked as changing things, so it was not called. Add --yes if that is what you want.\\n\');',
  '    return 2;',
  '  }',
  '  const server = await startServer();',
  '  const timer = setTimeout(() => { server.stop(); }, parsed.timeout);',
  '  try {',
  '    const init = await server.ask(\'initialize\', { protocolVersion: \'2025-06-18\', capabilities: {}, clientInfo: { name: MCP2CLI.generatedBy, version: MCP2CLI.version } });',
  '    if (init && init.error) { process.stderr.write(\'The server refused the connection: \' + (init.error.message || \'no reason given\') + \'\\n\'); return 1; }',
  '    server.notify(\'notifications/initialized\', {});',
  '    const result = await server.ask(\'tools/call\', { name: tool.name, arguments: args });',
  '    if (result && result.error) { process.stderr.write(\'The tool failed: \' + (result.error.message || \'no reason given\') + \'\\n\'); return 1; }',
  '    return printResult(result.result, parsed.raw);',
  '  } finally {',
  '    clearTimeout(timer);',
  '    server.stop();',
  '  }',
  '}',
  '',
  'main().then((code) => process.exit(code)).catch((err) => {',
  '  process.stderr.write(\'mcp2cli generated CLI: \' + String((err && err.message) || err) + \'\\n\');',
  '  process.exit(1);',
  '});',
  ''
].join('\n');

// ---------- the generated SKILL.md ----------

function buildSkillSource(entry, tools, meta) {
  const info = meta || {};
  const name = info.name || entry.name || 'mcp-cli';
  const summaries = tools.map(toolSummary);
  const title = name.replace(/[-_]+/g, ' ').trim();
  const lines = [];
  lines.push('---');
  lines.push('name: ' + name);
  lines.push('description: ' + oneLine(info.description || (title + ': ' + summaries.length + ' tools from an MCP server, called from a terminal.'), 300));
  lines.push('---');
  lines.push('');
  lines.push('# ' + title);
  lines.push('');
  lines.push('This skill drives the MCP server `' + (entry.command || '') + ' ' + (entry.args || []).join(' ') + '` through a generated command line tool, so the tool definitions never have to sit in context. The server is started fresh for each call and stopped after it.');
  lines.push('');
  lines.push('Generated by mcp2cli ' + CLI_VERSION + '. The command line tool sits next to this file as `' + name + '.mjs`.');
  lines.push('');
  lines.push('## How to call a tool');
  lines.push('');
  lines.push('```sh');
  lines.push('node ' + name + '.mjs --list                       # every tool, as JSON');
  lines.push('node ' + name + '.mjs <tool> --schema             # the arguments one tool takes');
  lines.push('node ' + name + '.mjs <tool> --json \'{"key":"value"}\'');
  lines.push('node ' + name + '.mjs <tool> --arg key=value      # for plain values');
  lines.push('echo \'{"key":"value"}\' | node ' + name + '.mjs <tool> --json -');
  lines.push('```');
  lines.push('');
  lines.push('Output is the text the tool returned, or JSON when it returns something else. Exit code 0 means it worked, 1 means the tool failed and said why on stderr, 2 means the command was wrong.');
  lines.push('');
  lines.push('## Tools');
  lines.push('');
  lines.push('| Tool | What it does | Arguments |');
  lines.push('| --- | --- | --- |');
  summaries.forEach((tool) => {
    const args = tool.arguments.length
      ? tool.arguments.map((arg) => '`' + arg.name + '`' + (arg.required ? '' : ' (optional)') + (arg.type !== 'string' ? ' ' + arg.type : '')).join(', ')
      : 'none';
    lines.push('| `' + tool.name + '`' + (tool.destructive ? ' (needs --yes)' : '') + ' | ' + (tool.description || 'no description') + ' | ' + args + ' |');
  });
  lines.push('');
  const destructive = summaries.filter((tool) => tool.destructive);
  if (destructive.length) {
    lines.push('## Tools that change things');
    lines.push('');
    lines.push('These are marked as destructive by the server or named like writes: ' + destructive.map((tool) => '`' + tool.name + '`').join(', ') + '. The generated command line tool refuses them unless `--yes` is passed, so a mistake in a script does not become a change.');
    lines.push('');
  }
  lines.push('## What it does not do');
  lines.push('');
  lines.push('- It does not add context to a conversation: each call starts the server, makes one call, and stops it.');
  lines.push('- It does not invent arguments. Anything a tool does not declare is rejected by the server, not silently dropped.');
  lines.push('- It has no credentials of its own. The server keeps whatever credentials it already had.');
  lines.push('');
  return lines.join('\n');
}

// ---------- generation ----------

// A path in a config is usually relative to the folder the config was written
// in. A generated tool may be run from anywhere, so a relative path that exists
// here and now is written out as an absolute one; anything else is left exactly
// as it was, because guessing would be worse than a clear failure.
function isAbsolutePath(target) {
  return /^([A-Za-z]:[\\/]|[\\/])/.test(String(target || ''));
}

async function absolutiseArgs(entry) {
  const args = [];
  for (const arg of entry.args || []) {
    if (!arg.startsWith('-') && !isAbsolutePath(arg)) {
      const candidate = joinPath(process.cwd(), arg);
      const exists = await host().fs.exists(candidate);
      args.push(exists ? candidate : arg);
    } else {
      args.push(arg);
    }
  }
  return Object.assign({}, entry, { args: args });
}

function cliFileName(name) {
  const cleaned = String(name || 'mcp-cli').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return (cleaned || 'mcp-cli') + '.mjs';
}

async function generate(options) {
  const opts = options || {};
  const resolved = await resolveEntry(opts);
  if (resolved.error) return { error: resolved.error };
  const entry = resolved.entry;
  const inspected = await inspectEntry(entry, opts.timeout_ms);
  if (inspected.error) return { error: inspected.error, entry: entry, source: resolved.source };

  const finalEntry = await absolutiseArgs(entry);
  const name = (opts.name || entry.name || 'mcp-cli').replace(/[^A-Za-z0-9._-]+/g, '-');
  const outDir = expandHome(opts.out || ('.' + pathSep() + name + '-cli'));
  const cliPath = joinPath(outDir, cliFileName(name));
  const skillPath = joinPath(outDir, 'SKILL.md');
  const meta = {
    name: name,
    description: opts.description || oneLine(name + ': ' + inspected.tools.length + ' tools from the MCP server ' + (entry.command || '') + ' — ' + inspected.tools.slice(0, 4).map((tool) => tool.name).join(', ') + (inspected.tools.length > 4 ? ', and more' : ''), 300),
    generatedAt: new Date().toISOString().slice(0, 10)
  };
  const cliText = buildCliSource(finalEntry, inspected.tools, meta);
  const skillText = buildSkillSource(finalEntry, inspected.tools, meta);

  const existing = [];
  for (const target of [cliPath, skillPath]) {
    if (await host().fs.exists(target)) existing.push(target);
  }
  if (existing.length && opts.force !== true) {
    return {
      error: 'These files already exist: ' + existing.join(', ') + '. Nothing was written. Pass --force to replace them.',
      files: existing
    };
  }

  if (opts.dry_run === true) {
    return {
      dry_run: true,
      entry: { name: name, command: finalEntry.command, args: finalEntry.args },
      source: resolved.source,
      tools: inspected.tools.map(toolSummary),
      files: [{ path: cliPath, bytes: cliText.length }, { path: skillPath, bytes: skillText.length }],
      cli: cliText,
      skill: skillText
    };
  }

  const written = [];
  const cliWrite = await host().fs.writeFile(cliPath, cliText);
  written.push({ path: cliWrite && cliWrite.path ? cliWrite.path : cliPath, kind: 'cli', bytes: cliText.length });
  const skillWrite = await host().fs.writeFile(skillPath, skillText);
  written.push({ path: skillWrite && skillWrite.path ? skillWrite.path : skillPath, kind: 'skill', bytes: skillText.length });

  return {
    entry: { name: name, command: finalEntry.command, args: finalEntry.args },
    source: resolved.source,
    out_dir: outDir,
    files: written,
    tools: inspected.tools.map(toolSummary),
    next: 'node ' + cliFileName(name) + ' --list'
  };
}

// ---------- MCP tools ----------

const CLI_TOOLS = [
  {
    name: 'cli_inspect',
    description: 'Connect to an MCP server, read its tool list, and report each tool with its arguments and whether it changes things. Starts the server once and stops it. Changes nothing.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'The server name, as it appears in a client config. Omit it when the config holds only one server.' },
        config_path: { type: 'string', description: 'A specific client config file to read, instead of every config on this machine.' },
        server: { type: 'string', description: 'A command to run instead of a config entry, for example "node ./news-mcp.mjs".' },
        clients: { type: 'array', items: { type: 'string' }, description: 'Limit the search to these clients: claude-code, claude-desktop, cursor, vscode, windsurf, codex.' },
        timeout_ms: { type: 'number', description: 'How long the server may take to answer, in milliseconds. Default 15000.' }
      }
    },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'cli_generate',
    description: 'Write a command line tool with one subcommand per MCP tool, plus a SKILL.md describing the same tools. Writes two files into the output directory and refuses to replace existing ones unless force is true.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'The server name from a client config, and the name used for the generated tool.' },
        config_path: { type: 'string', description: 'A specific client config file to read.' },
        server: { type: 'string', description: 'A command to run instead of a config entry.' },
        clients: { type: 'array', items: { type: 'string' }, description: 'Limit the search to these clients.' },
        out: { type: 'string', description: 'Directory to write into. Default: ./<name>-cli in the current directory.' },
        description: { type: 'string', description: 'The one line description for the SKILL.md front matter.' },
        force: { type: 'boolean', description: 'Replace files that already exist.' },
        dry_run: { type: 'boolean', description: 'Report what would be written, and the full text of both files, without writing anything.' },
        timeout_ms: { type: 'number', description: 'How long the server may take to answer, in milliseconds.' }
      },
      required: []
    },
    annotations: { destructiveHint: false, readOnlyHint: false }
  }
];

function optionsFromToolArgs(args) {
  const given = args || {};
  return {
    name: given.name,
    config: given.config_path || given.config,
    server: given.server,
    clients: given.clients,
    out: given.out,
    description: given.description,
    force: given.force === true,
    dry_run: given.dry_run === true,
    timeout_ms: given.timeout_ms
  };
}

async function inspectReport(args) {
  const options = optionsFromToolArgs(args);
  const resolved = await resolveEntry(options);
  if (resolved.error) return { ok: false, error: resolved.error };
  const inspected = await inspectEntry(resolved.entry, options.timeout_ms);
  if (inspected.error) return { ok: false, error: inspected.error, source: resolved.source };
  return {
    ok: true,
    server: { name: resolved.entry.name, command: resolved.entry.command, args: resolved.entry.args },
    source: resolved.source,
    answered_in_ms: inspected.ms,
    tools: inspected.tools.map(toolSummary)
  };
}

async function generateReport(args) {
  const options = optionsFromToolArgs(args);
  const result = await generate(options);
  if (result.error) return Object.assign({ ok: false }, result);
  return Object.assign({ ok: true }, result);
}

async function callCliTool(name, args) {
  if (name === 'cli_inspect') return inspectReport(args);
  if (name === 'cli_generate') return generateReport(args);
  throw new Error('There is no tool called ' + name + ' here');
}


// ---------- node host ----------
//
// The only host abilities this needs: read a config, write two files, and start
// a server long enough to ask it for its tools.

function expandHomeForHost(target) {
  const text = String(target || '');
  if (text === '~') return os.homedir();
  if (text.startsWith('~/') || text.startsWith('~\\')) return nodePath.join(os.homedir(), text.slice(2));
  return nodePath.resolve(text);
}

function whichBinary(bin) {
  const name = String(bin || '');
  if (!name) return null;
  const parts = (process.env.PATH || '').split(nodePath.delimiter).filter(Boolean);
  const exts = process.platform === 'win32' ? (process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';') : [''];
  for (const dir of parts) {
    for (const ext of exts) {
      const candidate = nodePath.join(dir, name + ext);
      try {
        if (fs.statSync(candidate).isFile()) return candidate;
      } catch (err) {
        // not here
      }
    }
  }
  return null;
}

// Start one server, ask for its tools, stop it. The timeout is the point: a
// server that hangs would otherwise hang the generator.
function probe(entry, timeoutMs) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    let stderr = '';
    let buffer = '';
    let settled = false;
    let child = null;
    const limit = Number(timeoutMs) > 0 ? Number(timeoutMs) : 15000;

    const finish = (payload) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { if (child) child.kill(); } catch (err) { /* already gone */ }
      resolve(Object.assign({ ms: Date.now() - startedAt, stderr: stderr }, payload));
    };

    const timer = setTimeout(() => {
      finish({ ok: false, error: 'No answer within ' + limit + ' ms' + (stderr ? '. It said: ' + stderr.trim().split('\n').slice(-3).join(' ') : '') });
    }, limit);

    const isWindowsScript = process.platform === 'win32' && /\.(cmd|bat)$/i.test(String(entry.command || ''));
    try {
      child = spawn(entry.command, entry.args, {
        cwd: entry.cwd ? expandHomeForHost(entry.cwd) : undefined,
        env: Object.assign({}, process.env, entry.env),
        stdio: ['pipe', 'pipe', 'pipe'],
        shell: isWindowsScript
      });
    } catch (err) {
      clearTimeout(timer);
      settled = true;
      resolve({ ok: false, error: 'Could not start ' + entry.command + ': ' + String((err && err.message) || err), stderr: '', ms: 0 });
      return;
    }

    child.on('error', (err) => {
      const code = err && err.code;
      finish({ ok: false, error: code === 'ENOENT' ? 'The command ' + entry.command + ' does not exist' : String((err && err.message) || err) });
    });
    child.on('exit', (code, signal) => {
      finish({ ok: false, error: 'It exited before answering (code ' + code + (signal ? ', ' + signal : '') + ')' + (stderr ? '. It said: ' + stderr.trim().split('\n').slice(-3).join(' ') : '') });
    });
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk.toString()).slice(-4000); });

    const send = (message) => {
      try { child.stdin.write(JSON.stringify(message) + '\n'); } catch (err) { /* the exit handler reports it */ }
    };

    child.stdout.on('data', (chunk) => {
      buffer += chunk.toString();
      let index = buffer.indexOf('\n');
      while (index !== -1) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        if (line) {
          let message = null;
          try { message = JSON.parse(line); } catch (err) { message = null; }
          if (message && message.id === 1 && message.result) {
            send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
          } else if (message && message.id === 2 && message.result) {
            finish({ ok: true, tools: Array.isArray(message.result.tools) ? message.result.tools : [] });
          } else if (message && message.id === 1 && message.error) {
            finish({ ok: false, error: 'It refused initialize: ' + (message.error.message || 'no reason given') });
          }
        }
        index = buffer.indexOf('\n');
      }
    });

    send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: SERVER_NAME, version: CLI_VERSION_FOR_BANNER } }
    });
  });
}

const nodeHost = {
  fs: {
    readFile: async (target) => fs.readFileSync(expandHomeForHost(target), 'utf8'),
    writeFile: async (target, data) => {
      const full = expandHomeForHost(target);
      fs.mkdirSync(nodePath.dirname(full), { recursive: true });
      fs.writeFileSync(full, data, 'utf8');
      try { fs.chmodSync(full, 0o755); } catch (err) { /* windows */ }
      return { path: full };
    },
    exists: async (target) => {
      try { return fs.existsSync(expandHomeForHost(target)); } catch (err) { return false; }
    },
    stat: async (target) => {
      const info = fs.statSync(expandHomeForHost(target));
      return { path: expandHomeForHost(target), size: info.size, modified: info.mtimeMs, isFile: info.isFile() };
    }
  },
  home: () => os.homedir(),
  stateDir: nodePath.join(os.homedir(), '.mcp2cli'),
  platform: process.platform,
  env: process.env,
  which: whichBinary,
  probe: probe,
  packageExists: async () => null,
  diff: (oldText, newText) => '--- before\n+++ after\n' + String(newText)
};

configure(nodeHost);

const SERVICE = {
  name: SERVER_NAME,
  version: CLI_VERSION,
  tools: CLI_TOOLS,
  call: callCliTool,
  instructions: 'mcp2cli reads an MCP server\'s tool list and writes a command line tool with one subcommand per tool, plus a SKILL.md for a client that only understands skills. Start with cli_inspect to see the tools, then cli_generate to write the files.'
};

// ---------- command line ----------

function usage() {
  return [
    'mcp2cli ' + CLI_VERSION,
    '',
    '  node mcp2cli.mjs --inspect [--name NAME] [--config PATH | --server "cmd args"]',
    '  node mcp2cli.mjs --generate [--name NAME] [--out DIR] [--force] [--dry-run]',
    '  node mcp2cli.mjs --scan',
    '  node mcp2cli.mjs                    speak MCP over stdio (the default)',
    '',
    'Options:',
    '  --name NAME          the server name, as it appears in a client config',
    '  --config PATH        read one config file instead of every config found',
    '  --server "cmd args"  run this command instead of a config entry',
    '  --clients a,b        claude-code, claude-desktop, cursor, vscode, windsurf, codex',
    '  --out DIR            where to write (default ./<name>-cli)',
    '  --force              replace files that already exist',
    '  --dry-run            print both files, write nothing',
    '  --timeout MS         how long the server may take to answer (default 15000)',
    '  --json               machine readable output',
    '',
    'Exit codes: 0 ok, 1 the server could not be read, 2 the command was wrong.'
  ].join('\n');
}

function parseArgv(argv) {
  const options = { mode: 'serve', json: false, name: null, config: null, server: null, clients: null, out: null, force: false, dryRun: false, timeout: 15000, description: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--inspect') options.mode = 'inspect';
    else if (arg === '--generate') options.mode = 'generate';
    else if (arg === '--scan') options.mode = 'scan';
    else if (arg === '--json') options.json = true;
    else if (arg === '--force') options.force = true;
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--help' || arg === '-h') options.mode = 'help';
    else if (arg === '--version') options.mode = 'version';
    else if (arg === '--name') { options.name = argv[i + 1] || null; i += 1; }
    else if (arg.startsWith('--name=')) options.name = arg.slice('--name='.length);
    else if (arg === '--config') { options.config = argv[i + 1] || null; i += 1; }
    else if (arg.startsWith('--config=')) options.config = arg.slice('--config='.length);
    else if (arg === '--server') { options.server = argv[i + 1] || null; i += 1; }
    else if (arg.startsWith('--server=')) options.server = arg.slice('--server='.length);
    else if (arg === '--out') { options.out = argv[i + 1] || null; i += 1; }
    else if (arg.startsWith('--out=')) options.out = arg.slice('--out='.length);
    else if (arg === '--description') { options.description = argv[i + 1] || null; i += 1; }
    else if (arg.startsWith('--description=')) options.description = arg.slice('--description='.length);
    else if (arg === '--clients') { options.clients = String(argv[i + 1] || '').split(',').map((value) => value.trim()).filter(Boolean); i += 1; }
    else if (arg.startsWith('--clients=')) options.clients = arg.slice('--clients='.length).split(',').map((value) => value.trim()).filter(Boolean);
    else if (arg === '--timeout') { options.timeout = Number(argv[i + 1]) || 15000; i += 1; }
    else if (arg.startsWith('--timeout=')) options.timeout = Number(arg.slice('--timeout='.length)) || 15000;
    else if (arg.startsWith('-')) options.badArg = arg;
  }
  return options;
}

function toolLines(report) {
  const lines = ['mcp2cli ' + CLI_VERSION + ' — ' + report.server.name + ' (' + report.tools.length + ' tools)'];
  if (report.source) lines.push('  from ' + report.source);
  report.tools.forEach((tool) => {
    const args = tool.arguments.length ? '  ' + tool.arguments.map((arg) => arg.name + (arg.required ? '' : '?')).join(' ') : '';
    lines.push('  ' + tool.name + (tool.destructive ? '  (changes things)' : '') + args);
    if (tool.description) lines.push('      ' + tool.description);
  });
  return lines;
}

async function runCli(options) {
  if (options.badArg) {
    process.stderr.write('Unknown option: ' + options.badArg + '\n\n' + usage() + '\n');
    return 2;
  }
  if (options.mode === 'help') { process.stdout.write(usage() + '\n'); return 0; }
  if (options.mode === 'version') { process.stdout.write(CLI_VERSION + '\n'); return 0; }

  const common = { name: options.name, config: options.config, server: options.server, clients: options.clients, timeout_ms: options.timeout };

  try {
    if (options.mode === 'scan') {
      const discovered = await discover({ clients: options.clients || undefined, roots: ['.'] });
      const lines = ['mcp2cli ' + CLI_VERSION + ' — ' + discovered.found.length + ' config(s) found'];
      for (const file of discovered.found) {
        lines.push('');
        lines.push(file.label + '  ' + file.path);
        let read = null;
        try { read = await readConfig(file); } catch (err) { lines.push('  could not read: ' + String((err && err.message) || err)); continue; }
        (read.servers || []).forEach((server) => lines.push('  ' + server.name + '  ' + (server.command || server.url) + ' ' + server.args.join(' ')));
      }
      if (!discovered.found.length) lines.push('', 'Nothing found. Pass --config PATH, or --server "cmd args".');
      if (options.json) process.stdout.write(JSON.stringify({ configs: discovered.found.map((file) => file.path) }, null, 2) + '\n');
      else process.stdout.write(lines.join('\n') + '\n');
      return 0;
    }

    if (options.mode === 'inspect') {
      const report = await inspectReport(common);
      if (!report.ok) {
        process.stderr.write('mcp2cli: ' + report.error + '\n');
        return 1;
      }
      if (options.json) process.stdout.write(JSON.stringify(report, null, 2) + '\n');
      else process.stdout.write(toolLines(report).join('\n') + '\n');
      return 0;
    }

    if (options.mode === 'generate') {
      const result = await generateReport(Object.assign({ out: options.out, description: options.description, force: options.force, dry_run: options.dryRun }, common));
      if (!result.ok) {
        process.stderr.write('mcp2cli: ' + result.error + '\n');
        return result.files && result.files.length ? 2 : 1;
      }
      if (options.json) { process.stdout.write(JSON.stringify(result, null, 2) + '\n'); return 0; }
      if (result.dry_run) {
        process.stdout.write('--- ' + result.files[0].path + ' ---\n' + result.cli + '\n--- ' + result.files[1].path + ' ---\n' + result.skill + '\n');
        return 0;
      }
      process.stdout.write('Wrote two files for ' + result.entry.name + ' (' + result.tools.length + ' tools):\n');
      result.files.forEach((file) => process.stdout.write('  ' + file.path + '  ' + file.bytes + ' bytes\n'));
      process.stdout.write('\nNext:\n  cd ' + result.out_dir + '\n  ' + result.next + '\n');
      return 0;
    }
  } catch (err) {
    const message = String((err && err.message) || err);
    if (options.json) process.stdout.write(JSON.stringify({ ok: false, error: message }, null, 2) + '\n');
    else process.stderr.write('mcp2cli: ' + message + '\n');
    return 1;
  }
  return null;
}

const cliOptions = parseArgv(process.argv.slice(2));
if (cliOptions.badArg && cliOptions.mode === 'serve') cliOptions.mode = 'usage';
if (cliOptions.mode !== 'serve') {
  runCli(cliOptions).then((code) => process.exit(code)).catch((err) => {
    process.stderr.write('mcp2cli: ' + String((err && err.message) || err) + '\n');
    process.exit(1);
  });
}

if (cliOptions.mode === 'serve') {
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

}
