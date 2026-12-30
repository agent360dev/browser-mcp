/**
 * Row 7.10 (1.37): one «Rate it» link next to the GitHub star in the extension popup.
 *
 * It points at the Chrome Web Store reviews page, opens in a new tab with noopener like the star link, and shows and
 * hides together with the star hint (#starHint), by the one rule in popup.js. It adds no permission, no call out
 * from the popup and no legal text.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const laes = (sti) => readFileSync(join(rod, sti), 'utf8');

const REVIEWS = 'https://chromewebstore.google.com/detail/jdehgalffmffhfhmmhaokfbfnafnmgcl/reviews';
const KOPIER = ['extension', 'mcp-server/extension'];

// The markup of #starHint: from its opening div to the first closing div (the block holds only a paragraph and a button).
const hintBlok = (html) => {
  const m = html.match(/<div class="star" id="starHint">([\s\S]*?)<\/div>/);
  assert.ok(m, 'popup.html has no #starHint block');
  return m[1];
};
const ankre = (html) => [...html.matchAll(/<a\b[^>]*>[\s\S]*?<\/a>/g)].map((m) => m[0]);

for (const mappe of KOPIER) {
  test(`${mappe}: one «Rate it» link inside #starHint, after the star link, to the store reviews page`, () => {
    const html = laes(`${mappe}/popup.html`);
    const alle = ankre(html).filter((a) => /Rate it/.test(a));
    assert.equal(alle.length, 1, 'there must be exactly one «Rate it» link in the popup');
    const hint = hintBlok(html);
    const i = hint.indexOf('id="rateLink"');
    assert.ok(i > -1, 'the «Rate it» link is not inside #starHint');
    assert.ok(hint.indexOf('id="starLink"') > -1 && hint.indexOf('id="starLink"') < i, 'the «Rate it» link must stand after the star link');
    const a = ankre(hint).find((x) => x.includes('id="rateLink"'));
    assert.match(a, />Rate it<\/a>$/, 'the link text must be exactly «Rate it»');
    assert.equal(a.match(/href="([^"]*)"/)[1], REVIEWS, 'the link must go to the store reviews page, and nowhere else');
  });

  test(`${mappe}: «Rate it» opens in a new tab with noopener, as the star link does`, () => {
    const html = laes(`${mappe}/popup.html`);
    const a = ankre(hintBlok(html)).find((x) => x.includes('id="rateLink"'));
    assert.ok(a, 'no «Rate it» link in #starHint');
    assert.match(a, /target="_blank"/);
    assert.match(a, /rel="noopener"/);
    const stjerne = ankre(hintBlok(html)).find((x) => x.includes('id="starLink"'));
    assert.equal(a.match(/target="[^"]*" rel="[^"]*"/)[0], stjerne.match(/target="[^"]*" rel="[^"]*"/)[0], 'same target and rel as the star link');
  });

  test(`${mappe}: «Rate it» has no rule of its own: it follows the star hint's show/hide`, () => {
    const html = laes(`${mappe}/popup.html`);
    const js = laes(`${mappe}/popup.js`);
    const a = ankre(hintBlok(html)).find((x) => x.includes('id="rateLink"'));
    assert.ok(a, 'no «Rate it» link in #starHint');
    assert.doesNotMatch(a, /\bhidden\b|style=|class=/, 'the link must carry no visibility of its own');
    // The container is shown and hidden by one rule, and the script never touches the link itself.
    assert.match(js, /getElementById\('starHint'\)\.classList\.toggle\('show', stjerneHintSynlig\(r\)\)/);
    assert.doesNotMatch(js, /rateLink/, 'popup.js must not show or hide the link on its own');
    assert.match(html, /\.star \{ display: none;/);
    assert.match(html, /\.star\.show \{ display: block; \}/);
  });
}

test('the popup adds no call out: the store address stands once, as the link, and nothing is fetched', () => {
  for (const mappe of KOPIER) {
    const html = laes(`${mappe}/popup.html`);
    const js = laes(`${mappe}/popup.js`);
    assert.equal(html.split('chromewebstore.google.com').length - 1, 1, 'the store address must stand once in popup.html, as the link');
    assert.equal(js.includes('chromewebstore'), false, 'popup.js must not reach for the store');
    for (const kode of [html.replace(/<script[\s\S]*?<\/script>/g, ''), js]) {
      assert.doesNotMatch(kode, /\bfetch\(|XMLHttpRequest|sendBeacon|new WebSocket/, 'a new call out from the popup');
    }
    assert.doesNotMatch(html, /<(img|script|link|iframe)\b[^>]*(src|href)="https?:/i, 'an external resource loaded by the popup');
  }
});

test('the manifest permissions are unchanged, and the two copies match byte for byte', () => {
  const m = JSON.parse(laes('extension/manifest.json'));
  assert.deepEqual(m.permissions, ['tabs', 'tabGroups', 'cookies', 'scripting', 'storage', 'alarms', 'offscreen', 'notifications', 'webNavigation', 'debugger']);
  assert.deepEqual(m.host_permissions, ['<all_urls>']);
  assert.equal(Object.keys(m).includes('optional_permissions'), false);
  for (const fil of ['popup.html', 'popup.js', 'manifest.json']) {
    assert.ok(readFileSync(join(rod, 'extension', fil)).equals(readFileSync(join(rod, 'mcp-server/extension', fil))), `mcp-server/extension/${fil} is not a byte-identical copy`);
  }
});
