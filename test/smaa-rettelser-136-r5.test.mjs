/**
 * 1.36: four small corrections (R5, plan part 7.6).
 *
 * 1. Dockerfile: the comments are English, the tool count "41" stays bound to the day it was measured, and only comments change
 *    (every command is the one it was).
 * 2. Popup: "See what's new" points to the GitHub releases page. Both copies of the popup (extension/, mcp-server/extension/) stay byte-identical.
 * 3. Welcome page: the command is `npx @agent360/browser-mcp install --skip-extension` with "Needs Node.js 20 or newer" right under it.
 *    The command exists in bin/cli.js, the Node claim matches `engines`, the server step is still first, and the Copy button copies the new command.
 * 4. Server warning for an extension that is older than the server: it carries the sentence about Chrome activating a store update on
 *    restart, and no longer says that Chrome updates a store install by itself.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const laes = (p) => readFileSync(join(rod, p), 'utf8');
const KOPIER = ['extension', 'mcp-server/extension'];

// ---- 1. Dockerfile --------------------------------------------------------------------------------------------------------------------

const DANSK = /[æøåÆØÅ]|(^|[^a-z])(ikke|skal|eller|hvis|naar|ogsaa|maalt|koerer|efter|hvor|bliver|findes|vaerktoej[a-z]*|derfor|uden|afhaengigheder)([^a-z]|$)/i;

test('Dockerfile: every comment is English', () => {
  const kommentarer = laes('Dockerfile').split('\n').filter((l) => l.trim().startsWith('#'));
  assert.ok(kommentarer.length >= 10, 'the Dockerfile lost its comments');
  const danske = kommentarer.filter((l) => DANSK.test(l));
  assert.deepEqual(danske, [], 'Danish comment lines are left');
});

test('Dockerfile: "41" stays, bound to the day it was measured, and nothing else carries the number', () => {
  const kommentar = laes('Dockerfile').split('\n').filter((l) => l.trim().startsWith('#')).map((l) => l.replace(/^\s*#\s?/, '')).join(' ').replace(/\s+/g, ' ');
  assert.match(kommentar, /Measured 2026-07-28: .{1,120}returned all 41 tools\./);
  assert.equal((kommentar.match(/\b41\b/g) || []).length, 1, 'the number 41 stands in more than the dated measurement');
  assert.doesNotMatch(kommentar, /\b(?!41\b)\d{2,3} tools\b/, 'another tool count stands in the Dockerfile');
});

test('Dockerfile: only comments changed, every command is the one it was', () => {
  const kommandoer = laes('Dockerfile').split('\n').filter((l) => l.trim() && !l.trim().startsWith('#'));
  assert.deepEqual(kommandoer, [
    'FROM node:20-alpine',
    'WORKDIR /app',
    'COPY mcp-server/package.json mcp-server/package-lock.json ./',
    'RUN npm ci --omit=dev',
    'COPY mcp-server/ ./',
    'CMD ["node", "index.js"]',
  ]);
});

// ---- 2. Popup: "See what's new" -> releases -------------------------------------------------------------------------------------------

test('popup: "See what\'s new" points to the GitHub releases page, in both copies, and the copies are byte-identical', () => {
  for (const mappe of KOPIER) {
    const html = laes(`${mappe}/popup.html`);
    assert.match(html, /<a href="https:\/\/github\.com\/agent360dev\/browser-mcp\/releases"[^>]*>See what's new<\/a>/, `${mappe}/popup.html: "See what's new" does not point to the releases page`);
    assert.doesNotMatch(html, /browsermcp\.dev\/welcome/, `${mappe}/popup.html still links the welcome page`);
    // Same organisation and repository as every other GitHub link in the popup.
    for (const m of html.matchAll(/https:\/\/github\.com\/[^"'\s<>]+/g)) {
      assert.ok(m[0].startsWith('https://github.com/agent360dev/browser-mcp'), `${mappe}/popup.html: a GitHub link to another repository: ${m[0]}`);
    }
    // Outside links open in a new tab with noopener, as the popup's other links do.
    assert.match(html.match(/<a href="https:\/\/github\.com\/agent360dev\/browser-mcp\/releases"[^>]*>/)[0], /target="_blank" rel="noopener"/);
  }
  for (const fil of ['popup.html', 'popup.js']) {
    assert.ok(readFileSync(join(rod, 'extension', fil)).equals(readFileSync(join(rod, 'mcp-server/extension', fil))), `mcp-server/extension/${fil} is not a byte-identical copy`);
  }
});

// ---- 3. Welcome page ------------------------------------------------------------------------------------------------------------------

const KOMMANDO = 'npx @agent360/browser-mcp install --skip-extension';
const velkomst = () => laes('docs/welcome/index.html');
const hovedet = () => velkomst().match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)[1];

test('welcome: the command is the install command with --skip-extension, and "Needs Node.js 20 or newer" stands right under it', () => {
  const main = hovedet();
  assert.match(main, new RegExp(`<div class="code"><pre[^>]*>${KOMMANDO}</pre><button[^>]*class="copy"[^>]*>Copy</button></div>\\s*<p>Needs Node\\.js 20 or newer</p>`),
    'the command block, with the Node line directly under it, is not on the page');
  assert.doesNotMatch(main, /claude mcp add/, 'the old command is still on the welcome page');
});

test('welcome: the server step still comes first, before the pairing note and the star', () => {
  const main = hovedet();
  const sted = (s) => main.indexOf(s);
  assert.ok(sted('One more step') > -1 && sted('One more step') < sted(KOMMANDO), 'the heading does not come before the command');
  assert.ok(sted(KOMMANDO) < sted('Needs Node.js 20 or newer') && sted('Needs Node.js 20 or newer') < sted('Pin the Browser MCP extension icon'), 'the order of command, Node line and pairing note is broken');
  assert.doesNotMatch(main.slice(0, sted(KOMMANDO)), /\bstar\b/i, 'the star stands before the server step');
});

test('welcome: the command exists in bin/cli.js, and "Node.js 20 or newer" is what package.json engines says', () => {
  const cli = laes('mcp-server/bin/cli.js');
  assert.ok(cli.split('\n').some((l) => l.includes(KOMMANDO) && /register the server only/i.test(l)), 'bin/cli.js does not document the command');
  assert.match(cli, /else if \(command === 'install'\) \{\s*install\(\{ skipExtension \}\);/, 'bin/cli.js does not run install with the flag');
  assert.match(cli, /const skipExtension = process\.argv\.includes\('--skip-extension'\)/);
  const engines = JSON.parse(laes('mcp-server/package.json')).engines;
  assert.equal(engines.node, '>=20', 'the welcome page says Node.js 20 or newer, but engines says something else');
});

test('welcome: the Copy button copies the command on the page (docs.js copies the text of the pre next to it)', async () => {
  const pre = hovedet().match(/<div class="code"><pre[^>]*>([^<]*)<\/pre>/)[1];
  const kopieret = [];
  const knap = { textContent: 'Copy', classList: { add() {}, remove() {} }, parentElement: { querySelector: (v) => (v === 'pre' ? { textContent: pre } : null) } };
  const doc = { querySelectorAll: (v) => (v === '.copy' ? [knap] : []) };
  const nav = { clipboard: { writeText: (t) => { kopieret.push(t); return Promise.resolve(); } } };
  vm.runInNewContext(laes('docs/assets/docs.js'), { document: doc, navigator: nav, window: {}, setTimeout: () => 0 });
  knap.onclick();
  await new Promise((ok) => setTimeout(ok, 5));
  assert.deepEqual(kopieret, [KOMMANDO]);
});

// ---- 4. The warning for an extension that is older than the server --------------------------------------------------------------------

const NY_SAETNING = 'Chrome activates a store update when it restarts; restarting Chrome, or Reload at chrome://extensions, applies one it has already downloaded.';
// 1.36.1 (8.3): the warning is built in gammelUdvidelseAdvarsel() from GAMMEL_UDVIDELSE_ADVARSEL and string pieces; the test joins
// the single-quoted pieces in that order (the tool list is a template string and is left out). The whole text from the real server is
// held in parring-server.test.mjs and gammel-udvidelse-advarsel.test.mjs.
const advarsel = () => {
  const s = laes('mcp-server/index.js');
  const k = s.indexOf('const GAMMEL_UDVIDELSE_ADVARSEL = ');
  const f = s.indexOf('function gammelUdvidelseAdvarsel(');
  if (k < 0 || f < 0) return undefined;
  const kilde = s.slice(k, s.indexOf(';', k) + 1) + s.slice(f, s.indexOf('\n}\n', f));
  return [...kilde.matchAll(/'([^'\n]*)'/g)].map((m) => m[1]).join('');
};

test('warning: it carries the sentence about Chrome activating a store update on restart, word for word, once', () => {
  const a = advarsel();
  assert.ok(a, 'GAMMEL_UDVIDELSE_ADVARSEL or gammelUdvidelseAdvarsel() is missing in mcp-server/index.js');
  assert.equal(a.split(NY_SAETNING).length - 1, 1, 'the sentence is not in the warning exactly once');
  assert.match(a, /^Notice, not an error: your Browser MCP extension is older than this server\. /);
});

test('warning: it no longer says that Chrome updates a store install by itself, and still tells an unpacked copy what to do', () => {
  const a = advarsel();
  // «Chrome fetches a store update by itself» (1.36.1) is true: Chrome downloads it alone; only the activation waits for a restart.
  assert.doesNotMatch(a, /Chrome updates a store install by itself|(activates|applies)[^.]*(by itself|on its own|automatically)/i);
  assert.match(a, /unpacked copy needs the new files and a reload at chrome:\/\/extensions\.$/);
});

test('warning: the install guide for AI assistants describes the warning the way the server says it (three copies)', () => {
  for (const fil of ['llms-install.md', 'content/llms-install.md', 'docs/llms-install.md']) {
    const t = laes(fil).replace(/\s+/g, ' ');
    assert.doesNotMatch(t, /Chrome updates a store install by itself/, `${fil} still says Chrome updates a store install by itself`);
    assert.match(t, /Chrome activates a store update when it restarts/, `${fil} does not describe the restart`);
  }
  assert.equal(laes('llms-install.md'), laes('content/llms-install.md'));
  assert.equal(laes('docs/llms-install.md'), laes('content/llms-install.md'));
});

test('changelog: 1.36 says the popup\'s "See what\'s new" opens the releases page, not the welcome page', () => {
  // 1.36 is never released: its changelog section is merged into 1.37.0.
  const sektion = laes('CHANGELOG.md').split(/^## /m).find((s) => s.startsWith('1.37.0'));
  assert.ok(sektion, 'no 1.37.0 section');
  assert.doesNotMatch(sektion, /"See what's new" \(the welcome page\)/);
  assert.match(sektion, /"See what's new" \(the releases page on GitHub\)/);
});
