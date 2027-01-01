#!/usr/bin/env node
// Checks the mechanical rules of a News Studio draft: the ones a machine can
// prove. Voice, angle and truth are not in here, and the checker says so.
//
//   node skills/article-pipeline/test/check-article.mjs draft.txt
//   node skills/article-pipeline/test/check-article.mjs draft.txt --allow-social-link
//
// Exit 0 all checks pass, 1 a rule is broken, 2 the file or the arguments are wrong.

import fs from 'node:fs';

const RULE = /^-{20,}$/;
const SOCIAL = /(^|\.)(x\.com|twitter\.com|reddit\.com)\//i;

function usage() {
  return [
    'check-article: check a News Studio draft against the mechanical writing rules.',
    '',
    '  node check-article.mjs <draft.txt> [--allow-social-link] [--json]',
    '',
    '--allow-social-link  permit a link to the exact X or Reddit post a story came from,',
    '                     which is the one link the rules allow.',
    '--json               machine readable output.',
    '',
    'Exit codes: 0 pass, 1 a rule is broken, 2 the file or the arguments are wrong.'
  ].join('\n');
}

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  process.stdout.write(usage() + '\n');
  process.exit(0);
}
const allowSocial = args.includes('--allow-social-link');
const asJson = args.includes('--json');
const file = args.find((arg) => !arg.startsWith('-'));

if (!file) {
  process.stderr.write('Give it a draft file: node check-article.mjs draft.txt\n\n' + usage() + '\n');
  process.exit(2);
}

let text = '';
try {
  text = fs.readFileSync(file, 'utf8');
} catch (err) {
  process.stderr.write('Could not read ' + file + ': ' + String((err && err.message) || err) + '\n');
  process.exit(2);
}

const failures = [];
const notes = [];
const fail = (rule, detail) => failures.push({ rule, detail });

// ---------- split the header from the body ----------
const lines = text.split('\n');
const ruleIndex = lines.findIndex((line) => RULE.test(line.trim()));
let header = [];
let body = text;
if (ruleIndex !== -1) {
  header = lines.slice(0, ruleIndex);
  body = lines.slice(ruleIndex + 1).join('\n');
} else {
  fail('draft format', 'No header found. A News Studio draft starts with "NEWS STUDIO DRAFT" and a "Headline:" line, then a rule of dashes, then the body.');
}

const headlineLine = header.find((line) => /^Headline:\s*/i.test(line));
const headline = headlineLine ? headlineLine.replace(/^Headline:\s*/i, '').trim() : '';
if (!headline) fail('draft format', 'The header has no Headline: line, so the article has no headline to check.');

const bodyLines = body.split('\n');
const bodyText = bodyLines.join('\n').trim();
if (!bodyText) fail('draft format', 'The body is empty.');

// ---------- the headline ----------
if (headline) {
  if (/[.!]$/.test(headline)) fail('headline', 'The headline ends with a full stop: "' + headline + '"');
  if (/,\s*(says|finds|reports|claims|according to|study finds|survey finds)\b/i.test(headline)) {
    fail('headline', 'The headline ends in an attribution tail. State the news plainly and attribute in the first paragraph: "' + headline + '"');
  }
  const words = headline.split(/\s+/).filter(Boolean);
  const capitalised = words.filter((word) => /^[A-Z]/.test(word) && !/^[A-Z]{2,}$/.test(word));
  if (words.length > 4 && capitalised.length === words.length) {
    fail('headline', 'The headline is in Title Case. The house style is sentence case: "' + headline + '"');
  }
  if (/^(how|why|what|when)\b.*\?/i.test(headline)) {
    notes.push('The headline reads as a question or an explainer: make sure it is news, not advice.');
  }
}

// ---------- two sources, recorded in the header ----------
const sourcesLine = header.find((line) => /^Sources:\s*/i.test(line));
const secondLine = header.find((line) => /^Second source(?: added)?:\s*/i.test(line));
const sourceList = sourcesLine
  ? sourcesLine.replace(/^Sources:\s*/i, '').split(/[;|,]|\s+/).map((s) => s.trim().toLowerCase()).filter((s) => s.length > 2)
  : [];
const distinctSources = new Set(sourceList.map((s) => s.replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0]));
if (!sourcesLine) {
  fail('sources', 'The header has no "Sources:" line. Two independent sources are required, and the header must name both.');
} else if (distinctSources.size < 2) {
  fail('sources', 'The header names ' + distinctSources.size + ' source(s): ' + (sourceList.join(', ') || '(none)') + '. Two independent sources are required; a single-source summary is not an article.');
}
const secondText = secondLine ? secondLine.replace(/^Second source(?: added)?:\s*/i, '').trim() : '';
if (!secondLine) {
  fail('sources', 'The header has no "Second source added:" line. Say what the second source added that the first did not have.');
} else if (secondText.split(/\s+/).filter(Boolean).length < 5) {
  fail('sources', 'The "Second source added:" line is empty or a fragment. Say what the second source added, in a sentence.');
}

// ---------- six sections ----------
const h2 = bodyLines.filter((line) => /^##\s+\S/.test(line.trim()));
if (h2.length !== 6) {
  fail('sections', 'The body has ' + h2.length + ' H2 section(s). The house shape is exactly six.');
}

// ---------- the body ----------
const words = bodyText.split(/\s+/).filter(Boolean).length;
if (words < 400 || words > 600) {
  fail('length', 'The body is ' + words + ' words. The target is around 500, and the accepted range is 400 to 600.');
}

const urlPattern = /\b(?:https?:\/\/|www\.)[^\s)]+/gi;
const bareDomain = /\b[a-z0-9-]+\.(?:com|net|org|io|ai|co|in|dev|app|news|tech)(?:\/[^\s)]*)?/gi;
const urls = [];
bodyText.split('\n').forEach((line, index) => {
  const found = line.match(urlPattern) || [];
  found.forEach((url) => urls.push({ url, line: index + 1 }));
  const bare = line.match(bareDomain) || [];
  bare.forEach((url) => urls.push({ url, line: index + 1 }));
});
const offending = urls.filter((item) => !(allowSocial && SOCIAL.test(item.url)));
if (offending.length) {
  fail('links', offending.length + ' link(s) in the body: ' + offending.map((item) => item.url + ' (line ' + item.line + ')').join(', ') + '. The rules allow no links, except the exact source post of a social story and only with --allow-social-link.');
}

const hashtags = [];
bodyText.split('\n').forEach((line, index) => {
  const found = line.match(/(^|\s)#[A-Za-z][A-Za-z0-9_]+/g) || [];
  found.forEach((tag) => hashtags.push({ tag: tag.trim(), line: index + 1 }));
});
if (hashtags.length) {
  fail('hashtags', hashtags.length + ' hashtag(s) in the body: ' + hashtags.map((item) => item.tag + ' (line ' + item.line + ')').join(', ') + '. Hashtags do not go in body text.');
}

if (headline) {
  const firstContent = bodyLines.map((line) => line.trim()).find(Boolean) || '';
  if (firstContent.toLowerCase() === headline.toLowerCase()) {
    fail('title in body', 'The first line of the body is the headline. The title lives in the title field only.');
  }
  const repeated = bodyLines.findIndex((line) => line.trim().toLowerCase() === headline.toLowerCase());
  if (repeated !== -1 && repeated !== bodyLines.findIndex((line) => line.trim() !== '')) {
    fail('title in body', 'The headline appears again as a line of its own at body line ' + (repeated + 1) + '.');
  }
}

const bottomIndex = bodyLines.findIndex((line) => /^the bottom line\s*:?\s*$/i.test(line.trim()));
if (bottomIndex === -1) {
  fail('bottom line', 'No closing section titled "The bottom line".');
} else {
  const after = bodyLines.slice(bottomIndex + 1).join(' ').trim();
  if (after.split(/\s+/).filter(Boolean).length < 15) {
    fail('bottom line', 'The "The bottom line" section is empty or a fragment. It should close the article in two or three sentences.');
  }
  const laterSection = bodyLines.slice(bottomIndex + 1).find((line) => /^[A-Z][^.!?]{2,60}$/.test(line.trim()) && !/[.!?]$/.test(line.trim()));
  if (laterSection) notes.push('There is a heading after "The bottom line" ("' + laterSection.trim() + '"). It is meant to be the last section.');
}

const istTime = /\b\d{1,2}[:.]\d{2}\s*(?:[ap]\.?m\.?)?\s*(?:IST|GMT\+5:30|India Standard Time)\s*\([^)]+\)/i;
const altIst = /\b\d{1,2}\s*(?:[ap]\.?m\.?)?\s*IST\s*\([^)]+\)/i;
if (!istTime.test(bodyText) && !altIst.test(bodyText)) {
  fail('event time', 'No event time in the body in the house format: IST first with the local time in brackets, for example "2:15 AM IST (3:45 PM ET)".');
}

// ---------- report ----------
const report = {
  file,
  headline,
  words,
  checks: {
    headline: !failures.some((item) => item.rule === 'headline'),
    length: !failures.some((item) => item.rule === 'length'),
    links: !failures.some((item) => item.rule === 'links'),
    hashtags: !failures.some((item) => item.rule === 'hashtags'),
    title_in_body: !failures.some((item) => item.rule === 'title in body'),
    bottom_line: !failures.some((item) => item.rule === 'bottom line'),
    event_time: !failures.some((item) => item.rule === 'event time'),
    draft_format: !failures.some((item) => item.rule === 'draft format'),
    sources: !failures.some((item) => item.rule === 'sources'),
    sections: !failures.some((item) => item.rule === 'sections')
  },
  failures,
  notes
};

if (asJson) {
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
} else {
  process.stdout.write('check-article: ' + file + '\n');
  process.stdout.write('  headline: ' + (headline || '(none)') + '\n');
  process.stdout.write('  words: ' + words + '\n');
  failures.forEach((item) => process.stdout.write('  FAIL ' + item.rule + ': ' + item.detail + '\n'));
  notes.forEach((note) => process.stdout.write('  note: ' + note + '\n'));
  if (!failures.length) process.stdout.write('  every mechanical rule passes. Voice, angle and truth are not checked here.\n');
}

process.exit(failures.length ? 1 : 0);
