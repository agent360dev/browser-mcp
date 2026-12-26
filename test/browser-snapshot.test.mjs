/**
 * 1.37 (row 2.5a): browser_snapshot - the map of the page. A list of what an agent can act on: per element a role, a name and a selector that
 * browser_click resolves to that element. Read only.
 *
 * What is held here (each can go red; test/hjaelp/snapshot-dom.mjs is the page model the function runs against, and the sweep test
 * godkend-login-feje.test.mjs calls the tool on a locked tab as well):
 *  - the SHAPE of the answer (ok, url, title, tab_id, count, total, elements with role, name and selector) and the tool's definition;
 *  - every selector in the map is resolved to ITS element by the lookup browser_click makes (the document first, then open shadow roots), also for two
 *    identical buttons, a duplicated id, an id that needs escaping, and an element in a shadow root;
 *  - what is not shown is not listed (display none, an empty box, visibility hidden: the pattern of test/flow/fixture.html:54), what is covered says so,
 *    a custom checkbox is listed through its label, a hidden file field is listed as hidden (fixture.html:28-29);
 *  - a password, one-time-code or card field (by type, by autocomplete, by name, by a Danish label) is listed as sensitive and its value is NEVER READ,
 *    and the value of an ordinary field is shown, cut at 100 characters;
 *  - a tab locked by browser_fill_secret answers tab-locked-for-secret and nothing is run in the page; a tab that the map was made of can still be
 *    asked for a secret afterwards (the map does not mark the document as one where the agent's own code ran).
 * The fixtures of the plan's test 1 (#4 #19 #67 #70 #131) are run against a real Chrome in spaerre.yml on GitHub, never here.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROD, indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';
import { godtagNej } from './flow/svar.mjs';
import { SECRET, lavHarness, fyldViaKort } from './hjaelp/hemmelig-sele.mjs';
import { lavSide, funktionsKilde } from './hjaelp/snapshot-dom.mjs';
import { caseBlok } from './hjaelp/kildeblok.mjs';
import { TOOLS } from '../mcp-server/tools.js';

const KILDE = readFileSync(join(ROD, 'extension/background.js'), 'utf8');

/** The extension with a page model as its document. `side` is the model. */
function lav(side, o = {}) {
  const h = lavHarness({ rig: true, ...o });
  const original = { document: h.u.ctx.document, window: h.u.ctx.window, location: h.u.ctx.location, getComputedStyle: h.u.ctx.getComputedStyle };
  const sat = () => Object.assign(h.u.ctx, side.globaler());
  const tilbage = () => Object.assign(h.u.ctx, original);
  sat();
  return { h, sat, tilbage };
}
const kort = async (side, params = {}) => { const { h } = lav(side); return { svar: await h.send('snapshot', params), h }; };
const dyb = (side, s) => {   // the lookup browser_click makes for a CSS selector
  const find = (r) => { const e = r.querySelector(s); if (e) return e; for (const n of r.querySelectorAll('*')) if (n.shadowRoot) { const f = find(n.shadowRoot); if (f) return f; } return null; };
  return find(side.document);
};

// ── the definition ────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('the tool: read only, one parameter of its own (selector), and it says what a locked tab, a secret field and an old extension do', () => {
  const t = TOOLS.find((x) => x.name === 'browser_snapshot');
  assert.ok(t, 'browser_snapshot is not in TOOLS');
  const { title, ...hints } = t.annotations;
  assert.deepEqual(hints, { readOnlyHint: true, destructiveHint: false });
  assert.deepEqual(Object.keys(t.inputSchema.properties).sort(), ['partition', 'selector']);
  assert.equal(t.inputSchema.properties.selector.type, 'string');
  assert.deepEqual(t.inputSchema.required ?? [], []);
  for (const ord of ['role', 'name', 'selector that browser_click resolves to that element', 'sensitive: true', 'tab-locked-for-secret', 'truncated: true', 'Needs extension 1.37 or newer.']) {
    assert.ok(t.description.includes(ord), `the description does not say «${ord}»`);
  }
  const index = readFileSync(join(ROD, 'mcp-server/index.js'), 'utf8');
  assert.match(index, /browser_snapshot: 'snapshot',/, 'the server does not send browser_snapshot on as snapshot');
});

// ── the shape ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

function enSide() {
  const m = lavSide();
  m.el('button', { id: 'go', tekst: 'Send', k: 'go' });
  m.el('a', { attrs: { href: '/ordre?token=abc123#del' }, tekst: 'Orders', k: 'ordre' });
  const navn = m.el('input', { id: 'navn', attrs: { type: 'text' }, vaerdi: 'Anna', k: 'navn' });
  m.label(navn, 'Name');
  const post = m.el('input', { attrs: { type: 'email', placeholder: 'Your e-mail' }, k: 'post' });
  const bokse = m.el('input', { id: 'nyhed', attrs: { type: 'checkbox' }, checked: true, k: 'nyhed' });
  m.label(bokse, 'Newsletter');
  const land = m.el('select', { attrs: { 'aria-label': 'Country' }, k: 'land' });
  m.el('option', { tekst: 'Denmark', k: 'o1' }, land).selected = false;
  m.el('option', { tekst: 'Norway', k: 'o2' }, land).selected = true;
  m.el('button', { id: 'luk', tekst: 'Close', disabled: true, attrs: { disabled: '' }, k: 'luk' });
  m.el('textarea', { attrs: { name: 'note' }, vaerdi: 'hello', k: 'note' });
  m.el('div', { tekst: 'Just text, nothing to press', k: 'tekst' });
  return { m, post };
}

test('the answer: ok, url, title, tab_id, count, total and one entry per thing that can be acted on, in page order', async () => {
  const { m } = enSide();
  const { svar, h } = await kort(m);
  assert.equal(svar.ok, true, JSON.stringify(svar));
  assert.equal(svar.url, 'https://login.example/signin');
  assert.equal(svar.title, 'Sign in');
  assert.equal(typeof svar.tab_id, 'number');
  assert.equal(svar.count, svar.elements.length);
  assert.equal(svar.total, svar.count);
  assert.ok(!('truncated' in svar), 'nothing was cut');
  assert.deepEqual(svar.elements.map((e) => [e.role, e.name]), [
    ['button', 'Send'], ['link', 'Orders'], ['textbox', 'Name'], ['textbox', 'Your e-mail'], ['checkbox', 'Newsletter'], ['combobox', 'Country'], ['button', 'Close'], ['textbox', 'note'],
  ]);
  for (const e of svar.elements) {
    assert.equal(typeof e.role, 'string'); assert.equal(typeof e.name, 'string'); assert.equal(typeof e.selector, 'string', JSON.stringify(e));
  }
  // it ran as the extension's own code in the isolated world, on the top frame
  const kald = h.side.exec.filter((x) => x.func === 'snapshotSide');
  assert.equal(kald.length, 1);
  assert.equal(kald[0].world, 'ISOLATED');
  assert.deepEqual([...kald[0].frameIds], [0]);
});

test('state: href without query or fragment, the value of an ordinary field, checked, disabled, the chosen option, a type only where it tells something', async () => {
  const { m } = enSide();
  const { svar } = await kort(m);
  const per = Object.fromEntries(svar.elements.map((e) => [e.name, e]));
  assert.equal(per.Orders.href, 'https://x.example/ordre', 'the query and the fragment can carry a token');
  assert.equal(per.Name.value, 'Anna');
  assert.ok(!('type' in per.Name), 'a plain text field needs no type');
  assert.equal(per['Your e-mail'].type, 'email');
  assert.ok(!('value' in per['Your e-mail']), 'an empty field has no value');
  assert.equal(per.Newsletter.checked, true);
  assert.equal(per.Country.value, 'Norway');
  assert.equal(per.Close.disabled, true);
  assert.equal(per.note.value, 'hello');
  assert.ok(!('disabled' in per.Send));
});

test('the value of an ordinary field is cut at 100 characters, and the text that is not a control is not listed', async () => {
  const m = lavSide();
  m.el('input', { id: 'lang', attrs: { type: 'text', 'aria-label': 'Long' }, vaerdi: 'x'.repeat(300) });
  const { svar } = await kort(m);
  assert.equal(svar.elements.length, 1);
  assert.ok([...svar.elements[0].value].length <= 100, `${svar.elements[0].value.length} characters`);
  assert.ok(svar.elements[0].value.endsWith('…'));
});

// ── the selectors ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('every selector in the map reaches its own element by the lookup browser_click makes - twins, a duplicated id, an id that needs escaping, a shadow root', async () => {
  const m = lavSide();
  const liste = m.el('ul', {});
  for (const n of [1, 2, 3]) { const li = m.el('li', {}, liste); m.el('button', { tekst: 'Delete', k: 'slet' + n }, li); }   // three buttons with the same name and nothing to tell them apart
  m.el('button', { id: 'dub', tekst: 'First twin id', k: 'dub1' });
  m.el('button', { id: 'dub', tekst: 'Second twin id', k: 'dub2' });
  m.el('button', { id: 'a:b', tekst: 'Colon id', k: 'kolon' });
  m.el('button', { id: '1x', tekst: 'Digit id', k: 'ciffer' });
  m.el('button', { attrs: { 'data-testid': 'buy "now"' }, tekst: 'Buy', k: 'koeb' });
  m.el('input', { attrs: { name: 'q', type: 'search' }, k: 'soeg' });
  const vaert = m.el('div', { k: 'vaert' });
  const rod = m.skygge(vaert);
  m.iSkygge(rod, 'button', { id: 'sb1', tekst: 'In the shadow', k: 'skygge1' });
  m.iSkygge(rod, 'button', { attrs: { 'aria-label': 'Also in the shadow' }, k: 'skygge2' });
  m.el('button', { tekst: 'Delete', k: 'slet4' });   // a fourth, outside the list
  const { svar } = await kort(m);
  const vent = ['slet1', 'slet2', 'slet3', 'dub1', 'dub2', 'kolon', 'ciffer', 'koeb', 'soeg', 'skygge1', 'skygge2', 'slet4'];
  assert.equal(svar.count, vent.length, JSON.stringify(svar.elements));
  assert.deepEqual(svar.elements.map((e) => dyb(m, e.selector)?.k), vent, JSON.stringify(svar.elements.map((e) => e.selector)));
  assert.equal(new Set(svar.elements.map((e) => e.selector)).size, svar.count, 'two entries share a selector');
  assert.ok(!('no_selector' in svar), JSON.stringify(svar));
});

test('an element no selector can single out is listed with selector null and counted in no_selector - never with a selector that points at another element', async () => {
  const m = lavSide();
  m.el('button', { tekst: 'Plain one', k: 'a1' });
  m.el('button', { tekst: 'Plain two', k: 'a2' });
  const vaert = m.el('div', {});
  const rod = m.skygge(vaert);
  m.iSkygge(rod, 'button', { tekst: 'Twin', k: 't1' });   // «button:nth-of-type(1)» finds the first plain button of the document before it looks in the shadow
  m.iSkygge(rod, 'button', { tekst: 'Twin', k: 't2' });   // and «button:nth-of-type(2)» the second
  const { svar } = await kort(m);
  assert.equal(svar.count, 4);
  assert.deepEqual(svar.elements.map((e) => (e.selector === null ? null : dyb(m, e.selector)?.k)), ['a1', 'a2', null, null]);
  assert.equal(svar.no_selector, 2);
});

// ── what is not shown, what is covered ─────────────────────────────────────────────────────────────────────────────────────────

test('what is not shown is not listed: display none, an empty box, visibility hidden - the pattern of fixture.html:54 (a button that click refuses)', async () => {
  const m = lavSide();
  m.el('button', { id: 'synlig', tekst: 'Visible' });
  m.el('button', { id: 'ingen', tekst: 'Display none', ingen: true });
  const skjult = m.el('div', { id: 'skjult', rect: [0, 0, 0, 0] });
  m.el('button', { id: 'usynlig', tekst: 'usynlig', rect: [0, 0, 0, 0] }, skjult);
  m.el('button', { id: 'vish', tekst: 'Visibility hidden', skjult: true });
  m.el('button', { id: 'tynd', tekst: 'One pixel', rect: [0, 0, 1, 1] });
  const { svar } = await kort(m);
  assert.deepEqual(svar.elements.map((e) => e.selector), ['#synlig']);
});

test('a control with something over it says covered: true; one that nothing covers does not', async () => {
  const m = lavSide();
  m.el('button', { id: 'frit', tekst: 'Free', rect: [10, 10, 100, 30] });
  m.el('button', { id: 'daekket', tekst: 'Under the banner', rect: [10, 100, 100, 30] });
  m.el('div', { id: 'banner', rect: [0, 90, 400, 60], lag: 10 });
  const { svar } = await kort(m);
  const per = Object.fromEntries(svar.elements.map((e) => [e.selector, e]));
  assert.ok(!('covered' in per['#frit']));
  assert.equal(per['#daekket'].covered, true);
});

test('a custom checkbox (the box hidden, its label shown) is listed through the label; a file field is listed also when it is not shown, as hidden (fixture.html:28-29)', async () => {
  const m = lavSide();
  const boks = m.el('input', { id: 'accept', attrs: { type: 'checkbox' }, rect: [0, 0, 0, 0], stil: { opacity: '0' } });
  m.label(boks, 'I accept', { id: 'accept-label', rect: [10, 10, 150, 24] });
  m.el('input', { id: 'fil', attrs: { type: 'file' }, rect: [10, 60, 200, 24] });
  const zone = m.el('div', { id: 'dropzone', tekst: 'Drop a file here', rect: [10, 100, 300, 60] });
  m.el('input', { id: 'skjultfil', attrs: { type: 'file' }, ingen: true }, zone);
  const { svar } = await kort(m);
  const per = Object.fromEntries(svar.elements.map((e) => [e.selector, e]));
  assert.deepEqual(Object.keys(per).sort(), ['#accept-label', '#fil', '#skjultfil']);
  assert.equal(per['#accept-label'].role, 'checkbox');
  assert.equal(per['#accept-label'].name, 'I accept');
  assert.equal(per['#accept-label'].checked, false);
  assert.equal(per['#fil'].role, 'file-input');
  assert.ok(!('hidden' in per['#fil']));
  assert.equal(per['#skjultfil'].role, 'file-input');
  assert.equal(per['#skjultfil'].hidden, true);
});

test('a div with a click handler is listed as clickable, a wrapper around a real button is not, and an explicit role wins over the tag', async () => {
  const m = lavSide();
  m.el('div', { id: 'klik', attrs: { onclick: 'x()' }, tekst: 'Clickable div' });
  const omkring = m.el('div', { id: 'omkring', attrs: { tabindex: '0' } });
  m.el('button', { id: 'inde', tekst: 'Inside' }, omkring);
  m.el('div', { id: 'fane', attrs: { role: 'tab', 'aria-selected': 'true' }, tekst: 'Tab one' });
  m.el('div', { id: 'menu', attrs: { role: 'button', 'aria-expanded': 'false' }, tekst: 'Menu' });
  const { svar } = await kort(m);
  assert.deepEqual(svar.elements.map((e) => [e.selector, e.role]), [['#klik', 'clickable'], ['#inde', 'button'], ['#fane', 'tab'], ['#menu', 'button']]);
  assert.equal(svar.elements[2].selected, true);
  assert.equal(svar.elements[3].expanded, false);
});

// ── the secrets ────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('a password, one-time-code or card field is sensitive and its value is never read - by type, autocomplete, name, id, test id and a Danish label', async () => {
  const m = lavSide();
  const hemmelige = [
    ['password type', m.el('input', { id: 'pw', attrs: { type: 'password' }, vaerdi: 'PASS-1-MARKER' })],
    ['one-time-code autocomplete', m.el('input', { id: 'c1', attrs: { type: 'text', autocomplete: 'one-time-code' }, vaerdi: 'CODE-2-MARKER' })],
    ['card autocomplete', m.el('input', { id: 'c2', attrs: { type: 'text', autocomplete: 'cc-number' }, vaerdi: 'CARD-3-MARKER' })],
    ['name otp', m.el('input', { id: 'c3', attrs: { type: 'text', name: 'otp' }, vaerdi: 'OTP-4-MARKER' })],
    ['name cardnumber', m.el('input', { id: 'c4', attrs: { type: 'text', name: 'cardnumber' }, vaerdi: 'NUM-5-MARKER' })],
    ['test id', m.el('input', { id: 'c5', attrs: { type: 'text', 'data-testid': 'pin-input' }, vaerdi: 'PIN-6-MARKER' })],
    ['a Danish label', null],
    ['a contenteditable named like a code', m.el('div', { id: 'c7', attrs: { contenteditable: 'true', 'aria-label': 'Security code' }, tekst: 'EDIT-8-MARKER' })],
    ['a textarea named secret', m.el('textarea', { id: 'c8', attrs: { name: 'client_secret' }, vaerdi: 'AREA-9-MARKER' })],
  ];
  const dansk = m.el('input', { id: 'c6', attrs: { type: 'text' }, vaerdi: 'DK-7-MARKER' });
  m.label(dansk, 'Engangskode fra din app');
  hemmelige[6][1] = dansk;
  m.el('input', { id: 'almindelig', attrs: { type: 'text', 'aria-label': 'City' }, vaerdi: 'Aarhus' });
  const { svar } = await kort(m);
  const tekst = JSON.stringify(svar);
  for (const [hvad, el] of hemmelige) {
    assert.equal(el.laesninger, 0, `${hvad}: the value was read`);
    const e = svar.elements.find((x) => x.selector === '#' + el.id);
    assert.ok(e, `${hvad}: not listed`);
    assert.equal(e.sensitive, true, `${hvad}: not marked sensitive`);
    assert.ok(!('value' in e), `${hvad}: carries a value`);
  }
  assert.ok(!/MARKER/.test(tekst), 'a secret stands in the answer: ' + tekst);
  const by = svar.elements.find((x) => x.selector === '#almindelig');
  assert.equal(by.value, 'Aarhus', 'an ordinary field shows its value');
  assert.ok(!('sensitive' in by));
});

// ── round 2 (Opus' review of 6615f33e): what the map must not hand out, F1-F4 and K1 ───────────────────────────────────────────
// Each of these was red against 6615f33e: the map handed out an API key, a token in a selector, a field's own text in its name, five digits of a code.

const hentEl = (svar, el) => svar.elements.find((x) => x.selector === '#' + el.id);

test('F2: a link whose address has a query or a fragment gets a selector without them - a token or a magic link cannot ride out in the selector', async () => {
  const m = lavSide();
  m.el('a', { attrs: { href: '/ordre?token=abc123#del' }, tekst: 'Orders', k: 'ordre' });
  m.el('a', { attrs: { href: 'https://x.example/login?magic=MAGICLINK77' }, tekst: 'Log in', k: 'login' });
  m.el('a', { attrs: { href: '#frag-hemmelig' }, tekst: 'Jump', k: 'hop' });
  m.el('a', { attrs: { href: '/kontakt' }, tekst: 'Contact', k: 'kontakt' });
  const { svar } = await kort(m);
  const tekst = JSON.stringify(svar);
  for (const spor of ['abc123', 'MAGICLINK77', 'frag-hemmelig']) assert.ok(!tekst.includes(spor), `«${spor}» stands in the answer: ${tekst}`);
  assert.deepEqual(svar.elements.map((e) => dyb(m, e.selector)?.k), ['ordre', 'login', 'hop', 'kontakt'], 'a selector does not reach its own element: ' + tekst);
  assert.equal(svar.elements[3].selector, 'a[href="/kontakt"]', 'a plain address keeps its short selector');
});

test('F1: a key in a read-only field is not read - by what the field is called, by the shape of the key when the field says nothing, and not in a name or a selector either', async () => {
  const m = lavSide();
  const nogle = m.el('input', { id: 'k1', attrs: { name: 'api_key', readonly: '' }, readOnly: true, vaerdi: 'FIELD-NAME-LAEK-5561' });
  m.label(nogle, 'API key');
  const licens = m.el('input', { id: 'k2', attrs: { name: 'licence' }, vaerdi: 'LICENCE-LAEK-2231' });
  m.label(licens, 'Licence key');
  const kaldt = m.el('input', { id: 'k3', attrs: { name: 'apikey', 'aria-label': 'Reference' }, vaerdi: 'ZZ-APIKEYNAME-LAEK' });
  const form = m.el('input', { id: 'k4', attrs: { 'aria-label': 'Reference', readonly: '' }, readOnly: true, vaerdi: 'ghp_' + 'abcdefghijklmnopqrstuvwxLAEK' });
  const jwt = m.el('input', { id: 'k5', attrs: { 'aria-label': 'Session' }, vaerdi: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJMQUVLIn0.c2lnbmF0dXJlLUxBRUs' });
  const iNavn = m.el('input', { attrs: { 'aria-label': 'sk_live_' + '51HNAMELAEKXYZ' }, vaerdi: 'plain-value', k: 'k6' });   // the key is the NAME, and there is no id to use as selector
  const almindelig = m.el('input', { id: 'by', attrs: { 'aria-label': 'City' }, vaerdi: 'Aarhus' });
  const { svar } = await kort(m);
  const tekst = JSON.stringify(svar);
  for (const el of [nogle, licens, kaldt, form, jwt]) {
    const e = hentEl(svar, el);
    assert.ok(e, el.id + ': not listed');
    assert.equal(e.sensitive, true, `${el.id}: not marked sensitive: ${JSON.stringify(e)}`);
    assert.ok(!('value' in e), `${el.id}: carries a value`);
  }
  const navnet = svar.elements.find((e) => e.sensitive === true && !e.selector.startsWith('#'));
  assert.ok(navnet, 'the field named with a key is not listed as sensitive: ' + tekst);
  assert.equal(dyb(m, navnet.selector)?.k, 'k6', 'its selector does not reach it: ' + navnet.selector);
  assert.equal(hentEl(svar, nogle).name, 'API key', 'the label of the key field is still its name');
  for (const spor of ['LAEK', 'NAMELAEK', 'sk_live_']) assert.ok(!tekst.includes(spor), `«${spor}» stands in the answer: ${tekst}`);
  assert.equal(hentEl(svar, almindelig).value, 'Aarhus', 'an ordinary field still shows its value');
  assert.ok(!('sensitive' in hentEl(svar, almindelig)));
  void iNavn;
});

test('F3: a label or an aria-labelledby box around a field does not hand out the text in the field as its name - nor does a name that copies it', async () => {
  const m = lavSide();
  const etiket = m.el('label', { tekst: 'Client secret ' });
  const omEtiket = m.el('textarea', { id: 'f1', attrs: { name: 'client_secret', readonly: '' }, readOnly: true, tekst: 'LABELLAEK1', vaerdi: 'LABELLAEK1' }, etiket);
  omEtiket.labels.push(etiket);
  const boks = m.el('div', { id: 'g', tekst: 'Engangskode ' });
  m.el('textarea', { id: 'f2', attrs: { 'aria-labelledby': 'g' }, tekst: 'LABELLAEK2', vaerdi: 'LABELLAEK2' }, boks);
  const lang = 'LABELLAEK3 '.repeat(12);   // longer than a name can be: the cut name is a piece of the text, not the whole of it
  m.el('textarea', { id: 'f3', attrs: { name: 'secret_note', 'aria-labelledby': 'f3' }, tekst: lang, vaerdi: lang });   // points at itself
  m.el('textarea', { id: 'f4', attrs: { name: 'secret_copy', 'aria-label': 'Secret LABELLAEK4' }, tekst: 'LABELLAEK4', vaerdi: 'LABELLAEK4' });   // a name that copies the text
  const kasse = m.el('label', { tekst: 'Password ' });
  const pw = m.el('input', { id: 'f5', attrs: { type: 'password' }, vaerdi: 'LABELLAEK5' }, kasse);
  pw.labels.push(kasse);
  const { svar } = await kort(m);
  const tekst = JSON.stringify(svar);
  assert.ok(!tekst.includes('LABELLAEK'), 'the text of a field stands in the answer: ' + tekst);
  for (const id of ['f1', 'f2', 'f3', 'f4', 'f5']) {
    const e = svar.elements.find((x) => x.selector === '#' + id);
    assert.ok(e, id + ': not listed');
    assert.equal(e.sensitive, true, id + ': not sensitive');
  }
  assert.equal(svar.elements.find((x) => x.selector === '#f1').name, 'Client secret', 'the label text outside the field is still the name');
  assert.equal(svar.elements.find((x) => x.selector === '#f2').name, 'Engangskode');
});

test('F4: the boxes of a code are sensitive in every box - one character per box, a group of unnamed two-character boxes, a box next to a sensitive box of its size - not only in the box that says one-time-code', async () => {
  const m = lavSide();
  const gruppe = (id, ekstra, foerst = {}) => {
    const d = m.el('div', { id });
    return [0, 1, 2, 3, 4, 5].map((i) => m.el('input', { id: `${id}${i}`, attrs: { maxlength: '1', 'aria-label': 'Digit ' + (i + 1), ...ekstra, ...(i === 0 ? foerst : {}) }, vaerdi: '739142'[i] }, d));
  };
  const a = gruppe('a', { inputmode: 'numeric' }, { autocomplete: 'one-time-code' });   // the common form: autocomplete on the first box only
  const b = gruppe('b', {}, { autocomplete: 'one-time-code' });                         // the other boxes say nothing at all: only the first box is sensitive by itself
  const c = gruppe('c', { pattern: '[0-9]*' });                                        // no autocomplete anywhere
  const par = m.el('div', { id: 'par' });
  const parBoks = [0, 1, 2].map((i) => m.el('input', { id: `par${i}`, attrs: { maxlength: '2', inputmode: 'numeric', 'aria-label': 'Pair ' + (i + 1) }, vaerdi: ['12', '34', '56'][i] }, par));
  const region = m.el('input', { id: 'region', attrs: { maxlength: '2', 'aria-label': 'Region' }, vaerdi: 'DK' }, m.el('div', {}));   // two characters, but no digits and no sensitive sibling
  const kasse = m.el('div', { id: 'login' });
  const bruger = m.el('input', { id: 'bruger', attrs: { maxlength: '20', 'aria-label': 'Username' }, vaerdi: 'anna' }, kasse);
  m.el('input', { id: 'adgang', attrs: { type: 'password', maxlength: '20' }, vaerdi: 'hemmelig' }, kasse);
  const { svar } = await kort(m);
  for (const el of [...a, ...b, ...c, ...parBoks]) {
    const e = hentEl(svar, el);
    assert.ok(e, el.id + ': not listed');
    assert.equal(e.sensitive, true, `${el.id}: not sensitive: ${JSON.stringify(e)}`);
    assert.ok(!('value' in e), `${el.id}: carries a value`);
    assert.equal(el.laesninger, 0, `${el.id}: the value was read`);
  }
  assert.equal(hentEl(svar, region).value, 'DK', 'two characters alone, with no digit hint, is not a code');
  assert.equal(hentEl(svar, bruger).value, 'anna', 'a sibling of a password with a long limit is an ordinary field');
});

test('K1: a password shown as text, or a card number without autocomplete, is sensitive under the names and words other languages use', async () => {
  const m = lavSide();
  const sager = [
    ['name pass', { name: 'pass' }, null], ['name pw', { name: 'pw' }, null], ['name mdp', { name: 'mdp' }, null],
    ['Swedish', { name: 'losenord' }, 'Lösenord'], ['Dutch', {}, 'Wachtwoord'], ['Spanish', {}, 'Contraseña'], ['French', {}, 'Mot de passe'], ['Norwegian', {}, 'Passord'],
    ['name ccnumber', { name: 'ccnumber', inputmode: 'numeric' }, 'Number'], ['name cc_number', { name: 'cc_number', inputmode: 'numeric' }, 'Number'], ['name pan', { name: 'pan', inputmode: 'numeric' }, 'Number'],
  ];
  const felter = sager.map(([hvad, attrs, etiket], i) => {
    const f = m.el('input', { id: 'x' + i, attrs: { type: 'text', ...attrs }, vaerdi: 'PW-MARKER-' + i });
    if (etiket) m.label(f, etiket);
    return [hvad, f];
  });
  m.el('input', { id: 'by', attrs: { 'aria-label': 'City' }, vaerdi: 'Aarhus' });
  const { svar } = await kort(m);
  for (const [hvad, f] of felter) {
    const e = hentEl(svar, f);
    assert.equal(e?.sensitive, true, `${hvad}: not sensitive: ${JSON.stringify(e)}`);
    assert.equal(f.laesninger, 0, `${hvad}: the value was read`);
  }
  assert.ok(!JSON.stringify(svar).includes('PW-MARKER'));
  assert.equal(svar.elements.find((e) => e.selector === '#by').value, 'Aarhus');
});

// ── the part of the page, the limit, the errors ────────────────────────────────────────────────────────────────────────────────

test('selector maps one part of the page; no match and a text selector are errors, never the whole page', async () => {
  const m = lavSide();
  const form = m.el('div', { id: 'form' });
  m.el('button', { id: 'i1', tekst: 'In' }, form);
  m.el('button', { id: 'ude', tekst: 'Out' });
  assert.deepEqual((await kort(m, { selector: '#form' })).svar.elements.map((e) => e.selector), ['#i1']);
  assert.deepEqual((await kort(m, { selector: '#i1' })).svar.elements.map((e) => e.selector), ['#i1'], 'the element itself is mapped when it is a control');
  const intet = (await kort(m, { selector: '#nope' })).svar;
  assert.equal(intet.ok, false); assert.match(intet.error, /^Element not found: #nope/); assert.ok(!intet.elements);
  const tekstvaelger = (await kort(m, { selector: 'text=Out' })).svar;
  assert.equal(tekstvaelger.ok, false); assert.equal(tekstvaelger.error, 'invalid-selector'); assert.ok(!tekstvaelger.elements);
});

test('over 200 elements the answer has the first 200, truncated: true and the real total, and says how to narrow it', async () => {
  const m = lavSide();
  for (let i = 0; i < 230; i++) m.el('button', { id: 'b' + i, tekst: 'Button ' + i });
  const { svar } = await kort(m);
  assert.equal(svar.count, 200);
  assert.equal(svar.total, 230);
  assert.equal(svar.truncated, true);
  assert.match(svar.note, /Showing 200 of 230 elements/);
  assert.match(svar.note, /selector/);
  assert.equal(svar.elements[199].selector, '#b199');
});

test('a tab that shows a browser page is refused before anything is read (the harness cannot hold such a tab, so the order is held in the source)', () => {
  const blok = caseBlok(KILDE, 'snapshot');
  const refus = blok.indexOf("tab.url.startsWith('chrome://')");
  assert.ok(refus > 0, 'the case does not refuse chrome:// pages');
  assert.ok(refus < blok.indexOf('indsproejt('), 'the page is read before the refusal');
});

// ── the lock of «Godkend login» and «Gem i nøglering» ──────────────────────────────────────────────────────────────────────────

test('a tab locked by browser_fill_secret answers tab-locked-for-secret and NOTHING is run in the page; another document ends the lock', async () => {
  const m = lavSide();
  // An ordinary field that happens to hold what the person typed: without the lock the map would carry it (the control below).
  m.el('input', { id: 'bruger', attrs: { type: 'text', 'aria-label': 'Username' }, vaerdi: SECRET });
  const { h, sat, tilbage } = lav(m);
  tilbage();                                // the card is filled in the harness's own page
  const fyldt = await fyldViaKort(h);
  assert.equal(fyldt.filled, true, JSON.stringify(fyldt));
  sat();
  const foer = h.side.exec.length;
  const laast = await h.send('snapshot', {});
  assert.equal(laast.error, 'tab-locked-for-secret', JSON.stringify(laast));
  assert.ok(!JSON.stringify(laast).includes(SECRET));
  assert.equal(h.side.exec.length, foer, 'something was run in the page on a locked tab');
  assert.equal(m.alle().find((e) => e.id === 'bruger').laesninger, 0, 'a field was read on a locked tab');
  // control: another document, no lock - the same call now reads the page
  h.nytDokument('doc-9');
  const fri = await h.send('snapshot', {});
  assert.equal(fri.ok, true, JSON.stringify(fri));
  assert.equal(fri.elements[0].value, SECRET, 'the control run did not show the value, so the lock above proved nothing');
});

test('the map is not the agent\'s own JavaScript: it does not mark the document, so a card for a secret can still be asked for afterwards', async () => {
  const m = lavSide();
  m.el('button', { id: 'go', tekst: 'Go' });
  const { h, sat, tilbage } = lav(m);
  const svar = await h.send('snapshot', {});
  assert.equal(svar.ok, true);
  tilbage();
  const fyldt = await fyldViaKort(h);
  assert.equal(fyldt.filled, true, 'the card was refused after a map: ' + JSON.stringify(fyldt));
  assert.notEqual(fyldt.error, 'document-not-clean');
  sat();
  assert.ok(!/markerAgentKode|agentKodeDok/.test(caseBlok(KILDE, 'snapshot')), 'the snapshot case marks the document');
  assert.ok(!/markerAgentKode|agentKodeDok/.test(funktionsKilde(KILDE, 'snapshotSide')));
});

test('the lock list names the tool, and the page function is self-contained (it is serialized into the page)', () => {
  assert.match(KILDE, /const LAESELAAS_METODER = new Set\(\[[^\]]*'snapshot'/, 'snapshot is not in the list of methods a locked tab refuses');
  const f = funktionsKilde(KILDE, 'snapshotSide');
  // a function that reads another name of the file does not survive being sent to a page: it must run with nothing but its own arguments
  for (const udefra of ['NOEGLERI_', 'SNAPSHOT_', 'HEMMELIG', 'agentKodeDok', 'chrome.']) assert.ok(!f.includes(udefra), `snapshotSide reads «${udefra}» from the file`);
  const svar = lavSide();
  svar.el('button', { id: 'a', tekst: 'A' });
  const ud = svar.koer(f, [5, null, 'x^', 'x^', 'x^', [['x^', '']]]);
  assert.equal(ud.elementer.length, 1);
});

// ── round 3 (Opus' review of fa512163): the map hides what the network reader of the same file hides - N1, N2, N3, K1, K2 ────────
// Each of these was red against fa512163: the map handed out a database address, a Bearer header, a user:password in an address, a JWT or a reset token in a link,
// the digits of a code in boxes with no maxlength, and it hid the day, month, hour, minute, guests and quantity of an ordinary form and every «keyword» search box.

const huset = () => indlaesUdvidelse().hent('netRensFritekst');   // the network reader (background.js): the measure of what must not be handed out
const LANG_JWT = 'eyJhbGciOiJSUzI1NiJ9.' + 'eyJzdWIiOiJ1c2VyIiwiZW1haWwiOiJhbm5hQGV4YW1wbGUuY29tIn0'.repeat(12) + '.LONGJWTSIGNATUREXYZ';   // the second dot stands after character 600
const ADRESSE = /^[a-z][a-z0-9+.-]*:\/\//i;
const efterK = (m, svar) => new Map(svar.elements.map((e) => [e.selector ? dyb(m, e.selector)?.k : undefined, e]));

test('N1 parity: what the network reader hides, the map does not hand out - in a field, in a name, in an address and in a selector', async () => {
  const net = huset();
  // [what it is, the text, the part of it that must not come out]. The first six are Opus' F1-b, F1-f, F1-h, F2-b, F2-c and F2-c2.
  const sager = [
    ['connection string', 'postgresql://postgres:Hunter2SecretPw@db.abc.internal:5432/railway', 'Hunter2SecretPw'],
    ['authorization header', 'Bearer 8f14e45fceea167a5a36dedd4bea2543c0ffee', '8f14e45fceea167a5a36dedd4bea2543c0ffee'],
    ['.env', 'DATABASE_URL=postgresql://app:S3cretPw77@db/app', 'S3cretPw77'],
    ['jwt in a path', 'https://x.example/auth/magic/eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1MTIzNDU2In0.SflKxwRJSMeKKF2QT4fwpM', 'SflKxwRJSMeKKF2QT4fwpM'],
    ['reset link', 'https://app.example.com/reset/MQ9f8e7d6c5b4aTOKENSTI', 'MQ9f8e7d6c5b4aTOKENSTI'],
    ['reset link, one segment', 'https://app.example.com/reset/9f8e7d6c5b4aTOKENSTI', '9f8e7d6c5b4aTOKENSTI'],
    ['basic header', 'Basic dXNlcjpwYXNzd29yZDEyMw==', 'dXNlcjpwYXNzd29yZDEyMw'],
    ['verify link, other case', 'https://app.example.com/Verify/ZmFrZXZlcmlmeXRva2Vu', 'ZmFrZXZlcmlmeXRva2Vu'],
    ['invite link', 'https://app.example.com/invite/abcDEF123456xyz', 'abcDEF123456xyz'],
    ['known key', 'sk_live_' + '51HAPIKEYLAEKxyz', '51HAPIKEYLAEKxyz'],
    ['long jwt', LANG_JWT, 'LONGJWTSIGNATUREXYZ'],
  ];
  const m = lavSide();
  for (const [hvad, streng, spor] of sager) {
    const ren = net(streng);
    assert.ok(ren !== streng && !ren.includes(spor), `${hvad}: the network reader does not hide it, so the case proves nothing: ${ren}`);
    const felt = m.el('input', { attrs: { type: 'text', readonly: '' }, readOnly: true, vaerdi: streng, k: 'felt:' + hvad });
    m.label(felt, 'Reference');
    const omraade = m.el('textarea', { vaerdi: streng, tekst: streng, k: 'omraade:' + hvad });
    m.label(omraade, 'Notes');
    m.el('input', { attrs: { type: 'text', 'aria-label': streng }, vaerdi: 'plain', k: 'navn:' + hvad });   // the text is the NAME of the field
    m.el('button', { tekst: streng, k: 'knap:' + hvad });                                                 // and the text of a button
    if (ADRESSE.test(streng)) m.el('a', { attrs: { href: streng }, tekst: 'Open', k: 'link:' + hvad });
  }
  const { svar } = await kort(m);
  const tekst = JSON.stringify(svar);
  const per = efterK(m, svar);
  assert.ok(!('no_selector' in svar), tekst.slice(0, 400));
  for (const [hvad, streng, spor] of sager) {
    assert.ok(!tekst.includes(spor), `«${hvad}»: «${spor}» stands in the answer`);
    for (const slags of ['felt', 'omraade', 'navn']) {
      const e = per.get(`${slags}:${hvad}`);
      assert.ok(e, `${slags}:${hvad}: not listed`);
      assert.equal(e.sensitive, true, `${slags}:${hvad}: the network reader hides this, the map does not mark it: ${JSON.stringify(e)}`);
      assert.ok(!('value' in e), `${slags}:${hvad}: carries a value`);
    }
    const knap = per.get('knap:' + hvad);
    assert.ok(knap, `knap:${hvad}: not listed`);
    assert.ok(!knap.name.includes(streng.slice(0, 40)), `knap:${hvad}: the name carries the start of the text: ${knap.name}`);   // a token that starts inside the cut of a name is not handed out as its first part
    if (ADRESSE.test(streng)) {
      const l = per.get('link:' + hvad);
      assert.ok(l, `link:${hvad}: not listed`);
      assert.ok(!('href' in l), `link:${hvad}: hands out an address the network reader hides: ${JSON.stringify(l)}`);
    }
  }
});

test('a mail, phone or text-message link has its address with its scheme, any other scheme has none, and every link keeps its selector', async () => {
  const m = lavSide();
  const LINKS = [
    ['mail', 'mailto:kontakt@firma.dk?subject=Hej', 'mailto:kontakt@firma.dk'],
    ['tel', 'tel:+4512345678', 'tel:+4512345678'],
    ['sms', 'sms:+4512345678?body=hej', 'sms:+4512345678'],
    ['web', 'https://andet.example/side?a=1', 'https://andet.example/side'],
    ['script', 'javascript:void(0)', undefined],
    ['data', 'data:text/plain,hej', undefined],
    ['app', 'slack://channel/general', undefined],
    ['blob', 'blob:https://x.example/3f2a', undefined],
    ['tom', 'mailto:', undefined],
  ];
  for (const [k, href] of LINKS) m.el('a', { attrs: { href }, tekst: 'Link ' + k, k });
  const { svar } = await kort(m);
  const per = Object.fromEntries(svar.elements.map((e) => [e.name.replace('Link ', ''), e]));
  for (const [k, , forventet] of LINKS) {
    assert.ok(per[k], `${k}: the link is not on the map`);
    assert.equal(per[k].href, forventet, k);
    assert.ok(per[k].selector, `${k}: no selector`);
  }
  assert.doesNotMatch(JSON.stringify(svar), /null[a-z+]/, 'an address without an origin must not start with the word null');
});

test('N1 links: a key in the path of a link - a JWT, a reset token, a password in the address - stays out of href and selector, relative or not; a short verify path and a plain page stay', async () => {
  const m = lavSide();
  m.el('a', { attrs: { href: '/reset/9f8e7d6c5b4aTOKENSTI' }, tekst: 'Reset', k: 'reset' });
  m.el('a', { attrs: { href: '/auth/magic/eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1MTIzNDU2In0.SflKxwRJSMeKKF2QT4fwpM' }, tekst: 'Log in', k: 'magic' });
  m.el('a', { attrs: { href: 'https://anna:Hunter2SecretPw@git.example/repo' }, tekst: 'Repo', k: 'repo' });
  m.el('a', { attrs: { href: '/verify/email' }, tekst: 'Verify email', k: 'verify' });
  m.el('a', { attrs: { href: '/pricing' }, tekst: 'Pricing', k: 'pris' });
  const { svar } = await kort(m);
  const tekst = JSON.stringify(svar);
  for (const spor of ['TOKENSTI', 'SflKxwRJ', 'Hunter2SecretPw']) assert.ok(!tekst.includes(spor), `«${spor}» stands in the answer: ${tekst}`);
  const per = efterK(m, svar);
  for (const k of ['reset', 'magic', 'repo']) { assert.ok(per.get(k), k + ': not listed'); assert.ok(!('href' in per.get(k)), k + ' has an href'); assert.match(per.get(k).selector, / > /, k + ': not the path of the element'); }
  assert.equal(per.get('verify').href, 'https://x.example/verify/email');
  assert.equal(per.get('verify').selector, 'a[href="/verify/email"]');
  assert.equal(per.get('pris').selector, 'a[href="/pricing"]');
});

test('N1 controls: what the network reader leaves alone, the map shows; what it hides - also a user in an address with no password (round 4) - the map does not hand out', async () => {
  const net = huset();
  const m = lavSide();
  const frie = [['a search text with the word bearer', 'bearer bonds 2026'], ['a page address', 'https://example.com/pricing'], ['a verify path with a short word after it', 'https://example.com/verify/email'], ['plain text', 'Aarhus'],
    ['a long page name with a dot after a confirm word', 'https://example.com/confirm/registration-details.html']];
  for (const [hvad, streng] of frie) {
    assert.equal(net(streng), streng, `${hvad}: the network reader changes it, so it is not a control`);
    const felt = m.el('input', { attrs: { type: 'text' }, vaerdi: streng, k: hvad });
    m.label(felt, 'Reference');
  }
  const bruger = 'https://anna@example.com/profile';
  assert.notEqual(net(bruger), bruger, 'premise: the network reader hides a user in an address');
  const b = m.el('input', { attrs: { type: 'text' }, vaerdi: bruger, k: 'bruger' });
  m.label(b, 'Website');
  const { svar } = await kort(m);
  const per = efterK(m, svar);
  for (const [hvad, streng] of frie) { assert.equal(per.get(hvad).value, streng, hvad); assert.ok(!('sensitive' in per.get(hvad)), hvad + ' is hidden'); }
  assert.equal(per.get('bruger').sensitive, true, 'the reader hides a user in an address, so the map does not hand it out (round 4: the second look uses the reader itself)');
  assert.ok(!('value' in per.get('bruger')));
});

test('N1 cost (K4): a name or an attribute of 40,000 characters in the shape of a JWT is read in well under a second', async () => {
  const m = lavSide();
  const lang = 'eyJaaaaa-'.repeat(4500);
  m.el('button', { attrs: { 'aria-label': lang, id: lang }, tekst: 'Go', k: 'lang' });
  m.el('input', { attrs: { type: 'text', placeholder: lang, name: lang, 'data-testid': lang }, vaerdi: lang, k: 'felt' });
  const { h } = lav(m);
  const t0 = Date.now();
  const svar = await h.send('snapshot', {});
  const ms = Date.now() - t0;
  assert.equal(svar.ok, true, JSON.stringify(svar).slice(0, 300));
  assert.ok(ms < 1500, `${ms} ms`);
});

test('N2: a digit box next to a box that says one-time-code is sensitive with no maxlength of its own; a username next to it is not, and boxes that each stand in their own container are not claimed', async () => {
  const m = lavSide();
  const raekke = (id, attrs) => {
    const d = m.el('div', { id });
    return [0, 1, 2, 3, 4, 5].map((i) => m.el('input', { id: `${id}${i}`, attrs: { 'aria-label': 'Digit ' + (i + 1), ...attrs, ...(i === 0 ? { autocomplete: 'one-time-code' } : {}) }, vaerdi: '739142'[i] }, d));
  };
  const a = raekke('a', { inputmode: 'numeric' });   // F4-a: a numeric keyboard, no maxlength (script keeps one character per box)
  const c = raekke('c', { type: 'number' });          // F4-c: number fields, no maxlength
  const side = m.el('div', { id: 'side' });
  const bruger = m.el('input', { id: 'bruger', attrs: { type: 'text', 'aria-label': 'Username' }, vaerdi: 'anna' }, side);
  m.el('input', { id: 'otp', attrs: { type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', 'aria-label': 'Digit' }, vaerdi: '123456' }, side);
  const langt = m.el('input', { id: 'langt', attrs: { inputmode: 'numeric', maxlength: '40', 'aria-label': 'Reference' }, vaerdi: '123456' }, side);
  // not claimed (stated in the CHANGELOG): letter boxes that each stand in a container of their own, and one SMS field that says nothing
  const egne = [0, 1, 2].map((i) => m.el('input', { id: 'egen' + i, attrs: { type: 'text', maxlength: '1', 'aria-label': 'Letter ' + (i + 1), ...(i === 0 ? { autocomplete: 'one-time-code' } : {}) }, vaerdi: 'XYZ'[i] }, m.el('div', {})));
  const { svar } = await kort(m);
  for (const el of [...a, ...c]) {
    const e = hentEl(svar, el);
    assert.ok(e, el.id + ': not listed');
    assert.equal(e.sensitive, true, `${el.id}: not sensitive: ${JSON.stringify(e)}`);
    assert.equal(el.laesninger, 0, `${el.id}: the value was read`);
  }
  assert.equal(hentEl(svar, bruger).value, 'anna', 'a text field with no digit hint next to a code box is an ordinary field');
  assert.equal(hentEl(svar, langt).value, '123456', 'a field with a limit of 40 is not a box of a code');
  assert.equal(hentEl(svar, egne[0]).sensitive, true);
  assert.equal(hentEl(svar, egne[1]).value, 'Y', 'a box in a container of its own is not found by its neighbours');
});

test('K1 (round 3): day, month, hour, minute, guests, quantity and MM/YY keep their values; a code in one-character boxes or in a group of unnamed pairs does not', async () => {
  const m = lavSide();
  const felt = (id, navn, attrs, v, foraeldre) => { const f = m.el('input', { id, attrs: { inputmode: 'numeric', ...attrs }, vaerdi: v }, foraeldre); m.label(f, navn, {}, foraeldre); return f; };
  const dato = m.el('div', { id: 'dob' });
  const booking = m.el('fieldset', { id: 'booking' });
  const synlige = [
    [felt('dd', 'Day', { maxlength: '2' }, '14', dato), '14'], [felt('mm', 'Month', { maxlength: '2' }, '12', dato), '12'], [felt('yy', 'Year', { maxlength: '4' }, '1990', dato), '1990'],
    [felt('hh', 'Hour', { maxlength: '2' }, '18', booking), '18'], [felt('mi', 'Minute', { maxlength: '2' }, '30', booking), '30'],
  ];
  for (const [id, navn, v, foraeldre] of [['gu', 'Guests', '4', booking], ['qty', 'Quantity', '2', m.el('fieldset', { id: 'order' })]]) {   // number fields: no keyboard hint, the type says it
    const f = m.el('input', { id, attrs: { type: 'number', maxlength: '2' }, vaerdi: v }, foraeldre);
    m.label(f, navn, {}, foraeldre);
    synlige.push([f, v]);
  }
  const udloeb = m.el('span', { id: 'exp' });
  for (const [id, ph, v] of [['expmm', 'MM', '09'], ['expyy', 'YY', '28']]) synlige.push([m.el('input', { id, attrs: { inputmode: 'numeric', maxlength: '2', placeholder: ph }, vaerdi: v }, udloeb), v]);
  const sms = m.el('div', { id: 'sms' });
  const skjulte = [0, 1, 2, 3, 4, 5].map((i) => m.el('input', { id: 'sms' + i, attrs: { inputmode: 'numeric', maxlength: '1' }, vaerdi: '739142'[i] }, sms));
  const par = m.el('div', { id: 'par' });
  skjulte.push(...[0, 1, 2].map((i) => m.el('input', { id: 'par' + i, attrs: { inputmode: 'numeric', maxlength: '2', 'aria-label': 'Pair ' + (i + 1) }, vaerdi: ['12', '34', '56'][i] }, par)));
  const unavngivne = m.el('div', { id: 'una' });
  skjulte.push(...[0, 1, 2].map((i) => m.el('input', { id: 'una' + i, attrs: { inputmode: 'numeric', maxlength: '2' }, vaerdi: ['78', '90', '12'][i] }, unavngivne)));
  const unavngivet = m.el('div', { id: 'dm' });
  for (const [id, v] of [['dm0', '24'], ['dm1', '12']]) synlige.push([m.el('input', { id, attrs: { inputmode: 'numeric', maxlength: '2' }, vaerdi: v }, unavngivet), v]);   // two boxes, even with no names, are not a group
  const { svar } = await kort(m);
  for (const [el, v] of synlige) { const e = hentEl(svar, el); assert.equal(e?.value, v, `${el.id}: ${JSON.stringify(e)}`); assert.ok(!('sensitive' in e), el.id + ' is hidden'); }
  for (const el of skjulte) { const e = hentEl(svar, el); assert.equal(e?.sensitive, true, `${el.id}: ${JSON.stringify(e)}`); assert.equal(el.laesninger, 0, `${el.id}: the value was read`); }
});

test('K2 (round 3): a keyword or keyboard field is shown; an API key, a licence key and a key field are hidden', async () => {
  const m = lavSide();
  const felter = [['Keywords', 'python', true], ['Enter a keyword', 'forbrugeragent', true], ['Keyboard layout', 'dvorak', true], ['API key', 'AAAA-1', false], ['Licence key', 'BBBB-2', false], ['Keys', 'CCCC-3', false]];
  const el = felter.map(([navn, v]) => { const f = m.el('input', { attrs: { type: 'text' }, vaerdi: v }); m.label(f, navn); return f; });
  const { svar } = await kort(m);
  svar.elements.forEach((e, i) => {
    const [navn, v, synlig] = felter[i];
    if (synlig) assert.equal(e.value, v, navn); else { assert.equal(e.sensitive, true, navn); assert.ok(!('value' in e), navn); assert.equal(el[i].laesninger, 0, navn + ': the value was read'); }
  });
});

test('N3: the flow row #snapshot-klik is «not required», not a failure, against a published extension older than 1.37 - and runs as a row otherwise (nothing is run in a browser here)', async () => {
  const run = readFileSync(join(ROD, 'test/flow/run.mjs'), 'utf8');
  const a = run.indexOf("if (NYE.has('browser_snapshot'))");
  assert.ok(a > 0, 'the row #snapshot-klik does not look at NYE (the tools the published extension is too old for)');
  const b = run.indexOf('\n  });', a);
  const stykke = run.slice(a, b + 6);
  assert.equal(run.split("proev('#snapshot-klik'").length - 1, 1, 'the row exists once');
  assert.ok(stykke.includes("proev('#snapshot-klik'"), 'the row is run outside the choice');
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
  const valg = async (nye) => {
    const log = [];
    // the row's own body needs a browser: proev is a stand-in that records the name and does not run it
    const proev = async (navn) => { log.push(['proev', navn]); };
    const ikkeKraevet = (navn, grund) => { log.push(['ikkeKraevet', navn]); assert.ok(String(grund).length > 20, 'the reason is empty'); };
    await new AsyncFunction('NYE', 'proev', 'ikkeKraevet', 'kald', 'skalVaere', 'status', stykke)(new Set(nye), proev, ikkeKraevet, null, null, null);
    return log;
  };
  assert.deepEqual(await valg(['browser_snapshot', 'browser_fill_secret']), [['ikkeKraevet', '#snapshot-klik']], 'an extension older than 1.37: not required');
  assert.deepEqual(await valg([]), [['proev', '#snapshot-klik']], 'the candidate\'s own extension: the row runs');
  assert.deepEqual(await valg(['browser_fill_secret']), [['proev', '#snapshot-klik']], 'an extension that lacks other tools only: the row runs');
  // why the row cannot simply be tried: its first call is browser_snapshot, whose honest no is accepted under the row of that name only
  const besked = 'Error: browser_snapshot exists in this server, but not in your Chrome extension.\n\nThe server can get a newer npm version at startup.';
  const nye = new Set(['browser_snapshot']);
  assert.equal(godtagNej({ navn: 'browser_snapshot', besked, nye }), true);
  assert.equal(godtagNej({ navn: '#snapshot-klik', besked, nye }), false);
});

test('F3 (round 3): the text of a field that holds a key is still what its name must not copy - a name that is a piece of that text is dropped', async () => {
  const m = lavSide();
  const felt = m.el('textarea', { id: 'k1', attrs: { name: 'client_secret', 'aria-label': 'notakey_51HAPI' }, tekst: 'notakey_51HAPIKEYLAEKxyz', vaerdi: 'notakey_51HAPIKEYLAEKxyz' });
  const { svar } = await kort(m);
  const e = hentEl(svar, felt);
  assert.equal(e.sensitive, true);
  assert.ok(!JSON.stringify(svar).includes('notakey_51HAPI'), 'a piece of the key stands in the answer: ' + JSON.stringify(svar));
  assert.equal(e.name, 'client_secret', 'the name attribute stands in for it');
});
