/**
 * `text=` does not match the source of <script>, <style>, <noscript> or <template>: runs the real klikMaal against
 * test/hjaelp/klik-dom.mjs.
 *
 * MEASURED 2026-10-22 on demo/text-selector-script with main f42f8ea: a <script> whose source mentioned a label was
 * picked as the target, and click answered "Element found but not visible (0x0)", tag SCRIPT - for a label that was
 * not on the page at all. textContent includes the source of those elements; it is no text a user can see.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';
import { lavKlikDom } from './hjaelp/klik-dom.mjs';

const KILDE = indlaesUdvidelse().hent('klikMaal').toString();
const elementFor = (d, tekst, tag = null) => d.koer(KILDE, null, tekst, tag, false, true).svar;
const navn = (el) => el && (el.tagName + (el.id ? '#' + el.id : ''));

test('a label that is only in a <script> is not found', () => {
  const d = lavKlikDom();
  d.el('p', { tekst: 'Account settings', rect: [20, 20, 200, 20] });
  d.el('script', { tekst: "window.i18n = { deleteAccount: 'Delete account' };" });
  const el = elementFor(d, 'Delete account');
  assert.equal(el, null, `text= matched the page's source: ${navn(el)}`);
});

test('a label that is only in a <style> or a <noscript> is not found', () => {
  const d = lavKlikDom();
  d.el('style', { tekst: '/* Export data button */ .export { color: red }' });
  d.el('noscript', { tekst: 'Enable JavaScript to Continue' });
  assert.equal(elementFor(d, 'Export data'), null, 'text= matched a <style>');
  assert.equal(elementFor(d, 'Continue'), null, 'text= matched a <noscript>');
});

test('a <script> inside a container does not make the container match', () => {
  // Without the script the container's text is "Account settings"; with it, textContent also has "Delete account".
  const d = lavKlikDom();
  const box = d.el('div', { id: 'box', rect: [0, 0, 600, 400] });
  d.el('p', { tekst: 'Account settings', rect: [20, 20, 200, 20] }, box);
  d.el('script', { tekst: "track('Delete account')" }, box);
  const el = elementFor(d, 'Delete account');
  assert.equal(el, null, `text= matched ${navn(el)} through the script inside it`);
});

test('a label on the page is still found when a <script> mentions it too', () => {
  const d = lavKlikDom();
  d.el('script', { tekst: "const label = 'Delete account';" });
  d.el('button', { id: 'del', tekst: 'Delete account', rect: [20, 20, 160, 30] });
  assert.equal(elementFor(d, 'Delete account')?.id, 'del');
});

test('a button with a <script> inside it is found by its visible text', () => {
  // The walk over text nodes keeps everything outside the script.
  const d = lavKlikDom();
  const knap = d.el('button', { id: 'save', tekst: 'Save', rect: [20, 20, 160, 30] });
  d.el('script', { tekst: "log('rendered')" }, knap);
  assert.equal(elementFor(d, 'Save')?.id, 'save', 'the script inside the button hid its own label');
});

// Review of #87 (30/10): "add <title> (which wait also skips) and the cheap textContent pre-check wait uses".
test('a label that is only in the page <title> is not found (browser_wait skips it too)', () => {
  // In a page the <title> sits in <head>; this model has no <head>, and a <title> in <body> is valid HTML too.
  const d = lavKlikDom();
  d.el('title', { tekst: 'Delete account - Settings' });
  d.el('p', { tekst: 'Account settings', rect: [20, 20, 200, 20] });
  const el = elementFor(d, 'Delete account');
  assert.equal(el, null, `text= matched the page title: ${navn(el)}`);
});

test('an icon button named by an SVG <title> is still found: only the HTML <title> is skipped, as in wait', () => {
  const d = lavKlikDom();
  const knap = d.el('button', { id: 'luk', rect: [20, 20, 30, 30] });
  const svg = d.el('svg', { svg: true, rect: [25, 25, 20, 20] }, knap);
  d.el('title', { svg: true, tekst: 'Close' }, svg);
  assert.equal(elementFor(d, 'Close')?.id, 'luk', 'the SVG <title> that names the icon button was skipped');
});

test('the walk over text nodes runs only where textContent holds the label (the pre-check wait uses)', () => {
  const d = lavKlikDom();
  let gange = 0;
  const walker = d.document.createTreeWalker;
  d.document.createTreeWalker = (...a) => { gange++; return walker.apply(d.document, a); };
  const box = d.el('div', { id: 'box', rect: [0, 0, 600, 400] });
  d.el('p', { tekst: 'Account settings', rect: [20, 20, 200, 20] }, box);
  d.el('script', { tekst: "track('page')" }, box);
  assert.equal(elementFor(d, 'Delete account'), null);
  assert.equal(gange, 0, `the text-node walk ran ${gange} times for a label that is in no element's textContent`);
  // Where the label is, the walk still runs and still leaves the script out.
  d.el('button', { id: 'del', tekst: 'Delete account', rect: [20, 60, 160, 30] }, box);
  assert.equal(elementFor(d, 'Delete account')?.id, 'del');
  assert.ok(gange > 0, 'the walk never ran where the label is');
});
