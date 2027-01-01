// WordPress Drafts, against the real bundle, over stdio, with a real HTTP site.
//
//   node servers/wp-drafts/test/spec.mjs
//
// The site here enforces Basic auth on every request, so a request sent without
// the application password is answered 401 exactly as WordPress answers it. That
// is what lets this suite catch the fault it was written for: wp_status used to
// build its request from the stored config without loading the password from its
// file, so it blamed the user's password on a site where every other tool worked.

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(HERE, '..', 'wp-mcp.mjs');
const PASSWORD = 'abcd efgh ijkl mnop qrst uvwx';

let passed = 0;
let failed = 0;
function check(name, ok, detail) {
  if (ok) { passed += 1; console.log('  PASS ' + name); }
  else { failed += 1; console.log('  FAIL ' + name + (detail ? '  -> ' + String(detail).slice(0, 400) : '')); }
}

const posts = [];
let nextId = 5;

function makeSite() {
  return http.createServer((req, res) => {
    const send = (code, body) => {
      res.writeHead(code, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const expected = 'Basic ' + Buffer.from('admin:' + PASSWORD).toString('base64');
    if ((req.headers.authorization || '') !== expected) {
      return send(401, { code: 'rest_not_logged_in', message: 'You are not currently logged in.', data: { status: 401 } });
    }
    const url = new URL(req.url, 'http://127.0.0.1');
    const route = url.pathname.replace(/^\/wp-json\/wp\/v2/, '');
    if (route === '/users/me') {
      return send(200, { id: 1, username: 'admin', name: 'admin', email: 'admin@example.com',
        capabilities: { edit_posts: true, publish_posts: true, edit_users: true } });
    }
    if (route === '/posts' && req.method === 'GET') {
      const slug = url.searchParams.get('slug') || url.searchParams.get('name');
      const status = url.searchParams.get('status');
      let list = posts.slice();
      if (slug) list = list.filter((p) => p.slug === slug);
      if (status && status !== 'any') list = list.filter((p) => p.status === status);
      return send(200, list);
    }
    if (route === '/posts' && req.method === 'POST') {
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        const body = JSON.parse(raw || '{}');
        if (body.status && body.status !== 'draft') {
          return send(400, { code: 'rest_invalid_param', message: 'Publishing is not this server\'s job.', data: { status: 400 } });
        }
        const post = { id: nextId += 1, date: '2027-01-01T15:00:00', modified: '2027-01-01T15:00:00',
          slug: body.slug || 'draft', status: 'draft', title: { rendered: body.title || '' },
          content: { rendered: body.content || '' }, link: 'http://127.0.0.1/?p=' + nextId };
        posts.push(post);
        send(201, post);
      });
      return;
    }
    if (route === '/tags' && req.method === 'GET') {
      const slug = url.searchParams.get('slug');
      return send(200, slug ? [{ id: 2, name: slug }] : [{ id: 2, name: 'harness' }]);
    }
    if (route === '/tags' && req.method === 'POST') return send(201, { id: 2, name: 'harness' });
    if (/^\/posts\/\d+$/.test(route)) {
      const post = posts.find((p) => p.id === Number(route.split('/').pop()));
      if (!post) return send(404, { code: 'rest_post_invalid_id', message: 'Invalid post ID.' });
      return send(200, post);
    }
    return send(404, { code: 'rest_no_route', message: 'No route was found matching the URL and request method.' });
  });
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-drafts-spec-'));
fs.mkdirSync(path.join(TMP, 'state'), { recursive: true });
const passwordFile = path.join(TMP, 'app-password.txt');
fs.writeFileSync(passwordFile, PASSWORD + '\n');
const draftFile = path.join(TMP, 'draft.txt');
fs.writeFileSync(draftFile, [
  'NEWS STUDIO DRAFT', '', 'Headline: A draft written by the test suite', 'Source: spec',
  'Feed: none', 'Item: none', 'Published: Fri, 01 Jan 2027 15:00:00 +0000',
  'Drafted: 2027-01-01T15:00:00.000Z', 'Tags: harness', 'Image: none chosen yet', 'Words: 9', 'Notes: none',
  '------------------------------------------------------------', '',
  'The first paragraph of the draft.', '', '## A section', '', '- one point', '- another point', '',
].join('\n'));

function start() {
  const child = spawn(process.execPath, [SERVER, '--state', path.join(TMP, 'state')], { stdio: ['pipe', 'pipe', 'pipe'] });
  const pending = new Map();
  let buffer = '';
  let nextId = 1;
  child.stdout.on('data', (chunk) => {
    buffer += chunk.toString();
    let index = buffer.indexOf('\n');
    while (index >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (line) {
        let message = null;
        try { message = JSON.parse(line); } catch { /* not ours */ }
        if (message && pending.has(message.id)) {
          const resolve = pending.get(message.id);
          pending.delete(message.id);
          resolve(message);
        }
      }
      index = buffer.indexOf('\n');
    }
  });
  const send = (method, params) => new Promise((resolve) => {
    const id = nextId += 1;
    pending.set(id, resolve);
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  const call = async (name, args) => {
    const reply = await send('tools/call', { name, arguments: args });
    const text = reply && reply.result && reply.result.content ? reply.result.content.map((c) => c.text).join('\n') : '';
    let parsed = null;
    try { parsed = JSON.parse(text); } catch { /* not JSON */ }
    return { raw: text, json: parsed };
  };
  return { child, send, call };
}

const site = makeSite();
await new Promise((resolve) => site.listen(0, '127.0.0.1', resolve));
const siteUrl = 'http://127.0.0.1:' + site.address().port;
const server = start();

const init = await server.send('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'spec', version: '1.0.0' } });
check('handshake names wp-drafts', Boolean(init.result && init.result.serverInfo && init.result.serverInfo.name === 'wp-drafts'), JSON.stringify(init).slice(0, 200));

const before = await server.call('wp_status', {});
check('wp_status with nothing stored says so', before.json && before.json.configured === false, before.raw);

const setup = await server.call('wp_setup', { site_url: siteUrl, username: 'admin', app_password_file: passwordFile });
check('wp_setup stores the site and the password file path', setup.json && setup.json.configured === true && String(setup.json.password_source).startsWith('file:'), setup.raw);
check('wp_setup never stores the password itself', !/abcd efgh/.test(setup.raw), 'the password appeared in the setup result');

const status = await server.call('wp_status', {});
check('wp_status reaches the site when the password is in a file', status.json && status.json.reachable === true, status.raw);
check('wp_status reports the user it authenticated as', status.json && status.json.user_id === 1 && status.json.can_create_posts === true, status.raw);

const created = await server.call('wp_create_draft', { draft_path: draftFile });
check('a draft is created', created.json && created.json.created === true, created.raw);
check('the created post is read back as a draft', created.json && created.json.verified === true && created.json.status === 'draft', created.raw);
check('the created post has an edit link', created.json && String(created.json.edit_link || '').includes('post.php?post='), created.raw);

const again = await server.call('wp_create_draft', { draft_path: draftFile });
check('a second create with the same slug is refused', again.json && again.json.created === false && String(again.json.reason || '').includes('already exists'), again.raw);

const list = await server.call('wp_list_drafts', {});
check('the draft is listed once', list.json && list.json.count === 1 && list.json.drafts[0].status === 'draft', list.raw);

fs.writeFileSync(passwordFile, 'wrong password\n');
const rejected = await server.call('wp_status', {});
check('a wrong password is reported as a sentence, not a stack trace', rejected.json && rejected.json.reachable === false && /401/.test(String(rejected.json.error)) && !/at\s+\w+\s+\(/.test(String(rejected.json.error)), rejected.raw);

server.child.kill('SIGKILL');
site.close();
fs.rmSync(TMP, { recursive: true, force: true });

console.log('\nSUMMARY: ' + passed + ' passed, ' + failed + ' failed');
if (failed > 0) process.exit(1);
