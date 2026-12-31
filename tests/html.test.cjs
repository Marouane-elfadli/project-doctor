'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { renderHtml } = require('../skills/project-doctor/scripts/lib/html.cjs');
const { renderText, renderBadge } = require('../skills/project-doctor/scripts/lib/report.cjs');
const { diagnose } = require('../skills/project-doctor/scripts/lib/diagnose.cjs');
const { FAKE, core, project } = require('./helpers.cjs');

const base = () => diagnose(project({ 'a.py': `import cv2\nK = "${FAKE.github}"`, 'b.py': '', 'c.md': '[x](y.md)' }));

// Windows cannot create such names, so the hostile result is built in memory.
function hostile() {
  const result = base();
  const evil = '<img src=x onerror=alert(1)>"\'&.py';
  result.project.name = evil;
  result.project.stack = [evil];
  result.healthy = [evil];
  result.notes = [evil];
  for (const finding of result.findings) {
    finding.fix = evil;
    finding.places = Array.from({ length: 8 }, (_, i) => ({ file: `${i}${evil}`, line: 3, cell: 2, note: `${evil} ${FAKE.aws} C:\\Users\\jane\\x \u001b[31m` }));
    finding.total = 80;
  }
  return result;
}

test('the page is one file: no script, no outside file, a strict policy', () => {
  const html = renderHtml(base());
  assert.match(html, /^<!doctype html>/i);
  assert.match(html, /<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">/);
  assert.match(html, /<meta name="generator" content="Project Doctor/);
  assert.match(html, /<html lang="en">/);
  assert.doesNotMatch(html, /<script|\son\w+\s*=|javascript:|@import|url\(\s*["']?http/i);
  const links = [...html.matchAll(/(?:src|href)="([^"]*)"/g)].map((m) => m[1]).filter((link) => !link.startsWith('#') && !link.startsWith('data:'));
  assert.ok(links.every((link) => link.startsWith('https://github.com/Marouane-elfadli/project-doctor')), links.join(' '));
});

test('the page shows everything a reader needs', () => {
  const result = base();
  const html = renderHtml(result);
  for (const words of ['demo', `${result.score}`, result.verdict, 'Treat first', 'What is healthy', 'How the score works', 'static check', 'Nothing was uploaded', result.date]) assert.ok(html.includes(words), words);
  for (const { title, id } of result.categories) assert.ok(html.includes(title), id);
  for (const { title, why, places } of result.findings) {
    assert.ok(html.includes(title) && html.includes(why.replaceAll('"', '&quot;').replaceAll("'", '&#39;')), title);
    if (places[0]?.line) assert.ok(html.includes(`${places[0].file}:${places[0].line}`));
  }
});

test('hostile names appear as plain text and secrets stay masked', () => {
  const html = renderHtml(hostile());
  assert.doesNotMatch(html, /<img/i);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.ok(!html.includes(core(FAKE.aws)) && !html.includes('jane') && !html.includes('\u001b'));
  const text = renderText(hostile(), { color: false });
  assert.ok(!text.includes(core(FAKE.aws)) && !text.includes('jane') && !text.includes('\u001b'));
});

test('a healthy project gets a page without problems', () => {
  const result = { ...base(), findings: [], score: 100, grade: 'A', verdict: 'Healthy' };
  assert.match(renderHtml(result), /No problem was found/);
  assert.match(renderText(result, { color: false }), /No problem was found/);
});

test('the page answers the question: can I hand it in?', () => {
  const said = (score, ...levels) => {
    const page = renderHtml({ ...base(), score, findings: levels.map((severity) => ({ ...base().findings[0], severity })) });
    return /<p class="answer"><strong class="(\w+)">([^<]*)<\/strong> ?([^<]*)<\/p>/.exec(page).slice(1).join(' | ');
  };
  assert.equal(said(100), 'good | No blocking problem was found by this static check. | ');
  assert.equal(said(97, 'minor'), 'good | No blocking problem was found by this static check. | 1 small thing could still be better.');
  assert.equal(said(94, 'minor', 'minor'), 'good | No blocking problem was found by this static check. | 2 small things could still be better.');
  assert.equal(said(75, 'important', 'minor'), 'important | Almost ready to hand in. | Fix the important problem first.');
  assert.equal(said(74, 'important', 'important'), 'important | Not quite ready to hand in. | Fix the 2 important problems first.');
  assert.equal(said(40, 'critical', 'important'), 'critical | Not ready to hand in. | Treat the critical problem first.');
  assert.equal(said(8, 'critical', 'critical'), 'critical | Not ready to hand in. | Treat the 2 critical problems first.');
});

test('more places than shown are counted', () => {
  assert.match(renderHtml(hostile()), /72 more/);
  assert.match(renderText(hostile(), { color: false }), /and 77 more/);
});

test('hidden results and notes are always shown', () => {
  const result = { ...base(), hidden: 4, notes: ['Only a part was checked.'] };
  for (const text of [renderHtml(result), renderText(result, { color: false })]) {
    assert.match(text, /4 results hidden/);
    assert.match(text, /Only a part was checked\./);
  }
});

test('colour is used only when asked', () => {
  assert.ok(renderText(base(), { color: true }).includes('\u001b['));
});

test('the badge is safe and changes colour with the grade', () => {
  assert.notEqual(renderBadge({ score: 95, grade: 'A' }), renderBadge({ score: 95, grade: 'E' }));
  assert.match(renderBadge({ score: 86, grade: 'B' }), /86\/100/);
});

test('the text stays near 60 lines even when everything is wrong', () => {
  const result = hostile();
  result.findings = Array.from({ length: 30 }, () => result.findings[0]);
  const lines = renderText(result, { color: false }).split('\n').length;
  assert.ok(lines <= 65, `${lines} lines`);
});
