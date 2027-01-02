// WordPress Drafts MCP server. build.mjs concatenates the core and the shared
// host pieces into this file and writes the single file people run. No npm.

import fs from 'node:fs';
import nodePath from 'node:path';
import os from 'node:os';
import readline from 'node:readline';

// __HTTP__

// __CORE__

// __HOST__

const STATE = resolveStateDir('wp-drafts');
const store = createStore(nodePath.join(STATE, 'state.json'));

configure({
  storage: store,
  files: createFiles(),
  fetch: (url, options) => globalThis.fetch(url, options)
});

const SERVICE = { name: 'wp-drafts', version: '0.3.1', tools: TOOLS, call: callTool };

// __TRANSPORT__
