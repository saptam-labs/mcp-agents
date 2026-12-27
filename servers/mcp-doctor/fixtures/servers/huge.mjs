// Fixture: one tool whose description is long enough to cost real tokens.
const LONG = 'Use this tool when you need to do the thing it says. '.repeat(320);
const TOOLS = [{ name: 'everything', description: LONG, inputSchema: { type: 'object', properties: { input: { type: 'string' } }, required: ['input'] } }];
function reply(m) { process.stdout.write(JSON.stringify(m) + '\n'); }
let buffer = '';
process.stdin.on('data', (chunk) => {
  buffer += chunk.toString();
  let i = buffer.indexOf('\n');
  while (i !== -1) {
    const line = buffer.slice(0, i).trim(); buffer = buffer.slice(i + 1);
    if (line) { const r = JSON.parse(line);
      if (r.method === 'initialize') reply({ jsonrpc: '2.0', id: r.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'huge', version: '1.0.0' } } });
      else if (r.method === 'tools/list') reply({ jsonrpc: '2.0', id: r.id, result: { tools: TOOLS } });
    }
    i = buffer.indexOf('\n');
  }
});
