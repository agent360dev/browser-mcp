/**
 * 1.37 (137-S8): 1.36 is never released - its work ships inside 1.37.0 (store, npm and site together).
 * So no surface a person reads may say that something "is from 1.36", "was removed in 1.36", "older than 1.36.0", ...
 *
 * The surfaces: docs/ (the built site, llms.txt, llms-install.md), content/*.md (the sources the site is built from), README.md,
 * mcp-server/README.md, llms-install.md, install.sh, both popup.html copies and the descriptions in mcp-server/tools.js.
 * CHANGELOG.md is history and is not scanned (its heading "## 1.36.0" must be gone, which the last test checks).
 *
 * What is NOT a claim and is skipped on purpose: comments (HTML, CSS and block comments in popup.html and tools.js, and the
 * `//` source notes at the top of a content file - none of them is shown to a reader), and SVG path data (`d="..."`), where a
 * number such as `1.36.09` is a coordinate. Code constants (the extension version the server asks for) are not read here.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const laes = (p) => readFileSync(join(rod, p), 'utf8');

// The literal is written in two halves so that this file does not contain what it forbids.
const FRA_136 = 'From 1' + '.36';

// "1.36" as a version: not part of a longer number (11.36, 0.1.36, 1.36.09) and not 1.360. "1.36.0" counts, "1.36.09" does not.
const VERSION_136 = /(?<![\d.])v?1\.36(?:\.0)?(?![\d.]*\d)/gi;

// Replace comments and SVG path data by blanks of the same shape, so that line numbers stay true.
const blank = (m) => m.replace(/[^\n]/g, ' ');
function ryd(sti, tekst) {
  let t = tekst;
  if (/\.(html|css|js|svg)$/.test(sti)) {
    t = t.replace(/<!--[\s\S]*?-->/g, blank).replace(/\/\*[\s\S]*?\*\//g, blank);
    t = t.replace(/(\sd=")[^"]*(")/g, (m) => blank(m));
  }
  if (/\.md$/.test(sti)) t = t.split('\n').map((l) => (l.startsWith('//') ? ''.padEnd(l.length) : l)).join('\n');
  return t;
}

function fund(sti, tekst) {
  const hits = [];
  ryd(sti, tekst).split('\n').forEach((linje, i) => {
    for (const m of linje.matchAll(VERSION_136)) {
      const fra = Math.max(0, m.index - 40);
      hits.push(`${sti}:${i + 1}: ...${linje.slice(fra, m.index + m[0].length + 30).trim()}...`);
    }
  });
  return hits;
}

const TEKST = /\.(html|md|txt|xml|json|sh|js|css|svg)$/;
function gaa(mappe, ud = []) {
  for (const navn of readdirSync(join(rod, mappe))) {
    const sti = mappe ? `${mappe}/${navn}` : navn;
    if (statSync(join(rod, sti)).isDirectory()) gaa(sti, ud);
    else if (TEKST.test(navn)) ud.push(sti);
  }
  return ud;
}

function flader() {
  const liste = [
    ...gaa('docs'),
    ...readdirSync(join(rod, 'content')).filter((n) => n.endsWith('.md')).map((n) => `content/${n}`),
    'README.md', 'mcp-server/README.md', 'llms-install.md', 'install.sh',
    'extension/popup.html', 'mcp-server/extension/popup.html', 'mcp-server/tools.js',
  ];
  return [...new Set(liste)].filter((p) => existsSync(join(rod, p)));
}

// ---- the pattern itself: it must catch the known cases and leave the numbers alone ---------------------------------------------------

const KENDTE = [
  `No \`codex\` command - only the ChatGPT desktop app? ${FRA_136}, run \`npx @agent360/browser-mcp install\`.`,
  'These instructions use the CLI registration included from Browser MCP 1.36.',
  '**If Chrome itself is closed (1.36, a setting that is off by default).**',
  '- `extension-refused` (1.36): an extension connected to the server and the server closed its connection',
  'Before 1.36 this looked like "Chrome extension not connected after 5 retries".',
  'An extension older than 1.36.0 accepts a confirm without action',
  'and from 1.36 also with the ChatGPT desktop app (when `~/.codex` exists)',
  'the (removed in 1.36) note',
  'FROM 1.36, case does not matter',
];
const IKKE_136 = [
  'From 1.35 the extension has a Stop all agents button.',
  'From 1.37 a confirm() is answered only with an action.',
  'older than 1.37.0',
  'Chrome 136 and 11.36 and 0.1.36 are other numbers',
  'a path that reads "1.36.09 2 .27" is a coordinate',
  'version 1.360 does not exist',
];

test('the pattern catches every known way of writing 1.36 as a release', () => {
  for (const s of KENDTE) assert.ok(fund('x.md', s).length === 1, `missed: ${s}`);
});

test('the pattern leaves other numbers alone', () => {
  for (const s of IKKE_136) assert.deepEqual(fund('x.md', s), [], `false hit: ${s}`);
});

test('comments, `//` source notes in content files and SVG path data are not claims', () => {
  assert.deepEqual(fund('extension/popup.html', '<!-- #106 (1.36): note -->\n<style>/* #106 (1.36): note */</style>\n<path d="M1 2 1.36.09 2 .27"/>'), []);
  assert.deepEqual(fund('content/x.md', '// KILDE: 1.36 (7/12): note\ntext'), []);
  const efter = `a\n// note\n${FRA_136} on`;
  assert.equal(fund('content/x.md', efter).length, 1);
  assert.match(fund('content/x.md', efter)[0], /^content\/x\.md:3: /, 'line numbers must stay true');
});

// ---- the surfaces -----------------------------------------------------------------------------------------------------------------------

test('no surface says 1.36 about a release', () => {
  const lister = flader();
  assert.ok(lister.length > 80, `only ${lister.length} files are scanned - the walk lost the site`);
  for (const p of ['docs/llms.txt', 'docs/llms-install.md', 'content/browsermcp-docs-install-codex.md', 'extension/popup.html', 'mcp-server/tools.js', 'install.sh']) {
    assert.ok(lister.includes(p), `${p} is not scanned`);
  }
  const hits = lister.flatMap((p) => fund(p, laes(p)));
  assert.deepEqual(hits, [], '1.36 is never released: these lines must say 1.37');
});

test('no file outside CHANGELOG.md says "' + FRA_136 + '" (the same check as git grep)', () => {
  let ud = '';
  try {
    ud = execFileSync('git', ['-C', rod, 'grep', '-n', '-F', FRA_136, '--', '.', ':!CHANGELOG.md'], { encoding: 'utf8', maxBuffer: 1 << 26 });
  } catch (e) {
    if (e.status !== 1) throw e; // 1 = no match; anything else is a broken instrument and must not read as green
  }
  const linjer = ud.split('\n').filter(Boolean).map((l) => l.slice(0, 160));
  assert.deepEqual(linjer, [], `"${FRA_136}" is still written`);
});

test('the two popup copies are identical and the ChatGPT desktop app line says 1.37', () => {
  const a = laes('extension/popup.html');
  assert.equal(laes('mcp-server/extension/popup.html'), a);
  assert.match(a, /and from 1\.37 also with the ChatGPT desktop app/);
});

test('CHANGELOG.md has one "## 1.37.0" and no "## 1.36.0"', () => {
  const c = laes('CHANGELOG.md');
  assert.equal((c.match(/^## 1\.37\.0\b/gm) || []).length, 1);
  assert.equal((c.match(/^## 1\.36\.0\b/gm) || []).length, 0, '1.36.0 must stay folded into 1.37.0');
  assert.doesNotMatch(c, /removed in 1\.36\b/);
});

// 1.37.0 was never published: 1.38.0 follows 1.35.1. Its section has no date, and exactly this line says why. Every other version has a date or the
// mark "(not released yet)". The rule is run on the real file and on wrong copies of it, so a missing or changed line is seen to be red.
const LINJE_137 = '1.37.0 was not published on its own. Everything in it ships in 1.38.0.';
function udenDato(c) {
  const l = c.split('\n');
  return l.flatMap((h, i) => {
    if (!/^## v?\d+\.\d+/.test(h) || /^## v?[\d.]+ \((?:\d{4}-\d{2}-\d{2}|not released yet)\)$/.test(h)) return [];
    return h === '## 1.37.0' && l[i + 1] === '' && l[i + 2] === LINJE_137 && l[i + 3] === '' ? [] : [`${i + 1}: ${h}`];
  });
}
test('every version in CHANGELOG.md has a date or a mark; 1.37.0 has exactly the line that says it ships in 1.38.0', () => {
  const c = laes('CHANGELOG.md');
  assert.deepEqual(udenDato(c), []);
  assert.equal(c.split('\n').filter((x) => x === LINJE_137).length, 1, 'the line stands once');
  assert.match(c, /^## 1\.37\.0$/m, '1.37.0 has no date');
  for (const [hvad, forkert] of [['missing', c.replace(LINJE_137 + '\n', '')], ['changed', c.replace(LINJE_137, LINJE_137.replace('1.38.0', '1.39.0'))],
    ['longer', c.replace(LINJE_137, LINJE_137 + ' Soon.')], ['under another version', c.replace(/^## 1\.35\.1 \(.*\)$/m, '## 1.35.1\n\n' + LINJE_137)]]) {
    assert.notEqual(forkert, c, hvad);
    assert.equal(udenDato(forkert).length, 1, `the line is ${hvad}, and the rule did not see it`);
  }
});

test('the CHANGELOG section "## 1.37.0" does not say 1.36 about a release', () => {
  const linjer = laes('CHANGELOG.md').split('\n');
  const fra = linjer.findIndex((l) => /^## 1\.37\.0\b/.test(l));
  assert.ok(fra >= 0, 'the section "## 1.37.0" is missing');
  let til = linjer.findIndex((l, i) => i > fra && l.startsWith('## '));
  if (til < 0) til = linjer.length;
  // Keep every line number true: lines outside the section are blanked, not cut.
  const afsnit = linjer.map((l, i) => (i >= fra && i < til ? l : '')).join('\n');
  assert.deepEqual(fund('CHANGELOG.md', afsnit), [], 'in CHANGELOG.md the section 1.37.0 must say 1.37, never 1.36 (1.36 is never released)');
});
