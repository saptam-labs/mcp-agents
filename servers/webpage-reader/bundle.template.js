// Webpage Reader MCP server. build.mjs concatenates the core into this file and
// writes the single file people run. Nothing here needs npm.

import readline from 'node:readline';

// __CORE__

configure({ fetch: (url, options) => globalThis.fetch(url, options) });

const SERVICE = { name: 'webpage-reader', version: '0.3.0', tools: TOOLS, call: callTool };

// __TRANSPORT__
