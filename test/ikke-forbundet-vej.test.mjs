/**
 * 9.2: when the Chrome Web Store says "installed" but chrome://extensions does not list the extension, the user and the agent get
 * the way that worked (measured 11/12 17.01: Remove from Chrome, then Add to Chrome gave 4 of 4 servers connected 20 s later).
 *
 * The CAUSE of that state is unmeasured, so the sentence names none. It must stand word for word in four places:
 *   1. the "Chrome extension not connected after 5 retries" answer (a REAL server, no extension; and the source block),
 *   2. fix_steps of browser_provide_feedback when the verdict is `disconnected` (the same real server),
 *   3. content/browsermcp-docs-troubleshooting.md, the section for that error,
 *   4. docs/docs/troubleshooting/index.html, generated from it (python3 scripts/generate-docs.py).
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './hjaelp/aegte-server.mjs';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const laes = (sti) => readFileSync(join(rod, sti), 'utf8');

const SAETNING = 'Chrome Web Store says installed, but chrome://extensions does not list it: on the store page choose Remove from Chrome, ' +
  'then Add to Chrome, and wait 20 seconds.';

// The text between a heading and the next heading of the same kind.
function afsnit(tekst, start, slut) {
  const i = tekst.indexOf(start);
  assert.ok(i > -1, `not found: ${start}`);
  const j = tekst.indexOf(slut, i + start.length);
  assert.ok(j > i, `no end after: ${start}`);
  return tekst.slice(i, j);
}

describe('9.2: «Chrome Web Store says installed, but chrome://extensions does not list it»', { concurrency: 2 }, () => {
  test('a real server without an extension: the not-connected answer ends with the sentence as step 4, and provide_feedback (disconnected) carries it in fix_steps', { timeout: 180000 }, async () => {
    const s = await startServer();
    try {
      const { foerste } = await s.bind();
      await foerste;   // the port is new: this call answers "the extension has not connected yet". The next one is the ordinary way.
      const svar = await s.kald('browser_list_tabs');
      assert.equal(svar.isError, true, svar.tekst);
      assert.match(svar.tekst, /Chrome extension not connected after 5 retries/, svar.tekst);
      assert.ok(svar.tekst.includes(`  4. ${SAETNING}\n`), `step 4 is missing or reworded:\n${svar.tekst}`);
      assert.ok(svar.tekst.indexOf('  3. Click the extension icon') < svar.tekst.indexOf(SAETNING), 'the sentence comes after step 3');
      assert.ok(svar.tekst.indexOf(SAETNING) < svar.tekst.indexOf('Still stuck: https://browsermcp.dev/docs/troubleshooting/'), 'the sentence comes before the link');

      const fb = await s.kald('browser_provide_feedback', { what_happened: 'the extension is not under chrome://extensions' });
      assert.equal(fb.json?.verdict, 'disconnected', fb.tekst);
      assert.ok(fb.json.fix_steps.includes(SAETNING), `fix_steps lacks the sentence: ${JSON.stringify(fb.json.fix_steps)}`);
      assert.ok(fb.json.fix_steps.some((x) => /Reconnect/.test(x)), 'the older step (Reconnect) is kept');
      // The cause is unmeasured: neither the answer nor the diagnosis may claim one.
      assert.doesNotMatch(svar.tekst + fb.tekst, /because (Chrome|the store) (removed|uninstalled|disabled)|was (automatically )?uninstalled by Chrome/i);
    } finally { await s.stop(); }
  });

  test('the source of the not-connected answer holds the sentence as step 4, in one piece', () => {
    const kilde = laes('mcp-server/index.js');
    const blok = afsnit(kilde, "'Chrome extension not connected after 5 retries.\\n'", "'Still stuck: https://browsermcp.dev/docs/troubleshooting/'");
    assert.ok(blok.includes(`'  4. ${SAETNING}\\n'`), 'step 4 must stand in one string literal, word for word');
    assert.ok(blok.indexOf("'  3. Click the extension icon") < blok.indexOf('  4. Chrome Web Store'), 'after step 3');
  });

  test('the source of the disconnected diagnosis holds the sentence as its own fix step', () => {
    const kilde = laes('mcp-server/index.js');
    const blok = afsnit(kilde, "findings.push('No Chrome extension is connected to this MCP server right now.');", '  if (serverOutdated) {');
    assert.ok(blok.includes(`fix_steps.push('${SAETNING}');`), 'its own fix_steps entry, word for word');
  });

  test('content/browsermcp-docs-troubleshooting.md: the section for the error holds the sentence', () => {
    const md = laes('content/browsermcp-docs-troubleshooting.md');
    const del = afsnit(md, '## "Chrome extension not connected after 5 retries"', '\n## ');
    assert.ok(del.includes(SAETNING), 'the sentence is missing from the section');
    assert.equal(md.split(SAETNING).length - 1, 1, 'once on the page, not repeated elsewhere');
  });

  test('docs/docs/troubleshooting/index.html (generated): the same section holds the sentence', () => {
    const html = laes('docs/docs/troubleshooting/index.html');
    const del = afsnit(html, '<h2 id="chrome-extension-not-connected-after-5-retries">', '<h2 id="profile-not-connected');
    assert.ok(del.includes(SAETNING), 'the generated page lacks the sentence: run python3 scripts/generate-docs.py');
    assert.equal(html.split(SAETNING).length - 1, 1, 'once on the page');
  });
});
