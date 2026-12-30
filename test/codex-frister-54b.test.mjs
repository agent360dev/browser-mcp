/**
 * Part 5.4b: the Codex config shown on browsermcp.dev carries the two timeouts that keep a 2FA question and the first start alive.
 *
 * Codex's own defaults are 60 seconds per tool call (tool_timeout_sec) and 10 seconds for a server to start
 * (startup_timeout_sec). Source, read 14/12-2026: https://developers.openai.com/codex/mcp, which redirects to
 * https://learn.chatgpt.com/docs/extend/mcp?surface=cli, section "Other configuration options":
 *   "`startup_timeout_sec` (optional): Timeout (seconds) for the server to start. Default: `10`."
 *   "`tool_timeout_sec` (optional): Timeout (seconds) for the server to run a tool. Default: `60`."
 * The code of Codex CLI 0.179.0 waits longer for the start: DEFAULT_STARTUP_TIMEOUT is 30 s (codex-rs/codex-mcp/src/rmcp_client.rs,
 * tag rust-v0.179.0), and 22/12-2026 it gave up after 29.99 s. The pages state both numbers.
 * browser_ask_user keeps a call open for its timeout plus 5 seconds (mcp-server/index.js kaldFrist: 120000 + 5000 = 125 s), longer
 * than Codex's 60 s, so a 2FA question was cut off. The first `npx` start fetches the package, which can be longer than 10 s.
 *
 * Each test below was red against the old files and is green after this change. Set BROWSER_MCP_REPO_ROOT to a saved source tree
 * (content/, docs/, llms-install.md) to see it fail on the old files; code facts are always read from the real repo.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = dirname(dirname(fileURLToPath(import.meta.url)));
const rod = resolve(process.env.BROWSER_MCP_REPO_ROOT || repo);
const read = (f) => readFileSync(join(rod, f), 'utf8');
const code = (f) => readFileSync(join(repo, f), 'utf8');
const walk = (d) => readdirSync(join(rod, d), { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name).split('\\').join('/')]);

const TOOL = 'tool_timeout_sec = 180';
const START = 'startup_timeout_sec = 60';
const HEAD = '[mcp_servers.browser-mcp]';

// Every place the Codex entry is shown: the two markdown sources, the generated page and the generated/root copies of llms-install.
const KILDER = [
  'content/browsermcp-docs-install-codex.md',
  'content/llms-install.md',
  'llms-install.md',
  'docs/llms-install.md',
  'docs/docs/install-codex/index.html',
];

const entities = (s) => s.replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** The text of every code block that starts with [mcp_servers.browser-mcp], in a markdown or generated html file. */
function blokke(f) {
  const t = read(f);
  const re = f.endsWith('.html') ? /<pre[^>]*>(\[mcp_servers\.browser-mcp\][\s\S]*?)<\/pre>/g : /```toml\n(\[mcp_servers\.browser-mcp\][\s\S]*?)```/g;
  return [...t.matchAll(re)].map((m) => entities(m[1]).trim());
}

test('the Codex page and llms-install each show the entry with both timeouts, inside the [mcp_servers.browser-mcp] block', () => {
  for (const f of KILDER) {
    const b = blokke(f);
    assert.ok(b.length >= 1, `${f}: no ${HEAD} block`);
    for (const blok of b) {
      const linjer = blok.split('\n').map((l) => l.trim());
      assert.ok(linjer.includes(TOOL), `${f}: the block lacks "${TOOL}"`);
      assert.ok(linjer.includes(START), `${f}: the block lacks "${START}"`);
    }
  }
});

test('every copy of the entry anywhere on the site and in the repo is identical (none left with the old three lines)', () => {
  const alle = [];
  for (const f of [...walk('content'), ...walk('docs'), 'README.md', 'mcp-server/README.md', 'llms-install.md']) {
    if (!/\.(md|html|txt)$/.test(f) || !existsSync(join(rod, f))) continue;
    for (const blok of blokke(f)) alle.push([f, blok]);
  }
  assert.ok(alle.length >= KILDER.length, `only ${alle.length} blocks found: ${alle.map(([f]) => f).join(', ')}`);
  const forste = alle[0][1];
  for (const [f, blok] of alle) assert.equal(blok, forste, `${f} shows a different ${HEAD} entry than ${alle[0][0]}`);
});

test('the timeouts are in the generated page, not only in the markdown (generate-docs.py was run)', () => {
  const side = read('docs/docs/install-codex/index.html');
  assert.match(side, /tool_timeout_sec = 180/);
  assert.match(side, /startup_timeout_sec = 60/);
  assert.equal(read('docs/llms-install.md'), read('content/llms-install.md'), 'docs/llms-install.md is not generated from content/llms-install.md');
  assert.equal(read('llms-install.md'), read('content/llms-install.md'), 'llms-install.md is not generated from content/llms-install.md');
});

test('the reason is stated: Codex defaults, the 125 s that browser_ask_user can wait (read from the code), and a slow first npx start', () => {
  // The code: a browser_ask_user call stays open for its timeout (default 120000 ms) plus 5000 ms.
  const m = code('mcp-server/index.js').match(/method === 'ask_user' \? \(args\?\.timeout \|\| (\d+)\) \+ (\d+)/);
  assert.ok(m, 'mcp-server/index.js kaldFrist no longer has the ask_user line: update this test and the pages');
  const askSek = (Number(m[1]) + Number(m[2])) / 1000;
  assert.equal(askSek, 125);
  assert.match(code('mcp-server/tools.js'), /Max wait time in ms \(default: 120000 = 2 min\)/);
  // 180 must carry that wait, and 60 is 6 times Codex's start default.
  assert.ok(180 > askSek, 'tool_timeout_sec must be longer than the ask_user wait');
  const proser = {
    'content/browsermcp-docs-install-codex.md': read('content/browsermcp-docs-install-codex.md'),
    'content/llms-install.md': read('content/llms-install.md'),
    'docs/docs/install-codex/index.html': entities(read('docs/docs/install-codex/index.html').replace(/<[^>]+>/g, '')),
  };
  for (const [f, t] of Object.entries(proser)) {
    assert.match(t, /60 seconds for a tool call\. For a server to start it waits 10 seconds by its documentation, and Codex CLI 0\.179\.0 waited 30\./, `${f}: Codex's defaults are not stated`);
    assert.match(t, new RegExp(`browser_ask_user\`? can wait up to ${askSek} seconds`), `${f}: the ask_user wait (${askSek} s) is not stated`);
    assert.match(t, /first `?npx`? start can take longer than that/, `${f}: the slow first start is not stated`);
  }
});

test('no page states a first-start time that nothing in the repo measures', () => {
  for (const f of ['content/browsermcp-docs-install-codex.md', 'content/llms-install.md']) {
    const t = read(f);
    assert.doesNotMatch(t, /first[^.\n]*(?:start|run)[^.\n]*\b(?:2\d|3\d) seconds/i, `${f}: states a measured first-start time`);
  }
});

test('the installer sets both timeouts in new entries and the pages describe manual and older entries', () => {
  const cli = code('mcp-server/bin/cli.js');
  assert.match(cli, /const CODEX_TIDER = 'tool_timeout_sec = 180\\nstartup_timeout_sec = 60\\n'/);
  assert.match(cli, /const CODEX_TABEL = CODEX_UDEN_TIDER \+ CODEX_TIDER/);
  for (const f of KILDER) assert.match(read(f), /[Ff]rom 1\.38/);
  assert.match(cli, /koerKlient\('codex', \['mcp', 'add', SERVER_NAVN, '--', SERVER_KOMMANDO, \.\.\.SERVER_ARGS\]/);
});
