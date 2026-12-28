#!/usr/bin/env node
// Build step for this repository only. Nobody installing a server runs it.
//
// It takes the core in packages/<name>-core/index.js and writes the single
// file people actually run, so a server is one copyable file with no npm
// install and no build on their side.
//
//   node build.mjs           write the bundles
//   node build.mjs --check   fail if a committed bundle is out of date

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const checkOnly = process.argv.includes('--check');

const TRANSPORT = 'servers/_shared/transport.fragment.js';
const NODE_HOST = 'servers/_shared/node-host.fragment.js';

const BUNDLES = [
  {
    name: 'news-studio',
    core: 'packages/news-core/index.js',
    template: 'servers/news-studio/bundle.template.js',
    out: 'servers/news-studio/news-mcp.mjs'
  },
  {
    name: 'webpage-reader',
    core: 'packages/webpage-core/index.js',
    template: 'servers/webpage-reader/bundle.template.js',
    out: 'servers/webpage-reader/webpage-mcp.mjs'
  },
  {
    name: 'json-tools',
    core: 'packages/json-core/index.js',
    template: 'servers/json-tools/bundle.template.js',
    out: 'servers/json-tools/json-mcp.mjs'
  },
  {
    name: 'phone-files',
    core: 'packages/files-core/index.js',
    template: 'servers/phone-files/bundle.template.js',
    out: 'servers/phone-files/files-mcp.mjs'
  },
  {
    name: 'youtube-studio',
    core: 'packages/youtube-core/index.js',
    template: 'servers/youtube-studio/bundle.template.js',
    out: 'servers/youtube-studio/youtube-mcp.mjs'
  },
  {
    name: 'wp-drafts',
    core: 'packages/wp-core/index.js',
    template: 'servers/wp-drafts/bundle.template.js',
    out: 'servers/wp-drafts/wp-mcp.mjs'
  },
  {
    name: 'feed-reader',
    core: 'packages/feed-core/index.js',
    template: 'servers/feed-reader/bundle.template.js',
    out: 'servers/feed-reader/feed-mcp.mjs'
  },
  {
    name: 'mcp-doctor',
    core: 'packages/doctor-core/index.js',
    template: 'servers/mcp-doctor/bundle.template.js',
    out: 'servers/mcp-doctor/doctor-mcp.mjs'
  },
  {
    name: 'mcp2cli',
    core: 'packages/cli-core/index.js',
    // mcp2cli reads client configs the same way the doctor does, so the doctor's
    // core is inlined ahead of its own instead of being copied. One place knows
    // where a config lives.
    inject: [{ marker: '// __DOCTOR_CORE__', file: 'packages/doctor-core/index.js' }],
    template: 'servers/mcp2cli/bundle.template.js',
    out: 'servers/mcp2cli/mcp2cli.mjs',
    noStateDir: true
  }
];

let problems = 0;

for (const bundle of BUNDLES) {
  const core = fs.readFileSync(path.join(ROOT, bundle.core), 'utf8');
  const template = fs.readFileSync(path.join(ROOT, bundle.template), 'utf8');
  if (!template.includes('// __TRANSPORT__')) {
    console.error('The template for ' + bundle.name + ' has no // __TRANSPORT__ marker');
    process.exit(1);
  }
  if (!template.includes('// __CORE__')) {
    console.error('The template for ' + bundle.name + ' has no // __CORE__ marker');
    process.exit(1);
  }
  const injected = bundle.inject || [];
  for (const part of injected) {
    if (!template.includes(part.marker)) {
      console.error('The template for ' + bundle.name + ' has no ' + part.marker + ' marker');
      process.exit(1);
    }
  }
  const header = [
    '#!/usr/bin/env node',
    '// ' + bundle.name + ' MCP server. Generated from ' + bundle.core + ' by build.mjs.',
    '// Single file, no dependencies, no npm install. Run it with: node ' + path.basename(bundle.out),
    bundle.noStateDir
      ? '// No state directory: it writes only the files you ask it to write.'
      : '// State lives in one directory, by default ~/.' + bundle.name + ', and can be changed with --state DIR.',
    ''
  ].join('\n');
  const transport = fs.readFileSync(path.join(ROOT, TRANSPORT), 'utf8');
  const nodeHost = fs.readFileSync(path.join(ROOT, NODE_HOST), 'utf8');
  let filled = template;
  for (const part of injected) {
    const text = fs.readFileSync(path.join(ROOT, part.file), 'utf8');
    filled = filled.replace(part.marker, () => text);
  }
  const built = header
    + filled
      .replace('// __CORE__', () => core)
      .replace('// __HOST__', () => nodeHost)
      .replace('// __TRANSPORT__', () => transport);
  const target = path.join(ROOT, bundle.out);
  const existing = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';

  if (checkOnly) {
    if (existing !== built) {
      console.error('out of date: ' + bundle.out);
      problems += 1;
    } else {
      console.log('up to date: ' + bundle.out);
    }
    continue;
  }

  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, built);
  fs.chmodSync(target, 0o755);
  console.log('wrote ' + bundle.out + ' (' + built.length + ' bytes)');
}

if (checkOnly) {
  console.log(problems ? problems + ' out of date' : 'all bundles up to date');
  process.exit(problems ? 1 : 0);
}
