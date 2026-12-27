// A fixture server that is correct: three tools, real descriptions, honest hints.
const TOOLS = [
  { name: 'search_notes', description: 'Search the notes folder for a phrase and return the matching note titles.', inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] }, annotations: { readOnlyHint: true } },
  { name: 'read_note', description: 'Read one note by title and return its text.', inputSchema: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] }, annotations: { readOnlyHint: true } },
  { name: 'write_note', description: 'Create or replace a note with the given text.', inputSchema: { type: 'object', properties: { title: { type: 'string' }, text: { type: 'string' } }, required: ['title', 'text'] }, annotations: { readOnlyHint: false } }
];
function reply(message) { process.stdout.write(JSON.stringify(message) + '\n'); }
let buffer = '';
process.stdin.on('data', (chunk) => {
  buffer += chunk.toString();
  let index = buffer.indexOf('\n');
  while (index !== -1) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (line) {
      const request = JSON.parse(line);
      if (request.method === 'initialize') reply({ jsonrpc: '2.0', id: request.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'ok-fixture', version: '1.0.0' } } });
      else if (request.method === 'tools/list') reply({ jsonrpc: '2.0', id: request.id, result: { tools: TOOLS } });
      else if (request.method === 'tools/call') reply({ jsonrpc: '2.0', id: request.id, result: { content: [{ type: 'text', text: '{"ok":true}' }] } });
    }
    index = buffer.indexOf('\n');
  }
});
