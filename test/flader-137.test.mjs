/**
 * 1.37, correction of the surfaces after the review of 5a1523fb (RET-FLADER-137): five statements that were untrue or missing.
 *
 *   T2  CHANGELOG.md, section 1.37.0: the follow card is not "a card to follow along by email" (the form is switched off,
 *       scripts/generate-docs.py FOLLOW_FORM_ENABLED = False); it links to the project's follow page.
 *   T3  extension/popup.html (and the copy in mcp-server/extension/): the card does not promise "to hear" anything; the page behind it
 *       has no sign-up, it shows what happens.
 *   T5  docs/llms.txt names browser_download (mcp-server/tools.js, mcp-server/download.js).
 *   T6  the front page does not say that a second session's group is called "Claude 2": the group is named after the program that runs it
 *       (mcp-server/tools.js, browser_set_group_label).
 *   T7  README.md and mcp-server/README.md (the npm page) carry the same sentence about which programs `install` registers the server with.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const rod = process.env.SITE_ROOT || dirname(dirname(fileURLToPath(import.meta.url)));
const les = (rel) => readFileSync(join(rod, rel), 'utf8');
const rent = (t) => t.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ')
  .replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
const enLinje = (t) => t.replace(/\s+/g, ' ');

test('T2: CHANGELOG 1.37.0 does not promise a card to follow along by email', () => {
  const t = les('CHANGELOG.md');
  const start = t.indexOf('## 1.37.0');
  const slut = t.indexOf('\n## ', start + 1);
  assert.ok(start >= 0 && slut > start, 'the 1.37.0 section is found');
  const afsnit = enLinje(t.slice(start, slut));
  assert.doesNotMatch(afsnit, /follow along by e-?mail/i, 'the follow form is switched off, so nothing is followed "by email"');
  assert.match(afsnit, /a card that links to the project's follow page/, 'the card is described as what it is: a link to the follow page');
});

test('T3: the follow card in the popup does not promise "to hear what we build next"', () => {
  for (const fil of ['extension/popup.html', 'mcp-server/extension/popup.html']) {
    const t = les(fil);
    assert.doesNotMatch(enLinje(t), /hear what we build next/i, `${fil}: the page behind the card has no sign-up`);
    assert.match(rent(t), /Want to see what we build next\?/, `${fil}: the card asks whether you want to see it`);
    assert.match(t, /id="folgGo"[^>]*>Follow along</, `${fil}: the button stays`);
  }
});

test('T5: docs/llms.txt names browser_download', () => {
  const t = enLinje(les('docs/llms.txt'));
  assert.match(t, /browser_download/);
  assert.match(t, /From 1\.37, `browser_download` saves a file into the working directory/);
  assert.match(t, /up to 100 MB/);
  assert.match(t, /`path` must stay inside the working directory/);
});

test('T6: the front page does not say the second group is called "Claude 2"', () => {
  const t = enLinje(les('docs/index.html'));
  assert.doesNotMatch(t, /own group, Claude 2, in green/);
  assert.match(t, /Its tabs land in its own group, named after the program that runs it \(Claude 2, for example\), in green\./);
});

test('T7: both READMEs say which programs install registers the server with, in the same words', () => {
  const SAETNING = '`install` registers the server with Claude Code, Codex, VS Code and Cursor if it finds them, and from 1.37 also with Claude Desktop and the ChatGPT desktop app. The app reads Codex\'s `config.toml`: when `codex` is not on the PATH, `install` writes the entry into that file itself, in `$CODEX_HOME` (or `~/.codex` when it is not set), only if that folder exists; with `codex` on the PATH, `codex mcp add` writes the same file.';
  for (const fil of ['README.md', 'mcp-server/README.md']) {
    assert.ok(enLinje(les(fil)).includes(SAETNING), `${fil}: the install sentence, word for word`);
  }
});
