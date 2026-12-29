// MCP Doctor against real fixtures: the broken configs it exists for, run as a
// child process exactly as a person or a CI job runs it.
//
//   node servers/mcp-bootaudit/test/fixtures.mjs
//
// The local fixtures are checked offline, so the result does not depend on a
// registry being reachable. The one test that needs the network (a fix verified
// against PyPI) reports SKIP when it cannot reach it, rather than pretending.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(HERE, '..', 'mcp-bootaudit.mjs');
const FIXTURES = path.join(HERE, '..', 'fixtures');

let passed = 0;
let failed = 0;
let skipped = 0;
function check(name, ok, detail) {
  if (ok) { passed += 1; console.log('  PASS ' + name); }
  else { failed += 1; console.log('  FAIL ' + name + (detail ? '  -> ' + String(detail).slice(0, 500) : '')); }
}
function skip(name, why) {
  skipped += 1;
  console.log('  SKIP ' + name + '  -> ' + why);
}

function run(args, options) {
  const result = spawnSync(process.execPath, [SERVER].concat(args), {
    encoding: 'utf8',
    timeout: 120000,
    env: Object.assign({}, process.env, (options && options.env) || {})
  });
  let json = null;
  try { json = JSON.parse(result.stdout); } catch (err) { json = null; }
  return { code: result.status, stdout: result.stdout, stderr: result.stderr, json: json };
}

function entryOf(report, name) {
  const config = (report.configs || [])[0];
  if (!config) return null;
  return config.entries.find((entry) => entry.name === name) || null;
}

function statusOf(entry, id) {
  if (!entry) return 'missing-entry';
  const item = (entry.checks || []).find((entryCheck) => entryCheck.id === id);
  return item ? item.status : 'missing-check';
}

// Materialise the local fixtures with real absolute paths, the way a machine
// would have them. ${FIXTURES} in the committed files is the only substitution.
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-bootaudit-test-'));
function materialise() {
  const target = path.join(work, 'local');
  fs.cpSync(path.join(FIXTURES, 'local'), target, { recursive: true });
  const walk = (dir) => {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, item.name);
      if (item.isDirectory()) walk(full);
      else {
        const text = fs.readFileSync(full, 'utf8');
        if (text.includes('${FIXTURES}')) fs.writeFileSync(full, text.split('${FIXTURES}').join(FIXTURES));
      }
    }
  };
  walk(target);
  return target;
}

const local = materialise();
const desktop = path.join(local, 'claude_desktop_config.json');
const cursor = path.join(local, 'project', '.cursor', 'mcp.json');
const codex = path.join(local, 'clients', 'codex', 'config.toml');
const project = path.join(local, 'project');

// ---------- 1. the fixture set that is broken in every way it can be ----------
console.log('broken config, offline');
const broken = run(['--check', '--config', desktop, '--offline', '--timeout', '1500', '--json'], { env: { MCP_DOCTOR_TEST_UNSET_TOKEN: '' } });
check('a config with failures exits 1', broken.code === 1, 'exit ' + broken.code + ' ' + broken.stderr);
check('the report is valid JSON', broken.json !== null, broken.stdout.slice(0, 300));
check('the verdict is fail', broken.json && broken.json.summary && broken.json.summary.verdict === 'fail', broken.json && broken.json.summary);
check('all ten servers are reported', broken.json && broken.json.summary.servers === 10, broken.json && broken.json.summary.servers);

const okEntry = entryOf(broken.json, 'ok');
check('a correct server passes every check', okEntry && okEntry.checks.every((item) => item.status === 'pass'), okEntry && JSON.stringify(okEntry.checks));
check('a correct server reports its three tools', okEntry && okEntry.tools.length === 3, okEntry && okEntry.tools.length);

check('a server that exits on start is a failure', statusOf(entryOf(broken.json, 'crash'), 'starts') === 'fail');
const crash = entryOf(broken.json, 'crash');
check('the failure carries what the server said', crash && /some-dependency/.test(JSON.stringify(crash.checks)), crash && JSON.stringify(crash.checks));
check('a server that never answers is a failure', statusOf(entryOf(broken.json, 'silent'), 'starts') === 'fail');
check('a tool with no schema is a failure', statusOf(entryOf(broken.json, 'bad-schema'), 'tool-schema') === 'fail');
check('readOnlyHint on a delete tool is a warning', statusOf(entryOf(broken.json, 'lying'), 'readonly-claim') === 'warn');
check('a huge tool description is a warning', statusOf(entryOf(broken.json, 'huge'), 'token-cost') === 'warn');
check('a command that does not exist is a failure', statusOf(entryOf(broken.json, 'missing-binary'), 'binary-exists') === 'fail');
check('an empty environment variable is a failure', statusOf(entryOf(broken.json, 'missing-env'), 'missing-env') === 'fail');
check('a tool name in two servers is a warning', statusOf(entryOf(broken.json, 'dupe-a'), 'duplicate-tools') === 'warn' && statusOf(entryOf(broken.json, 'dupe-b'), 'duplicate-tools') === 'warn');
const dupe = entryOf(broken.json, 'dupe-a');
check('the duplicate warning names the other server', dupe && /dupe-b/.test(JSON.stringify(dupe.checks)), dupe && JSON.stringify(dupe.checks));

// ---------- 2. warnings alone do not fail a run ----------
console.log('warnings only');
const warnOnly = run(['--check', '--config', cursor, '--offline', '--timeout', '2000', '--json']);
check('a config with only warnings exits 0', warnOnly.code === 0, 'exit ' + warnOnly.code);
check('its verdict is warn', warnOnly.json && warnOnly.json.summary.verdict === 'warn', warnOnly.json && warnOnly.json.summary);

// ---------- 3. TOML, the format people forget to test ----------
console.log('codex config.toml');
const toml = run(['--check', '--config', codex, '--offline', '--timeout', '2000', '--json']);
check('a TOML config is read', toml.json && toml.json.summary.servers === 2, toml.json && toml.json.summary);
check('its working server passes', statusOf(entryOf(toml.json, 'ok-codex'), 'starts') === 'pass');
check('its broken server fails', statusOf(entryOf(toml.json, 'missing'), 'binary-exists') === 'fail');

// ---------- 4. scan finds project configs ----------
console.log('scan');
const scan = run(['--scan', '--root', project, '--clients', 'cursor,claude-code,kimi-code', '--json']);
check('scan exits 0', scan.code === 0, 'exit ' + scan.code);
const paths = scan.json ? scan.json.configs.map((config) => config.path) : [];
check('scan finds the cursor project config', paths.some((item) => item.endsWith(path.join('.cursor', 'mcp.json'))), paths.join(', '));
check('scan finds the claude-code project config', paths.some((item) => item.endsWith('.mcp.json')), paths.join(', '));
check('scan lists the servers in them', scan.json && scan.json.configs.every((config) => Array.isArray(config.servers)), JSON.stringify(scan.json && scan.json.configs).slice(0, 300));
check('scan finds the kimi-code project config', paths.some((item) => item.endsWith(path.join('.kimi-code', 'mcp.json'))), paths.join(', '));
const kimiOnly = run(['--scan', '--root', project, '--clients', 'kimi-code', '--json']);
check('--clients kimi-code returns only the Kimi config', kimiOnly.json && kimiOnly.json.configs.length === 1 && kimiOnly.json.configs[0].client === 'kimi-code' && kimiOnly.json.configs[0].path.endsWith(path.join('.kimi-code', 'mcp.json')), JSON.stringify(kimiOnly.json && kimiOnly.json.configs).slice(0, 300));
check('the Kimi config parses its servers', kimiOnly.json && kimiOnly.json.configs[0].servers.length === 1 && kimiOnly.json.configs[0].servers[0].name === 'env', JSON.stringify(kimiOnly.json && kimiOnly.json.configs[0].servers).slice(0, 300));

// ---------- 5. the issue this tool exists for ----------
console.log('issue 6018: npx packages that do not exist');
const issue = path.join(FIXTURES, 'issue-6018.json');
const offlineFix = run(['--fix', '--config', issue, '--offline', '--json']);
check('offline, a fix refuses to guess', offlineFix.json && offlineFix.json.changes.length === 0 && offlineFix.json.applied === false, JSON.stringify(offlineFix.json).slice(0, 400));

const onlineFix = run(['--fix', '--config', issue, '--json']);
if (onlineFix.json && Array.isArray(onlineFix.json.changes) && onlineFix.json.changes.length) {
  check('online, the three dead npx packages get a plan', onlineFix.json.changes.length === 3, JSON.stringify(onlineFix.json.changes).slice(0, 400));
  check('the plan replaces npx with uvx', onlineFix.json.changes.every((change) => /^uvx mcp-server-/.test(change.to)), JSON.stringify(onlineFix.json.changes).slice(0, 400));
  check('the diff is shown before anything is written', typeof onlineFix.json.diff === 'string' && onlineFix.json.diff.includes('+      "command": "uvx"'), String(onlineFix.json.diff).slice(0, 300));
  check('a dry run writes nothing', onlineFix.json.applied === false && fs.readFileSync(issue, 'utf8').includes('"npx"'));

  const copy = path.join(work, 'issue-6018.json');
  fs.copyFileSync(issue, copy);
  const applied = run(['--fix', '--config', copy, '--apply', '--json']);
  const after = fs.readFileSync(copy, 'utf8');
  check('apply writes the fix', applied.json && applied.json.applied === true && after.includes('"uvx"') && !after.includes('"npx"'), after.slice(0, 300));
  check('apply keeps a .bak of the previous file', fs.existsSync(copy + '.bak') && fs.readFileSync(copy + '.bak', 'utf8').includes('"npx"'));
  check('the applied file is still valid JSON', (() => { try { JSON.parse(after); return true; } catch (err) { return false; } })());
} else {
  skip('the online fix checks', 'the npm and PyPI registries could not be reached from here');
}

// ---------- 6. a clean config, and the usage errors ----------
console.log('clean config and usage');
const cleanPath = path.join(work, 'clean.json');
fs.writeFileSync(cleanPath, JSON.stringify({ mcpServers: { notes: { command: 'node', args: [path.join(FIXTURES, 'servers', 'ok.mjs')] } } }, null, 2));
const clean = run(['--check', '--config', cleanPath, '--offline', '--timeout', '3000', '--json']);
check('a clean config exits 0 with verdict pass', clean.code === 0 && clean.json && clean.json.summary.verdict === 'pass', 'exit ' + clean.code + ' ' + JSON.stringify(clean.json && clean.json.summary));

const noConfig = run(['--fix', '--json']);
check('--fix without --config is a usage error', noConfig.code === 2, 'exit ' + noConfig.code);

const missing = run(['--check', '--config', path.join(work, 'nope.json'), '--offline', '--json']);
check('a config that does not exist is an error, not an empty pass', missing.code === 1 && missing.json && /No config file/.test(missing.json.error || ''), JSON.stringify(missing.json).slice(0, 200));

const unknownFlag = run(['--nonsense']);
check('an unknown flag is a usage error', unknownFlag.code === 2, 'exit ' + unknownFlag.code);

// ---------- 7. drift against a recorded baseline ----------
console.log('tool drift');
const driftPath = path.join(work, 'drift.json');
fs.writeFileSync(driftPath, JSON.stringify({ mcpServers: { notes: { command: 'node', args: [path.join(FIXTURES, 'servers', 'ok.mjs')] } } }, null, 2));
const stateDir = path.join(work, 'state');
const withState = { env: { MCP_BOOTAUDIT_STATE: stateDir } };
run(['--check', '--config', driftPath, '--offline', '--timeout', '3000', '--record-baseline', '--json'], withState);
const baselineDir = path.join(stateDir, 'baselines');
const baselinePath = fs.existsSync(baselineDir) && fs.readdirSync(baselineDir).length ? path.join(baselineDir, fs.readdirSync(baselineDir)[0]) : '';
check('recording a baseline writes it in the state directory', baselinePath !== '' && fs.existsSync(baselinePath), baselinePath);
check('nothing is written next to the config', !fs.existsSync(path.join(work, '.mcp-bootaudit.json')));
fs.writeFileSync(baselinePath, JSON.stringify({ version: 1, servers: { notes: ['search_notes', 'read_note', 'write_note', 'a_tool_that_is_gone'] } }, null, 2));
const drift = run(['--check', '--config', driftPath, '--offline', '--timeout', '3000', '--json'], withState);
check('a tool that disappeared since the baseline is a failure', statusOf(entryOf(drift.json, 'notes'), 'tool-drift') === 'fail', JSON.stringify(entryOf(drift.json, 'notes')).slice(0, 400));

fs.rmSync(work, { recursive: true, force: true });

console.log('');
console.log('SUMMARY: ' + passed + ' passed, ' + failed + ' failed, ' + skipped + ' skipped');
process.exit(failed ? 1 : 0);
