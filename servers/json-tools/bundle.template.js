// JSON Tools MCP server. build.mjs concatenates the core into this file and
// writes the single file people run. Nothing here needs npm, and nothing here
// needs a host: no files, no network, no storage.

import readline from 'node:readline';

// __CORE__

const SERVICE = { name: 'json-tools', version: '0.3.0', tools: TOOLS, call: callTool };

// __TRANSPORT__
