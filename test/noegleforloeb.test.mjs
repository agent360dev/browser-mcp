/**
 * 1.37 (row 9.5b): the key flow keeps what row 9.5 promises (fuld-review 1.37: A1-A4, B3, B8, B1, C1-C7 and the cheap text findings of C).
 *
 * Row 9.5 promised that a key a page shows ends in the macOS keychain «and never reaches the agent». The flow the server itself advised did the opposite:
 * browser_extract_token sent the agent to browser_get_page_content or browser_screenshot to find the element, and both put the key in the conversation, while
 * browser_snapshot listed only what can be acted on, so a `<code>glpat-…</code>` was not on the map and no selector could be had without reading the key.
 *
 * What is held here (each can go red; mutants are in the report, one line each):
 *  1. browser_snapshot lists an element whose own text looks like a key with role «secret», sensitive: true and a selector browser_click and
 *     browser_secret_to_keychain resolve to that element, with a name from an associated label or attribute and never the key; a field whose value looks like a key is sensitive
 *     and has no value. NO 8 characters of the key stand anywhere in the answer. Ordinary text is not «secret». The mirror in mcp-server/extension is the same.
 *  2. browser_extract_token (answer, definition, provider texts), the server's instructions and the pages say: find the element with browser_snapshot; do not
 *     read or photograph a page that shows a key; macOS only, elsewhere the person copies the key.
 *  3. ONE promise sentence on every surface, and what the code does not promise is not promised (the old «never reaches you» texts are gone).
 *  4. An extension older than 1.37 gets an honest answer (browser_ask_user and browser_fill, and the value then goes through the conversation).
 *  5. The F13 guard finds the server's files itself; the tools page adds up; the migration page counts our browser_snapshot; the tagline says what 1.37 does;
 *     the tab guard says it needs 1.37; CHANGELOG says what the answer holds; llms.txt names the new things.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { readFileSync, existsSync, mkdtempSync, writeFileSync, rmSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROD } from './hjaelp/udvidelses-sele.mjs';
import { lavHarness } from './hjaelp/hemmelig-sele.mjs';
import { lavSide, funktionsKilde } from './hjaelp/snapshot-dom.mjs';
import { serverFiler } from './hjaelp/server-filer.mjs';
import { TOOLS, PROVIDER_PAGES } from '../mcp-server/tools.js';

const laes = (f) => readFileSync(join(ROD, f), 'utf8');
const BG = laes('extension/background.js');
const INDEX = laes('mcp-server/index.js');

/** The text of a file or a page as a reader sees it: no backticks, no tags, no entities, no line breaks. */
const laest = (t) => String(t)
  .replace(/<[^>]+>/g, '')
  .replace(/&#x27;|&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
  .replace(/\\'/g, "'").replace(/`/g, '').replace(/\s+/g, ' ');

// ── the page model ────────────────────────────────────────────────────────────────────────────────────────────────────────────

function lav(side) {
  const h = lavHarness({ rig: true });
  Object.assign(h.u.ctx, side.globaler());
  return h;
}
const kort = async (side, params = {}) => lav(side).send('snapshot', params);
const dyb = (side, s) => {   // the lookup browser_click makes for a CSS selector: the document first, then open shadow roots
  const find = (r) => { const e = r.querySelector(s); if (e) return e; for (const n of r.querySelectorAll('*')) if (n.shadowRoot) { const f = find(n.shadowRoot); if (f) return f; } return null; };
  return find(side.document);
};
/** The first 8 characters in a row of `noegle` that stand in `tekst`, or null. */
const delAf = (tekst, noegle, n = 8) => { for (let i = 0; i + n <= noegle.length; i++) if (tekst.includes(noegle.slice(i, i + n))) return noegle.slice(i, i + n); return null; };
let rektY = 0;
const rect = () => { rektY += 40; return [10, rektY, 300, 30]; };   // every element has a box of its own, so nothing lies over anything

const KEY = 'glpat-' + 'AbCdEfGhIjKlMnOpQrStUvWxYz01234567';
const KEY_SK = 'sk_live_' + '51MarkerX9fZqLw83Hd2Kp77Yt';
const KEY_HEX = '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08';   // no known prefix: 64 characters, letters and digits
const KEY_B64 = 'Zm9vYmFyMTIzNDU2Nzg5MEFCQ0RFRkdISUpLTE1O';

/** The page a provider shows: a heading, the key in a code element, a Copy button that holds the key as its text to copy. */
function noeglesiden(noegle = KEY) {
  const m = lavSide();
  m.el('h2', { id: 'overskrift', tekst: 'Personal access token', rect: rect(), k: 'h' });
  m.el('code', { id: 'tok', attrs: { 'aria-labelledby': 'overskrift' }, tekst: noegle, rect: rect(), k: 'tok' });
  m.el('button', { id: 'copy', tekst: 'Copy', attrs: { 'data-clipboard-text': noegle }, rect: rect(), k: 'copy' });
  return m;
}

// ── (a) the element that shows a key is on the map, with a selector and sensitive: true, never the key ────────────────────────────

test('(a) a <code> with a glpat- key and a Copy button: the map has the element as «secret», sensitive, and its selector finds exactly that element', async () => {
  const m = noeglesiden();
  const svar = await kort(m);
  assert.equal(svar.ok, true, JSON.stringify(svar));
  const e = svar.elements.find((x) => x.role === 'secret');
  assert.ok(e, 'the element that shows the key is not on the map: ' + JSON.stringify(svar.elements));
  assert.equal(e.sensitive, true);
  assert.equal(e.selector, '#tok');
  assert.equal(dyb(m, e.selector), m.alle().find((x) => x.k === 'tok'), 'the selector does not reach the element that shows the key');
  assert.ok(!('value' in e), 'a value stands on the element');
  assert.equal(e.name, 'Personal access token', 'the name comes from the heading associated by aria-labelledby');
  const knap = svar.elements.find((x) => x.name === 'Copy');
  assert.ok(knap && knap.role === 'button', 'the Copy button is gone from the map');
  assert.equal(svar.count, 2);
});

test('(a2) the same without an id: the selector is a path, and it still reaches the element that shows the key', async () => {
  const m = lavSide();
  const boks = m.el('div', { rect: rect() });
  m.el('span', { id: 'api-key-label', tekst: 'API key', rect: rect() }, boks);
  m.el('code', { attrs: { 'aria-labelledby': 'api-key-label' }, tekst: KEY_HEX, rect: rect(), k: 'tok' }, boks);
  const svar = await kort(m);
  const e = svar.elements.find((x) => x.role === 'secret');
  assert.ok(e && e.selector, JSON.stringify(svar));
  assert.equal(dyb(m, e.selector), m.alle().find((x) => x.k === 'tok'));
  assert.equal(e.name, 'API key');
});

// ── (b) no 8 characters of the key stand anywhere in the answer ───────────────────────────────────────────────────────────────

test('(b) no part of the key of 8 characters or more stands anywhere in the answer, for any place the page shows a key', async () => {
  const m = lavSide();
  const nogler = [KEY, KEY_SK, KEY_HEX, KEY_B64, 'xapp-' + '1-A0123456789-0123456789-abcdef0123456789', 'AIzaSyExampleValue0123456789'];
  m.el('h2', { tekst: 'Credentials', rect: rect() });
  nogler.forEach((n, i) => {
    m.el('code', { id: `c${i}`, tekst: n, rect: rect() });                                                      // a code element
    m.el('td', { tekst: n, rect: rect() });                                                                    // a table cell
    m.el('button', { tekst: n, attrs: { 'data-clipboard-text': n }, rect: rect() });                           // a button that shows the key
    const f = m.el('input', { attrs: { type: 'text', readonly: '' }, vaerdi: n, readOnly: true, rect: rect() }); // a read-only field
    m.label(f, `Field ${i}`);
    m.el('textarea', { attrs: { 'aria-label': `Area ${i}` }, vaerdi: n, rect: rect() });                       // a text area
    m.el('a', { attrs: { href: `/keys/${n}` }, tekst: n, rect: rect() });                                      // a link whose text and address are the key
    m.el('div', { attrs: { role: 'button', 'aria-label': n, tabindex: '0' }, tekst: 'x', rect: rect() });      // a name that is the key
  });
  const svar = await kort(m);
  const tekst = JSON.stringify(svar);
  for (const n of nogler) {
    const del = delAf(tekst, n);
    assert.equal(del, null, `«${del}» of the key ${n.slice(0, 8)}… stands in the answer: ${tekst}`);
  }
  assert.ok(svar.elements.filter((e) => e.role === 'secret').length >= nogler.length, 'the elements that show the keys are not all on the map');
  for (const e of svar.elements.filter((x) => x.role === 'secret')) assert.equal(e.sensitive, true);
});

// ── (c) a field whose value looks like a key ──────────────────────────────────────────────────────────────────────────────────

test('(c) a read-only field with an sk_live_ key is sensitive and has no value; so is a field with a key that has no known prefix, also an editable one and a text area', async () => {
  const m = lavSide();
  const a = m.el('input', { id: 'ro', attrs: { type: 'text', readonly: '' }, vaerdi: KEY_SK, readOnly: true, rect: rect() });
  m.label(a, 'Publishable thing');
  const b = m.el('input', { id: 'hex', attrs: { type: 'text', readonly: '' }, vaerdi: KEY_HEX, readOnly: true, rect: rect() });
  m.label(b, 'Checksum');
  const c = m.el('input', { id: 'redig', attrs: { type: 'text' }, vaerdi: KEY_B64, rect: rect() });
  m.label(c, 'Notes');
  m.el('textarea', { id: 'omr', attrs: { 'aria-label': 'Pasted' }, vaerdi: KEY_HEX, readOnly: true, rect: rect() });
  const d = m.el('input', { id: 'by', attrs: { type: 'text' }, vaerdi: 'Aarhus', rect: rect() });
  m.label(d, 'City');
  m.el('textarea', { id: 'saetning', attrs: { 'aria-label': 'Message' }, vaerdi: 'Please call me back tomorrow morning.', rect: rect() });
  const svar = await kort(m);
  const tekst = JSON.stringify(svar);
  for (const id of ['ro', 'hex', 'redig', 'omr']) {
    const e = svar.elements.find((x) => x.selector === '#' + id);
    assert.ok(e, `${id} is not on the map`);
    assert.equal(e.sensitive, true, `${id}: not sensitive`);
    assert.ok(!('value' in e), `${id}: carries a value`);
    assert.equal(e.role, 'textbox', `${id}: the role of a field stays textbox`);
  }
  assert.equal(svar.elements.find((x) => x.selector === '#ro').readonly, true);
  for (const n of [KEY_SK, KEY_HEX, KEY_B64]) assert.equal(delAf(tekst, n), null, `a part of ${n.slice(0, 8)}… stands in the answer`);
  assert.equal(svar.elements.find((x) => x.selector === '#by').value, 'Aarhus', 'an ordinary field shows its value');
  assert.equal(svar.elements.find((x) => x.selector === '#saetning').value, 'Please call me back tomorrow morning.', 'a sentence in a field is shown');
  assert.ok(!('sensitive' in svar.elements.find((x) => x.selector === '#by')));
});

// ── the shape of a key ────────────────────────────────────────────────────────────────────────────────────────────────────────

const PRAEFIKSER = ['sk_live_', 'sk_test_', 'rk_live_', 'rk_test_', 'ghp_', 'github_pat_', 'gho_', 'xoxb-', 'xoxp-', 'xapp-', 'shpat_', 'shpss_', 'AKIA', 'AIza', 'eyJ', 'pat-', 'glpat-'];

test('(c2) every known prefix makes a single word a key, also a short one (12-19 characters) that the general shape would not take', async () => {
  const m = lavSide();
  for (const [i, p] of PRAEFIKSER.entries()) m.el('code', { id: `p${i}`, tekst: p + 'Zq81Lm4Xr2', rect: rect() });
  const svar = await kort(m);
  for (const [i, p] of PRAEFIKSER.entries()) {
    const e = svar.elements.find((x) => x.selector === `#p${i}`);
    assert.ok(e && e.role === 'secret' && e.sensitive === true, `${p}: not on the map as a secret: ${JSON.stringify(svar.elements.map((x) => x.selector))}`);
  }
  assert.equal(delAf(JSON.stringify(svar), 'Zq81Lm4Xr2', 8), null);
});

test('(c3) the general shape: one word of 20 characters or more (no upper limit: 513, 600 and 2000 are keys too) from A-Z a-z 0-9 _ - . / + = : with letters AND digits; the edges are held', async () => {
  const m = lavSide();
  const ja = { j20: 'a1'.repeat(10), j512: 'a1'.repeat(256), j513: 'a1'.repeat(256) + 'a', j600: 'Ab9' + 'xY7z'.repeat(150), j2000: 'a1'.repeat(1000), jBlandet: 'ab-cd.ef/gh+ij=kl:mn_12', jTegn: 'Zm9v+YmFy/MTIz=NDU2Nzg5' };
  const nej = { n19: 'a1'.repeat(9) + 'a', nMellemrum: 'a1b2c3d4e5f6 a1b2c3d4e5f6', nAt: 'name1234567890123456@example.com', nTilde: 'a1b2c3d4e5f6~a1b2c3d4e5f6' };
  for (const [k, v] of Object.entries({ ...ja, ...nej })) m.el('code', { id: k, tekst: v, rect: rect() });
  const svar = await kort(m);
  for (const k of Object.keys(ja)) assert.ok(svar.elements.find((x) => x.selector === '#' + k && x.role === 'secret'), `${k} is not a secret`);
  for (const k of Object.keys(nej)) assert.ok(!svar.elements.find((x) => x.selector === '#' + k), `${k} is a secret`);
});

// ── (d) ordinary text is not a key ────────────────────────────────────────────────────────────────────────────────────────────

test('(d) a sentence, a word of 25 letters, a number of 25 digits and a phrase with spaces are not «secret»: a key has letters AND digits and no spaces', async () => {
  const m = lavSide();
  // A sentence has spaces. A word of 25 letters has no digit (a long word is a word). 25 digits have no letter (an order number or a card number is not a key
  // and has a field of its own). «Order 12345 shipped today» has letters and digits in 25 characters, but spaces: this is the one that tells a rule that lets spaces in.
  for (const [i, t] of ['Your order has been shipped and will arrive soon.', 'abcdefghijklmnopqrstuvwxy', '1234567890123456789012345', 'Order 12345 shipped today', 'Dashboard', 'v2.1.0'].entries()) {
    m.el(i % 2 ? 'span' : 'p', { id: `t${i}`, tekst: t, rect: rect() });
  }
  m.el('code', { id: 'skjult', tekst: KEY, ingen: true, rect: rect() });   // not shown: not listed
  const svar = await kort(m);
  assert.deepEqual(svar.elements, [], 'ordinary text or a hidden key stands on the map: ' + JSON.stringify(svar.elements));
});

test('(d2) a key in a button or a link keeps its role, is sensitive and has no name from the key; the name is not the key', async () => {
  const m = lavSide();
  m.el('button', { id: 'kopi', tekst: KEY_HEX, rect: rect() });
  m.el('a', { id: 'lank', attrs: { href: '/docs' }, tekst: KEY, rect: rect() });
  const svar = await kort(m);
  const b = svar.elements.find((x) => x.selector === '#kopi'), l = svar.elements.find((x) => x.selector === '#lank');
  assert.ok(b && b.role === 'button' && b.sensitive === true, JSON.stringify(b));
  assert.ok(l && l.role === 'link' && l.sensitive === true, JSON.stringify(l));
  assert.equal(delAf(JSON.stringify(svar), KEY_HEX), null);
  assert.equal(delAf(JSON.stringify(svar), KEY), null);
});

// ── the name of the element that shows a key ──────────────────────────────────────────────────────────────────────────────────

test('(e0) explicit labels name a secret element, unassociated nearby text falls back to its ID, and its own text stays hidden', async () => {
  const m = lavSide();
  m.el('code', { id: 'a1', attrs: { 'aria-label': 'Secret key' }, tekst: KEY_HEX, rect: rect() });
  m.el('label', { attrs: { for: 'a2' }, tekst: 'Client secret', rect: rect() });
  m.el('code', { id: 'a2', tekst: KEY_B64, rect: rect() });
  const boks = m.el('div', { tekst: 'Access token:', rect: rect() });
  m.el('code', { id: 'a3', tekst: KEY, rect: rect() }, boks);
  m.el('code', { id: 'a4', tekst: KEY_HEX.toUpperCase(), rect: rect() });       // nothing around it that says what it is
  m.el('hr', { rect: rect() });
  m.el('code', { id: 'a5', attrs: { 'aria-label': KEY_HEX }, tekst: KEY_HEX, rect: rect() });   // the label itself is the key
  const svar = await kort(m);
  const navn = (id) => svar.elements.find((x) => x.selector === '#' + id)?.name;
  assert.equal(navn('a1'), 'Secret key');
  assert.equal(navn('a2'), 'Client secret');
  assert.equal(navn('a3'), 'a3', 'unassociated parent text is ignored and the name falls back to the ID');
  assert.ok(!navn('a4') || !/[0-9A-F]{8}/.test(navn('a4')), `a4: ${navn('a4')}`);
  assert.ok(!navn('a5') || delAf(navn('a5'), KEY_HEX) === null, `a5: ${navn('a5')}`);
  assert.equal(delAf(JSON.stringify(svar), KEY_HEX), null);
  assert.equal(delAf(JSON.stringify(svar), KEY_HEX.toUpperCase()), null);
});

// ── the mirror ────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('(g0) the copy of the extension that the npm package ships holds the same code: background.js, popup.js, popup.html and the manifest are byte for byte the same', () => {
  for (const f of ['background.js', 'popup.js', 'popup.html', 'manifest.json']) {
    assert.equal(laes(`mcp-server/extension/${f}`), laes(`extension/${f}`), `mcp-server/extension/${f} differs from extension/${f}`);
  }
  const mirror = funktionsKilde(laes('mcp-server/extension/background.js'), 'snapshotSide');
  assert.equal(mirror, funktionsKilde(BG, 'snapshotSide'));
  assert.match(mirror, /'secret'/, 'the mirror\'s page function does not know the role secret');
});

// ── (e) browser_extract_token and the rest of the advice ──────────────────────────────────────────────────────────────────────

function udtraek(kilde, navn) {
  const start = kilde.search(new RegExp(`(?:async )?function ${navn}\\(`));
  if (start === -1) throw new Error(`${navn}() is not in the source`);
  let dybde = 0, i = kilde.indexOf(') {', start) + 2;   // the body, not a default value like `ekstra = {}` in the parameter list
  for (; i < kilde.length; i++) {
    if (kilde[i] === '{') dybde++;
    else if (kilde[i] === '}' && --dybde === 0) break;
  }
  return kilde.slice(start, i + 1);
}
const konstant = (kilde, navn) => {   // `const NAVN = {...};` up to the first closing brace at column 0
  const a = kilde.indexOf(`const ${navn} = `);
  if (a < 0) throw new Error(`const ${navn} is not in the source`);
  return kilde.slice(a, kilde.indexOf('\n};', a) + 3);
};
async function extractToken(provider) {
  const kilde = udtraek(INDEX, 'handleExtractToken');
  const f = new Function('PROVIDER_PAGES', 'sendToExtension', `${kilde}\nreturn handleExtractToken;`)(PROVIDER_PAGES, async () => ({ ok: true, title: 'A page' }));
  const svar = await f({ provider }, undefined);
  return svar.content.map((c) => c.text).join('\n');
}

test('(e) the answer of browser_extract_token names browser_snapshot, never sends the agent to read or photograph the page, and says what to do without a keychain', async () => {
  for (const provider of ['stripe', 'pipedrive', 'calendly', 'ukendt-udbyder']) {
    const t = await extractToken(provider);
    assert.match(t, /browser_snapshot/, `${provider}: the answer does not name browser_snapshot`);
    assert.match(t, /sensitive: true/, `${provider}: the answer does not say how the key shows up`);
    assert.match(t, /browser_secret_to_keychain/, provider);
    assert.match(t, /key is missing from the map or the keychain tool refuses the element, ask the person to copy the key/, provider);
    assert.doesNotMatch(t, /(?:use|with) browser_get_page_content or browser_screenshot/i, `${provider}: the old way`);
    assert.doesNotMatch(t, /never reaches you/i, `${provider}: the unconditional promise`);
    assert.doesNotMatch(t, /extract tokens[^.]*manually/i, `${provider}: «extract tokens manually»`);
    // browser_get_page_content and browser_screenshot may be named, but only as what NOT to use on a page that shows a key.
    for (const m of t.matchAll(/browser_get_page_content|browser_screenshot/g)) {
      assert.match(t.slice(Math.max(0, m.index - 140), m.index + 140), /show(?:s)? (?:you )?the key|do not|never|not on a page/i, `${provider}: ${m[0]} is named without a warning: ${t}`);
    }
    // macOS only, and then the person copies the key (point 9).
    assert.match(t, /macOS/, `${provider}: the answer does not say the keychain step is macOS only`);
    assert.match(t, /person[^.]*cop(?:y|ies)|cop(?:y|ies)[^.]*person/i, `${provider}: the answer does not say who copies the key elsewhere`);
  }
});

test('(e2) the texts of the providers do not tell the agent to copy a key, and the tool\'s definition points to browser_snapshot', () => {
  for (const [namn, p] of Object.entries(PROVIDER_PAGES)) assert.doesNotMatch(p.instructions, /\bcopy\b/i, `${namn}: «${p.instructions}»`);
  const d = TOOLS.find((x) => x.name === 'browser_extract_token').description;
  assert.match(d, /browser_snapshot/);
  assert.match(d, /browser_secret_to_keychain/);
  assert.doesNotMatch(d, /find the key with browser_get_page_content/);
  assert.doesNotMatch(d, /read the page yourself/);
  assert.match(d, /reads nothing itself/);
  assert.match(d, /Unknown provider/);
  const snap = TOOLS.find((x) => x.name === 'browser_snapshot').description;
  assert.match(snap, /role secret/);
  assert.match(snap, /has sensitive: true and its value is not read/);
  assert.match(snap, /Needs extension 1\.38 or newer\./);
});

function instruktioner() {
  const a = INDEX.indexOf('const INSTRUCTIONS = `');
  return INDEX.slice(a, INDEX.indexOf('`;\n', a));
}

test('(e3) the server\'s instructions: find the key\'s element with browser_snapshot, do not read the page, macOS only, and what an older extension does', () => {
  const t = instruktioner();
  const nogle = t.slice(t.indexOf('Use browser_secret_to_keychain for a key a page shows'), t.indexOf('Use browser_ask_user'));
  assert.ok(nogle.length > 100, 'the keychain bullet is not found');
  assert.match(nogle, /browser_snapshot/);
  assert.match(nogle, /sensitive: true/);
  assert.match(nogle, /browser_get_page_content/);
  assert.match(nogle, /do not read|never read|do not take/i);
  assert.match(nogle, /macOS only|only on macOS/i);
  assert.match(nogle, /key is missing from the map or the keychain tool refuses the element, ask the person to copy the key/);
  assert.doesNotMatch(nogle, /The value never reaches you/);
  assert.doesNotMatch(t, /use browser_get_page_content or browser_screenshot to find/i);
});

// ── (h) an extension older than 1.37 ──────────────────────────────────────────────────────────────────────────────────────────

test('N8: an extension without snapshot suggests that the person copy the key', () => {
  const source = `${konstant(INDEX, 'ERSTATNINGER')}
${udtraek(INDEX, 'forklarSkaevhed')}
return forklarSkaevhed;`;
  const explain = new Function('activeConnection', 'PKG_VERSION', source)(() => null, '1.37.0');
  assert.match(explain('Unknown method: snapshot'), /Until then: if you need a key shown on the page, ask the person to copy it/);
});

test('(h) the answer for an extension without browser_fill_secret says what to do meanwhile: browser_ask_user with a password field, browser_fill, and that the value then goes through the conversation', () => {
  const kilde = `${udtraek(INDEX, 'hemmeligSvarTekst')}\n${udtraek(INDEX, 'hemmeligAfbrudt')}\nreturn hemmeligAfbrudt;`;
  const svar = new Function(kilde)()(new Error('Unknown method: fill_secret'));
  const j = JSON.parse(svar.content[0].text);
  assert.equal(j.error, 'extension-too-old-for-fill-secret');
  assert.equal(j.filled, false);
  assert.equal(j.sent, false);
  assert.match(j.note, /Update the extension/);
  assert.match(j.note, /browser_ask_user/, 'the answer does not name the way meanwhile');
  assert.match(j.note, /password/);
  assert.match(j.note, /browser_fill/);
  assert.match(j.note, /through this conversation|in this conversation/, 'the answer does not say that the value goes through the conversation');
  assert.ok(j.note.length <= 700);
});

test('(h2) the instructions make the same exception in one sentence; browser_secret_to_keychain with an old extension gets an honest answer too', () => {
  const t = instruktioner();
  const fill = t.slice(t.indexOf('Use browser_fill_secret for a password'), t.indexOf('Use browser_secret_to_keychain'));
  assert.match(fill, /Never ask for a password or code with browser_ask_user/);
  assert.match(fill, /older than 1\.38/);
  assert.match(fill, /extension-too-old-for-fill-secret/);
  assert.match(fill, /browser_ask_user[^.]*browser_fill\b/);
  assert.match(fill, /conversation/);
  const noter = konstant(INDEX, 'NOEGLERI_NOTER');
  const k = `${noter}\n${udtraek(INDEX, 'hemmeligSvarTekst')}\n${udtraek(INDEX, 'noegleriFejl')}\n${udtraek(INDEX, 'noegleriAfbrudt')}\nreturn noegleriAfbrudt;`;
  const j = JSON.parse(new Function(k)()(new Error('Unknown method: secret_to_keychain')).content[0].text);
  assert.equal(j.error, 'extension-too-old-for-keychain');
  assert.equal(j.saved, false);
  assert.match(j.note, /Update the extension/);
  assert.match(j.note, /person/);
  assert.match(j.note, /conversation/, 'the answer does not say what reading the key out of the page means');
  assert.ok(j.note.length <= 700);
  const mac = new Function(`${noter}\nreturn NOEGLERI_NOTER;`)()['unsupported-platform'];
  assert.match(mac, /macOS only/);
  assert.match(mac, /person[^.]*cop(?:y|ies)/i);
});

// ── (f) one promise sentence, on every surface ────────────────────────────────────────────────────────────────────────────────

const LOEFTE = 'browser_secret_to_keychain never puts the value in its answer or its logs. browser_snapshot hides what looks like a key, so an agent that finds the element with it ' +
  'does not see the value; a key it does not recognize (for example one under 20 characters in a field, or one in the address or title of the page itself) can still stand there. ' +
  'An agent that reads the page with browser_get_page_content or a screenshot sees the key.';
const FLADER = ['CHANGELOG.md', 'README.md', 'mcp-server/README.md', 'content/browsermcp-docs-tools.md', 'docs/docs/tools/index.html', 'extension/popup.js', 'mcp-server/extension/popup.js', 'docs/llms.txt'];

test('(f) the promise sentence stands word for word on every surface (CHANGELOG, both READMEs, the tools page and its source, both popup.js, llms.txt)', () => {
  const mangler = FLADER.filter((f) => !laest(laes(f)).includes(LOEFTE));
  assert.deepEqual(mangler, [], `these surfaces do not say the promise sentence:\n${mangler.join('\n')}`);
});

test('(f2) the old promises are gone: «the agent never gets it» on the keychain, «never sees the value» in the popup, «the key never reaches you»', () => {
  const alt = FLADER.concat(['mcp-server/index.js', 'mcp-server/tools.js']).map((f) => [f, laest(laes(f))]);
  const forbudt = [
    [/keychain, and the agent never gets it/, 'CHANGELOG headline of the keychain row'],
    [/The agent never sees the value: it goes from the page to your keychain/, 'popup card'],
    [/the key never reaches you/i, 'extract_token answer'],
    [/find the key with browser_get_page_content or browser_screenshot/, 'extract_token page'],
    [/The value never reaches you or this conversation; do not copy such a key/, 'server instructions'],
  ];
  const traef = [];
  for (const [f, t] of alt) for (const [re, hvad] of forbudt) if (re.test(t)) traef.push(`${f}: ${hvad}`);
  assert.deepEqual(traef, []);
});

test('(f3) every page that advises on a key names browser_snapshot as the way to the element and never sends the agent to read the provider\'s dashboard: ALL of content/ and docs/, both READMEs, CHANGELOG, llms-install.md', () => {
  const filer = [];
  const gaa = (d) => { for (const n of readdirSync(join(ROD, d))) { const sti = join(d, n); if (statSync(join(ROD, sti)).isDirectory()) gaa(sti); else if (/\.(md|html|txt)$/.test(n)) filer.push(sti.split(sep).join('/')); } };
  gaa('content'); gaa('docs'); filer.push('README.md', 'mcp-server/README.md', 'CHANGELOG.md', 'llms-install.md');
  const raad = [], slemme = [];
  for (const f of filer) {
    if (!existsSync(join(ROD, f))) continue;
    const t = laest(laes(f));
    if (/on that provider's own dashboard instead|\+ browser_get_page_content on that provider/.test(t)) slemme.push(f);
    for (const m of t.matchAll(/reads nothing itself/g)) {
      raad.push(f);
      const rk = t.slice(Math.max(0, m.index - 300), m.index + 700);
      assert.match(rk, /browser_snapshot/, `${f}: a place that advises on browser_extract_token does not name browser_snapshot: ${rk}`);
      assert.doesNotMatch(rk, /finds the key with browser_get_page_content|find the key with browser_get_page_content/, f);
    }
  }
  assert.deepEqual(slemme, [], 'these pages still send the agent to read the provider\'s dashboard');
  const faa = [...new Set(raad)];
  for (const maa of ['README.md', 'mcp-server/README.md', 'content/browsermcp-docs-tools.md', 'docs/docs/tools/index.html',
    'content/browsermcp-docs-install-codex.md', 'content/browsermcp-docs-install-cursor.md', 'content/browsermcp-docs-install-vscode.md', 'content/browsermcp-docs-install-zcode.md',
    'docs/docs/install-codex/index.html', 'docs/docs/install-cursor/index.html', 'docs/docs/install-vscode/index.html', 'docs/docs/install-zcode/index.html']) assert.ok(faa.includes(maa), `${maa} does not carry the advice`);
  assert.ok(faa.length >= 12, `only ${faa.length} files carry the advice: ${faa.join(', ')}`);
  const cl = laest(laes('CHANGELOG.md'));
  assert.match(cl, /role: "secret"/, 'CHANGELOG does not describe role secret');
  assert.match(cl, /browser_snapshot lists an element whose own text looks like a key/);
  assert.match(cl, /word by word: a word with the shape of a key[^.]*becomes \[hidden\]/, 'CHANGELOG does not describe the guard over every text');
  assert.match(cl, /a limit of 20 of its own, apart from the 200 things to act on/, 'CHANGELOG does not describe the limit of the secret entries');
});

// ── (g) F13 finds the files itself ────────────────────────────────────────────────────────────────────────────────────────────

test('(g) the F13 guard finds the server\'s files itself: noeglering.js and fane-loft.js are in, extension/ and node_modules/ are not, and parring-server.test.mjs uses the finder', () => {
  const filer = serverFiler();
  for (const maa of ['index.js', 'tools.js', 'batch.js', 'parring.js', 'vagt.js', 'optagelse.js', 'chrome-start.js', 'noeglering.js', 'fane-loft.js', 'bin/cli.js']) assert.ok(filer.includes(maa), `${maa} is not found: ${filer.join(', ')}`);
  assert.ok(!filer.some((f) => f.startsWith('extension/') || f.includes('node_modules')), filer.join(', '));
  const kilde = laes('test/parring-server.test.mjs');
  assert.match(kilde, /const filer = serverFiler\(\);/, 'F13 does not use the finder');
  assert.doesNotMatch(kilde, /const filer = \['parring\.js'/, 'F13 holds a list written by hand again');
  assert.match(kilde, /en anden fil end index\.js, bin\/cli\.js og lokal-hemmelighed\.js laeser miljoeet/, 'F13 does not hold that only index.js, cli.js and lokal-hemmelighed.js read the environment');
  // The same two rules, run here on the files the finder gives: a contact that switches the keychain program (noeglering.js), a pairing contact, or a new deadline read
  // outside index.js, cli.js and lokal-hemmelighed.js (whose reads F13 pins one by one) makes this red under the same command as the rest of the file (F13 itself runs in parring-server.test.mjs).
  const kilder = Object.fromEntries(filer.map((f) => [f, laes(`mcp-server/${f}`)]));
  assert.deepEqual(Object.entries(kilder).filter(([, k]) => /process\.env\b/.test(k)).map(([f]) => f), ['bin/cli.js', 'index.js', 'lokal-hemmelighed.js'], 'a file other than index.js, bin/cli.js and lokal-hemmelighed.js reads the environment');
  assert.deepEqual(Object.entries(kilder).filter(([, k]) => /\bsaetKoerer\s*\(|\blavSecurityKoerer\s*\(/.test(k)).map(([f]) => f), ['noeglering.js'], 'the keychain program is switched from outside noeglering.js');
  const navne = Object.values(kilder).flatMap((k) => [...k.matchAll(/process\.env\.([A-Za-z0-9_]+)/g)].map((m) => m[1]));
  assert.deepEqual(navne.filter((n) => /PAIR|PARRING|TOKEN|KEY|NOEGLE|KEYCHAIN|PUBLIC_PORT/i.test(n)).sort(), ['BROWSER_MCP_TOKEN'], 'a contact that skips the pairing or switches the keychain program');
});

// ── the tools page adds up (C2), and the check does the sum ───────────────────────────────────────────────────────────────────

test('(i) the tools page: the total adds up to the number of tools, term by term it is the sections in order, and every section holds as many rows as it says', () => {
  const md = laes('content/browsermcp-docs-tools.md');
  const antal = (TOOLS.length);
  const m = /\*\*Total: (\d+) tools\*\* \(([\d +]+)\)/.exec(md);
  assert.ok(m, 'the total line is not found');
  const led = m[2].split('+').map((x) => Number(x.trim()));
  assert.equal(Number(m[1]), antal);
  assert.equal(led.reduce((a, b) => a + b, 0), antal, `the terms ${m[2]} add up to ${led.reduce((a, b) => a + b, 0)}, not ${antal}`);
  const afsnit = [...md.matchAll(/^## (.+?) - (\d+) tools?$/gm)].map((x) => Number(x[2]));
  assert.deepEqual(led, afsnit, 'the terms are not the sections, in order');
  // rows per section
  const dele = md.split(/^## /m).slice(1);
  for (const d of dele) {
    const h = /^(.+?) - (\d+) tools?$/m.exec(d.split('\n')[0]);
    if (!h) continue;
    const rows = (d.match(/^\| `browser_/gm) || []).length;
    assert.equal(rows, Number(h[2]), `${h[1]}: says ${h[2]}, has ${rows} rows`);
  }
  const html = laest(laes('docs/docs/tools/index.html'));
  assert.match(html, new RegExp(`Total: ${antal} tools \\(${m[2].replace(/\+/g, '\\+')}\\)`), 'the generated page has another sum');
});

test('(i2) scripts/check-docs.py adds the sum up (the mutant with 6 as the first term is in the report) and is green on the pages as they stand', () => {
  const gront = spawnSync('python3', ['-I', join(ROD, 'scripts/check-docs.py')], { encoding: 'utf8', timeout: 180000, cwd: ROD });
  assert.equal(gront.status, 0, gront.stdout + gront.stderr);
  const kilde = laes('scripts/check-docs.py');
  assert.match(kilde, /Total: \(\\d\+\) tools/, 'check-docs does not read the total line');
  assert.match(kilde, /add up|adds up|lægger|sum/i);
});

test('(i3) the sum check of check-docs: the page as it stands is green; the same page with 6 as the first term, a wrong total or a section with a missing row is red', () => {
  const kilde = laes('scripts/check-docs.py');
  const fra = kilde.indexOf('# ---- 1c.');
  const til = kilde.indexOf('# ---- 2.');
  assert.ok(fra > -1 && til > fra, 'section 1c of check-docs is not found');
  const mappe = mkdtempSync(join(tmpdir(), 'noegleforloeb-'));
  try {
    const skript = join(mappe, 'blok.py');
    writeFileSync(skript, `import os, re, sys\nfails = []\ndef fail(m): fails.append(m)\nTOOLCOUNT = ${TOOLS.length}\ntools_page = sys.argv[1]\n${kilde.slice(fra, til)}\nprint(len(fails))\nfor f in fails: print(f)\n`);
    const koer = (html) => {
      const side = join(mappe, 'side.html');
      writeFileSync(side, html);
      const r = spawnSync('python3', ['-I', skript, side], { encoding: 'utf8', timeout: 60000 });
      assert.equal(r.status, 0, r.stderr);
      return r.stdout.trim().split('\n');
    };
    const side = laes('docs/docs/tools/index.html');
    assert.match(side, new RegExp(`Total: ${TOOLS.length} tools</b> \\(7 \\+ 15 `), 'the page does not have the sum the test expects');
    assert.deepEqual(koer(side), ['0'], 'the page as it stands is not green');
    const seks = koer(side.replace('(7 + 15 ', '(6 + 15 '));
    assert.notEqual(seks[0], '0', `a total whose terms add up to ${TOOLS.length - 1} is not red`);
    assert.ok(seks.some((l) => l.includes(`add up to ${TOOLS.length - 1}`)), seks.join(' | '));
    assert.notEqual(koer(side.replace(`Total: ${TOOLS.length} tools</b>`, `Total: ${TOOLS.length + 1} tools</b>`))[0], '0', 'a total that is not the number of tools is not red');
    const raekke = side.indexOf('<tr><td><code');
    assert.ok(raekke > -1);
    assert.notEqual(koer(side.slice(0, raekke) + side.slice(raekke).replace('<tr><td><code', '<tr><td><span')) [0], '0', 'a section with a missing row is not red');
  } finally { rmSync(mappe, { recursive: true, force: true }); }
});

// ── the migration page (C3) ───────────────────────────────────────────────────────────────────────────────────────────────────

const THEIRS = ['browser_navigate', 'browser_go_back', 'browser_go_forward', 'browser_snapshot', 'browser_click', 'browser_hover', 'browser_type', 'browser_select_option',
  'browser_press_key', 'browser_wait', 'browser_get_console_logs', 'browser_screenshot', 'browser_drag'];   // @browsermcp/mcp 0.1.3, as the page's KILDE line says: 13 names

test('(j) the migration page counts our browser_snapshot: eight of thirteen names are the same, two are renamed, three are missing here, and the rest of ours is counted again', () => {
  const vore = new Set(TOOLS.map((t) => t.name));
  const ens = THEIRS.filter((n) => vore.has(n));
  const omdoebt = { browser_type: 'browser_fill', browser_get_console_logs: 'browser_console_logs' };
  const mangler = THEIRS.filter((n) => !vore.has(n) && !omdoebt[n]);
  assert.equal(ens.length, 8);
  assert.deepEqual(Object.keys(omdoebt).filter((n) => !vore.has(n) && vore.has(omdoebt[n])).length, 2);
  assert.equal(mangler.length, 3);
  const utilsvarende = TOOLS.length - ens.length - Object.keys(omdoebt).length;
  assert.equal(utilsvarende, 41, 'the number of ours with no counterpart has changed: the page must say it');
  const mdRaa = laes('content/browsermcp-migrate-from-browsermcp-io.md'), htmlRaa = laes('docs/migrate/from-browsermcp-io/index.html');
  const md = laest(mdRaa);
  const html = laest(htmlRaa);
  for (const [f, t, raa] of [['content', md, mdRaa], ['page', html, htmlRaa]]) {
    assert.match(raa, /Eight of thirteen tools have the same name/, `${f}: the meta description says «Eight of thirteen»`);
    assert.match(t, /eight of its thirteen tool names are identical here, two have a different name, and three do not exist here/, `${f}: the short answer`);
    assert.match(t, /It is the 41 that have no counterpart/, `${f}: the 41`);
    assert.doesNotMatch(t, /Seven of thirteen|seven of its thirteen|37 that have no counterpart|40 that have no counterpart|seven are identical/i, `${f}: an old number`);
    assert.doesNotMatch(t, /\| browser_snapshot \| browser_get_page_content \|/, `${f}: the table still sends their browser_snapshot to get_page_content`);
    assert.match(t, /Their 0\.1\.3 tool names: eight are identical/, `${f}: the heading`);
  }
  assert.match(md, /Three have a different name|Two have a different name/);
  assert.match(mdRaa, /`browser_snapshot`/);
});

// ── the tagline (C4) ──────────────────────────────────────────────────────────────────────────────────────────────────────────

const GAMMEL_TAGLINE = 'can ask you on the page for a 2FA code';
const TAGLINE_FILER = ['server.json', 'mcp-server/server.json', 'gemini-extension.json', 'mcpb-manifest.json', 'mcp-server/package.json', '.claude-plugin/marketplace.json',
  '.cursor-plugin/marketplace.json', 'plugin/.claude-plugin/plugin.json', 'plugins/agent360-browser-mcp/plugin.json', 'plugins/agent360-browser-mcp/.claude-plugin/plugin.json',
  'plugins/agent360-browser-mcp/.cursor-plugin/plugin.json', 'extension/manifest.json', 'mcp-server/extension/manifest.json'];

test('(k) the tagline says what 1.37 does: the agent stops and asks for a code (README\'s words); the old «ask you on the page» is on no surface; the store text stays within 132 characters', () => {
  const rester = TAGLINE_FILER.filter((f) => laes(f).includes(GAMMEL_TAGLINE));
  assert.deepEqual(rester, [], `the old tagline stands in ${rester.join(', ')}`);
  for (const f of TAGLINE_FILER) assert.match(laes(f), /can stop and ask you for a 2FA code/, `${f}: README's words are not there`);
  const lang = JSON.parse(laes('extension/manifest.json')).description;
  assert.ok(lang.length <= 132, `the store text is ${lang.length} characters (limit 132): ${lang}`);
  assert.match(lang, /Needs a local MCP server\./);
  const kort = JSON.parse(laes('server.json')).description;
  assert.ok(kort.length <= 100, `the registry text is ${kort.length} characters (limit 100)`);
});

// ── the tab guard needs 1.37 (C6), CHANGELOG (C7, B1, B8), llms.txt, the batch list, first/last 4 ────────────────────────────

test('(l) README says that the tab guard and browser_snapshot need extension 1.38 (the first published version that has them), and CHANGELOG 1.37.0 that the tab guard needs 1.37', () => {
  const r = laest(laes('README.md'));
  assert.match(r, /\| browser_snapshot \| From 1\.38: /, 'the snapshot row of README has no «From 1.38:»');
  assert.match(r, /From 1\.38, with extension 1\.38 or newer: a tab of your session that uses more than 4 GB/, 'the tab guard paragraph of README does not say it needs 1.38');
  const c = laest(laes('CHANGELOG.md'));
  const vagt = c.slice(c.indexOf('A tab that grows out of hand is closed'), c.indexOf('ships the new module fane-loft.js'));
  assert.ok(vagt.length > 500, 'the tab guard paragraph is not found');
  assert.match(vagt, /Needs extension 1\.37 or newer/, 'CHANGELOG does not say that the tab guard needs 1.37');
});

test('(m) CHANGELOG: «Rate it» is there; the tab guard note is one line for each tab (it collects while the agent is quiet); the keychain item is written without -A or -T; fill_secret does not say «and nothing else»', () => {
  const c = laest(laes('CHANGELOG.md'));
  const ny = c.slice(c.indexOf('## 1.37.0'), c.indexOf('## 1.35.0'));
  assert.match(ny, /Rate it/, 'the 1.37 section does not mention «Rate it»');
  assert.match(ny, /store.s reviews page|reviews page/);
  assert.doesNotMatch(ny, /which tab, how much and why, on one line/, 'the old «on one line»');
  assert.match(ny, /one line for each tab/);
  assert.doesNotMatch(ny, /never opened to every program/);
  assert.match(ny, /it is written without -A or -T; any program running as you can still read it/);
  assert.doesNotMatch(ny, /`filled: true` and nothing else|filled: true and nothing else/);
  assert.match(ny, /filled: true[^.]*field[^.]*origin|filled: true[^.]*origin[^.]*field/, 'CHANGELOG does not say what the fill_secret answer holds');
  assert.match(ny, /up to the first and last 4 characters/);
});

test('(n) llms.txt names the new things of 1.37 (browser_snapshot, browser_fill_secret, browser_secret_to_keychain, the tab guard); the batch list names browser_snapshot; «first and last 4» is «up to»', () => {
  const t = laest(laes('docs/llms.txt'));
  for (const ord of ['browser_snapshot', 'browser_fill_secret', 'browser_secret_to_keychain', '4 GB']) assert.ok(t.includes(ord), `llms.txt does not name ${ord}`);
  const linjer = laes('docs/llms.txt').split('\n');
  const punkt = (re, hvad) => assert.ok(linjer.some((l) => l.startsWith('- ') && re.test(l)), `llms.txt has no bullet for ${hvad}`);
  punkt(/^- From 1\.38, `browser_snapshot` maps the page.*`sensitive: true`, never its text/, 'browser_snapshot (an element that shows a key is listed with sensitive: true and never its text)');
  punkt(/^- From 1\.38, `browser_secret_to_keychain` \(macOS only\)/, 'browser_secret_to_keychain');
  punkt(/^- The agent is told to ask you.*use browser_fill_secret for passwords and codes/, 'browser_fill_secret');
  punkt(/^- From 1\.38, with extension 1\.38 or newer, a tab .*4 GB/, 'the tab guard');
  const batch = TOOLS.find((x) => x.name === 'browser_batch').description;
  assert.match(batch, /only reading steps run \([^)]*browser_snapshot/, 'the batch list of reading steps does not name browser_snapshot');
  assert.match(laest(laes('mcp-server/batch.js')), /'browser_snapshot'/, 'batch.js does not count browser_snapshot as a reading step any more');
  const kc = TOOLS.find((x) => x.name === 'browser_secret_to_keychain').description;
  assert.match(kc, /up to the first and last 4 characters/);
  for (const f of ['README.md', 'content/browsermcp-docs-tools.md']) assert.match(laest(laes(f)), /up to the first and last 4 characters/, f);
});

// ── round 2 (Opus review of 9.5b, F1-F4): ONE guard over every text, the 38 pages that were measured, the limit of the buttons, the selector ───────────────────────

const HEX = '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08';
const SK = KEY_SK;
const WH = 'whk_Q2xpZW50U2VjcmV0MTIzNDU2Nzg';   // a prefix that is not on the list
const LANG = ('Ab9' + 'xY7z'.repeat(150)).slice(0, 600);   // 600 characters, no prefix
const PEM = '-----BEGIN TEST KEY-----\nc3ludGhldGljIHRlc3QgYm9keSwgbm90IGEga2V5LiBzeW50aGV0aWMgdGVzdCBi\nb2R5LCBub3QgYSBrZXkuIHN5bnRoZXRpYyB0ZXN0IGJvZHksIG5vdCBhIGtleS4g\n-----END TEST KEY-----';
const PEMDEL = 'c3ludGhldGljIHRlc3QgYm9keSwgbm90IGEga2V5LiBzeW50aGV0aWMgdGVzdCBi';
const HOOK = 'https://hooks.slack.com/' + 'services/T0ABC1234/B0DEF5678/Xyz123AbC456dEf789GhI012';
const HOOKDEL = 'Xyz123AbC456dEf789GhI012';
const GRUPPER = HEX.match(/.{4}/g).join(' ');

/** Letters and digits alone, in lower case: how a key in groups is compared. */
const bundet = (t) => String(t).toLowerCase().replace(/[^a-z0-9]/g, '');
const laekker = (svar, noegle) => delAf(JSON.stringify(svar), noegle) || delAf(bundet(JSON.stringify(svar)), bundet(noegle));

// [name, builder, the keys no 8 characters of which may stand in the answer, how many secret entries the map has at least]
const SIDER = [
  ['1a code with the key as its id', (m) => { m.el('h2', { tekst: 'Secret key', rect: rect() }); m.el('code', { id: SK, tekst: SK, rect: rect() }); }, [SK], 1],
  ['1b the same with a key with no prefix', (m) => { m.el('h2', { tekst: 'Secret key', rect: rect() }); m.el('code', { id: HEX, tekst: HEX, rect: rect() }); }, [HEX], 1],
  ['1c Copy button with id copy@<hex>', (m) => { m.el('code', { tekst: HEX, rect: rect() }); m.el('button', { id: 'copy@' + HEX, tekst: 'Copy', rect: rect() }); }, [HEX], 1],
  ['1d Copy button with data-testid "copy <hex>"', (m) => { m.el('code', { tekst: HEX, rect: rect() }); m.el('button', { attrs: { 'data-testid': 'copy ' + HEX.slice(0, 40) }, tekst: 'Copy', rect: rect() }); }, [HEX], 1],
  ['1e Copy button with id copy-<hex>', (m) => { m.el('code', { tekst: HEX, rect: rect() }); m.el('button', { id: 'copy-' + HEX, tekst: 'Copy', rect: rect() }); }, [HEX], 1],
  ['2a the text in front repeats the key in groups', (m) => { const b = m.el('div', { rect: rect() }); m.el('p', { tekst: 'Key: ' + GRUPPER, rect: rect() }, b); m.el('code', { tekst: HEX, rect: rect() }, b); }, [HEX, GRUPPER], 1],
  ['2b button with aria-label "Copy <hex>"', (m) => { m.el('code', { tekst: HEX, rect: rect() }); m.el('button', { attrs: { 'aria-label': 'Copy ' + HEX }, tekst: '', rect: rect() }); }, [HEX], 1],
  ['2c button with title "Copy key <hex>"', (m) => { m.el('code', { tekst: HEX, rect: rect() }); m.el('button', { attrs: { title: 'Copy key ' + HEX }, tekst: '', rect: rect() }); }, [HEX], 1],
  ['2d link with title "Key <hex>"', (m) => { m.el('a', { attrs: { href: '/x', title: 'Key ' + HEX }, tekst: '', rect: rect() }); }, [HEX], 0],
  ['2e label with the key for a field', (m) => { const f = m.el('input', { id: 'f', attrs: { type: 'text' }, vaerdi: 'abc', rect: rect() }); m.label(f, 'Your key ' + HEX); }, [HEX], 0],
  ['2f two keys on the page, the text in front names the other', (m) => { const b = m.el('div', { rect: rect() }); m.el('p', { tekst: 'Old key ' + HEX + ' was revoked', rect: rect() }, b); m.el('code', { tekst: SK, rect: rect() }, b); }, [HEX, SK], 1],
  ['3c button around <span>Copy key</span><span>hex</span>', (m) => { const b = m.el('button', { id: 'kb', rect: rect() }); m.el('span', { tekst: 'Copy key ', rect: rect() }, b); m.el('span', { tekst: HEX, rect: rect() }, b); }, [HEX], 1],
  ['3d button around <code>key</code> and "Copy"', (m) => { const b = m.el('button', { id: 'kb', rect: rect() }); m.el('code', { tekst: SK, rect: rect() }, b); m.el('span', { tekst: ' Copy', rect: rect() }, b); }, [SK], 1],
  ['3e link with the text "Your token: <hex>"', (m) => { m.el('a', { attrs: { href: '/t' }, tekst: 'Your token: ' + HEX, rect: rect() }); }, [HEX], 0],
  ['4b button in a shadow root with aria-label "Copy <hex>"', (m) => { const v = m.el('div', { id: 'vaert', rect: rect() }); const r = m.skygge(v); m.iSkygge(r, 'button', { attrs: { 'aria-label': 'Copy ' + HEX }, rect: rect() }); }, [HEX], 0],
  ['5a input: value attribute harmless, the property is the key', (m) => { const f = m.el('input', { id: 'f', attrs: { type: 'text', value: 'harmless' }, vaerdi: HEX, readOnly: true, rect: rect() }); m.label(f, 'Thing'); }, [HEX], 0],
  ['5c read-only field with 600 characters and no prefix', (m) => { const f = m.el('input', { id: 'f', attrs: { type: 'text', readonly: '' }, vaerdi: LANG, readOnly: true, rect: rect() }); m.label(f, 'Value'); }, [LANG], 0],
  ['5d read-only field with whk_ (a prefix that is not on the list)', (m) => { const f = m.el('input', { id: 'f', attrs: { type: 'text', readonly: '' }, vaerdi: WH, readOnly: true, rect: rect() }); m.label(f, 'Signing'); }, [WH], 0],
  ['6a textarea "My API key is <hex>"', (m) => { m.el('textarea', { id: 't', attrs: { 'aria-label': 'Notes' }, vaerdi: 'My API key is ' + HEX, rect: rect() }); }, [HEX], 0],
  ['6b textarea with a PEM private key', (m) => { m.el('textarea', { id: 't', attrs: { 'aria-label': 'Download' }, vaerdi: PEM, readOnly: true, rect: rect() }); }, [PEMDEL], 0],
  ['6c textarea "curl -u <hex>:"', (m) => { m.el('textarea', { id: 't', attrs: { 'aria-label': 'Example' }, vaerdi: 'curl https://api.example.com -u ' + HEX + ':', readOnly: true, rect: rect() }); }, [HEX], 0],
  ['6d textarea "export API_KEY=<hex>" (the network reader hides it by its name)', (m) => { m.el('textarea', { id: 't', attrs: { 'aria-label': 'Shell' }, vaerdi: 'export API_KEY=' + HEX, readOnly: true, rect: rect() }); }, [HEX], 0],
  ['7a code with the key as title and aria-label', (m) => { m.el('code', { id: 'k', attrs: { title: SK, 'aria-label': 'Key ' + SK }, tekst: SK, rect: rect() }); }, [SK], 1],
  ['8a link to /keys/<hex>', (m) => { m.el('a', { attrs: { href: '/keys/' + HEX }, tekst: 'View', rect: rect() }); }, [HEX], 0],
  ['8b link to /keys/<sk>', (m) => { m.el('a', { attrs: { href: '/keys/' + SK }, tekst: 'View', rect: rect() }); }, [SK], 0],
  ['8c link to a Slack webhook', (m) => { m.el('a', { attrs: { href: HOOK }, tekst: 'Open webhook', rect: rect() }); }, [HOOKDEL], 0],
  ['8d link to a Slack webhook with the address as its text', (m) => { m.el('a', { attrs: { href: HOOK }, tekst: HOOK, rect: rect() }); }, [HOOKDEL], 0],
  ['8e link to /tokens/<hex>/edit', (m) => { m.el('a', { attrs: { href: '/tokens/' + HEX + '/edit' }, tekst: 'Edit', rect: rect() }); }, [HEX], 0],
  ['9a button "Copy <hex>"', (m) => { m.el('button', { id: 'b', tekst: 'Copy ' + HEX, rect: rect() }); }, [HEX], 0],
  ['9b button "Copy <sk>"', (m) => { m.el('button', { id: 'b', tekst: 'Copy ' + SK, rect: rect() }); }, [SK], 0],
  ['9c button with whk_ alone', (m) => { m.el('button', { id: 'b', tekst: WH, rect: rect() }); }, [WH], 0],
  ['9d link "Copy whk_…"', (m) => { m.el('a', { attrs: { href: '/c' }, tekst: 'Copy ' + WH, rect: rect() }); }, [WH], 0],
  ['9e a key in the key-only selector: data-testid "key <hex>" on the element that shows it', (m) => { m.el('code', { tekst: HEX, attrs: { 'data-testid': 'key ' + HEX.slice(0, 30) }, rect: rect() }); }, [HEX], 1],
  ['9h a part of the key (14 characters) in the data-testid of the element that shows it: the key is known, 8 characters of it are enough', (m) => { m.el('code', { tekst: HEX, attrs: { 'data-testid': 'key ' + HEX.slice(0, 14) }, rect: rect() }); }, [HEX], 1],
  ['9i the key in groups only in the aria-label of a button that is far from the element that shows the key (the page knows the key, the button does not sit beside it)', (m) => { m.el('code', { tekst: HEX, rect: rect() }); m.el('p', { tekst: 'Some other text', rect: rect() }); m.el('button', { id: 'far', attrs: { 'aria-label': 'Copy ' + GRUPPER }, tekst: '', rect: rect() }); }, [HEX, GRUPPER], 1],
  ['9j the key in groups as the text of a link far from the key', (m) => { m.el('code', { tekst: HEX, rect: rect() }); m.el('a', { attrs: { href: '/x' }, tekst: 'Your key ' + GRUPPER, rect: rect() }); }, [HEX, GRUPPER], 1],
  ['9k a field whose value is a sentence with the key in it', (m) => { m.el('input', { id: 'note', attrs: { type: 'text', 'aria-label': 'Note' }, vaerdi: 'my key is ' + HEX + ' keep it', rect: rect() }); }, [HEX], 0],
  ['9f the key only in a button\'s aria-label, shown nowhere else', (m) => { m.el('button', { attrs: { 'aria-label': 'Copy ' + HEX }, tekst: '', rect: rect() }); }, [HEX], 0],
  ['9g a key in an id inside a name: the path of the element is the selector', (m) => { m.el('input', { id: 'api-' + HEX, attrs: { type: 'text' }, vaerdi: 'abc', rect: rect() }); }, [HEX], 0],
];

test('(p) the 38 pages that Opus measured: no 8 characters in a row of a key (also a key in groups) stand anywhere in the answer, and the elements that show a key are on the map', async () => {
  const lak = [];
  for (const [navn, byg, noegler, minSecret] of SIDER) {
    rektY = 0;
    const m = lavSide();
    byg(m);
    const svar = await kort(m);
    for (const n of noegler) { const d = laekker(svar, n); if (d) lak.push(`${navn}: «${d}» stands in ${JSON.stringify(svar.elements).slice(0, 300)}`); }
    const secret = svar.elements.filter((e) => e.role === 'secret');
    if (secret.length < minSecret) lak.push(`${navn}: ${secret.length} secret entries, ${minSecret} expected`);
    for (const e of svar.elements) {
      if (e.name === '[hidden]') lak.push(`${navn}: a name that is nothing but [hidden]`);
      if (e.selector) { const mal = dyb(m, e.selector); if (!mal) lak.push(`${navn}: the selector ${e.selector} reaches nothing`); }
    }
  }
  assert.deepEqual(lak, []);
});

test('(p2) a word with the shape of a key becomes [hidden] inside a sentence; the other words stay: a name keeps what it said', async () => {
  rektY = 0;
  const m = lavSide();
  m.el('button', { id: 'a', tekst: 'Copy ' + HEX, rect: rect() });
  m.el('a', { attrs: { href: '/c' }, tekst: 'Your token: ' + HEX + ' (keep it)', rect: rect() });
  m.el('button', { id: 'c', attrs: { 'aria-label': 'Save the page and go back to the start' }, tekst: '', rect: rect() });
  m.el('button', { id: 'd', tekst: 'Order 12345 shipped on 2026-12-15', rect: rect() });
  m.el('button', { id: 'f', attrs: { 'aria-label': 'Download sig=' + HEX + ' now' }, tekst: 'Go', rect: rect() });
  m.el('button', { id: 'g', attrs: { 'aria-label': 'SECRET_KEY=django-insecure-8f14e45fceea167a5a36' }, tekst: 'Go', rect: rect() });
  m.el('a', { attrs: { href: '/docs/v2/getting-started' }, tekst: 'https://example.com/docs/v2/getting-started', rect: rect() });
  m.el('input', { id: 'note', attrs: { type: 'text', 'aria-label': 'Note' }, vaerdi: 'my key is ' + HEX + ' keep it', rect: rect() });
  m.el('input', { id: 'note2', attrs: { type: 'text', 'aria-label': 'Note two' }, vaerdi: 'call me on Monday about order 12345', rect: rect() });
  const svar = await kort(m);
  const navne = svar.elements.map((e) => e.name);
  assert.equal(svar.elements[7].sensitive, true, 'a field value with a word of the shape of a key in a sentence is not handed out (not even with [hidden] in it)');
  assert.equal(svar.elements[7].value, undefined);
  assert.equal(svar.elements[8].value, 'call me on Monday about order 12345', 'an ordinary sentence in a field stays');
  assert.equal(navne[0], 'Copy [hidden]');
  assert.equal(navne[1], 'Your token: [hidden] (keep it)');
  assert.equal(navne[2], 'Save the page and go back to the start');
  assert.equal(navne[3], 'Order 12345 shipped on 2026-12-15');
  assert.equal(svar.elements[6].name, 'https://example.com/docs/v2/getting-started', 'an address is a key only by a part of its path');
  assert.equal(svar.elements[6].href, 'https://x.example/docs/v2/getting-started');
  assert.equal(svar.elements[4].name, 'Download [hidden] now', 'NAME=value: a NAME the reader does not know hides its value if the value has the shape of a key');
  assert.equal(svar.elements[5].name, 'SECRET_KEY=REDACTED', 'a sensitive assignment uses the same REDACTED marker as the network reader');
  for (const f of ['README.md', 'mcp-server/README.md', 'content/browsermcp-docs-tools.md', 'docs/docs/tools/index.html']) {
    const rk = laest(laes(f)).split('browser_snapshot')[1] ? laest(laes(f)).slice(laest(laes(f)).indexOf('From 1.38: a map of what the page offers')) : '';
    assert.match(rk.slice(0, 1800), /any other word with the shape of a key[^.]*is shown as \[hidden\]/, `${f}: the snapshot row does not say that a word with the shape of a key is [hidden]`);
  }
});

test('S2: a key element uses its associated label and skips an unrelated heading', async () => {
  const m = lavSide();
  m.el('h2', { tekst: 'Unrelated heading' });
  m.el('code', { tekst: 'demo_identifier_20261215', attrs: { 'aria-label': 'Explicit label' } });
  m.el('code', { tekst: 'example_identifier_20261216' });
  const { elements } = await kort(m);
  assert.deepEqual(elements.map((element) => [element.role, element.name]), [['secret', 'Explicit label'], ['secret', '']]);
});

test('N4 / G10: selector filtering applies the per-element rule independently of the shared rule', () => {
  const filter = BG.match(/return (ud\.filter\(\(c\) => [^\n;]+\));[^\n]*round 2 \(F4\)/)?.[1];
  assert.ok(filter, 'selector filter is present');
  const context = {
    ud: ['ordinary candidate', 'shared marker', 'element marker'],
    harNoegle: (candidate) => candidate === 'shared marker',
    forbudtNoegle: 'element marker',
    baererNoegle: (candidate, marker) => candidate === marker,
  };
  const expected = ['ordinary candidate'];
  assert.deepEqual(runInNewContext(filter, context), expected);
  // A mutation of the filter expression is evaluated on labels only, outside snapshot and without a DOM.
  const mutant = filter.replace(' && !baererNoegle(c, forbudtNoegle)', '');
  assert.notEqual(mutant, filter);
  assert.throws(() => assert.deepEqual(runInNewContext(mutant, context), expected), { code: 'ERR_ASSERTION' });
});

test('(p3) a key in the path of an address: the link has no href and no selector made of it; a Slack webhook counts by the last part of its path', async () => {
  rektY = 0;
  const m = lavSide();
  m.el('a', { attrs: { href: '/keys/' + HEX }, tekst: 'View', k: 'a', rect: rect() });
  m.el('a', { attrs: { href: HOOK }, tekst: 'Open', k: 'b', rect: rect() });
  m.el('a', { attrs: { href: '/pricing/basic' }, tekst: 'Basic', k: 'c', rect: rect() });
  const svar = await kort(m);
  const [a, b, c] = svar.elements;
  assert.ok(!('href' in a) && !('href' in b), JSON.stringify([a, b]));
  assert.equal(c.href, 'https://x.example/pricing/basic');
  assert.equal(c.selector, 'a[href="/pricing/basic"]');
  for (const e of [a, b]) assert.match(e.selector, / > /, 'the path of the element, not the address');
});

test('(p4) the selector never carries a key: data-testid "key <hex>", an id with the key in it, a name that is the key; the path of the element is used and reaches the element', async () => {
  rektY = 0;
  const m = lavSide();
  m.el('code', { tekst: HEX, attrs: { 'data-testid': 'key ' + HEX.slice(0, 30) }, k: 'a', rect: rect() });
  m.el('button', { id: 'copy@' + HEX, tekst: 'Copy', k: 'b', rect: rect() });
  m.el('input', { attrs: { type: 'text', name: 'x' + HEX }, vaerdi: 'q', k: 'c', rect: rect() });
  m.el('button', { attrs: { 'data-testid': 'Token ' + 'a1B2c3D4e5F6g7H8i9J0k1L2' }, tekst: 'Show', k: 'd', rect: rect() });
  const svar = await kort(m);
  assert.equal(svar.elements.length, 4);
  for (const e of svar.elements) {
    assert.ok(e.selector, JSON.stringify(e));
    assert.ok(!delAf(e.selector, HEX) && !e.selector.includes('a1B2c3D4e5'), `the selector carries the key: ${e.selector}`);
    assert.equal(dyb(m, e.selector).k, ['a', 'b', 'c', 'd'][svar.elements.indexOf(e)]);
  }
});

test('(q) a table of ids before a Save button: the entries that show a key and have no role have a limit of their own (20), so Save is on the map', async () => {
  rektY = 0;
  const m = lavSide();
  const uuid = (i) => `123e4567-e89b-12d3-a456-${String(426614174000 + i).padStart(12, '0')}`;
  const t = m.el('table', { rect: rect() });
  for (let i = 0; i < 250; i++) m.el('td', { tekst: uuid(i), rect: rect() }, t);
  m.el('button', { id: 'save', tekst: 'Save', rect: rect() });
  m.el('a', { attrs: { href: '/next' }, tekst: 'Next', rect: rect() });
  const svar = await kort(m);
  assert.ok(svar.elements.find((e) => e.selector === '#save'), 'Save is not on the map');
  assert.ok(svar.elements.find((e) => e.name === 'Next'));
  const secret = svar.elements.filter((e) => e.role === 'secret');
  assert.equal(secret.length, 20, `${secret.length} secret entries`);
  assert.equal(svar.truncated, true, 'the answer says it left some out');
  assert.ok(svar.total > svar.count);
});

test('(q2) and the other way round: 250 buttons fill the 200, no more, and a few secret entries still come', async () => {
  rektY = 0;
  const m = lavSide();
  for (let i = 0; i < 250; i++) m.el('button', { tekst: 'Button ' + i, rect: rect() });
  m.el('code', { id: 'tok', tekst: KEY, rect: rect() });
  const svar = await kort(m);
  assert.equal(svar.elements.filter((e) => e.role === 'button').length, 200);
  assert.equal(svar.elements.filter((e) => e.role === 'secret').length, 1, 'the key after 250 buttons is on the map');
});

test('(w) what the promise names as its limit is the limit: a key under 20 characters with no prefix in a field is shown, and so are the page\'s own address and title', async () => {
  rektY = 0;
  const m = lavSide();
  const f = m.el('input', { id: 'f', attrs: { type: 'text', readonly: '' }, vaerdi: 'a1B2c3D4e5F6g7H8', readOnly: true, rect: rect() });
  m.label(f, 'Client ID');
  const svar = await kort(m);
  assert.equal(svar.elements[0].value, 'a1B2c3D4e5F6g7H8', 'a key of 16 characters is not recognized (the promise says so)');
  const h = lavHarness({ rig: true, url: 'https://app.example/cb#access_token=glpat-' + 'AbCdEfGhIjKlMnOpQrStUvWxYz01234567' });
  const m2 = lavSide(); m2.el('button', { tekst: 'OK', rect: [0, 10, 100, 30] });
  Object.assign(h.u.ctx, m2.globaler());
  const s2 = await h.send('snapshot', {});
  assert.match(s2.url, /glpat-AbCdEf/, 'the page\'s own address is handed out as it is (the promise says so)');
  for (const t of ['under 20 characters in a field', 'address or title of the page itself']) assert.ok(LOEFTE.includes(t), `the promise sentence does not say «${t}»`);
});

test('(v) the answer after a save says only what the code knows: Browser MCP did not put the value in its answers; «you never saw the value» is gone', () => {
  assert.doesNotMatch(INDEX, /you never saw the value/);
  assert.match(INDEX, /Saved in the macOS keychain\. Browser MCP did not put the value in its answers\./);
});

test('(o) the test suite itself: the page function of the map is self-contained and the tool count is still 51', () => {
  const f = funktionsKilde(BG, 'snapshotSide');
  for (const udefra of ['NOEGLERI_', 'SNAPSHOT_', 'HEMMELIG', 'agentKodeDok', 'chrome.']) assert.ok(!f.includes(udefra), `snapshotSide reads «${udefra}» from the file`);
  assert.equal(TOOLS.length, 51);
  assert.ok(existsSync(join(ROD, 'test/hjaelp/server-filer.mjs')));
});
