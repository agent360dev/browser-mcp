import './docs-install-1015-common.mjs';
/**
 * 1.36: three small corrections (Q3, plan part 5.3).
 *
 * 1. The popup's setup command for VS Code, Cursor and Claude Desktop is `npx @agent360/browser-mcp@latest install`. Whoever sees the popup
 *    already has the extension, so the command must carry `--skip-extension` (the flag exists in bin/cli.js and skips the extension copy).
 * 2. One sentence about pinning the icon: in the pairing card of the popup (both copies) and in the pairing-needed note the server gives
 *    the agent (mcp-server/index.js). The plan's own check looks for /pin (it|the (icon|extension))/i in all three.
 * 3. The keyword `captcha-solver` is out of mcp-server/package.json: the code detects and asks a human, it does not solve CAPTCHAs.
 *
 * mcp-server/extension/ is a copy of extension/: the popup files must stay byte-identical.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './hjaelp/aegte-server.mjs';
import { FalskUdvidelse } from './hjaelp/falsk-udvidelse.mjs';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const laes = (p) => readFileSync(join(rod, p), 'utf8');
const KOPIER = ['extension', 'mcp-server/extension'];
const FASTGOER = /pin (it|the (icon|extension))/i;   // the plan's own regex (IMPL row 5.3)

test('the popup tells whoever has the extension to run install with --skip-extension (both copies)', () => {
  for (const mappe of KOPIER) {
    const html = laes(`${mappe}/popup.html`);
    assert.match(html, /<code>npx @agent360\/browser-mcp@latest install --skip-extension<\/code>/, `${mappe}/popup.html: the install command has no --skip-extension`);
    // No install command without the flag is left anywhere in the popup.
    assert.doesNotMatch(html, /browser-mcp(?:@[^\s<]+)? install(?! --skip-extension)/, `${mappe}/popup.html: a bare install command is left`);
  }
});

test('the flag the popup names exists in the CLI and skips the extension copy', () => {
  const cli = laes('mcp-server/bin/cli.js');
  assert.match(cli, /const skipExtension = process\.argv\.includes\('--skip-extension'\)/, 'bin/cli.js does not read --skip-extension');
  assert.match(cli, /install\(\{ skipExtension \}\)/, 'bin/cli.js does not hand the flag to install()');
  assert.match(cli, /if \(skipExtension\) \{\s*console\.log\('⏭  Skipping extension files \(--skip-extension\)'\);/, 'the flag no longer skips the extension files');
});

test('the popup\'s pairing card says to pin the icon, in both copies', () => {
  for (const mappe of KOPIER) {
    const html = laes(`${mappe}/popup.html`);
    const kort = /<div id="pairForm" hidden>([\s\S]*?)<p id="pairNote"/.exec(html);
    assert.ok(kort, `${mappe}/popup.html: the pairing form is gone`);
    assert.match(kort[1], FASTGOER, `${mappe}/popup.html: the pairing card does not tell the user to pin the icon`);
  }
});

test('what the popup says the pinned icon shows is what the extension draws: a count in green', () => {
  const bg = laes('extension/background.js');
  assert.match(bg, /setBadgeText\(\{ text: count > 0 \? String\(count\) : '' \}\);[\s\S]{0,400}setBadgeBackgroundColor\(\{ color: '#22c55e' \}\)/,
    'the badge is no longer a green count while connected');
  assert.match(laes('extension/popup.html'), /its badge shows a green number/);
});

test('the pairing-needed note the server gives the agent says to pin the icon, and still carries the code', async () => {
  const s = await startServer();
  try {
    const { port, foerste } = await s.bind();
    const u = await new FalskUdvidelse({ port }).forbind();
    u.hilsen();
    await u.ventPaa('pair_offer');
    const krav = await foerste;
    assert.equal(krav.json?.error, 'pairing-needed', krav.tekst);
    assert.match(krav.json.note, FASTGOER, `the note does not say to pin the icon: ${krav.json.note}`);
    assert.match(krav.json.note, new RegExp(`paste this code: ${krav.json.code}`), 'the code left the note');
    assert.match(krav.json.note, /call again\.$/, 'the note no longer ends with the instruction to call again');
    u.luk();
  } finally { await s.stop(); }
});

test('captcha-solver is out of the package keywords (the code detects and asks a human, it does not solve CAPTCHAs)', () => {
  const pkg = JSON.parse(laes('mcp-server/package.json'));
  assert.ok(Array.isArray(pkg.keywords) && pkg.keywords.length > 0, 'package.json has no keywords');
  assert.ok(!pkg.keywords.some((k) => /captcha-solver/i.test(k)), `captcha-solver is still a keyword: ${pkg.keywords.join(', ')}`);
  assert.doesNotMatch(readFileSync(join(rod, 'mcp-server/package.json'), 'utf8'), /captcha-solver/i, 'captcha-solver stands elsewhere in package.json');
});

test('the two copies of the popup are byte-identical', () => {
  for (const f of ['popup.html', 'popup.js']) {
    assert.equal(laes(`mcp-server/extension/${f}`), laes(`extension/${f}`), `${f}: mcp-server/extension is not a copy of extension`);
  }
});
