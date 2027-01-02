// News Studio MCP server. This is a template: build.mjs concatenates the core
// into it and writes news-mcp.mjs, which is the file people run.
//
// Nothing in here needs npm. The only thing it asks for is a state directory,
// and it has a default for that.

import fs from 'node:fs';
import nodePath from 'node:path';
import os from 'node:os';
import readline from 'node:readline';

const SERVER_NAME = 'news-studio';
const SERVER_VERSION = '0.3.1';

// __HTTP__

// __CORE__

// __HOST__

const STATE = resolveStateDir('news-studio');
const store = createStore(nodePath.join(STATE, 'state.json'));
const DRAFT_DIR = nodePath.join(STATE, 'drafts');

configure({
  storage: store,
  files: createFiles(),
  fetch: (url, options) => globalThis.fetch(url, options),
  draftDir: DRAFT_DIR
});

fs.mkdirSync(DRAFT_DIR, { recursive: true });

const SERVICE = { name: SERVER_NAME, version: SERVER_VERSION, tools: NEWS_TOOLS, call: callTool };

// __TRANSPORT__
