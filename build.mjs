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

const BUNDLES = [
  {
    name: 'news-studio',
    core: 'packages/news-core/index.js',
    template: 'servers/news-studio/bundle.template.js',
    out: 'servers/news-studio/news-mcp.mjs'
  }
];

let problems = 0;

for (const bundle of BUNDLES) {
  const core = fs.readFileSync(path.join(ROOT, bundle.core), 'utf8');
  const template = fs.readFileSync(path.join(ROOT, bundle.template), 'utf8');
  if (!template.includes('// __CORE__')) {
    console.error('The template for ' + bundle.name + ' has no // __CORE__ marker');
    process.exit(1);
  }
  const header = [
    '#!/usr/bin/env node',
    '// ' + bundle.name + ' MCP server. Generated from ' + bundle.core + ' by build.mjs.',
    '// Single file, no dependencies, no npm install. Run it with: node ' + path.basename(bundle.out),
    '// State lives in one directory, by default ~/.' + bundle.name + ', and can be changed with --state DIR.',
    ''
  ].join('\n');
  const built = header + template.replace('// __CORE__', () => core);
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
