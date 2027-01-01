#!/usr/bin/env node
// Before drafting: is this story already on the site?
//
//   ARTICLE_SITE=https://example.com node skills/article-pipeline/scripts/site-check.mjs "subject words"
//   node skills/article-pipeline/scripts/site-check.mjs --site https://example.com --file draft.txt
//
// It reads only what the public site gives an anonymous visitor: the post feed
// and the site's own search page. No credentials, nothing written.
//
// Exit codes:
//   0  clear, nothing on the site covers this
//   1  a match: do not draft it, or find an angle the site has not covered
//   2  the check could not be made (no site given, site down, no usable titles).
//      Never draft on a 2: an unchecked subject is not a clear one.

import fs from 'node:fs';

const STOP = new Set(('the a an and or but of for to in on at by with from as is are was were be been being this that these those it its into over after before about against between during under above new says said say will would can could may might not no more most than then them they their his her he she you your we our us also just now today report reports reported according update updates live latest news breaking').split(' '));

const args = process.argv.slice(2);
if (args.includes('-h') || args.includes('--help')) {
  process.stdout.write('site-check: is this story already on the site?\n\n  node site-check.mjs "subject words" --site https://example.com\n  node site-check.mjs --file draft.txt --site https://example.com\n\nExit 0 clear, 1 already covered, 2 could not check.\n');
  process.exit(0);
}

function flag(name) {
  const i = args.indexOf(name);
  return i === -1 ? '' : (args[i + 1] || '');
}

let site = flag('--site') || process.env.ARTICLE_SITE || '';
site = site.trim().replace(/\/+$/, '');
if (!/^https?:\/\//i.test(site)) {
  process.stderr.write('Give the site to check: --site https://example.com, or set ARTICLE_SITE. Nothing was sent anywhere.\n');
  process.exit(2);
}

const filePath = flag('--file');
let query = args.filter((a, i) => !a.startsWith('-') && args[i - 1] !== '--site' && args[i - 1] !== '--file').join(' ');
if (filePath) {
  try {
    const text = fs.readFileSync(filePath, 'utf8');
    query = (text.match(/^Headline:\s*(.+)$/m) || [])[1] || query;
  } catch (err) {
    process.stderr.write('Could not read ' + filePath + ': ' + String((err && err.message) || err) + '\n');
    process.exit(2);
  }
}

const wordsOf = (text) => String(text || '').toLowerCase()
  .replace(/&#x27;|&#39;|’/g, "'").replace(/&amp;/g, '&')
  .replace(/[^a-z0-9'\s-]/g, ' ').split(/\s+/)
  .filter((w) => w.length > 2 && !STOP.has(w));

const decode = (text) => String(text || '')
  .replace(/<!\[CDATA\[(.*?)\]\]>/gs, '$1').replace(/&#x27;|&#39;|’/g, "'")
  .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

const queryWords = [...new Set(wordsOf(query))];
if (queryWords.length < 2) {
  process.stderr.write('Give it a few words of the subject, for example: "OpenAI cuts API prices".\n');
  process.exit(2);
}

async function get(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'user-agent': 'article-pipeline site-check (public pages only)' },
    });
    return { status: response.status, text: await response.text() };
  } catch (err) {
    return { status: 0, text: '', error: String((err && err.message) || err) };
  } finally {
    clearTimeout(timer);
  }
}

const feed = await get(site + '/feed/');
const search = await get(site + '/?s=' + encodeURIComponent(queryWords.join(' ')));

const candidates = [];
for (const block of (feed.text || '').match(/<item>[\s\S]*?<\/item>/g) || []) {
  const title = decode((block.match(/<title>([\s\S]*?)<\/title>/) || [])[1]);
  const link = decode((block.match(/<link>([\s\S]*?)<\/link>/) || [])[1]);
  const date = decode((block.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1]);
  if (title) candidates.push({ title, link, date, from: 'feed' });
}
for (const block of (search.text || '').match(/<h3[^>]*>[\s\S]*?<\/h3>/g) || []) {
  const title = decode(block.replace(/<[^>]+>/g, ' '));
  if (title && title.split(/\s+/).length > 3) candidates.push({ title, link: '', date: '', from: 'search' });
}

if (!candidates.length) {
  process.stderr.write('Could not check the site: the feed and the search page both came back without usable titles (feed HTTP ' + feed.status + ', search HTTP ' + search.status + '). Do not draft an unchecked subject.\n');
  process.exit(2);
}

const seen = new Set();
const matches = [];
for (const item of candidates) {
  const titleWords = new Set(wordsOf(item.title));
  const shared = [...new Set(queryWords.filter((w) => titleWords.has(w)))];
  const jaccard = shared.length / Math.max(1, new Set([...queryWords, ...titleWords]).size);
  if ((shared.length >= 3 || jaccard >= 0.45) && !seen.has(item.title)) {
    seen.add(item.title);
    matches.push({ ...item, shared, jaccard });
  }
}
matches.sort((a, b) => b.shared.length - a.shared.length);

if (matches.length) {
  process.stdout.write('ALREADY COVERED: ' + matches.length + ' post(s) on the site share this subject.\n');
  for (const m of matches.slice(0, 5)) {
    process.stdout.write('  - "' + m.title + '"\n');
    if (m.link) process.stdout.write('    ' + m.link + (m.date ? '  (' + m.date + ')' : '') + '\n');
    process.stdout.write('    shared: ' + m.shared.join(', ') + '  [' + m.from + ']\n');
  }
  process.stdout.write('\nDo not draft it again. Either find an angle the site has not covered, or pick a different story.\n');
  process.exit(1);
}

process.stdout.write('CLEAR: ' + candidates.length + ' recent titles checked, none cover "' + queryWords.join(' ') + '".\n');
process.exit(0);
