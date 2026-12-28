#!/usr/bin/env node
// A small, honest MCP server used by mcp2cli's tests: three tools, one of them
// destructive by annotation, one destructive only by its name, one read-only.
// It records each call in a file next to itself so a test can prove a tool was
// not called when the generated CLI refused it.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CALLS = process.env.ALPHA_CALLS || path.join(HERE, 'alpha-calls.log');

const TOOLS = [
  {
    name: 'echo',
    description: 'Return the text it was given, unchanged.',
    inputSchema: { type: 'object', properties: { text: { type: 'string', description: 'What to echo back' } }, required: ['text'] },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'destroy',
    description: 'Delete everything in the named folder. This one really does change things.',
    inputSchema: { type: 'object', properties: { target: { type: 'string', description: 'Folder to empty' } }, required: ['target'] },
    annotations: { destructiveHint: true }
  },
  {
    name: 'explode',
    description: 'Always fails, so a test can prove a failure is reported as one.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true }
  },
  {
    name: 'save_note',
    description: 'Save a note under a name, replacing any note already there.',
    inputSchema: { type: 'object', properties: { name: { type: 'string' }, body: { type: 'string' } }, required: ['name'] }
  }
];

function record(line) {
  try { fs.appendFileSync(CALLS, line + '\n'); } catch (err) { /* a test that cannot record is a test that will notice */ }
}

function answer(id, result) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: id, result: result }) + '\n');
}

let buffer = '';
process.stdin.on('data', (chunk) => {
  buffer += chunk.toString();
  let index = buffer.indexOf('\n');
  while (index !== -1) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (line) {
      let message = null;
      try { message = JSON.parse(line); } catch (err) { message = null; }
      if (message && message.method === 'initialize') {
        answer(message.id, { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'alpha', version: '1.0.0' } });
      } else if (message && message.method === 'tools/list') {
        answer(message.id, { tools: TOOLS });
      } else if (message && message.method === 'tools/call') {
        const name = message.params && message.params.name;
        const args = (message.params && message.params.arguments) || {};
        record(name + ' ' + JSON.stringify(args));
        if (name === 'echo') answer(message.id, { content: [{ type: 'text', text: JSON.stringify({ echo: args.text }) }] });
        else if (name === 'destroy') answer(message.id, { content: [{ type: 'text', text: JSON.stringify({ destroyed: args.target }) }] });
        else if (name === 'explode') answer(message.id, { isError: true, content: [{ type: 'text', text: 'boom: the fixture always fails' }] });
        else if (name === 'save_note') answer(message.id, { content: [{ type: 'text', text: JSON.stringify({ saved: args.name }) }] });
        else process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, error: { code: -32602, message: 'There is no tool called ' + name } }) + '\n');
      } else if (message && message.id !== undefined && message.method) {
        process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Unknown method: ' + message.method } }) + '\n');
      }
    }
    index = buffer.indexOf('\n');
  }
});
