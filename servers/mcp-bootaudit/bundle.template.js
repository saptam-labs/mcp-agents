// mcp-bootaudit MCP server. This is a template: build.mjs concatenates the core
// into it and writes mcp-bootaudit.mjs, which is the file people run.
//
// It needs no npm install, no build step on the user's side, and no
// configuration: the configs it looks at are the ones the clients already
// wrote. The only thing it starts is the servers those configs name, once each,
// and it kills them again.

import fs from 'node:fs';
import nodePath from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import readline from 'node:readline';

const SERVER_NAME = 'mcp-bootaudit';

// __CORE__

// ---------- node host ----------

// --state DIR, then MCP_BOOTAUDIT_STATE (or the old MCP_DOCTOR_STATE), then
// ~/.mcp-bootaudit. It holds baselines and nothing else, so it can be deleted. It holds baselines and
// nothing else, so it can be deleted at any time.
function stateDirectory() {
  const args = process.argv.slice(2);
  const inline = args.find((arg) => arg.startsWith('--state='));
  const flagIndex = args.indexOf('--state');
  const fromFlag = flagIndex !== -1 ? args[flagIndex + 1] : null;
  const chosen = (inline ? inline.slice('--state='.length) : null) || fromFlag || process.env.MCP_BOOTAUDIT_STATE || process.env.MCP_DOCTOR_STATE || nodePath.join(os.homedir(), '.mcp-bootaudit');
  if (chosen === '~') return os.homedir();
  if (chosen.startsWith('~/')) return nodePath.join(os.homedir(), chosen.slice(2));
  return nodePath.resolve(chosen);
}

function whichBinary(bin) {
  const name = String(bin || '');
  if (!name) return null;
  const pathVar = process.env.PATH || '';
  const parts = pathVar.split(nodePath.delimiter).filter(Boolean);
  const exts = process.platform === 'win32' ? (process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';') : [''];
  for (const dir of parts) {
    for (const ext of exts) {
      const candidate = nodePath.join(dir, name + ext);
      try {
        const info = fs.statSync(candidate);
        if (info.isFile()) return candidate;
      } catch (err) {
        // not here
      }
    }
  }
  return null;
}

const registryCache = new Map();

async function packageExists(kind, name) {
  const key = kind + ':' + name;
  if (registryCache.has(key)) return registryCache.get(key);
  const url = kind === 'npm'
    ? 'https://registry.npmjs.org/' + encodeURIComponent(name).replace('%40', '@').replace('%2F', '/')
    : 'https://pypi.org/pypi/' + encodeURIComponent(name) + '/json';
  let answer = null;
  try {
    const response = await fetch(url, { method: 'GET', headers: { 'user-agent': 'mcp-bootaudit/0.1' }, signal: AbortSignal.timeout(8000) });
    if (response.status === 404) answer = false;
    else if (response.ok) answer = true;
  } catch (err) {
    answer = null;
  }
  registryCache.set(key, answer);
  return answer;
}

// Start one server, ask it for its tools, and stop it. The timeout is the point:
// a config whose server hangs looks exactly like a working one until you try it.
function probe(entry, timeoutMs) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    let stderr = '';
    let buffer = '';
    let noise = 0;
    let settled = false;
    let child = null;
    const limit = Number(timeoutMs) > 0 ? Number(timeoutMs) : 8000;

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

    try {
      child = spawn(entry.command, entry.args, {
        cwd: entry.cwd ? expandHome(entry.cwd) : undefined,
        env: Object.assign({}, process.env, entry.env),
        stdio: ['pipe', 'pipe', 'pipe']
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
          if (!message) { noise += 1; }
          else if (message.id === 1 && message.result) {
            send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
          } else if (message.id === 2 && message.result) {
            finish({ ok: true, tools: Array.isArray(message.result.tools) ? message.result.tools : [], noise: noise });
          } else if (message.id === 1 && message.error) {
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
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'mcp-bootaudit', version: VERSION } }
    });
  });
}

// A line diff, enough to show a config change honestly without pulling in a
// library. Prefixes follow the usual convention: - gone, + added, space kept.
function unifiedDiff(oldText, newText, label) {
  const before = String(oldText).split('\n');
  const after = String(newText).split('\n');
  const rows = before.length;
  const cols = after.length;
  const table = [];
  for (let i = 0; i <= rows; i += 1) table.push(new Array(cols + 1).fill(0));
  for (let i = rows - 1; i >= 0; i -= 1) {
    for (let j = cols - 1; j >= 0; j -= 1) {
      table[i][j] = before[i] === after[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const lines = ['--- ' + label, '+++ ' + label + ' (after)'];
  let i = 0;
  let j = 0;
  while (i < rows && j < cols) {
    if (before[i] === after[j]) { lines.push(' ' + before[i]); i += 1; j += 1; }
    else if (table[i + 1][j] >= table[i][j + 1]) { lines.push('-' + before[i]); i += 1; }
    else { lines.push('+' + after[j]); j += 1; }
  }
  while (i < rows) { lines.push('-' + before[i]); i += 1; }
  while (j < cols) { lines.push('+' + after[j]); j += 1; }
  return lines.join('\n');
}

const nodeHost = {
  fs: {
    readFile: async (target) => fs.readFileSync(expandHome(target), 'utf8'),
    writeFile: async (target, data) => {
      const full = expandHome(target);
      fs.mkdirSync(nodePath.dirname(full), { recursive: true });
      fs.writeFileSync(full, data, 'utf8');
      return { path: full };
    },
    exists: async (target) => {
      try { return fs.existsSync(expandHome(target)); } catch (err) { return false; }
    },
    stat: async (target) => {
      const info = fs.statSync(expandHome(target));
      return { path: expandHome(target), size: info.size, modified: info.mtimeMs, isFile: info.isFile() };
    }
  },
  home: () => os.homedir(),
  stateDir: stateDirectory(),
  platform: process.platform,
  env: process.env,
  which: whichBinary,
  probe: probe,
  packageExists: packageExists,
  diff: unifiedDiff
};

configure(nodeHost);

const SERVICE = {
  name: SERVER_NAME,
  version: VERSION,
  tools: BOOTAUDIT_TOOLS,
  call: callTool,
  instructions: 'MCP Doctor finds the MCP configs on this machine, starts each server they name once, and reports what is broken, wasteful or unsafe. Start with bootaudit_scan, then bootaudit_check. bootaudit_fix only changes a config after printing a diff.'
};

// ---------- command line ----------
//
// The same checks run without an agent, which is what the GitHub Action and a
// pre-commit hook use: mcp-bootaudit.mjs --check --json, exit 1 on a failure.

function usage() {
  return [
    'mcp-bootaudit ' + VERSION,
    '',
    '  node mcp-bootaudit.mjs                          speak MCP over stdio (the default)',
    '  node mcp-bootaudit.mjs --scan [--json]          list the configs and servers found',
    '  node mcp-bootaudit.mjs --check [--json]         check every server in every config',
    '  node mcp-bootaudit.mjs --fix --config PATH [--apply] [--json]',
    '',
    'Options:',
    '  --config PATH        one config file instead of every config found',
    '  --root DIR           project directory to look in (repeatable)',
    '  --clients a,b        claude-code, claude-desktop, cursor, vscode, windsurf, codex, kimi-code',
    '  --offline            do not contact npm or PyPI',
    '  --timeout MS         how long one server may take to answer (default 8000)',
    '  --record-baseline    record the tool list so a later run can report tool drift',
    '  --baseline PATH      where that baseline lives (default: the state directory)',
    '  --apply              write the fix (a .bak copy is kept)',
    '',
    'Exit codes: 0 pass or warnings only, 1 failures, 2 usage error.'
  ].join('\n');
}

function parseArgv(argv) {
  const options = { mode: 'serve', json: false, roots: [], clients: null, config: null, offline: false, apply: false, recordBaseline: false, baseline: null, timeout: 8000 };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--scan') options.mode = 'scan';
    else if (arg === '--check') options.mode = 'check';
    else if (arg === '--fix') options.mode = 'fix';
    else if (arg === '--json') options.json = true;
    else if (arg === '--offline') options.offline = true;
    else if (arg === '--apply') options.apply = true;
    else if (arg === '--record-baseline') options.recordBaseline = true;
    else if (arg === '--baseline') { options.baseline = argv[i + 1] || null; i += 1; }
    else if (arg.startsWith('--baseline=')) options.baseline = arg.slice('--baseline='.length);
    else if (arg === '--help' || arg === '-h') options.mode = 'help';
    else if (arg === '--version') options.mode = 'version';
    else if (arg === '--config') { options.config = argv[i + 1] || null; i += 1; }
    else if (arg.startsWith('--config=')) options.config = arg.slice('--config='.length);
    else if (arg === '--root') { options.roots.push(argv[i + 1] || '.'); i += 1; }
    else if (arg.startsWith('--root=')) options.roots.push(arg.slice('--root='.length));
    else if (arg === '--clients') { options.clients = String(argv[i + 1] || '').split(',').map((value) => value.trim()).filter(Boolean); i += 1; }
    else if (arg.startsWith('--clients=')) options.clients = arg.slice('--clients='.length).split(',').map((value) => value.trim()).filter(Boolean);
    else if (arg === '--timeout') { options.timeout = Number(argv[i + 1]) || 8000; i += 1; }
    else if (arg.startsWith('--timeout=')) options.timeout = Number(arg.slice('--timeout='.length)) || 8000;
    else if (arg === '--state') { i += 1; }
    else if (arg.startsWith('--state=')) { /* read by stateDirectory */ }
    else if (arg.startsWith('-')) { options.badArg = arg; }
  }
  return options;
}

async function runCli(options) {
  if (options.badArg) {
    process.stderr.write('Unknown option: ' + options.badArg + '\n\n' + usage() + '\n');
    return 2;
  }
  const emit = (payload, textLines) => {
    if (options.json) process.stdout.write(JSON.stringify(payload, null, 2) + '\n');
    else process.stdout.write(textLines.join('\n') + '\n');
  };

  if (options.mode === 'help') { process.stdout.write(usage() + '\n'); return 0; }
  if (options.mode === 'version') { process.stdout.write(VERSION + '\n'); return 0; }

  try {
    if (options.mode === 'scan') {
      const report = await scanReport({ roots: options.roots.length ? options.roots : ['.'], clients: options.clients || undefined });
      const lines = ['MCP Doctor ' + VERSION + ' — ' + report.configs.length + ' config(s) found'];
      report.configs.forEach((config) => {
        lines.push('');
        lines.push(config.label + '  ' + config.path);
        if (config.error) lines.push('  could not read: ' + config.error);
        config.servers.forEach((server) => lines.push('  ' + server.name + '  ' + (server.command || server.url) + ' ' + server.args.join(' ')));
        if (!config.servers.length && !config.error) lines.push('  (no servers)');
      });
      if (!report.configs.length) lines.push('', 'Nothing found. Pass --root DIR for project configs.');
      emit(report, lines);
      return 0;
    }

    if (options.mode === 'check') {
      const report = await checkReport({
        config_path: options.config || undefined,
        roots: options.roots.length ? options.roots : ['.'],
        clients: options.clients || undefined,
        offline: options.offline,
        timeout_ms: options.timeout,
        record_baseline: options.recordBaseline
      });
      emit(report, reportLines(report));
      return report.summary.failures ? 1 : 0;
    }

    if (options.mode === 'fix') {
      if (!options.config) {
        process.stderr.write('--fix needs --config PATH\n');
        return 2;
      }
      const report = await fixReport({ config_path: options.config, apply: options.apply, offline: options.offline });
      const lines = ['MCP Doctor ' + VERSION + ' — ' + report.path];
      if (!report.changes.length) lines.push('', report.note);
      else {
        lines.push('', report.diff, '', report.note);
        report.changes.forEach((change) => lines.push('  ' + change.server + ': ' + change.from + '  ->  ' + change.to + '  (' + change.reason + ')'));
      }
      emit(report, lines);
      return 0;
    }
  } catch (err) {
    const message = String((err && err.message) || err);
    if (options.json) process.stdout.write(JSON.stringify({ error: message }, null, 2) + '\n');
    else process.stderr.write('mcp-bootaudit: ' + message + '\n');
    return options.mode === 'fix' ? 2 : 1;
  }

  return null;
}

const cliOptions = parseArgv(process.argv.slice(2));
if (cliOptions.badArg && cliOptions.mode === 'serve') cliOptions.mode = 'usage';
if (cliOptions.mode !== 'serve') {
  runCli(cliOptions).then((code) => process.exit(code)).catch((err) => {
    process.stderr.write('mcp-bootaudit: ' + String((err && err.message) || err) + '\n');
    process.exit(1);
  });
}

// The stdio transport is only wired when this process is meant to be a server.
// A CLI run must not exit the moment its stdin closes, before the report is out.
if (cliOptions.mode === 'serve') {
// __TRANSPORT__
}
