// mcp2cli's output, run for real: generate from a config, then call the
// generated command line tool and check what it does, what it refuses, and what
// it leaves behind. A tool that was refused must not reach the server at all, so
// the fixture writes every call it receives to a log and the tests read it.
//
//   node servers/mcp2cli/test/fixtures.mjs

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.join(HERE, '..', '..', '..');
const CLI = path.join(REPO, 'servers', 'mcp2cli', 'mcp2cli.mjs');
const FIXTURE = path.join(REPO, 'servers', 'mcp2cli', 'fixtures', 'alpha.mjs');

let passed = 0;
let failed = 0;
function check(name, ok, detail) {
  if (ok) { passed += 1; console.log('  PASS ' + name); }
  else { failed += 1; console.log('  FAIL ' + name + (detail ? '  -> ' + String(detail).slice(0, 500) : '')); }
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp2cli-fixtures-'));
const callsLog = path.join(work, 'calls.log');

function run(args, options) {
  const opts = options || {};
  const result = spawnSync(process.execPath, args, {
    cwd: opts.cwd || work,
    env: Object.assign({}, process.env, { ALPHA_CALLS: callsLog }, opts.env || {}),
    encoding: 'utf8',
    timeout: 60000
  });
  return { code: result.status, out: result.stdout || '', err: result.stderr || '' };
}

function calls() {
  if (!fs.existsSync(callsLog)) return [];
  return fs.readFileSync(callsLog, 'utf8').split('\n').filter(Boolean);
}

function resetCalls() {
  try { fs.rmSync(callsLog, { force: true }); } catch (err) { /* nothing to remove */ }
}

// A config with two servers, the way a client writes one.
const configPath = path.join(work, 'config.json');
fs.writeFileSync(configPath, JSON.stringify({
  mcpServers: {
    alpha: { command: process.execPath, args: [FIXTURE] },
    other: { command: process.execPath, args: [path.join(work, 'nothing-here.mjs')] }
  }
}, null, 2));

// A Codex-style TOML config, to prove the doctor's reader is genuinely reused.
const tomlPath = path.join(work, 'config.toml');
fs.writeFileSync(tomlPath, '[mcp_servers.alpha]\ncommand = "' + process.execPath.replace(/\\/g, '\\\\') + '"\nargs = ["' + FIXTURE.replace(/\\/g, '\\\\') + '"]\n');

console.log('mcp2cli fixtures');

// ---------- generating ----------

const outDir = path.join(work, 'alpha-cli');
const gen = run([CLI, '--generate', '--config', configPath, '--name', 'alpha', '--out', outDir]);
check('generate exits 0', gen.code === 0, gen.err);
check('generate names the server it read', /Wrote two files for alpha/.test(gen.out), gen.out);
const cliFile = path.join(outDir, 'alpha.mjs');
const skillFile = path.join(outDir, 'SKILL.md');
check('both files exist', fs.existsSync(cliFile) && fs.existsSync(skillFile), fs.readdirSync(outDir).join(','));
check('the CLI is executable', (fs.statSync(cliFile).mode & 0o111) !== 0, fs.statSync(cliFile).mode.toString(8));

const skill = fs.readFileSync(skillFile, 'utf8');
check('SKILL.md opens with front matter naming the skill', skill.startsWith('---\nname: alpha\ndescription: '), skill.slice(0, 80));
check('SKILL.md lists every tool in a table', ['echo', 'destroy', 'explode', 'save_note'].every((name) => skill.includes('`' + name + '`')), 'a tool is missing');
check('SKILL.md marks the destructive tools', /needs --yes/.test(skill) && /Tools that change things/.test(skill), 'no destructive section');
check('SKILL.md says how to call a tool', /--json '\{"key":"value"\}'/.test(skill), 'no usage example');
check('SKILL.md states what it does not do', /## What it does not do/.test(skill), 'no limits section');

const cli = fs.readFileSync(cliFile, 'utf8');
check('the generated CLI carries no import from this repository', !/from '\.\.?\//.test(cli) && !/require\(/.test(cli), 'it imports something relative');
check('the generated CLI records what generated it', /mcp2cli/.test(cli) && /generatedAt/.test(cli), 'no provenance');
check('the generated CLI writes the server command as an absolute path', cli.includes(FIXTURE), 'the fixture path is not absolute in the output');

// ---------- the generated tool ----------

const list = run([cliFile, '--list']);
check('--list exits 0 and prints JSON', list.code === 0 && Array.isArray(JSON.parse(list.out)), list.err);
const listed = JSON.parse(list.out);
check('--list shows all four tools', listed.length === 4, listed.map((tool) => tool.name).join(','));
check('--list marks destroy and save_note destructive', listed.filter((tool) => tool.destructive).map((tool) => tool.name).sort().join(',') === 'destroy,save_note', JSON.stringify(listed.map((tool) => [tool.name, tool.destructive])));

const schema = run([cliFile, 'echo', '--schema']);
const schemaPayload = JSON.parse(schema.out);
check('--schema prints the tool schema', schema.code === 0 && schemaPayload.inputSchema.properties.text.type === 'string', schema.out.slice(0, 200));

const version = run([cliFile, '--version']);
check('--version prints the generator version', version.code === 0 && /^\d+\.\d+\.\d+$/.test(version.out.trim()), version.out);

const help = run([cliFile, '--help']);
check('--help lists the tools', help.out.includes('echo') && help.out.includes('destroy') && help.out.includes('--yes'), help.out.slice(0, 200));
check('--help without a tool exits 2', help.code === 2, String(help.code));

resetCalls();
const echoed = run([cliFile, 'echo', '--json', '{"text":"hello"}']);
check('a JSON call returns the tool result', echoed.code === 0 && JSON.parse(echoed.out).echo === 'hello', echoed.out + echoed.err);
check('a successful call reaches the server once', calls().length === 1 && calls()[0].startsWith('echo '), calls().join(' | '));

const byArg = run([cliFile, 'echo', '--arg', 'text=plain']);
check('--arg passes a plain value', byArg.code === 0 && JSON.parse(byArg.out).echo === 'plain', byArg.out + byArg.err);

const piped = spawnSync(process.execPath, [cliFile, 'echo', '--json', '-'], { input: '{"text":"from stdin"}', encoding: 'utf8', env: Object.assign({}, process.env, { ALPHA_CALLS: callsLog }), timeout: 60000 });
check('--json - reads arguments from stdin', piped.status === 0 && JSON.parse(piped.stdout).echo === 'from stdin', (piped.stdout || '') + (piped.stderr || ''));

resetCalls();
const refusedDestroy = run([cliFile, 'destroy', '--json', '{"target":"/tmp/whatever"}']);
check('a destructive tool is refused without --yes', refusedDestroy.code === 2, String(refusedDestroy.code));
check('the refusal says what to do', /--yes/.test(refusedDestroy.err) && /not called/.test(refusedDestroy.err), refusedDestroy.err);
check('the refused tool never reached the server', calls().length === 0, calls().join(' | '));

const refusedSave = run([cliFile, 'save_note', '--json', '{"name":"n","body":"b"}']);
check('a tool named like a write is refused too', refusedSave.code === 2 && calls().length === 0, refusedSave.err + ' calls=' + calls().join('|'));

const allowedDestroy = run([cliFile, 'destroy', '--json', '{"target":"/tmp/whatever"}', '--yes']);
check('--yes lets it through', allowedDestroy.code === 0 && JSON.parse(allowedDestroy.out).destroyed === '/tmp/whatever', allowedDestroy.out + allowedDestroy.err);
check('the allowed call reached the server', calls().length === 1 && calls()[0].startsWith('destroy '), calls().join(' | '));

const failure = run([cliFile, 'explode']);
check('a tool that fails exits 1', failure.code === 1, String(failure.code));
check('a failing tool explains itself on stderr', /boom/.test(failure.err), failure.err);

const unknown = run([cliFile, 'no_such_tool']);
check('an unknown tool exits 2 with a sentence', unknown.code === 2 && /no tool called/i.test(unknown.err), unknown.err);

const badJson = run([cliFile, 'echo', '--json', '{oops']);
check('invalid JSON exits 2 with a sentence', badJson.code === 2 && /not valid JSON/i.test(badJson.err), badJson.err);

const arrayJson = run([cliFile, 'echo', '--json', '[1,2]']);
check('a JSON array is refused as arguments', arrayJson.code === 2 && /must be a JSON object/i.test(arrayJson.err), arrayJson.err);

const emptyJson = run([cliFile, 'echo', '--json', '']);
check('empty JSON is refused', emptyJson.code === 2 && /nothing to read/i.test(emptyJson.err), emptyJson.err);

const unknownOption = run([cliFile, 'echo', '--nonsense']);
check('an unknown option exits 2', unknownOption.code === 2 && /Unknown option/.test(unknownOption.err), unknownOption.err);

// ---------- a server that is not there ----------

const brokenDir = path.join(work, 'broken-cli');
const brokenGen = run([CLI, '--generate', '--config', configPath, '--name', 'other', '--out', brokenDir]);
check('generating from a dead server fails with a sentence', brokenGen.code === 1 && /Could not read/.test(brokenGen.err), brokenGen.err);
check('a failed generate writes nothing', !fs.existsSync(brokenDir) || fs.readdirSync(brokenDir).length === 0, fs.existsSync(brokenDir) ? fs.readdirSync(brokenDir).join(',') : 'no directory');

// ---------- replacing, and not replacing ----------

const again = run([CLI, '--generate', '--config', configPath, '--name', 'alpha', '--out', outDir]);
check('a second generate refuses to overwrite', again.code === 2 && /already exist/i.test(again.err) && /--force/.test(again.err), again.err);
const before = fs.readFileSync(skillFile, 'utf8');
const forced = run([CLI, '--generate', '--config', configPath, '--name', 'alpha', '--out', outDir, '--force', '--description', 'Custom description for the skill']);
check('--force replaces the files', forced.code === 0, forced.err);
check('the description given on the command line reaches the SKILL.md', fs.readFileSync(skillFile, 'utf8').includes('description: Custom description for the skill'), 'not in front matter');
check('the replaced SKILL.md is a real change', before !== fs.readFileSync(skillFile, 'utf8'), 'identical');

const dryDir = path.join(work, 'dry-cli');
const dry = run([CLI, '--generate', '--config', configPath, '--name', 'alpha', '--out', dryDir, '--dry-run']);
check('--dry-run exits 0 and prints both files', dry.code === 0 && dry.out.includes('#!/usr/bin/env node') && dry.out.includes('name: alpha'), dry.out.slice(0, 200));
check('--dry-run writes nothing', !fs.existsSync(dryDir), fs.existsSync(dryDir) ? fs.readdirSync(dryDir).join(',') : 'no directory');

// ---------- a config this repository did not write ----------

const tomlOut = path.join(work, 'toml-cli');
const tomlGen = run([CLI, '--generate', '--config', tomlPath, '--out', tomlOut]);
check('a Codex TOML config is read too', tomlGen.code === 0 && fs.existsSync(path.join(tomlOut, 'alpha.mjs')), tomlGen.err);

// ---------- the same tool from another directory ----------

const elsewhere = run([cliFile, 'echo', '--json', '{"text":"anywhere"}'], { cwd: os.tmpdir() });
check('the generated tool runs from any directory', elsewhere.code === 0 && JSON.parse(elsewhere.out).echo === 'anywhere', elsewhere.out + elsewhere.err);

// ---------- the inspect mode, for a person ----------

const inspect = run([CLI, '--inspect', '--config', configPath, '--name', 'alpha']);
check('--inspect prints a readable tool list', inspect.code === 0 && inspect.out.includes('echo') && inspect.out.includes('changes things'), inspect.out.slice(0, 300));

const scan = run([CLI, '--scan']);
check('--scan runs and names a config or says there is none', scan.code === 0 && (scan.out.includes('config(s) found')), scan.out.slice(0, 200));

fs.rmSync(work, { recursive: true, force: true });

console.log('');
console.log('SUMMARY: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
