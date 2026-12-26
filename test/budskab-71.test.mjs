// Plan part 7.1 (BMCP-R1, approved 11/12 23.05): the share cards, the page's structured data and the summary
// line of llms.txt carry the approved short message, word for word. the number of tools in mcp-server/tools.js stays where a place shows numbers.
// BROWSER_MCP_REPO_ROOT points the test at another tree (the collector runs it against the old files: red).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = dirname(dirname(fileURLToPath(import.meta.url)));
const rod = resolve(process.env.BROWSER_MCP_REPO_ROOT || repo);
const read = (f) => readFileSync(join(rod, f), 'utf8');

// Counted in the code, never typed here: the tool definitions in mcp-server/tools.js.
const TOOL_COUNT = [...readFileSync(join(repo, 'mcp-server/tools.js'), 'utf8').matchAll(/name:\s*['"]browser_/g)].length;
const SHORT = 'Your AI agent works in your signed-in Chrome and can stop and ask you for a 2FA code.';
const html = read('docs/index.html');
const meta = (attr, name) => {
  const m = html.match(new RegExp(`<meta ${attr}="${name}" content="([^"]*)">`));
  assert.ok(m, `${name} missing`);
  return m[1];
};

test('og:description is the approved short message', () => {
  assert.equal(meta('property', 'og:description'), SHORT);
});

test('twitter:description is the approved short message', () => {
  assert.equal(meta('name', 'twitter:description'), SHORT);
});

test('the SoftwareApplication structured data opens with the short message and keeps the tool count', () => {
  const app = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    .map((m) => JSON.parse(m[1]))
    .find((d) => d['@type'] === 'SoftwareApplication');
  assert.ok(app, 'SoftwareApplication block missing');
  assert.ok(app.description.startsWith(SHORT), app.description);
  assert.ok(TOOL_COUNT > 0, 'tool definitions must be readable');
  assert.match(app.description, new RegExp(`\\b${TOOL_COUNT} tools\\b`));
});

test('the summary line of llms.txt opens with the short message', () => {
  const summary = read('docs/llms.txt').split('\n').find((l) => l.startsWith('> '));
  assert.ok(summary, 'no summary line');
  assert.ok(summary.slice(2).startsWith(SHORT), summary);
});
