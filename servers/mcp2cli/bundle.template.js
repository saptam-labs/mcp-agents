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

// __DOCTOR_CORE__

// __CORE__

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
// __TRANSPORT__
}
