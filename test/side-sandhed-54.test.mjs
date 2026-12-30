/**
 * Site truth (part 5.4): browsermcp.dev says only what the code holds, and can be read on a phone.
 *
 * Each test below was red against the site before this change and is green after it. Set BROWSER_MCP_REPO_ROOT to a saved
 * source tree (content/, docs/, README.md, mcp-server/README.md, llms-install.md) to see it fail on the old files; code
 * facts (cli.js flags and server config) are always read from the real repo.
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
const text = (f) => /\.(md|html|txt|css|xml)$/.test(f);

const installPages = readdirSync(join(rod, 'content')).filter((f) => /^browsermcp-docs-install-.*\.md$/.test(f));
const siteFiles = [...walk('content'), ...walk('docs')].filter(text).concat(['README.md', 'mcp-server/README.md', 'llms-install.md']);

// What the code registers: mcp-server/bin/cli.js writes this entry into Cursor's mcp.json and passes it to `code --add-mcp`.
const SERVER_ARGS = JSON.parse(code('mcp-server/bin/cli.js').match(/const SERVER_ARGS = (\[[^\]]*\]);/)[1].replace(/'/g, '"'));
const SHOWN_CONFIG = { command: 'npx', args: SERVER_ARGS };

// ---- 1. CAPTCHA wording ----------------------------------------------------------------------------------------------

test('no page, README or llms file promises that it works on CAPTCHA-gated sites', () => {
  const hits = [];
  for (const f of siteFiles) {
    const t = read(f);
    for (const m of t.matchAll(/CAPTCHA-gated sites|CAPTCHA, 2FA and anti-bot sites|2FA- and CAPTCHA-gated/gi)) hits.push(`${f}: ${m[0]}`);
  }
  assert.deepEqual(hits, [], 'tools.js browser_solve_captcha detects and tries a reCAPTCHA checkbox; the capability matrix says "Partly"');
});

test('the CAPTCHA tool section is called assistance, as the capability matrix and the llms index call it', () => {
  for (const f of ['README.md', 'mcp-server/README.md']) {
    const t = read(f);
    assert.doesNotMatch(t, /^### CAPTCHA Solving$/m, `${f}: the heading promises solving`);
    assert.match(t, /^### CAPTCHA assistance$/m, `${f}: heading missing`);
  }
});

// ---- 2. Q6: five claims the code does not hold -----------------------------------------------------------------------

test('Claude Code page: provider shortcuts, not "9 built-in integrations" (tools.js PROVIDER_PAGES is nine URLs)', () => {
  for (const f of ['content/browsermcp-docs-install-claude-code.md', 'docs/docs/install-claude-code/index.html']) {
    const t = read(f);
    assert.doesNotMatch(t, /Provider integrations|9 built-in/, f);
    assert.match(t, /Provider shortcuts/, f);
  }
});

test('Claude Code page does not tell people to avoid the installer for Claude Code (cli.js registerWithClaudeCode runs claude mcp add)', () => {
  assert.match(code('mcp-server/bin/cli.js'), /registerWithClaudeCode\(\);/);
  for (const f of ['content/browsermcp-docs-install-claude-code.md', 'docs/docs/install-claude-code/index.html']) {
    assert.doesNotMatch(read(f), /Do not rely on it to configure Claude Code/, f);
  }
});

test('the Cursor page shows its config block once, not twice', () => {
  const blocks = read('content/browsermcp-docs-install-cursor.md').match(/```json\n\{\n  "mcpServers": \{\n    "browser-mcp"/g) || [];
  assert.equal(blocks.length, 1);
});

test('every link that says "Claude Desktop" points at the Claude Desktop page, not at another client', () => {
  assert.ok(existsSync(join(rod, 'docs/docs/install-claude-desktop/index.html')), 'the Claude Desktop page is missing');
  let seen = 0;
  for (const f of siteFiles) {
    const t = read(f);
    const links = [...t.matchAll(/<a\b[^>]*?href="([^"]*)"[^>]*>(?:(?!<\/a>)[\s\S])*?<\/a>/g)].map((m) => [m[0].replace(/^<a\b[^>]*>/, ''), m[1]])
      .concat([...t.matchAll(/\[([^\]]*)\]\(([^)\s]+)[^)]*\)/g)].map((m) => [m[1], m[2]]));
    for (const [label, href] of links) {
      if (!/Claude Desktop/.test(label)) continue;
      seen += 1;
      assert.match(href, /install-claude-desktop/, `${f}: «${label}» points at ${href}`);
    }
  }
  assert.ok(seen > 0, 'no Claude Desktop link was read at all');
});

test('README does not name "LinkedIn ICP scraping" as a use case (USE_CASES.md has one example, without it)', () => {
  assert.doesNotMatch(code('USE_CASES.md'), /LinkedIn ICP/);
  for (const f of ['README.md', 'mcp-server/README.md']) assert.doesNotMatch(read(f), /LinkedIn ICP scraping/, f);
});

test('the mcp-chrome comparison does not say Chrome DevTools MCP and Playwright MCP cannot use your signed-in Chrome', () => {
  for (const f of ['content/browsermcp-compare-mcp-chrome.md', 'docs/compare/mcp-chrome/index.html']) {
    assert.doesNotMatch(read(f), /built around browser instances they manage, not the Chrome you are already signed into/, f);
  }
  assert.match(read('content/browsermcp-compare-mcp-chrome.md'), /Playwright MCP through its opt-in extension/);
});

test('"Your password never comes into it" is gone (it only holds in a session that is already signed in)', () => {
  for (const f of ['content/browsermcp-usecase-codex-2fa.md', 'docs/use-cases/codex-2fa/index.html']) {
    assert.doesNotMatch(read(f), /Your password never comes into it/, f);
  }
});

// ---- 3. Q8: tables as cards on a phone -------------------------------------------------------------------------------

test('docs.css turns table rows into cards at 600 px, and the generator labels each cell after the first', () => {
  const css = read('docs/assets/docs.css');
  const block = css.match(/@media\s*\(max-width:\s*600px\)\s*\{([\s\S]*?)\n\}\n/);
  assert.ok(block, 'no @media (max-width:600px) block in docs.css');
  assert.match(block[1], /\.scroll td\{display:block/, 'cells must stack');
  assert.match(block[1], /\.scroll table,\.scroll tbody\{display:block;width:100%;min-width:0\}/, 'the 30rem minimum width must go');
  assert.match(block[1], /attr\(data-label\)/, 'the column name must show above each cell');
  assert.match(block[1], /clip-path:inset\(50%\)/, 'the header row must stay for screen readers, not display:none');
  const page = read('docs/compare/playwright-mcp/index.html');
  const labelled = page.match(/<td data-label="[^"]+">/g) || [];
  assert.ok(labelled.length > 5, `only ${labelled.length} labelled cells on /compare/playwright-mcp/`);
  assert.match(page, /<td data-label="Playwright MCP[^"]*">/);
  assert.doesNotMatch(page, /<td><\/td>/);
});

test('every generated page that has a table carries labels on every column after the first', () => {
  const bad = [];
  for (const f of walk('docs').filter((x) => x.endsWith('index.html') && x !== 'docs/index.html')) {
    for (const tbl of read(f).match(/<table>[\s\S]*?<\/table>/g) || []) {
      const columns = (tbl.match(/<tr>([\s\S]*?)<\/tr>/)[1].match(/<th /g) || []).length;
      for (const row of (tbl.match(/<tr>[\s\S]*?<\/tr>/g) || []).slice(1)) {
        const cells = (row.match(/<td[ >]/g) || []).length;
        const labelled = (row.match(/<td data-label=/g) || []).length;
        if (cells && columns > 1 && labelled !== Math.min(cells, columns) - 1) bad.push(`${f}: ${labelled} labels in a ${cells}-cell row`);
      }
    }
  }
  assert.deepEqual(bad.slice(0, 5), []);
});

test('front page: the comparison table keeps every column on a phone (card rows, one label per competitor)', () => {
  const html = read('docs/index.html');
  const block = html.match(/@media \(max-width:37\.5rem\)\{\n\.tw\{[\s\S]*?\n\}\n/);
  assert.ok(block, 'no card block for the comparison table at 37.5rem (600 px)');
  assert.match(block[0], /table\{display:block;min-width:0\}/, 'the 44rem minimum width must go');
  assert.match(block[0], /\.tw\{overflow:visible/);
  for (const name of ['Browser MCP (this)', 'Playwright MCP', 'BrowserMCP.io']) assert.ok(block[0].includes(`content:"${name}"`), `${name} label missing`);
  const heads = [...html.matchAll(/<thead><tr>([\s\S]*?)<\/tr><\/thead>/g)].pop()[1];
  assert.equal((heads.match(/<th /g) || []).length, 4, 'the table must still have four columns: feature plus three products');
  // 24/12-2026: bare table/tr/td rules also turned the little illustration table (.mini-tab, Month/Churn) into cards named after competitors.
  const loose = [...block[0].slice(block[0].indexOf('{') + 1).matchAll(/([^{}]+)\{[^{}]*\}/g)].flatMap((m) => m[1].split(',')).map((x) => x.trim())
    .filter((x) => !/^\.tw(?![\w-])/.test(x));
  assert.deepEqual(loose, [], 'these card rules reach tables outside the comparison');
  assert.match(html, /<table class="mini-tab">/, 'the illustration table is the case this guards');
});

// ---- 4. "Pin the icon" ----------------------------------------------------------------------------------------------

const PIN = /pin (it|the (icon|extension))/i;

test('troubleshooting says how to pin the icon, in source and page', () => {
  assert.match(read('content/browsermcp-docs-troubleshooting.md'), PIN);
  assert.match(read('docs/docs/troubleshooting/index.html'), PIN);
});

test('every install page, the READMEs, the front page and the AI install guide say how to find the icon', () => {
  assert.equal(installPages.length, 17);
  assert.deepEqual(readdirSync(join(rod, 'docs/docs')).filter((d) => d.startsWith('install-')).sort(),
    installPages.map((f) => f.replace(/^browsermcp-docs-/, '').replace(/\.md$/, '')).sort(), 'an install page without a source, or a source without a page');
  const missing = [];
  for (const f of installPages) {
    if (!PIN.test(read('content/' + f))) missing.push('content/' + f);
    const html = 'docs/docs/' + f.replace(/^browsermcp-docs-/, '').replace(/\.md$/, '') + '/index.html';
    if (!PIN.test(read(html))) missing.push(html);
  }
  for (const f of ['README.md', 'mcp-server/README.md', 'docs/index.html', 'content/llms-install.md', 'llms-install.md', 'docs/llms-install.md']) {
    if (!PIN.test(read(f))) missing.push(f);
  }
  assert.deepEqual(missing, []);
});

// ---- 5. Windows: spawn npx ENOENT -----------------------------------------------------------------------------------

test('troubleshooting answers "spawn npx ENOENT" with Node.js 20 or newer (package.json engines)', () => {
  assert.equal(JSON.parse(code('mcp-server/package.json')).engines.node, '>=20');
  for (const f of ['content/browsermcp-docs-troubleshooting.md', 'docs/docs/troubleshooting/index.html']) {
    const t = read(f);
    assert.ok(t.includes('spawn npx ENOENT'), `${f}: the error text is missing`);
    assert.match(t, /nodejs\.org/);
    assert.match(t, /node -v/);
  }
});

// ---- 7. One-click install links -------------------------------------------------------------------------------------

// Cursor: cursor://anysphere.cursor-deeplink/mcp/install?name=$NAME&config=$BASE64_ENCODED_CONFIG (cursor.com/docs/mcp/install-links)
// VS Code: vscode:mcp/install?${encodeURIComponent(JSON.stringify(obj))} (code.visualstudio.com/api/extension-guides/ai/mcp)
const cursorLinks = (t) => [...t.matchAll(/(?:href="|\()(cursor:\/\/anysphere\.cursor-deeplink\/mcp\/install\?[^")]+)/g)].map((m) => m[1].replace(/&amp;/g, '&'));
const vscodeLinks = (t) => [...t.matchAll(/href="(vscode:mcp\/install\?[^"]+)"/g)].map((m) => m[1]);
const shownInCursorSource = JSON.parse(read('content/browsermcp-docs-install-cursor.md').match(/```json\n([\s\S]*?)```/)[1]).mcpServers['browser-mcp'];

test('the config the Cursor page shows is the one cli.js registers', () => {
  assert.deepEqual(shownInCursorSource, SHOWN_CONFIG);
});

test('front page: "Add to Cursor" is a valid Cursor deeplink for exactly the config the pages show, in the hero and under Install', () => {
  const links = cursorLinks(read('docs/index.html'));
  assert.equal(links.length, 2, 'one Cursor link in the hero tab and one in the Install section');
  const expected = 'cursor://anysphere.cursor-deeplink/mcp/install?name=browser-mcp&config=' +
    encodeURIComponent(Buffer.from(JSON.stringify(SHOWN_CONFIG)).toString('base64'));
  for (const l of links) {
    assert.equal(l, expected);
    const q = new URL(l).searchParams;
    assert.equal(q.get('name'), 'browser-mcp');
    assert.deepEqual(JSON.parse(Buffer.from(q.get('config'), 'base64').toString('utf8')), shownInCursorSource);
  }
  assert.ok(/>Add to Cursor<\/a>/.test(read('docs/index.html')));
});

test('front page: "Add to VS Code" is a valid vscode:mcp/install link for exactly the config the pages show', () => {
  const links = vscodeLinks(read('docs/index.html'));
  assert.equal(links.length, 2, 'one VS Code link in the hero tab and one in the Install section');
  const obj = { name: 'browser-mcp', type: 'stdio', ...SHOWN_CONFIG };
  for (const l of links) {
    assert.equal(l, 'vscode:mcp/install?' + encodeURIComponent(JSON.stringify(obj)));
    const cfg = JSON.parse(decodeURIComponent(l.slice('vscode:mcp/install?'.length)));
    assert.deepEqual({ command: cfg.command, args: cfg.args }, SHOWN_CONFIG);
  }
  assert.ok(/>Add to VS Code<\/a>/.test(read('docs/index.html')));
});

test('front page: the one-click buttons open no new tab and add no tracking or third-party host', () => {
  const anchors = [...read('docs/index.html').matchAll(/<a [^>]*href="(?:cursor|vscode):[^>]*>/g)];
  assert.equal(anchors.length, 4, 'two buttons in the hero tab and two under Install');
  for (const m of anchors) assert.doesNotMatch(m[0], /target=|rel=|data-/, m[0].slice(0, 60));
});

test('install-cursor step 2 has the Add to Cursor button, with the same link as the front page', () => {
  const src = read('content/browsermcp-docs-install-cursor.md');
  const step2 = src.slice(src.indexOf('**2 - Point Cursor'), src.indexOf('**3 - Reload'));
  assert.ok(step2.includes('[Add to Cursor]('), 'the link is missing from step 2');
  assert.ok(src.indexOf('[Add to Cursor](') < src.indexOf('```json'), 'the button comes before the hand-written block');
  const fromSource = cursorLinks(step2);
  const fromPage = cursorLinks(read('docs/docs/install-cursor/index.html'));
  const fromHome = cursorLinks(read('docs/index.html'));
  assert.equal(fromSource.length, 1);
  assert.deepEqual(fromPage, fromSource);
  assert.equal(fromSource[0], fromHome[0]);
  assert.match(read('docs/assets/docs.css'), /a\[href\^="cursor:"\]/, 'the link needs the button style');
});

// ---- 8. llms-install.md ---------------------------------------------------------------------------------------------

test('the AI install guide checks Node first, points at the store extension before the server, and has --skip-extension as the fallback', () => {
  const t = read('content/llms-install.md');
  const at = (s) => { const i = t.indexOf(s); assert.ok(i >= 0, `${s} missing`); return i; };
  const node = at('## Step 1 - check Node.js');
  const ext = at('## Step 2 - the Chrome extension');
  const server = at('## Step 3 - register the MCP server');
  const verify = at('## Step 4 - verify');
  assert.ok(node < ext && ext < server && server < verify);
  assert.ok(t.indexOf('chromewebstore.google.com/detail/agent360-browser-mcp') > ext && t.indexOf('chromewebstore.google.com/detail/agent360-browser-mcp') < server, 'the store link must come before the server step');
  assert.ok(t.indexOf('claude mcp add') > server, 'no registration command before the extension step');
  assert.match(t.slice(node, ext), /node -v/);
  assert.match(t.slice(node, ext), /Node\.js 20 or newer/);
  assert.match(t, /If you cannot open URLs at all, run `npx @agent360\/browser-mcp install --skip-extension`/);
  assert.doesNotMatch(t, /install`(?! --skip-extension)[^\n]*\n[^\n]*registers with/, 'the registration-only fallback must carry the flag');
  assert.match(code('mcp-server/bin/cli.js'), /process\.argv\.includes\('--skip-extension'\)/, 'the flag exists in the CLI');
});

test('both published copies of the AI install guide equal the source', () => {
  const src = read('content/llms-install.md');
  assert.equal(read('llms-install.md'), src);
  assert.equal(read('docs/llms-install.md'), src);
});

test('docs/llms.txt, the summary AI assistants quote, no longer claims CAPTCHA and anti-bot sites', () => {
  const t = read('docs/llms.txt');
  assert.doesNotMatch(t, /works on CAPTCHA|anti-bot sites/);
  // Plan part 7.1 replaced the summary with the approved short message (test/budskab-71.test.mjs holds the wording).
  assert.match(t, /can stop and ask you for a 2FA code/);
});
