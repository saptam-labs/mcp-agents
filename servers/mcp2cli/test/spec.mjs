// mcp2cli, against the real bundle, over stdio: the same protocol pass every
// server in this repository gets, plus real calls to the two tools it exposes.
//
//   node servers/mcp2cli/test/spec.mjs

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(HERE, '..', 'mcp2cli.mjs');
const FIXTURE = path.join(HERE, '..', 'fixtures', 'alpha.mjs');
const NAME = 'mcp2cli';

let passed = 0;
let failed = 0;
function check(name, ok, detail) {
  if (ok) { passed += 1; console.log('  PASS ' + name); }
  else { failed += 1; console.log('  FAIL ' + name + (detail ? '  -> ' + String(detail).slice(0, 400) : '')); }
}

function start(file) {
  const child = spawn(process.execPath, [file], { stdio: ['pipe', 'pipe', 'pipe'] });
  const pending = new Map();
  let buffer = '';
  let nextId = 1;
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
  child.stdout.on('data', (chunk) => {
    buffer += chunk.toString();
    let index = buffer.indexOf('\n');
    while (index !== -1) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (line) {
        let message = null;
        try { message = JSON.parse(line); } catch (err) { message = null; }
        const key = message && (message.id === undefined ? 'null' : message.id);
        if (message && pending.has(key)) {
          const resolve = pending.get(key);
          pending.delete(key);
          resolve(message);
        }
      }
      index = buffer.indexOf('\n');
    }
  });
  function sendRaw(text) { child.stdin.write(text + '\n'); }
  function request(method, params, id) {
    const useId = id === undefined ? nextId++ : id;
    return new Promise((resolve, reject) => {
      pending.set(useId, resolve);
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: useId, method, params }) + '\n');
      setTimeout(() => { if (pending.has(useId)) { pending.delete(useId); reject(new Error('no reply to ' + method + ': ' + stderr)); } }, 30000);
    });
  }
  function silentFor(ms) {
    return new Promise((resolve) => {
      const before = buffer;
      setTimeout(() => resolve(buffer === before), ms);
    });
  }
  return { child, request, sendRaw, silentFor };
}

function payloadOf(result) {
  try { return JSON.parse(result.content[0].text); } catch (err) { return null; }
}

console.log(NAME);
const client = start(SERVER);

const discover = await client.request('server/discover', { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } });
const d = discover.result || {};
check('server/discover answers with resultType complete', d.resultType === 'complete', JSON.stringify(discover).slice(0, 200));
check('discover lists the modern and legacy versions', Array.isArray(d.supportedVersions) && d.supportedVersions.includes('2026-07-28') && d.supportedVersions.includes('2025-11-25'), JSON.stringify(d.supportedVersions));
check('discover declares the tools capability', d.capabilities && d.capabilities.tools !== undefined, JSON.stringify(d.capabilities));
check('discover names the server and version', d._meta && d._meta['io.modelcontextprotocol/serverInfo'] && d._meta['io.modelcontextprotocol/serverInfo'].name === NAME, JSON.stringify(d._meta));

const legacy = await client.request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'spec', version: '1' } });
check('initialize echoes a supported legacy version', legacy.result && legacy.result.protocolVersion === '2025-06-18', JSON.stringify(legacy).slice(0, 200));
check('initialize declares capabilities and serverInfo', legacy.result && legacy.result.capabilities && legacy.result.capabilities.tools !== undefined && legacy.result.serverInfo && legacy.result.serverInfo.name === NAME, JSON.stringify(legacy.result).slice(0, 200));

const unknownVersion = await client.request('initialize', { protocolVersion: '1900-01-01', capabilities: {}, clientInfo: { name: 'spec', version: '1' } });
check('initialize with an unknown version falls back to a supported one', unknownVersion.result && unknownVersion.result.protocolVersion === '2025-11-25', JSON.stringify(unknownVersion).slice(0, 200));

const ping = await client.request('ping', {});
check('ping answers with an empty result', ping.result && typeof ping.result === 'object', JSON.stringify(ping));

const list = await client.request('tools/list', {});
const tools = (list.result && list.result.tools) || [];
check('tools/list returns the two tools', tools.length === 2, tools.length);
const names = tools.map((tool) => tool.name);
check('the tools are cli_inspect and cli_generate', names.includes('cli_inspect') && names.includes('cli_generate'), names.join(','));
check('tool names are unique', new Set(names).size === names.length, names.join(','));
const schemasOk = tools.every((tool) => typeof tool.description === 'string' && tool.description.length > 20
  && tool.inputSchema && tool.inputSchema.type === 'object'
  && tool.inputSchema.properties && typeof tool.inputSchema.properties === 'object'
  && Array.isArray(tool.inputSchema.required || [])
  && (tool.inputSchema.required || []).every((key) => Object.prototype.hasOwnProperty.call(tool.inputSchema.properties, key)));
check('every tool has a description and a complete object schema', schemasOk, JSON.stringify(tools[0]).slice(0, 300));
const propsTyped = tools.every((tool) => Object.values(tool.inputSchema.properties).every((prop) => typeof prop.type === 'string' || Array.isArray(prop.enum) || prop.items));
check('every property declares a type', propsTyped, JSON.stringify(tools[0].inputSchema).slice(0, 300));
const inspectTool = tools.find((tool) => tool.name === 'cli_inspect');
check('cli_inspect is declared read-only', inspectTool && inspectTool.annotations && inspectTool.annotations.readOnlyHint === true, JSON.stringify(inspectTool && inspectTool.annotations));

const inspectCall = await client.request('tools/call', {
  name: 'cli_inspect',
  arguments: { server: process.execPath + ' ' + FIXTURE },
  _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' }
});
const inspectResult = inspectCall.result || {};
check('a modern tools/call returns resultType complete', inspectResult.resultType === 'complete', JSON.stringify(inspectCall).slice(0, 200));
check('cli_inspect returns text content', Array.isArray(inspectResult.content) && inspectResult.content[0] && inspectResult.content[0].type === 'text', JSON.stringify(inspectResult).slice(0, 200));
const report = payloadOf(inspectResult);
check('cli_inspect reports the server it read', report && report.ok === true && report.tools && report.tools.length === 4, JSON.stringify(report).slice(0, 300));
check('each reported tool carries arguments and a destructive flag', report && report.tools.every((tool) => typeof tool.name === 'string' && Array.isArray(tool.arguments) && typeof tool.destructive === 'boolean'), JSON.stringify(report && report.tools && report.tools[0]).slice(0, 300));
const destroyTool = report && report.tools.find((tool) => tool.name === 'destroy');
check('a tool annotated destructive is reported as destructive', destroyTool && destroyTool.destructive === true, JSON.stringify(destroyTool));
const saveTool = report && report.tools.find((tool) => tool.name === 'save_note');
check('a tool named like a write is reported as destructive', saveTool && saveTool.destructive === true, JSON.stringify(saveTool));
const echoTool = report && report.tools.find((tool) => tool.name === 'echo');
check('a read-only tool is not reported as destructive', echoTool && echoTool.destructive === false, JSON.stringify(echoTool));

const legacyCall = await client.request('tools/call', { name: 'cli_inspect', arguments: { server: process.execPath + ' ' + FIXTURE } });
check('a legacy call answers without a resultType', legacyCall.result && legacyCall.result.content && legacyCall.result.resultType === undefined, JSON.stringify(legacyCall).slice(0, 200));

const badVersion = await client.request('tools/call', {
  name: 'cli_inspect',
  arguments: {},
  _meta: { 'io.modelcontextprotocol/protocolVersion': '1900-01-01' }
});
check('an unsupported declared version is refused with -32022', badVersion.error && badVersion.error.code === -32022 && Array.isArray(badVersion.error.data.supported) && badVersion.error.data.supported.includes('2026-07-28'), JSON.stringify(badVersion.error));

const noName = await client.request('tools/call', { arguments: {} });
check('tools/call without a name is invalid params', noName.error && noName.error.code === -32602, JSON.stringify(noName.error));

const badArgs = await client.request('tools/call', { name: 'cli_inspect', arguments: ['nope'] });
check('tools/call with array arguments is invalid params', badArgs.error && badArgs.error.code === -32602, JSON.stringify(badArgs.error));

const unknownTool = await client.request('tools/call', { name: 'definitely_not_a_tool', arguments: {} });
check('an unknown tool name is invalid params', unknownTool.error && unknownTool.error.code === -32602, JSON.stringify(unknownTool.error));

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp2cli-spec-'));
const dryRun = await client.request('tools/call', {
  name: 'cli_generate',
  arguments: { server: process.execPath + ' ' + FIXTURE, name: 'alpha', out: path.join(work, 'dry'), dry_run: true }
});
const dryPayload = payloadOf(dryRun.result || {});
check('cli_generate --dry-run reports both files without writing', dryPayload && dryPayload.ok === true && dryPayload.dry_run === true && Array.isArray(dryPayload.files) && dryPayload.files.length === 2, JSON.stringify(dryPayload).slice(0, 300));
check('the dry run left nothing on disk', !fs.existsSync(path.join(work, 'dry')), fs.readdirSync(work).join(','));
check('the dry run returns the CLI source', dryPayload && typeof dryPayload.cli === 'string' && dryPayload.cli.includes('#!/usr/bin/env node') && dryPayload.cli.includes('cli_inspect') === false, (dryPayload && dryPayload.cli || '').slice(0, 120));
check('the dry run returns a SKILL.md with front matter', dryPayload && typeof dryPayload.skill === 'string' && dryPayload.skill.startsWith('---\nname: alpha') && dryPayload.skill.includes('| Tool |'), (dryPayload && dryPayload.skill || '').slice(0, 120));

const realRun = await client.request('tools/call', {
  name: 'cli_generate',
  arguments: { server: process.execPath + ' ' + FIXTURE, name: 'alpha', out: path.join(work, 'real') }
});
const realPayload = payloadOf(realRun.result || {});
const cliPath = path.join(work, 'real', 'alpha.mjs');
const skillPath = path.join(work, 'real', 'SKILL.md');
check('cli_generate writes both files', realPayload && realPayload.ok === true && fs.existsSync(cliPath) && fs.existsSync(skillPath), JSON.stringify(realPayload).slice(0, 300));
check('the written CLI is executable', fs.existsSync(cliPath) && (fs.statSync(cliPath).mode & 0o111) !== 0, fs.existsSync(cliPath) ? fs.statSync(cliPath).mode.toString(8) : 'missing');
check('the SKILL.md names every tool', fs.existsSync(skillPath) && ['echo', 'destroy', 'save_note'].every((name) => fs.readFileSync(skillPath, 'utf8').includes('`' + name + '`')), 'missing tool in SKILL.md');

const overwrite = await client.request('tools/call', {
  name: 'cli_generate',
  arguments: { server: process.execPath + ' ' + FIXTURE, name: 'alpha', out: path.join(work, 'real') }
});
const overwritePayload = payloadOf(overwrite.result || {});
check('a second generate refuses to replace files without force', overwritePayload && overwritePayload.ok === false && /already exist/i.test(overwritePayload.error || '') && /--force/.test(overwritePayload.error || ''), JSON.stringify(overwritePayload).slice(0, 300));

const unknownMethod = await client.request('no/such/method', {});
check('an unknown method is -32601', unknownMethod.error && unknownMethod.error.code === -32601, JSON.stringify(unknownMethod.error));

client.sendRaw('{not json');
await new Promise((resolve) => setTimeout(resolve, 300));
const stillAlive = await client.request('ping', {});
check('a malformed line gets a parse error and the server keeps serving', stillAlive.result !== undefined, JSON.stringify(stillAlive));

client.sendRaw(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }));
const stayedQuiet = await client.silentFor(400);
check('a notification gets no reply', stayedQuiet === true, 'server replied to a notification');

client.child.kill();
await new Promise((resolve) => setTimeout(resolve, 150));
fs.rmSync(work, { recursive: true, force: true });

console.log('');
console.log('SUMMARY: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
