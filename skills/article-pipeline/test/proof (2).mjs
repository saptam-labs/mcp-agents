#!/usr/bin/env node
// A headless run of the article pipeline, through the real servers.
//
// It proves the mechanics: the servers are reachable, the tool calls in the
// skill are the right ones, a real feed item is found and read, news-studio
// writes a draft file, and the checker passes that file. It does NOT prove that
// a model following the skill writes a good article, that Antigravity loads the
// skill, or that WordPress publishing works: see test/README.md.
//
//   node skills/article-pipeline/test/proof.mjs

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.join(HERE, '..', '..', '..');
const NEWS = path.join(REPO, 'servers', 'news-studio', 'news-mcp.mjs');
const WP = path.join(REPO, 'servers', 'wp-drafts', 'wp-mcp.mjs');
const CHECKER = path.join(HERE, 'check-article.mjs');
const FIXTURE = path.join(HERE, 'fixtures', 'clean-draft.txt');
const FEED = 'https://hnrss.org/frontpage';

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'article-proof-'));
const state = path.join(work, 'news-state');
const steps = [];
const say = (line) => { steps.push(line); console.log(line); };

function client(server, args) {
  const child = spawn(process.execPath, [server].concat(args), { stdio: ['pipe', 'pipe', 'pipe'] });
  const pending = new Map();
  let buffer = '';
  let nextId = 1;
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
  child.stdout.on('data', (chunk) => {
    buffer += chunk.toString();
    let at = buffer.indexOf('\n');
    while (at !== -1) {
      const line = buffer.slice(0, at).trim();
      buffer = buffer.slice(at + 1);
      if (line) {
        let message = null;
        try { message = JSON.parse(line); } catch (err) { message = null; }
        if (message && pending.has(message.id)) {
          const settle = pending.get(message.id);
          pending.delete(message.id);
          settle(message);
        }
      }
      at = buffer.indexOf('\n');
    }
  });
  const ask = (method, params) => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, resolve);
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: id, method, params }) + '\n');
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error('no reply to ' + method + (stderr ? ': ' + stderr.slice(-300) : ''))); } }, 60000);
  });
  const call = async (name, args2) => {
    const reply = await ask('tools/call', { name, arguments: args2 });
    if (reply.error) throw new Error(name + ': ' + (reply.error.message || 'failed'));
    const block = reply.result && reply.result.content && reply.result.content[0];
    const text = block && block.text ? block.text : '';
    let parsed = null;
    try { parsed = JSON.parse(text); } catch (err) { parsed = null; }
    return { raw: text, json: parsed, isError: !!(reply.result && reply.result.isError) };
  };
  return { child, ask, call, stop: () => { try { child.kill(); } catch (err) { /* gone */ } } };
}

const news = client(NEWS, ['--state', state]);
await news.ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'article-proof', version: '1' } });

// 1. sources, pull, brief
const added = await news.call('news_sources', { action: 'add', name: 'Hacker News front page', url: FEED, weight: 2 });
say('1. source added: ' + (added.json && added.json.ok === false ? 'refused: ' + added.json.error : 'ok'));

const pulled = await news.call('news_pull', { limit: 12 });
const pullJson = pulled.json || {};
say('2. pull: ' + (pullJson.new_items !== undefined ? pullJson.new_items + ' new item(s)' : pulled.raw.slice(0, 160)));

const brief = await news.call('news_brief', { count: 5 });
const briefJson = brief.json || {};
const items = briefJson.items || briefJson.queue || [];
say('3. brief: ' + items.length + ' item(s) in the queue');
if (!items.length) {
  say('   no item to work with, so the rest of the run cannot be shown');
  news.stop();
  fs.rmSync(work, { recursive: true, force: true });
  process.exit(1);
}
const item = items[0];
say('   chosen: ' + (item.title || item.id));

// 2. read it for real
const read = await news.call('news_read', { id: item.id, max_chars: 8000 });
const readJson = read.json || {};
say('4. read: ' + (readJson.chars ? readJson.chars + ' chars, status ' + readJson.status : (read.isError ? 'failed: ' + read.raw.slice(0, 120) : 'ok')));

// 3. draft it. The body here is the fixture prose: a model writes the real one.
const fixture = fs.readFileSync(FIXTURE, 'utf8');
const fixtureBody = fixture.split(/^-{20,}$/m)[1].trim();
const drafted = await news.call('news_draft', {
  id: item.id,
  headline: 'Testco prices its new laptop to be noticed',
  body: fixtureBody,
  tags: ['laptops'],
  notes: 'headless proof run: body is the fixture prose, not a written article'
});
const draftJson = drafted.json || {};
say('5. draft: ' + (draftJson.path ? 'written to ' + path.basename(draftJson.path) : (drafted.isError ? 'refused: ' + drafted.raw.slice(0, 160) : 'ok')));

// 4. the checker, on the file news-studio wrote
let checkExit = null;
let checkOutput = '';
if (draftJson.path && fs.existsSync(draftJson.path)) {
  const check = spawn(process.execPath, [CHECKER, draftJson.path], { encoding: 'utf8' });
  checkOutput = await new Promise((resolve) => {
    let out = '';
    check.stdout.on('data', (chunk) => { out += chunk.toString(); });
    check.stderr.on('data', (chunk) => { out += chunk.toString(); });
    check.on('close', (code) => { checkExit = code; resolve(out); });
  });
  say('6. checker on the draft news-studio wrote: exit ' + checkExit + (checkExit === 0 ? ' (all mechanical rules pass)' : ''));
  checkOutput.split('\n').filter(Boolean).forEach((line) => say('   ' + line.trim()));
} else {
  say('6. checker: no draft file to check');
}

// 5. the WordPress side, with no credentials, which is the honest state here
const wp = client(WP, ['--state', path.join(work, 'wp-state')]);
await wp.ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'article-proof', version: '1' } });
const wpStatus = await wp.call('wp_status', {});
const wpJson = wpStatus.json || {};
say('7. wp_status with no credentials: ' + (wpJson.configured === false ? 'not configured, as expected: ' + (wpJson.hint || wpJson.note || 'it says so') : wpStatus.raw.slice(0, 200)));
wp.stop();

const marked = await news.call('news_mark', { id: item.id, status: 'drafted' });
say('8. item marked: ' + (marked.isError ? 'failed: ' + marked.raw.slice(0, 120) : 'ok'));

news.stop();
fs.rmSync(work, { recursive: true, force: true });

console.log('');
console.log('RESULT: pipeline mechanics ran' + (checkExit === 0 ? ', the checker passed the draft news-studio wrote' : ', the checker did not pass') + '.');
console.log('Not proven here: that a model writes a publishable article from this skill, that Antigravity loads it, and that a WordPress publish works.');
process.exit(checkExit === 0 ? 0 : 1);
