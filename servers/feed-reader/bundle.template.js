// Feed Reader MCP server. build.mjs concatenates the core and the shared host
// pieces into this file and writes the single file people run. No npm.

import fs from 'node:fs';
import nodePath from 'node:path';
import os from 'node:os';
import readline from 'node:readline';

// __HTTP__

// __CORE__

// __HOST__

const STATE = resolveStateDir('feed-reader');
const store = createStore(nodePath.join(STATE, 'state.json'));

configure({ storage: store, fetch: (url, options) => globalThis.fetch(url, options) });

const SERVICE = { name: 'feed-reader', version: '0.3.0', tools: TOOLS, call: callTool };

// __TRANSPORT__
