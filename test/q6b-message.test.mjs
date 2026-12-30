import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = process.env.Q6B_ROOT ? resolve(process.env.Q6B_ROOT) : dirname(dirname(fileURLToPath(import.meta.url)));
const read = (file) => readFileSync(join(root, file), 'utf8');

test('README uses the approved message and the server-only fallback', () => {
  const text = read('README.md');
  assert.equal(text.split('\n')[2], "Browser MCP by Agent360 lets your AI agent work in the Chrome you're already signed into. When it reaches a 2FA code, a CAPTCHA or a choice only you can make, it can ask you and carry on. MIT, runs on your machine, no Agent360 account. Not browsermcp.io.");
  assert.ok(text.includes('For MCP clients that run local stdio servers. Setup guides: Claude Code, Codex, Cursor and VS Code.'));
  assert.ok(text.includes('`npx @agent360/browser-mcp install --skip-extension`'));
});

test('homepage uses the approved title, badge and heading and removes the X footer link', () => {
  const html = read('docs/index.html');
  assert.ok(html.includes('<title>Browser MCP by Agent360 - Chrome automation that can ask you</title>'));
  assert.ok(html.includes('Free and open source</b> · MIT · by Agent360, not browsermcp.io'));
  assert.ok(html.includes('<h1>When your agent hits a 2FA code, it can ask you and carry on.</h1>'));
  assert.ok(html.includes('<p class="lede">A free, open-source Chrome extension and MCP server for Claude Code, Codex, Cursor, VS Code and other AI apps.'));
  assert.ok(html.indexOf('<label for="kl2">All apps</label>') > 0 && html.indexOf('<label for="kl2">All apps</label>') < html.indexOf('<label for="kl1">Claude Code only</label>'), 'the command for every app comes before the one for Claude Code');
  assert.doesNotMatch(html.match(/<footer[\s\S]*?<\/footer>/)[0], /x\.com\//);
});
