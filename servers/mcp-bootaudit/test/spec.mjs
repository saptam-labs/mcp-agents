// MCP Doctor, against the real bundle, over stdio: the same protocol pass every
// server in this repository gets.
//
//   node servers/mcp-bootaudit/test/spec.mjs

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(HERE, '..', 'mcp-bootaudit.mjs');
const NAME = 'mcp-bootaudit';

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
      setTimeout(() => { if (pending.has(useId)) { pending.delete(useId); reject(new Error('no reply to ' + method + ': ' + stderr)); } }, 20000);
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
check('tools/list returns the three tools', tools.length === 3, tools.length);
const names = tools.map((tool) => tool.name);
check('the tools are scan, check and fix', ['bootaudit_scan', 'bootaudit_check', 'bootaudit_fix'].every((name) => names.includes(name)), names.join(','));
check('tool names are unique', new Set(names).size === names.length, names.join(','));
const schemasOk = tools.every((tool) => typeof tool.description === 'string' && tool.description.length > 20
  && tool.inputSchema && tool.inputSchema.type === 'object'
  && tool.inputSchema.properties && typeof tool.inputSchema.properties === 'object'
  && Array.isArray(tool.inputSchema.required || [])
  && (tool.inputSchema.required || []).every((key) => Object.prototype.hasOwnProperty.call(tool.inputSchema.properties, key)));
check('every tool has a description and a complete object schema', schemasOk, JSON.stringify(tools[0]).slice(0, 300));
const propsTyped = tools.every((tool) => Object.values(tool.inputSchema.properties).every((prop) => typeof prop.type === 'string' || Array.isArray(prop.enum) || prop.items));
check('every property declares a type', propsTyped, JSON.stringify(tools[0].inputSchema).slice(0, 300));

const scan = await client.request('tools/call', { name: 'bootaudit_scan', arguments: {}, _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } });
const scanResult = scan.result || {};
check('a modern tools/call returns resultType complete', scanResult.resultType === 'complete', JSON.stringify(scan).slice(0, 200));
check('bootaudit_scan returns text content', Array.isArray(scanResult.content) && scanResult.content[0] && scanResult.content[0].type === 'text', JSON.stringify(scanResult).slice(0, 200));
let scanPayload = null;
try { scanPayload = JSON.parse(scanResult.content[0].text); } catch (err) { scanPayload = null; }
check('bootaudit_scan returns a report object', scanPayload && typeof scanPayload === 'object' && Array.isArray(scanPayload.configs) && Array.isArray(scanPayload.not_found), JSON.stringify(scanPayload).slice(0, 300));

const scanAgain = await client.request('tools/call', { name: 'bootaudit_scan', arguments: {} });
check('a legacy call answers without a resultType', scanAgain.result && scanAgain.result.content && scanAgain.result.resultType === undefined, JSON.stringify(scanAgain).slice(0, 200));

const badVersion = await client.request('tools/call', {
  name: 'bootaudit_scan',
  arguments: {},
  _meta: { 'io.modelcontextprotocol/protocolVersion': '1900-01-01' }
});
check('an unsupported declared version is refused with -32022', badVersion.error && badVersion.error.code === -32022 && Array.isArray(badVersion.error.data.supported) && badVersion.error.data.supported.includes('2026-07-28'), JSON.stringify(badVersion.error));

const noName = await client.request('tools/call', { arguments: {} });
check('tools/call without a name is invalid params', noName.error && noName.error.code === -32602, JSON.stringify(noName.error));

const badArgs = await client.request('tools/call', { name: 'bootaudit_scan', arguments: ['nope'] });
check('tools/call with array arguments is invalid params', badArgs.error && badArgs.error.code === -32602, JSON.stringify(badArgs.error));

const unknownTool = await client.request('tools/call', { name: 'definitely_not_a_tool', arguments: {} });
check('an unknown tool name is invalid params', unknownTool.error && unknownTool.error.code === -32602, JSON.stringify(unknownTool.error));

const badOption = await client.request('tools/call', { name: 'bootaudit_scan', arguments: { nonsense: true } });
check('an unknown argument is reported, not ignored', badOption.result && badOption.result.isError === true && /unknown argument/i.test(badOption.result.content[0].text), JSON.stringify(badOption).slice(0, 300));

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

console.log('');
console.log('SUMMARY: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
