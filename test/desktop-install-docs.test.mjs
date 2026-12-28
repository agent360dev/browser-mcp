import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// Select a saved source tree to run the same checks before and after the change.
const root = resolve(process.env.SV_DESKTOP_DOCS_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), '..'));
const cli = readFileSync(resolve(root, 'mcp-server/bin/cli.js'), 'utf8');
const pages = ['claude-desktop', 'chatgpt'];
const supportedFlags = new Set([
  ...cli.matchAll(/process\.argv\.includes\(['"](--[a-z][a-z0-9-]*)['"]\)/g),
  ...cli.matchAll(/command === ['"](--[a-z][a-z0-9-]*)['"]/g),
].map((match) => match[1]));

function validatePage(text) {
  assert.doesNotMatch(text, /\[(?:AEGTE SVAR|MODTAGER)\]/, 'no publishing placeholders');
  assert.match(text, /^npx @agent360\/browser-mcp(?:@latest)? install(?:\s+--[a-z-]+)*$/m,
    'include a complete installer command');
  assert.match(cli, /const SERVER_KOMMANDO = 'npx'/);
  assert.match(cli, /const SERVER_ARGS = \['@agent360\/browser-mcp@latest'\]/);
  for (const [flag] of text.matchAll(/(?<![\w-])--[a-z][a-z0-9-]*/gi)) {
    assert.ok(supportedFlags.has(flag), `${flag} must be parsed by cli.js`);
  }
}

function readPage(name) {
  const path = resolve(root, `content/browsermcp-docs-install-${name}.md`);
  assert.ok(existsSync(path), `${name} installation page must exist`);
  return readFileSync(path, 'utf8');
}

for (const name of pages) {
  test(`${name}: complete installer command, supported flags and no placeholders`, () => {
    validatePage(readPage(name));
  });
}

test('Claude Desktop instructions match the existing registration path', () => {
  const text = readPage('claude-desktop');
  assert.match(text, /claude_desktop_config\.json/);
  assert.match(text, /already exists|already exist/);
  assert.match(text, /restart|quit/i);
  assert.match(cli, /function registerWithClaudeDesktop\(\)[\s\S]*?fletMcpFil\('Claude Desktop', mappe, join\(mappe, 'claude_desktop_config\.json'\)\)/);
});

// #123 asks for the config path on all three systems; each row must be the path cli.js registers into.
test('Claude Desktop page lists the config path cli.js uses on macOS, Windows and Linux', () => {
  const text = readPage('claude-desktop');
  assert.match(text, /^\| macOS \| `~\/Library\/Application Support\/Claude\/claude_desktop_config\.json` \|$/m);
  assert.match(text, /^\| Windows \| `%APPDATA%\\Claude\\claude_desktop_config\.json` \|$/m);
  assert.match(text, /^\| Linux \| `\$XDG_CONFIG_HOME\/Claude\/claude_desktop_config\.json`, or `~\/\.config\/Claude\/claude_desktop_config\.json` /m);
  assert.match(cli, /'darwin'\) return join\(homedir\(\), 'Library', 'Application Support', 'Claude'\)/);
  assert.match(cli, /process\.env\.APPDATA \|\| join\(homedir\(\), 'AppData', 'Roaming'\), 'Claude'\)/);
  assert.match(cli, /return join\(process\.env\.XDG_CONFIG_HOME \|\| join\(homedir\(\), '\.config'\), 'Claude'\)/);
});

test('ChatGPT documents desktop scope, shared config and a timeout longer than ask_user', () => {
  const text = readPage('chatgpt');
  assert.match(text, /ChatGPT desktop app \(Codex or Work thread\), not ChatGPT on the web/);
  assert.match(text, /SSE\/HTTP/);
  assert.match(text, /stdio/i);
  assert.match(text, /CODEX_HOME/);
  assert.match(text, /60 seconds/);
  assert.match(text, /125 seconds/);
  assert.match(text, /From 1\.38, the installer sets both timeouts in a new entry/);
  assert.match(text, /leaves an older entry as it is/);
  assert.match(text, /\[mcp_servers\.browser-mcp\]\s+command = "npx"\s+args = \["@agent360\/browser-mcp@latest"\]\s+tool_timeout_sec = 180/);
  assert.match(cli, /if \(registerWithCodex\(\) === null\) registerWithChatGPTDesktop\(\)/);
});

test('the page guard rejects either placeholder, a missing command and an invented flag', () => {
  const valid = 'npx @agent360/browser-mcp install --skip-extension';
  validatePage(valid);
  for (const marker of ['[AEGTE SVAR]', '[MODTAGER]']) {
    assert.throws(() => validatePage(`${valid}\n${marker}`), /no publishing placeholders/);
  }
  assert.throws(() => validatePage('Install the package.'), /complete installer command/);
  assert.throws(() => validatePage(`${valid} --client`), /must be parsed by cli.js/);
});

// Nothing in the file says who wrote an entry, so install rewrites none of them. The page must say that, and what to do instead.
test('Claude Desktop page: an existing entry is never rewritten, and the plain npx entry gets a pointer to this section', () => {
  const text = readPage('claude-desktop');
  assert.doesNotMatch(text, /updates an entry/);
  assert.match(text, /never rewrites a `browser-mcp` entry that is already there, not even one that is exactly `"command": "npx"` with `"args": \["@agent360\/browser-mcp@latest"\]`/);
  assert.match(text, /says that it is registered, that files need a folder, and links to this section/);
  assert.match(text, /^## Saving and uploading files on a Mac$/m);
  assert.match(cli, /install-claude-desktop\/#saving-and-uploading-files-on-a-mac/);
});
