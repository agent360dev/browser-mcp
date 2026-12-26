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
    assert.doesNotMatch(html, /releases\.atom|Computer MCP/i);
    if (page === 'follow') assert.doesNotMatch(html, /\bstar\b/i);
  });
}
test('follow tells people how to reach us about building together', () => {
  const html = readFileSync(resolve(root, 'docs/follow/index.html'), 'utf8');
  const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1];
  assert.ok(main);
  assert.match(main, /<h2 id="build">Build with us<\/h2>/);
  assert.match(main, /<a href="mailto:hello@agent360\.dk">hello@agent360\.dk<\/a>/);
});
test('welcome leads with the server and provides the setup command', () => {
  const html = readFileSync(resolve(root, 'docs/welcome/index.html'), 'utf8');
  const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1];
  assert.ok(main);
  assert.match(main, /One more step: add the server/);
  assert.match(main, /npx @agent360\/browser-mcp install --skip-extension/);
  assert.ok(main.indexOf('One more step') < main.indexOf('npx @agent360/browser-mcp install --skip-extension'));
  assert.match(main, /class="copy"/);
  assert.match(main, /<div class="code"><pre[^>]*>npx @agent360\/browser-mcp install --skip-extension<\/pre><button type="button" class="copy">Copy<\/button><\/div>/);
  assert.match(html, /<script src="\/assets\/docs\.js\?v=[^"]+"><\/script>/);
  const script = readFileSync(resolve(root, 'docs/assets/docs.js'), 'utf8');
  assert.match(script, /querySelectorAll\('\.copy'\)/);
  assert.match(script, /clipboard\.writeText/);
  assert.match(main, /Pin the Browser MCP extension icon/i);
  assert.match(main, /connect by themselves when they run on the same computer/i);
  // A new user meets no code and no Pair button here; the fallback lives in troubleshooting.
  assert.doesNotMatch(main, /\bpair(ing)?\b|one-time code/i);
  assert.match(main, /<a href="\/docs\/troubleshooting\/">/);
  assert.match(main, /<a href="\/follow\/#build">Build with us<\/a>/);
  const heading = main.indexOf('Once it works');
  const star = main.search(/\bstar\b/i);
  assert.ok(main.indexOf('npx @agent360/browser-mcp install --skip-extension') < heading && heading < star, 'star follows the server step under Once it works');
  assert.match(main.slice(heading), /<a href="https:\/\/github\.com\/agent360dev\/browser-mcp">[^<]*\bstar\b[^<]*<\/a>/i);
});
