import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = process.env.SITE_ROOT || fileURLToPath(new URL('..', import.meta.url));
for (const page of ['welcome', 'follow']) {
  test(`${page} has the shared site frame and no follow form`, () => {
    const html = readFileSync(resolve(root, `docs/${page}/index.html`), 'utf8');
    assert.doesNotMatch(html, /<form\b|\[MODTAGER\]|<!--follow-form-->/i);
    assert.match(html, /<header class="top">/);
    assert.match(html, /<nav class="tn" aria-label="Main">/);
    // The key itself is checked against docs.css by forside.test.mjs; here only the canonical form.
    assert.match(html, /href="\/assets\/docs\.css\?v=[0-9a-f]{8}"/);
    assert.match(html, /<footer[\s>]/);
    for (const label of ['Use it', 'Learn', 'Project']) assert.ok(html.includes(`<h2>${label}</h2>`));
    assert.match(html, /name="viewport"/);
    assert.doesNotMatch(html, /releases\.atom|Computer MCP|\bstar\b/i);
  });
}
test('welcome leads with the server and provides the setup command', () => {
  const html = readFileSync(resolve(root, 'docs/welcome/index.html'), 'utf8');
  const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1];
  assert.ok(main);
  assert.match(main, /One more step: add the server/);
  assert.match(main, /npx @agent360\/browser-mcp install --skip-extension/);
  assert.ok(main.indexOf('One more step') < main.indexOf('npx @agent360/browser-mcp install --skip-extension'));
  assert.match(main, /class="copy"/);
});
