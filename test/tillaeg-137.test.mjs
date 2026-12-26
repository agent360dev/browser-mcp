/**
 * 1.37, addendum to the surface corrections (TILLAEG-137): three statements on the public surfaces that did not match the code.
 *
 *   T1  BROWSER_MCP_KEEP_TABS in 1.37 also takes a NAME (mcp-server/vagt.js beholdFaner / beholdNavn / navnTilNoegle, BEHOLD_NAVN =
 *       /^[A-Za-z][A-Za-z0-9._-]{0,63}$/, lower-cased) and then works through npx on Windows too (vagt.js beholdVirker: with a name
 *       the client is not looked for). The surfaces said only `=1` and "on Windows through npx ... the switch is off".
 *         README.md and mcp-server/README.md (the table row), the troubleshooting page (source content/browsermcp-docs-troubleshooting.md,
 *         generated docs/docs/troubleshooting/), the FAQ (content/browsermcp-faq.md, generated docs/faq/: text and FAQPage data), CHANGELOG 1.37.0.
 *   T2  CHANGELOG 1.37.0 says that `install` puts APPDATA into the Claude Desktop entry on Windows (mcp-server/bin/cli.js serverEntry,
 *       needsAppdata, fletMcpFil).
 *   T4  The ChatGPT desktop app's entry: not "when ~/.codex exists" alone. mcp-server/bin/cli.js: `if (registerWithCodex() === null)
 *       registerWithChatGPTDesktop()` (only when `codex` is not on the PATH), which writes config.toml in $CODEX_HOME or ~/.codex, and only
 *       when that folder exists (registerWithChatGPTDesktop).
 *
 * The files are read as text; nothing is started.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const rod = process.env.SITE_ROOT || dirname(dirname(fileURLToPath(import.meta.url)));
const les = (rel) => readFileSync(join(rod, rel), 'utf8');
const enLinje = (t) => t.replace(/\s+/g, ' ');
// The visible text of a page: no scripts or styles, tags removed without a space (so `1` followed by a comma stays "1,"), entities decoded.
const synligt = (t) => t.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<style[\s\S]*?<\/style>/g, ' ')
  .replace(/<\/(p|li|div|h\d|tr|summary)>/g, ' ').replace(/<[^>]+>/g, '')
  .replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&ldquo;/g, '\u201C').replace(/&rdquo;/g, '\u201D')
  .replace(/\s+/g, ' ').trim();
const afsnit137 = (t) => { const a = t.indexOf('## 1.37.0'); const b = t.indexOf('\n## ', a + 1); assert.ok(a >= 0 && b > a, 'the 1.37.0 section is found'); return enLinje(t.slice(a, b)); };
const faqData = (html) => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1])).find((d) => d['@type'] === 'FAQPage');

// ── T1 ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const NAVNEREGEL = 'a letter first, then letters, digits, dot, dash or underscore, up to 64 characters';

test('T1: README.md and mcp-server/README.md: BROWSER_MCP_KEEP_TABS takes a name from 1.37, and a name works through npx on Windows', () => {
  for (const fil of ['README.md', 'mcp-server/README.md']) {
    const raekke = les(fil).split('\n').find((l) => l.startsWith('| `BROWSER_MCP_KEEP_TABS'));
    assert.ok(raekke, `${fil}: the BROWSER_MCP_KEEP_TABS row is found`);
    const r = enLinje(raekke);
    assert.ok(r.startsWith('| `BROWSER_MCP_KEEP_TABS=1` or `BROWSER_MCP_KEEP_TABS=<name>` |'), `${fil}: the row names both forms`);
    assert.ok(r.includes('Accepts `1`, `true`, `yes` or `on` (and `0`, `false`, `no`, `off`, `none` or `disabled`); anything else that is not a name is refused with a line on stderr'), `${fil}: what is accepted`);
    assert.ok(r.includes(`**From 1.37, a name** (${NAVNEREGEL}; capital letters do not matter, so \`LMStudio\` and \`lmstudio\` are one name)`), `${fil}: the name and its rule`);
    assert.ok(r.includes('ties the tabs to the name instead of to the client: every server started with the same name picks the same tabs back up, on every system and also through `npx` on Windows, and a client with another name does not take them.'), `${fil}: what a name does`);
    assert.ok(r.includes('Servers with the same name share the kept tabs on purpose; give each client its own name to keep theirs apart.'), `${fil}: the same name shares`);
    assert.ok(r.includes('On Windows through `npx` the client cannot be found, so `1` is off for that server (it says so on stderr).'), `${fil}: the "off" is for 1 only`);
    assert.ok(!r.includes('so the switch is off for that server'), `${fil}: the old unconditional "the switch is off" is gone`);
  }
});

test('T1: the troubleshooting page (source and generated html) says a name works through npx on Windows', () => {
  const kilde = enLinje(les('content/browsermcp-docs-troubleshooting.md'));
  const side = synligt(les('docs/docs/troubleshooting/index.html'));
  for (const [navn, t] of [['content/browsermcp-docs-troubleshooting.md', kilde.replace(/`/g, '').replace(/\*\*/g, '')], ['docs/docs/troubleshooting/index.html', side]]) {
    assert.ok(t.includes('Status: a switch in 1.35, and from 1.37 it takes a name.'), `${navn}: the status line`);
    assert.ok(t.includes(`from 1.37 you can set BROWSER_MCP_KEEP_TABS to a name of your choice instead of 1, for example lmstudio (${NAVNEREGEL}; capital letters do not matter).`), `${navn}: the name and its rule`);
    assert.ok(t.includes('The tabs are then tied to the name instead of to the client, so the next server started with the same name picks them up, on every system and also through npx on Windows.'), `${navn}: what a name does`);
    assert.ok(t.includes('with 1 on Windows through npx the client cannot be found, so the switch is off for that server and it says so'), `${navn}: the "off" is for 1 only`);
    assert.ok(!t.includes('(on macOS and Linux; on Windows through npx the client cannot be found, so the switch is off for that server and it says so)'), `${navn}: the old unconditional sentence is gone`);
  }
});

test('T1: the FAQ (source, page and FAQPage data) says a name keeps the tabs through npx on Windows', () => {
  const NY = 'On Windows through npx the client cannot be found, so 1 stays off for that server and it says so; from 1.37 a name of your choice (BROWSER_MCP_KEEP_TABS=lmstudio) keeps the tabs under that name, on every system and also through npx on Windows.';
  const GAMMEL = 'so the switch stays off for that server and it says so.';
  const kilde = enLinje(les('content/browsermcp-faq.md')).replace(/`/g, '');
  assert.ok(kilde.includes(NY), 'content/browsermcp-faq.md');
  assert.ok(!kilde.includes(GAMMEL), 'content/browsermcp-faq.md: the old sentence is gone');
  const html = les('docs/faq/index.html');
  assert.ok(synligt(html).includes(NY), 'docs/faq/index.html: visible text');
  assert.ok(!synligt(html).includes(GAMMEL), 'docs/faq/index.html: the old sentence is gone from the text');
  const svar = faqData(html).mainEntity.map((q) => q.acceptedAnswer.text).filter((x) => /KEEP_TABS/.test(x));
  assert.ok(svar.length >= 1, 'docs/faq/index.html: an answer in the FAQPage data mentions KEEP_TABS');
  for (const s of svar) { assert.ok(s.includes(NY), 'docs/faq/index.html: FAQPage data'); assert.ok(!s.includes(GAMMEL), 'docs/faq/index.html: FAQPage data, old sentence'); }
});

test('T1: CHANGELOG 1.37.0 has a line about the name and npx on Windows', () => {
  const a = afsnit137(les('CHANGELOG.md'));
  assert.ok(a.includes('**`BROWSER_MCP_KEEP_TABS=<name>` keeps a session\'s tabs under a name, and works through `npx` on Windows (#95).**'), 'the line is there');
  assert.ok(a.includes(`Besides \`1\`, the setting takes a name (${NAVNEREGEL}; capital letters do not matter): the tabs are tied to the name instead of to the client's process id, so the next server started with the same name picks them up, on every system.`), 'what a name does');
  assert.ok(a.includes('With `1` on Windows through `npx` the client cannot be found and the switch stays off, and the line on stderr tells you to use a name.'), 'the Windows case');
});

// ── T2 ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
test('T2: CHANGELOG 1.37.0 says that install puts APPDATA into the Claude Desktop entry on Windows', () => {
  const a = afsnit137(les('CHANGELOG.md'));
  assert.ok(a.includes('**On Windows, `install` puts `APPDATA` into the Claude Desktop entry (#124).**'), 'the line is there');
  assert.ok(a.includes('Claude Desktop on Windows can fail to start a server with an `ENOENT` error and `${APPDATA}` in a path'), 'why');
  assert.ok(a.includes('on Windows only and only when `APPDATA` is set'), 'when it is written');
  assert.ok(a.includes('an entry that is already there with the same command and arguments and no `APPDATA` gets just that one key (its other keys stay)'), 'an earlier entry of ours');
  assert.ok(a.includes('an entry with an `APPDATA` of its own, or with another command, is not changed'), 'what is never changed');
  assert.ok(!a.includes('an entry that is already there is left alone,'), 'the earlier paragraph no longer says an existing entry is always left alone');
});

// ── T4 ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const CHATGPT_SAETNING = '`install` registers the server with Claude Code, Codex, VS Code and Cursor if it finds them, and from 1.37 also with Claude Desktop and the ChatGPT desktop app. The app reads Codex\'s `config.toml`: when `codex` is not on the PATH, `install` writes the entry into that file itself, in `$CODEX_HOME` (or `~/.codex` when it is not set), only if that folder exists; with `codex` on the PATH, `codex mcp add` writes the same file.';

function tekstfiler(mappe, ud = []) {
  for (const n of readdirSync(join(rod, mappe))) {
    const rel = join(mappe, n);
    const st = statSync(join(rod, rel));
    if (st.isDirectory()) { if (!['node_modules', '.git', 'test', 'extension', 'assets', 'screenshots'].includes(n)) tekstfiler(rel, ud); }
    else if (/\.(md|html|txt)$/.test(n)) ud.push(rel.split(sep).join('/'));
  }
  return ud;
}

test('T4: the ChatGPT desktop app is not said to be registered "when ~/.codex exists" alone: it follows `codex` on the PATH and $CODEX_HOME', () => {
  for (const fil of ['README.md', 'mcp-server/README.md']) {
    assert.ok(enLinje(les(fil)).includes(CHATGPT_SAETNING), `${fil}: the install sentence, word for word`);
  }
  // No surface keeps the short, wrong form. (extension/popup.html is the extension's own text and is not part of this sweep.)
  const filer = [...tekstfiler('content'), ...tekstfiler('docs'), 'README.md', 'mcp-server/README.md', 'llms-install.md', 'CHANGELOG.md'];
  const gamle = filer.filter((f) => /when ~\/\.codex exists/.test(les(f).replace(/<[^>]+>/g, '').replace(/`/g, '')));
  assert.deepEqual(gamle, [], `the old wording is still on: ${gamle.join(', ')}`);
  const kort = filer.filter((f) => /ChatGPT desktop app \(without codex on the PATH, only when the folder \$CODEX_HOME or ~\/\.codex exists\)/.test(les(f).replace(/<[^>]+>/g, '').replace(/`/g, '')));
  for (const f of ['content/browsermcp-docs-troubleshooting.md', 'content/browsermcp-docs-install-vscode.md', 'content/browsermcp-docs-install-claude-code.md', 'content/browsermcp-docs-install-cursor.md', 'content/browsermcp-docs-install-zcode.md', 'content/the-long-version.md', 'docs/the-long-version.md', 'docs/docs/troubleshooting/index.html', 'docs/docs/install-vscode/index.html', 'docs/docs/install-claude-code/index.html', 'docs/docs/install-cursor/index.html', 'docs/docs/install-zcode/index.html']) {
    assert.ok(kort.includes(f), `${f}: the short form names $CODEX_HOME and the PATH`);
  }
  assert.ok(enLinje(les('docs/llms.txt')).includes('which writes the same entry when `$CODEX_HOME` (or `~/.codex`) exists'), 'docs/llms.txt');
});
