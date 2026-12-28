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
