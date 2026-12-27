// Fixture: the second server claiming the same tool name.
const TOOLS = [{ name: 'search', description: 'Search the issue tracker and return matches.', inputSchema: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] } }];
function reply(m) { process.stdout.write(JSON.stringify(m) + '\n'); }
let buffer = '';
process.stdin.on('data', (chunk) => {
  buffer += chunk.toString();
  let i = buffer.indexOf('\n');
  while (i !== -1) {
    const line = buffer.slice(0, i).trim(); buffer = buffer.slice(i + 1);
    if (line) { const r = JSON.parse(line);
      if (r.method === 'initialize') reply({ jsonrpc: '2.0', id: r.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'dupe-b', version: '1.0.0' } } });
      else if (r.method === 'tools/list') reply({ jsonrpc: '2.0', id: r.id, result: { tools: TOOLS } });
    }
    i = buffer.indexOf('\n');
  }
});
