import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Set this to a saved source tree to demonstrate the failure before the change.
const root = resolve(process.env.BROWSER_MCP_REPO_ROOT || dirname(dirname(fileURLToPath(import.meta.url))));
const read = (file) => readFileSync(join(root, file), 'utf8');
const danish = /[\u00e6\u00f8\u00e5]|\b(?:og|ikke|skal|eller|hvis|naar|ogsaa|maales|koerer|efter|hvor|bliver|findes|vaerktoej[a-z]*|forbered|stjerner|tilfoej|fjern)\b/i;
const assertEnglish = (text, file) => assert.doesNotMatch(text, danish, `${file} contains Danish text`);

test('the public wishlist is English and keeps its contribution and release sections', () => {
  const wishlist = read('WISHLIST.md');
  assertEnglish(wishlist, 'WISHLIST.md');
  assert.match(wishlist, /issues\/new\?template=wish\.yml/);
  assert.match(wishlist, /^## .*Wanted/m);
  assert.match(wishlist, /^## .*Shipped/m);
  assert.match(wishlist, /^- \*\*v\d+\.\d+\.\d+\b/m);
  assert.match(wishlist, /\]\(\.internal\/WISHLIST\.md\)/);
});

test('historical mixed-language reports are archived without a Danish public report', () => {
  assert.match(read('.internal/WISHLIST.md'), /^## .*TODO/m);
  assert.match(read('.internal/browser-mcp-upgrades.md'), /^# Browser-MCP - Upgrades & Reliability Issues/m);
  if (existsSync(join(root, 'browser-mcp-upgrades.md'))) {
    assertEnglish(read('browser-mcp-upgrades.md'), 'browser-mcp-upgrades.md');
  }
});

test('Dockerfile comments are English', () => {
  assertEnglish(read('Dockerfile'), 'Dockerfile');
});

test('Dockerfile dates the historical tool count', () => {
  const dockerfile = read('Dockerfile');
  for (const line of dockerfile.split('\n').filter((line) => /\b41\b/.test(line))) {
    assert.match(line, /\b20\d{2}-\d{2}-\d{2}\b/, 'the historical count needs a date on the same line');
  }
  // 7.6 (14/12, newer than 5.5): "41" is the only tool count in the Dockerfile (test/smaa-rettelser-136-r5.test.mjs).
});

test('the statistics workflow creates English commit subjects and PR titles', () => {
  const workflow = read('.github/workflows/tal.yml');
  const titles = [...workflow.matchAll(/(?:git commit\b[^\n]*?\s-m|--title)\s+"([^"\n]+)"/g)];
  assert.equal(titles.length, 2, 'expected one commit subject and one PR title');
  for (const [, title] of titles) {
    assertEnglish(title, 'tal.yml title');
    assert.match(title, /^stats: stars, npm and Chrome Web Store /);
  }
});

test('the statistics workflow writes an English PR body', () => {
  const workflow = read('.github/workflows/tal.yml');
  const bodies = [...workflow.matchAll(/--body\s+"([^"\n]+)"/g)];
  assert.equal(bodies.length, 1, 'expected one PR body');
  assertEnglish(bodies[0][1], 'tal.yml PR body');
  assert.match(bodies[0][1], /^Automated by tal\.yml /);
});

test('the release preparation commit and its regression expectations are English', () => {
  const subjects = [...read('.internal/runbrowsermcpupdate.sh').matchAll(/git commit -q -m "([^"]+)"/g)].map((m) => m[1]);
  assert.ok(subjects.includes('release: prepare v${NEW_VERSION}'), 'release preparation must create a commit');
  for (const subject of subjects) assertEnglish(subject, 'release commit');
  const regression = read('test/udgivelse-script.test.mjs');
  assert.doesNotMatch(regression, /release: forbered v/);
  assert.match(regression, /'release: prepare v1\.30\.1'/);
});
