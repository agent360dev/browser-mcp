/**
 * 1.37 (row 9.5): «Gem i nøglering» - browser_secret_to_keychain. The agent names an element on a page and a keychain name; the extension reads the
 * value ONCE, shows a card in its popup (page, element, first and last 4 characters, keychain name, whether the item exists), and after the person's
 * tap the value goes SEALED to the server, which writes it into the macOS keychain with `security -i`. The agent gets `saved: true` and the names.
 *
 * Design: DESIGN-HEMMELIGHED-OVERDRAGELSE.md section 9, points 1-9, and section 6 (the follow-ups). Every test runs the REAL code:
 *  - extension/background.js in the house's VM harness, with a fake page that the real in-page function runs against (test/hjaelp/hemmelig-sele.mjs),
 *  - extension/popup.js in a VM with a small DOM stand-in,
 *  - the real offscreen.js bridge against the real serverside of the pairing (test/hjaelp/bro-i-vm.mjs),
 *  - mcp-server/noeglering.js with a stand-in for `security -i` (test/hjaelp/noeglering-attrap.mjs): NOTHING here starts `security`,
 *  - the real server (mcp-server/index.js) as a process, with a fake extension over a real WebSocket and the stand-in as its keychain runner.
 * The values used are made-up markers; nothing here is a real key.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, mkdtempSync, rmSync, writeFileSync, realpathSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { ROD, UDVIDELSES_ID, OFFSCREEN_AFSENDER, BAGGRUND_AFSENDER } from './hjaelp/udvidelses-sele.mjs';
import { startServer, nytHjem } from './hjaelp/aegte-server.mjs';
import { FalskUdvidelse, vent, venteTil } from './hjaelp/falsk-udvidelse.mjs';
import { lavBro, parretBro, P as PROTOKOL } from './hjaelp/bro-i-vm.mjs';
import * as SERVER_PROTOKOL from '../mcp-server/extension/parring-protokol.js';   // the module the SERVER uses: its session keys are only valid in it
import { lavAttrap, noegle, gemtVaerdi } from './hjaelp/noeglering-attrap.mjs';
import { TOOLS } from '../mcp-server/tools.js';
import { P, TAB, POPUP, ventPaa, lavFelt, lavHarness } from './hjaelp/hemmelig-sele.mjs';

// The module under test. It does not exist in the tree the tests are shown red against, so it is loaded here and every test that needs it says so.
const N = await import(pathToFileURL(join(ROD, 'mcp-server/noeglering.js')).href).catch(() => null);
const nodig = () => assert.ok(N, 'mcp-server/noeglering.js does not exist');

const KEY = 'notakey_000000000000000000000077Yt';     // 34 characters: long enough for the last four to be told to the agent
const KORT_KEY = 'abcd-0000-wxyz';                       // 14 characters: too short for that
const KAL = { selector: '#key', service: 'stripe', account: 'main', exists: 'none' };
const ORIGIN = 'https://login.example';

/** The element a key page shows: a code element with the key as its text. */
function tekstEl(o = {}) {
  const { tekst = KEY, label = 'Secret key', ...rest } = o;
  const el = lavFelt({ tag: 'CODE', label, ...rest });
  el.textContent = tekst; el.innerText = tekst;
  return el;
}
const lavNoegle = (felter = {}, o = {}) => lavHarness({ felter: { '#pw': lavFelt(), '#key': tekstEl(), ...felter }, ...o });
const medVaerdi = (h, v = KEY) => h.optager.kald.filter((c) => JSON.stringify(c.args ?? []).includes(v));
const tael = (tekst, del) => tekst.split(del).length - 1;

// ── Point 1 and 3 · the value is read once, before the card, and leaves in one place ────────────────────────────────────────────

test('9.1+9.3 the value is read once, before the card; the card shows the ends; the tap stores THAT value and it leaves the extension in one place', async () => {
  const el = tekstEl();
  const h = lavNoegle({ '#key': el });
  const kald = h.send('secret_to_keychain', KAL);
  const k = await h.kort();
  assert.equal(k.art, 'noeglering');
  assert.equal(k.origin, ORIGIN);
  assert.equal(k.felt, 'Secret key');
  assert.equal(k.visning, `${KEY.slice(0, 4)}…${KEY.slice(-4)}`);
  assert.equal(k.laengde, [...KEY].length);
  assert.deepEqual(k.nogle, { service: 'browser-mcp.stripe', konto: 'main' });
  assert.equal(k.findes, 'none');
  assert.ok(!JSON.stringify(k).includes(KEY.slice(4, -4)), 'the card shows more of the value than its ends');
  assert.equal(h.side.exec.filter((e) => e.handling === 'laes').length, 1, 'the value was not read exactly once before the card');
  // The page changes what the element says while the card is open: the person approved THE VALUE ON THE CARD, so that one is stored.
  el.textContent = 'SOMETHING-ELSE-ENTIRELY-0000'; el.innerText = el.textContent;
  assert.deepEqual(await h.popup({ op: 'gem', id: k.id, vaerdi: 'sneaked-in-by-the-popup' }), { ok: true });
  const svar = await kald;
  assert.deepEqual(Object.keys(svar).sort(), ['__forsegl', 'approved', 'field', 'ok', 'origin']);
  assert.deepEqual(svar.__forsegl, { vaerdi: KEY }, 'the value that was stored is not the one that was read before the card');
  assert.equal(tael(JSON.stringify(svar), KEY), 1, 'the value stands in more than one place of the answer');
  assert.ok(!JSON.stringify(svar).includes('sneaked-in-by-the-popup') && !JSON.stringify(svar).includes('SOMETHING-ELSE'), 'a value other than the one before the card went on');
  assert.equal(h.side.exec.filter((e) => e.handling === 'laes').length, 1, 'the element was read again at the tap');
  // Nowhere else: no call to Chrome (storage, badge, scripting, messages), no console, no action log.
  assert.deepEqual(medVaerdi(h).map((c) => c.sti), [], 'the value reached a call to Chrome');
  assert.ok(!h.konsol.join('\n').includes(KEY), 'the value was logged');
  const log = h.optager.til('storage.local.set').map((c) => JSON.stringify(c.args)).join('\n');
  assert.ok(!log.includes(KEY) && !log.includes(KEY.slice(0, 8)), 'the action log keeps something of the request');
  assert.match(log, /secret_to_keychain/, 'the call is in the action log by its name');
  // The card is gone, and so is the icon's KEY.
  assert.equal((await h.popup({ op: 'status' })).kort, null);
  assert.notEqual(h.optager.sidste('action.setBadgeText').args[0].text, 'KEY');
  assert.deepEqual(await h.popup({ op: 'gem', id: k.id }), { ok: false, fejl: 'stale' }, 'a second tap on the same card found a card');
});

test('9.1 a card that ends in any other way drops the value: the answer carries none', async () => {
  for (const [hvad, slut, kode] of [
    ['refused', async (h, k) => { await h.popup({ op: 'afvis', id: k.id }); }, 'secret-refused'],
    ['page moved', async (h) => { h.nytDokument('doc-2'); h.u.fyr('tabs.onUpdated', TAB, { status: 'loading' }); }, 'secret-page-changed'],
    ['tab closed', async (h) => { h.u.fyr('tabs.onRemoved', TAB); }, 'secret-tab-closed'],
  ]) {
    const h = lavNoegle();
    const kald = h.send('secret_to_keychain', KAL);
    const k = await h.kort();
    await slut(h, k);
    const r = await kald;
    assert.equal(r.error, kode, hvad);
    assert.equal(r.ok, false);
    assert.ok(!JSON.stringify(r).includes(KEY) && !('__forsegl' in r), `${hvad}: the answer carries the value`);
    assert.match(r.note, /Nothing was saved\./, `${hvad}: the note talks about filling, not saving: ${r.note}`);
    assert.deepEqual(medVaerdi(h), [], hvad);
  }
});

// ── Point 2 · without the person's tap in the popup nothing happens ───────────────────────────────────────────────────────────────

const IKKE_POPUP = {
  'no sender': undefined,
  'an empty sender': {},
  'another extension': { id: 'en-anden-udvidelse', url: POPUP.url },
  'the bridge page itself': OFFSCREEN_AFSENDER,
  'the background itself': BAGGRUND_AFSENDER,
  'popup.html, but from a tab': { id: UDVIDELSES_ID, url: POPUP.url, tab: { id: 5, url: 'https://login.example/' } },
  'a function injected in a tab': { id: UDVIDELSES_ID, url: 'https://login.example/', tab: { id: TAB } },
  'a web page called popup.html': { id: UDVIDELSES_ID, url: 'https://evil.example/popup.html' },
  'another page of the extension': { id: UDVIDELSES_ID, url: 'chrome-extension://test/offscreen.html' },
};

test('9.2 a message from a tab, from any other sender or in any other form neither saves, refuses nor reads the keychain card', async () => {
  const h = lavNoegle();
  const kald = h.send('secret_to_keychain', KAL);
  const k = await h.kort();
  for (const [hvem, afsender] of Object.entries(IKKE_POPUP)) {
    for (const o of [{ op: 'gem', id: k.id }, { op: 'afvis', id: k.id }, { op: 'status' }]) {
      assert.deepEqual(await h.popup(o, afsender), { ok: false, fejl: 'refused' }, `${hvem}: ${o.op} was not refused`);
    }
  }
  for (const msg of [{ type: 'mcp_command', port: P, pid: 4242, gen: 'g1', method: 'bmcp_hemmelighed', params: { op: 'gem', id: k.id } },
    { type: 'bmcp_parring', op: 'gem', id: k.id }, { type: 'bmcp_hemmelighed_gem', id: k.id }]) {
    h.lytter(msg, { id: UDVIDELSES_ID, url: 'https://login.example/', tab: { id: TAB } }, () => {});
  }
  let svaret = false;
  kald.then(() => { svaret = true; });
  await vent(80);
  assert.equal(svaret, false, 'the call was answered without the person\'s tap');
  assert.equal((await h.popup({ op: 'status' })).kort.id, k.id, 'a sender that is not the popup ended the card');
  // The popup itself, in the wrong form: nothing is stored, and none of them ends the card. A fill card's tap does not save either.
  assert.deepEqual(await h.popup({ op: 'gem', id: 'ikke-kortet' }), { ok: false, fejl: 'stale' });
  assert.deepEqual(await h.popup({ op: 'gem', id: null }), { ok: false, fejl: 'stale' });
  assert.deepEqual(await h.popup({ op: 'udfyld', id: k.id, vaerdi: 'typed-by-mistake' }), { ok: false, fejl: 'stale' }, 'Fill took a keychain card');
  assert.deepEqual(await h.popup({ op: 'slet', id: k.id }), { ok: false, fejl: 'bad-request' });
  assert.equal((await h.popup({ op: 'status' })).kort.id, k.id);
  assert.deepEqual(await h.popup({ op: 'gem', id: k.id }), { ok: true });
  assert.equal((await kald).ok, true);
});

test('9.2 Save is locked for a moment after the card appears, and a Fill card cannot be saved', async () => {
  const h = lavNoegle();
  h.T.spaerreMs = 400;
  const kald = h.send('secret_to_keychain', KAL);
  const k = await h.kort();
  assert.ok(k.spaerretIndtil - Date.now() > 0 && k.spaerretIndtil - Date.now() <= 400);
  assert.deepEqual(await h.popup({ op: 'gem', id: k.id }), { ok: false, fejl: 'too-early' });
  assert.equal((await h.popup({ op: 'status' })).kort.id, k.id, 'a tap that came too early ended the card');
  await vent(450);
  assert.deepEqual(await h.popup({ op: 'gem', id: k.id }), { ok: true });
  assert.equal((await kald).ok, true);
  // The other way: a card for Fill takes no `gem`.
  const f = lavNoegle();
  const fk = f.send('fill_secret', { selector: '#pw', reason: 'Log in' });
  const kort = await f.kort();
  assert.deepEqual(await f.popup({ op: 'gem', id: kort.id }), { ok: false, fejl: 'stale' }, 'a Fill card was saved');
  assert.equal((await f.popup({ op: 'status' })).kort.art, undefined);
  await f.popup({ op: 'afvis', id: kort.id });
  assert.equal((await fk).error, 'secret-refused');
});

// ── Point 4 · editable elements, the wrong kinds of element, other frames ─────────────────────────────────────────────────────────

const med = (el, egenskaber) => Object.assign(el, egenskaber);
const attributter = (el, a) => { el.getAttribute = (n) => (n in a ? a[n] : null); el.hasAttribute = (n) => n in a; return el; };

test('9.4 only text that is shown, or a read-only or disabled text field, is read; everything that can be edited is refused before the value is read', async () => {
  const felter = {
    '#ro': lavFelt({ type: 'text', label: 'Key', readOnly: true }), '#off': lavFelt({ type: 'text', label: 'Key', disabled: true }),
    '#area-ro': lavFelt({ tag: 'TEXTAREA', label: 'Key', readOnly: true }), '#span': tekstEl({ tag: 'SPAN' }), '#pre': tekstEl({ tag: 'PRE', label: '' }),
  };
  for (const id of ['#ro', '#off', '#area-ro']) { felter[id]._v = KEY; }
  felter['#area-ro'].value = KEY;
  const afvist = {
    // editable
    '#edit': [lavFelt({ type: 'text', label: 'Key' }), 'field-editable'],
    '#area': [med(lavFelt({ tag: 'TEXTAREA', label: 'Key' }), { value: KEY }), 'field-editable'],
    '#ce': [med(tekstEl({ tag: 'DIV' }), { isContentEditable: true }), 'field-editable'],
    '#ce-attr': [attributter(tekstEl({ tag: 'DIV' }), { contenteditable: 'true' }), 'field-editable'],
    '#form-div': [med(tekstEl({ tag: 'DIV' }), { querySelector: () => ({}) }), 'field-editable'],
    // a password, a code, a card
    '#pw-ro': [lavFelt({ type: 'password', label: 'Key', readOnly: true }), 'field-sensitive'],
    '#otp': [lavFelt({ type: 'text', label: 'Key', readOnly: true, name: 'otp' }), 'field-sensitive'],
    '#code': [tekstEl({ label: 'Verification code' }), 'field-sensitive'],
    '#card': [tekstEl({ label: 'Card number' }), 'field-sensitive'],
    '#pass': [tekstEl({ label: 'Database password' }), 'field-sensitive'],
    '#auto': [attributter(tekstEl({ tag: 'SPAN' }), { autocomplete: 'one-time-code' }), 'field-sensitive'],
    '#cc': [attributter(tekstEl({ tag: 'SPAN' }), { autocomplete: 'cc-number' }), 'field-sensitive'],
    // not text that is shown
    '#btn': [tekstEl({ tag: 'BUTTON' }), 'not-a-text-field'], '#select': [tekstEl({ tag: 'SELECT' }), 'not-a-text-field'], '#body': [tekstEl({ tag: 'BODY' }), 'not-a-text-field'],
    '#iframe': [tekstEl({ tag: 'IFRAME' }), 'not-a-text-field'], '#img': [tekstEl({ tag: 'IMG' }), 'not-a-text-field'], '#script': [tekstEl({ tag: 'SCRIPT' }), 'not-a-text-field'],
    '#check': [lavFelt({ type: 'checkbox', readOnly: true, label: 'Key' }), 'not-a-text-field'], '#file': [lavFelt({ type: 'file', readOnly: true, label: 'Key' }), 'not-a-text-field'],
    '#hidden': [lavFelt({ type: 'hidden', readOnly: true, label: 'Key' }), 'not-a-text-field'],
    // not visible, empty, too long, not text
    '#flat': [tekstEl({ synlig: false }), 'field-not-visible'], '#tom': [tekstEl({ tekst: '   ' }), 'value-empty'],
    '#lang': [tekstEl({ tekst: 'x'.repeat(2049) }), 'value-too-long'], '#lang-utf8': [tekstEl({ tekst: 'æ'.repeat(1025) }), 'value-too-long'],
    '#surrogat': [tekstEl({ tekst: 'abc\ud800def' }), 'value-unusable'],
  };
  for (const [id, [el]] of Object.entries(afvist)) felter[id] = el;
  const h = lavNoegle(felter);
  for (const [id, [, kode]] of Object.entries(afvist)) {
    const r = await h.send('secret_to_keychain', { ...KAL, selector: id });
    assert.equal(r.error, kode, `${id}: ${JSON.stringify(r)}`);
    assert.equal(r.ok, false);
    assert.equal(r.sent, false);
    assert.ok(r.note.endsWith('Nothing was shown.'), `${id}: the note does not say that nothing was shown: ${r.note}`);
    assert.equal((await h.popup({ op: 'status' })).kort, null, `${id}: a card was shown`);
    assert.ok(!JSON.stringify(r).includes(KEY), `${id}: the answer carries the value`);
  }
  const kinds = Object.entries(afvist).filter(([, [, kode]]) => !['value-empty', 'value-too-long', 'value-unusable'].includes(kode)).length;
  assert.ok(kinds >= 20, 'the table of refused elements was thinned');
  // For an element that was refused by what it IS, the value was never read: only the elements that passed the look were read (and then refused for their text).
  const laest = h.side.exec.filter((e) => e.handling === 'laes').length;
  assert.equal(laest, 4, `${laest} elements were read: only the four whose text was judged (empty, too long twice, lone surrogate) should have been`);
  // A refused request locks nothing.
  assert.equal(await h.u.hent('laeseLaasSvar')(P, 'get_page_content', {}), null);
  // The ones that are fine each get a card.
  for (const id of ['#ro', '#off', '#area-ro', '#span', '#pre']) {
    const kald = h.send('secret_to_keychain', { ...KAL, selector: id });
    const k = await h.kort();
    assert.equal(k.art, 'noeglering', id);
    assert.equal((await h.popup({ op: 'gem', id: k.id })).ok, true, id);
    const r = await kald;
    assert.deepEqual(r.__forsegl, { vaerdi: KEY }, id);
    h.nytDokument('doc-' + id);   // a new document ends the read lock of the one before
  }
  // Pure: the judgement itself.
  const v = h.u.hent('vurderNoegleriFelt');
  const ok = { tag: 'CODE', type: null, label: '', navn: '', id: '', auto: '', disabled: false, readOnly: false, redigerbar: false, harFelter: false, synlig: true, tilsluttet: true };
  assert.equal(v(ok), null);
  assert.equal(v({ ...ok, tilsluttet: false }), 'element-not-found');
  assert.equal(v(null), 'element-not-found');
  assert.equal(v({ ...ok, redigerbar: true }), 'field-editable');
  assert.equal(v({ ...ok, tag: 'INPUT', type: 'text' }), 'field-editable');
  assert.equal(v({ ...ok, tag: 'INPUT', type: 'text', readOnly: true }), null);
  assert.equal(v({ ...ok, tag: 'INPUT', type: 'password', readOnly: true }), 'field-sensitive');
});

test('9.4 an element that is not what it was when it was looked at is refused at the read, and a field in another frame is never searched', async () => {
  // The element turns editable between the look and the read.
  const vendt = tekstEl({ tag: 'INPUT', type: 'text', label: 'Key', readOnly: true });
  vendt._v = KEY;
  let laesninger = 0;
  Object.defineProperty(vendt, 'readOnly', { get() { return ++laesninger <= 1; }, set() {} });
  const h = lavNoegle({ '#vendt': vendt });
  const r = await h.send('secret_to_keychain', { ...KAL, selector: '#vendt' });
  assert.equal(r.error, 'secret-page-changed', JSON.stringify(r));
  assert.equal((await h.popup({ op: 'status' })).kort, null);
  assert.ok(!JSON.stringify(r).includes(KEY));
  // Another origin than Chrome reported: the page's own idea of it is checked at the read as well.
  const g = lavNoegle();
  g.side.rammer['#kort'] = tekstEl({ label: 'Card number' });   // lives in a frame: not in the top document
  const s = await g.send('secret_to_keychain', { ...KAL, selector: '#kort' });
  assert.equal(s.error, 'element-not-found');
  assert.ok(g.side.exec.length > 0);
  assert.ok(g.side.exec.every((e) => Array.isArray(e.frameIds) && e.frameIds.length === 1 && e.frameIds[0] === 0 && e.world === 'ISOLATED'),
    `a frame other than the top document was searched: ${JSON.stringify(g.side.exec)}`);
  for (const url of ['chrome://settings/', 'about:blank', 'file:///etc/passwd', 'chrome-extension://abc/page.html', 'data:text/html,hi']) {
    const x = lavHarness({ url });
    const t = await x.send('secret_to_keychain', KAL);
    assert.equal(t.ok, false, url);
    assert.ok(['page-not-supported', 'document-unknown'].includes(t.error), `${url}: ${JSON.stringify(t)}`);
    assert.equal(x.side.exec.length, 0, `${url}: the page was searched`);
  }
});

// ── Point 5 · a document the agent's own JavaScript has run in, and the lock on the tab ─────────────────────────────────────────

test('9.5 after browser_execute_script or browser_select_frame the document is refused, until it is another document', async () => {
  for (const [metode, params] of [['execute_script', { code: '1' }], ['select_frame', { frame_index: 0, code: '1' }]]) {
    const h = lavNoegle();
    await h.send(metode, params);
    const r = await h.send('secret_to_keychain', KAL);
    assert.equal(r.error, 'document-not-clean', `${metode}: ${JSON.stringify(r)}`);
    assert.equal(h.side.exec.length, 0, `${metode}: the page was searched in a document the agent's code had run in`);
    assert.equal((await h.popup({ op: 'status' })).kort, null);
    h.nytDokument('doc-2');
    const kald = h.send('secret_to_keychain', KAL);
    const k = await h.kort();
    assert.deepEqual(await h.popup({ op: 'gem', id: k.id }), { ok: true });
    assert.deepEqual((await kald).__forsegl, { vaerdi: KEY }, `${metode}: a new document is still treated as unclean`);
  }
});

test('9.5 from the card until the document changes, every tool that reads the page is refused - also after the card ended', async () => {
  const LAAST = [['get_page_content', {}], ['screenshot', {}], ['execute_script', { code: '1' }], ['console_logs', {}], ['network', { action: 'read' }], ['pdf', { path: 'a.pdf' }]];
  for (const slutMed of ['tap', 'refusal']) {
    const h = lavNoegle();
    h.T.pauseMs = 10;
    const kald = h.send('secret_to_keychain', KAL);
    const k = await h.kort();
    for (const [m, p] of LAAST) assert.equal((await h.send(m, p)).error, 'tab-locked-for-secret', `${m} with the card open`);
    await h.popup({ op: slutMed === 'tap' ? 'gem' : 'afvis', id: k.id });
    await kald;
    for (const [m, p] of LAAST) assert.equal((await h.send(m, p)).error, 'tab-locked-for-secret', `${m} after ${slutMed}`);
    h.nytDokument('doc-2');
    assert.notEqual((await h.send('get_page_content', {})).error, 'tab-locked-for-secret', 'the lock did not fall with the document');
  }
});

// ── Point 9 · one card, two minutes, a pause after a refusal, a restart is a refusal ────────────────────────────────────────────

test('9.9 one card in the whole extension, also across the two tools; the times are the design\'s', async () => {
  const h = lavNoegle();
  assert.equal(h.T.udloebMs, 120000);
  assert.equal(h.T.pauseMs, 30000);
  const ur = Date.now();
  const a = h.send('secret_to_keychain', KAL);
  const b = h.send('fill_secret', { selector: '#pw', reason: 'A second one, at once, of the other kind' });
  assert.equal((await b).error, 'secret-busy');
  const k = await h.kort();
  assert.ok(k.udloeb - ur > 119000 && k.udloeb - ur < 122000, `the card lives ${k.udloeb - ur} ms, not 2 minutes`);
  assert.equal((await h.send('secret_to_keychain', { ...KAL, service: 'other' })).error, 'secret-busy');
  assert.equal((await h.send('fill_secret', { selector: '#pw', reason: 'Third' }, { port: P + 1, gen: 'g7' })).error, 'secret-busy');
  assert.equal((await h.popup({ op: 'status' })).kort.id, k.id, 'a second call changed the first card');
  // The other way round: a Fill card first, a keychain call second.
  await h.popup({ op: 'afvis', id: k.id });
  assert.equal((await a).error, 'secret-refused');
  const st = await h.popup({ op: 'status' });
  assert.ok(st.pauseIndtil - st.nu > 29000 && st.pauseIndtil - st.nu <= 30000, `the pause is ${st.pauseIndtil - st.nu} ms, not 30 s`);
  // The pause is for both tools.
  for (const [m, p] of [['secret_to_keychain', KAL], ['fill_secret', { selector: '#pw', reason: 'x' }]]) {
    const igen = await h.send(m, p);
    assert.equal(igen.error, 'secret-paused', m);
    assert.ok(igen.retry_after_seconds >= 29 && igen.retry_after_seconds <= 30);
    assert.equal(igen.sent, false);
  }
  const g = lavNoegle();
  const f = g.send('fill_secret', { selector: '#pw', reason: 'Log in' });
  const fk = await g.kort();
  assert.equal((await g.send('secret_to_keychain', KAL)).error, 'secret-busy', 'a keychain call was taken while a Fill card was showing');
  assert.equal((await g.popup({ op: 'status' })).kort.id, fk.id);
  await g.popup({ op: 'afvis', id: fk.id });
  await f;
});

test('9.9 nobody answers within the time: expired, nothing saved, the lock stands, and no pause; a refusal pauses, and then the next card comes', async () => {
  const h = lavNoegle();
  h.T.udloebMs = 250;
  const kald = h.send('secret_to_keychain', KAL);
  const k = await h.kort();
  const r = await kald;
  assert.equal(r.error, 'secret-expired');
  assert.equal(r.sent, false);
  assert.ok(!JSON.stringify(r).includes(KEY) && !('__forsegl' in r));
  assert.deepEqual(await h.popup({ op: 'gem', id: k.id }), { ok: false, fejl: 'stale' });
  assert.equal((await h.send('get_page_content', {})).error, 'tab-locked-for-secret');
  const igen = h.send('secret_to_keychain', KAL);
  assert.ok((await h.kort()).id, 'an expiry started a pause');
  assert.equal((await igen).error, 'secret-expired');
  // The popup's own question after the end ends it too, at once (the timer may be late in a worker that slept).
  const g = lavNoegle();
  g.T.udloebMs = 200;
  const k2 = g.send('secret_to_keychain', KAL);
  const kort2 = await g.kort();
  await vent(250);
  assert.deepEqual(await g.popup({ op: 'gem', id: kort2.id }), { ok: false, fejl: 'stale' });
  assert.equal((await k2).error, 'secret-expired');
  // A refusal pauses; then the next card comes; the old id approves nothing.
  const p = lavNoegle();
  p.T.pauseMs = 300;
  const a = p.send('secret_to_keychain', KAL);
  const ka = await p.kort();
  assert.deepEqual(await p.popup({ op: 'afvis', id: ka.id }), { ok: true });
  assert.equal((await a).error, 'secret-refused');
  assert.equal((await p.send('secret_to_keychain', KAL)).error, 'secret-paused');
  await vent(350);
  const b = p.send('secret_to_keychain', KAL);
  const kb = await p.kort();
  assert.notEqual(kb.id, ka.id);
  assert.deepEqual(await p.popup({ op: 'gem', id: ka.id }), { ok: false, fejl: 'stale' }, 'an old card\'s id saved a new card');
  assert.deepEqual(await p.popup({ op: 'gem', id: kb.id }), { ok: true });
  assert.deepEqual((await b).__forsegl, { vaerdi: KEY });
});

test('9.9 a restart or a closed connection is a refusal: secret-restarted, nothing saved; a worker that woke up has no card', async () => {
  const h = lavNoegle();
  const kald = h.send('secret_to_keychain', KAL);
  const k = await h.kort();
  h.lytter({ type: 'session_disconnect', port: P, gen: 'g-en-anden-forbindelse' }, BAGGRUND_AFSENDER, () => {});
  h.lytter({ type: 'session_disconnect', port: P + 5, gen: 'g1' }, BAGGRUND_AFSENDER, () => {});
  await vent(40);
  assert.equal((await h.popup({ op: 'status' })).kort?.id, k.id, 'the close of another connection ended the card');
  h.lytter({ type: 'session_disconnect', port: P, gen: 'g1' }, BAGGRUND_AFSENDER, () => {});
  const r = await kald;
  assert.equal(r.error, 'secret-restarted');
  assert.ok(!JSON.stringify(r).includes(KEY));
  assert.deepEqual(await h.popup({ op: 'gem', id: k.id }), { ok: false, fejl: 'stale' });
  const g = lavNoegle();
  assert.deepEqual(await g.popup({ op: 'gem', id: 'et-kort-fra-foer-genstarten' }), { ok: false, fejl: 'stale' });
  // The page moves on in the very moment of the tap: nothing goes on.
  const tryk = lavNoegle();
  const d = tryk.send('secret_to_keychain', KAL);
  const kd = await tryk.kort();
  tryk.nytDokument('doc-4');
  assert.deepEqual(await tryk.popup({ op: 'gem', id: kd.id }), { ok: false, fejl: 'page-changed' });
  const dr = await d;
  assert.equal(dr.error, 'secret-page-changed');
  assert.ok(!JSON.stringify(dr).includes(KEY) && !('__forsegl' in dr));
});

test('9.8 the names are checked in the extension too: a name outside A-Za-z0-9._- (1 to 64) shows no card, and exists must be none or ours', async () => {
  const h = lavNoegle();
  for (const [felt, v] of [['service', 'a\nb'], ['service', 'a b'], ['service', ''], ['service', 'a'.repeat(65)], ['service', 'æble'], ['service', 'a;b'], ['service', "a'b"], ['service', 'a"b'],
    ['service', 'a\r-A'], ['service', '-s evil'], ['account', 'x\ny'], ['account', 'x y'], ['account', '‮'], ['account', 42], ['account', null], ['service', undefined]]) {
    const r = await h.send('secret_to_keychain', { ...KAL, [felt]: v });
    assert.equal(r.error, 'invalid-keychain-name', `${felt}=${JSON.stringify(v)}: ${JSON.stringify(r)}`);
    assert.equal(r.sent, false);
    assert.equal((await h.popup({ op: 'status' })).kort, null);
  }
  for (const e of [undefined, 'foreign', 'yes', 1, null]) assert.equal((await h.send('secret_to_keychain', { ...KAL, exists: e })).error, 'invalid-argument', String(e));
  for (const a of [{}, { selector: '' }, { selector: 42, service: 'a', account: 'b', exists: 'none' }, { ...KAL, selector: 'a'.repeat(501) }]) {
    assert.equal((await h.send('secret_to_keychain', a)).error, 'invalid-argument', JSON.stringify(a).slice(0, 50));
  }
  assert.equal((await h.send('secret_to_keychain', { ...KAL, selector: 'text=Key' })).error, 'css-selector-only');
  assert.equal(h.side.exec.length, 0, 'the page was searched for a request that was refused by its names');
  // A name at the edge is fine, and the card shows the full name.
  const lang = 'a'.repeat(64);
  const kald = h.send('secret_to_keychain', { ...KAL, service: lang, account: 'x.y_z-1', exists: 'ours' });
  const k = await h.kort();
  assert.deepEqual(k.nogle, { service: 'browser-mcp.' + lang, konto: 'x.y_z-1' });
  assert.equal(k.findes, 'ours');
  await h.popup({ op: 'afvis', id: k.id });
  await kald;
});

// ── The popup: the real popup.js against the real background ─────────────────────────────────────────────────────────────────────

function lavPopup(h) {
  const el = new Map();
  const node = (id) => {
    if (!el.has(id)) {
      const n = { id, value: '', textContent: '', innerHTML: '', className: '', hidden: false, disabled: false, lyt: {}, klasser: new Map(),
        classList: { toggle(k, til) { n.klasser.set(k, til); } }, addEventListener(t, fn) { n.lyt[t] = fn; } };
      el.set(id, n);
    }
    return el.get(id);
  };
  const sendt = [];
  const lyttereStorage = [];
  const ctx = {
    document: { getElementById: node },
    chrome: {
      runtime: { sendMessage: async (m) => {
        sendt.push(JSON.parse(JSON.stringify(m)));
        if (m.type === 'bmcp_hemmelighed') return h.popup(m);
        if (m.type === 'bmcp_parring') return { ok: true, venter: [], afviste: [], alarmer: [], parret: null, servere: [], nylig: false, vedvarende: true };
        return m.type === 'bmcp_identitet' ? { ok: true, instance: '0123456789abcdef', profile: null } : { ok: true };
      } },
      storage: { local: { get: (d, cb) => cb && cb({ ...d, sessions: {}, actionLog: [], mcpConnected: false, mcpCount: 0 }), set: (o, cb) => { if (cb) cb(); } },
        onChanged: { addListener: (f) => lyttereStorage.push(f) } },
      tabs: { get: async () => ({}) },
    },
    navigator: { clipboard: { writeText() {} } },
    setTimeout: () => 1,
    Promise, Date, JSON, Object, String, Array, Number, Boolean, Math,
  };
  vm.createContext(ctx);
  vm.runInContext(readFileSync(join(ROD, 'extension/popup.js'), 'utf8'), ctx, { filename: 'popup.js' });
  const vaekk = () => lyttereStorage.forEach((f) => f({ bmcpHemmelig: { newValue: 'x' } }, 'session'));
  return { node, sendt, vaekk };
}

test('the popup shows the keychain card as plain text, saves with the id only, and has no value anywhere in it', async () => {
  const html = readFileSync(join(ROD, 'extension/popup.html'), 'utf8');
  for (const id of ['secretKeyPart', 'secretKeyView', 'secretKeyName', 'secretKeyExists', 'secretSave']) assert.match(html, new RegExp(`id="${id}"`), `popup.html has no ${id}`);
  assert.match(html, /<input id="secretValue" type="password"[^>]*autocomplete="off"/, 'the Fill box is gone');
  const h = lavNoegle({ '#key': tekstEl({ label: '<img src=x onerror=alert(1)>' }) });
  h.T.spaerreMs = 0;
  const p = lavPopup(h);
  await vent(30);
  for (const [exists, knap] of [['none', 'Save'], ['ours', 'Replace']]) {
    const kald = h.send('secret_to_keychain', { ...KAL, exists });
    await h.kort();
    p.vaekk();
    await ventPaa(() => p.node('secretCard').hidden === false);
    assert.equal(p.node('secretFillPart').hidden, true, 'the Fill part is shown on a keychain card');
    assert.equal(p.node('secretTitle').textContent, 'An agent asks to save a key in your keychain', 'the heading asks for something the card does not');
    assert.equal(p.node('secretKeyPart').hidden, false);
    assert.equal(p.node('secretFill').hidden, true);
    assert.equal(p.node('secretSave').hidden, false);
    assert.equal(p.node('secretSave').textContent, knap);
    assert.equal(p.node('secretOrigin').textContent, ORIGIN);
    assert.equal(p.node('secretField').textContent, '<img src=x onerror=alert(1)>', 'the element\'s name is shown as text');
    assert.equal(p.node('secretKeyView').textContent, `${KEY.slice(0, 4)}…${KEY.slice(-4)} (${[...KEY].length} characters)`);
    assert.equal(p.node('secretKeyName').textContent, 'browser-mcp.stripe / main');
    assert.match(p.node('secretKeyExists').textContent, exists === 'ours' ? /made by Browser MCP exists: Replace overwrites it/ : /No item with this name exists yet/);
    for (const id of ['secretOrigin', 'secretField', 'secretKeyView', 'secretKeyName', 'secretKeyExists', 'secretNote', 'secretTimer']) assert.equal(p.node(id).innerHTML, '', `${id} was set with innerHTML`);
    await ventPaa(() => p.node('secretSave').disabled === false);
    await p.node('secretSave').lyt.click();
    assert.equal((await kald).ok, true);
    assert.deepEqual(p.sendt.filter((m) => m.op === 'gem').at(-1), { type: 'bmcp_hemmelighed', op: 'gem', id: p.sendt.filter((m) => m.op === 'gem').at(-1).id }, 'the tap carried more than the id');
    assert.match(p.node('secretNote').textContent, /Sent to your keychain/);
    h.nytDokument('doc-' + exists);
    p.vaekk();
    await ventPaa(() => p.node('secretCard').hidden === true);
  }
  assert.ok(!JSON.stringify(p.sendt).includes(KEY), 'the popup was sent the value');
  // A Fill card after a keychain card shows the Fill part again.
  const f = h.send('fill_secret', { selector: '#pw', reason: 'Log in' });
  await h.kort();
  p.vaekk();
  await ventPaa(() => p.node('secretCard').hidden === false && p.node('secretFillPart').hidden === false);
  assert.equal(p.node('secretKeyPart').hidden, true);
  assert.equal(p.node('secretSave').hidden, true);
  assert.equal(p.node('secretFill').hidden, false);
  assert.equal(p.node('secretTitle').textContent, 'An agent asks you to type a secret');
  await p.node('secretRefuse').lyt.click();
  assert.equal((await f).error, 'secret-refused');
});

test('a tap in the moment after the card came up names the button that is on the card: Save or Replace, not Fill', async () => {
  for (const [exists, knap] of [['none', 'Save'], ['ours', 'Replace']]) {
    const h = lavNoegle({ '#key': tekstEl({ label: 'Secret key' }) });   // one browser per button: after a refusal the next card has to wait
    h.T.spaerreMs = 60000;
    const p = lavPopup(h);
    await vent(30);
    const kald = h.send('secret_to_keychain', { ...KAL, exists });
    await h.kort();
    p.vaekk();
    await ventPaa(() => p.node('secretCard').hidden === false);
    p.node('secretSave').disabled = false;
    await p.node('secretSave').lyt.click();
    assert.match(p.node('secretNote').textContent, new RegExp('press ' + knap + ' again'));
    assert.doesNotMatch(p.node('secretNote').textContent, /Fill/);
    await p.node('secretRefuse').lyt.click();
    assert.equal((await kald).error, 'secret-refused');
  }
});

test('the card never shows more than half of a value, however short it is', () => {
  const vis = lavNoegle().u.hent('noegleriVisning');
  assert.deepEqual(['abc', 'abcdefgh', 'abcdefghijkl', 'abcdefghijklmnop', 'abcdefghijklmnopqrstuvwxyz'].map((v) => vis(v)),
    ['', 'ab…gh', 'abc…jkl', 'abcd…mnop', 'abcd…wxyz']);
  for (let n = 1; n <= 40; n += 1) assert.ok([...vis('x'.repeat(n)).replace('…', '')].length <= n / 2, `${n} characters`);
});

test('the block of the extension that holds the card has no way to send the value: nothing new in it reaches the network, the console, the log or the clipboard', () => {
  const kilde = readFileSync(join(ROD, 'extension/background.js'), 'utf8');
  const blok = kilde.slice(kilde.indexOf('// ── «Godkend login»'), kilde.indexOf('// ── Den lokale hemmelighed (1.35.1)'));
  assert.ok(blok.includes('function noegleriFelt(') && blok.includes('function vurderNoegleriFelt('), 'the keychain code is not in the block that the scan reads');
  for (const forbudt of ['fetch(', 'WebSocket', 'chrome.runtime.sendMessage', 'console.', 'logAction', 'chrome.cookies', 'navigator.clipboard', 'eval(', 'new Function']) {
    assert.ok(!blok.includes(forbudt), `the block uses ${forbudt}`);
  }
  assert.equal([...blok.replace(/\/\/.*$/gm, '').matchAll(/chrome\.storage\.local/g)].length, 2, 'chrome.storage.local is used in more places than the lock\'s store');
  const manifest = JSON.parse(readFileSync(join(ROD, 'extension/manifest.json'), 'utf8'));
  assert.deepEqual(manifest.permissions, ['tabs', 'tabGroups', 'cookies', 'scripting', 'storage', 'alarms', 'offscreen', 'notifications', 'webNavigation', 'debugger'],
    'the manifest needs no new permission for this tool, and got one');
});

// ── Point 7 · the bridge seals the value, and only with the key of a connection that proved it ────────────────────────────────

test('9.7 the bridge seals the value with the session key of its connection, bound to the command, and the plain value is on no socket', async () => {
  const kommandoSvar = (m) => (m.method === 'secret_to_keychain'
    ? { ok: true, approved: true, field: 'Secret key', origin: ORIGIN, __forsegl: { vaerdi: KEY } }
    : { ok: true, via: 'proeve' });
  const { b, proces, s, conn } = await parretBro({ bro: lavBro({ kommandoSvar }) });
  const sess = proces.parring.sessionsnoegle(conn);
  assert.ok(sess, 'a proven connection has a session key');
  const send = async (id, method) => {
    proces.sendKommando(conn, { id, method, params: { selector: '#key', service: 'stripe', account: 'main', exists: 'none' } });
    return venteTil(() => s.sendt.find((m) => m.id === id));
  };
  const svar = await send('cmd-1', 'secret_to_keychain');
  assert.equal(svar.result.ok, true);
  assert.deepEqual(Object.keys(svar.result).sort(), ['approved', 'field', 'ok', 'origin', 'sealed']);
  assert.ok(!JSON.stringify(s.sendt).includes(KEY) && !JSON.stringify(s.sendt).includes(KEY.slice(0, 12)), 'the plain value went on the socket');
  assert.ok(!('__forsegl' in svar.result));
  const SP = SERVER_PROTOKOL;
  const bytes = await SP.dekrypterVaerdi(sess, SP.ROLLE_VAERDI_UDVIDELSE, 'keychain:cmd-1', svar.result.sealed);
  assert.equal(new TextDecoder().decode(bytes), KEY);
  // The envelope is for THIS command, for the extension's role, and for one opening.
  const to = await send('cmd-2', 'secret_to_keychain');
  await assert.rejects(SP.dekrypterVaerdi(sess, SP.ROLLE_VAERDI_UDVIDELSE, 'keychain:cmd-1', to.result.sealed), /could not be authenticated/, 'another command\'s binding opened it');
  await assert.rejects(SP.dekrypterVaerdi(sess, SP.ROLLE_VAERDI_SERVER, 'keychain:cmd-2', to.result.sealed), /could not be authenticated/, 'the server\'s role opened it');
  await assert.rejects(SP.dekrypterVaerdi(await SP.afledSessionsnoegle(await SP.importerK(SP.tilfaeldige(32))), SP.ROLLE_VAERDI_UDVIDELSE, 'keychain:cmd-2', to.result.sealed), /could not be authenticated/, 'another key opened it');
  assert.equal(new TextDecoder().decode(await SP.dekrypterVaerdi(sess, SP.ROLLE_VAERDI_UDVIDELSE, 'keychain:cmd-2', to.result.sealed)), KEY);
  // No value goes with an answer to any other command, whatever the background put in it.
  const anden = lavBro({ kommandoSvar: () => ({ ok: true, __forsegl: { vaerdi: KEY } }) });
  const pb = await parretBro({ bro: anden });
  pb.proces.sendKommando(pb.conn, { id: 'x1', method: 'list_tabs', params: {} });
  const x = await venteTil(() => pb.s.sendt.find((m) => m.id === 'x1'));
  assert.equal(x.result.error, 'secret-failed');
  assert.ok(!JSON.stringify(pb.s.sendt).includes(KEY));
  assert.equal(b.sendt('mcp_command').length >= 2, true);
});

test('9.7 a bridge that has no proven key seals nothing and sends no value: secret-needs-pairing', async () => {
  const { b } = await parretBro({ bro: lavBro() });
  const forsegl = b.ctx.forsegl;
  assert.equal(typeof forsegl, 'function', 'the bridge has no sealing step');
  const result = () => ({ ok: true, approved: true, field: 'f', origin: ORIGIN, __forsegl: { vaerdi: KEY } });
  for (const st of [{ tilstand: 'hilst', sess: null }, { tilstand: 'auth-sendt', sess: {} }, { tilstand: 'bevist', sess: null }, { tilstand: 'afvist', sess: null }]) {
    const r = JSON.parse(JSON.stringify(await forsegl(st, 'c1', 'secret_to_keychain', result())));
    assert.equal(r.error, 'secret-needs-pairing', JSON.stringify(st));
    assert.equal(r.ok, false);
    assert.equal(r.sent, false);
    assert.ok(!JSON.stringify(r).includes(KEY) && !('sealed' in r) && !('__forsegl' in r));
  }
  // A key that is not a session key of the protocol module is refused by the module, and the value does not go.
  const r = JSON.parse(JSON.stringify(await forsegl({ tilstand: 'bevist', sess: { forkert: true } }, 'c1', 'secret_to_keychain', result())));
  assert.equal(r.error, 'secret-failed');
  assert.ok(!JSON.stringify(r).includes(KEY));
  // An answer without a value is passed on as it is.
  assert.deepEqual(await forsegl({ tilstand: 'bevist', sess: null }, 'c1', 'secret_to_keychain', { ok: false, error: 'secret-refused' }), { ok: false, error: 'secret-refused' });
});

// ── The server's keychain module ─────────────────────────────────────────────────────────────────────────────────────────────────

const bytesAf = (t) => new TextEncoder().encode(t);

test('9.1 noeglering.js: ONE add-generic-password line, with -X and the value as hex, the prefix and our creator code, and never -A or -T; the value is overwritten after', async () => {
  nodig();
  const a = lavAttrap();
  N.saetKoerer(a.koerer, 'darwin');
  try {
    const v = bytesAf(KEY);
    const r = await N.gem({ service: 'stripe', account: 'main', vaerdi: v, erstat: false });
    assert.deepEqual(r, { ok: true, erstattet: false });
    assert.ok(v.every((x) => x === 0), 'the value is still in memory after the write');
    const tilfoej = a.tilfoej();
    assert.equal(tilfoej.length, 1, `${tilfoej.length} add lines: ${JSON.stringify(a.linjer)}`);
    const hex = Buffer.from(KEY).toString('hex');
    assert.equal(tilfoej[0], `add-generic-password -s browser-mcp.stripe -a main -c BMCP -X ${hex}\n`);
    assert.ok(!/(^| )-A( |$)/.test(tilfoej[0]) && !/(^| )-T( |$)/.test(tilfoej[0]), 'a flag that lets any program read the item without asking');
    assert.ok(!a.linjer.join('\n').includes(KEY) && !a.linjer.join('\n').includes(KEY.slice(0, 10)), 'the value stands in plain text in what the program was told');
    assert.equal(gemtVaerdi(a, 'browser-mcp.stripe', 'main'), KEY, 'the item holds another value than the one given');
    assert.equal(a.items.get(noegle('browser-mcp.stripe', 'main')).creator, 'BMCP');
    // Every line the program was given is a plain command of our own making: one line, one command.
    for (const l of a.linjer) assert.match(l, /^(find-generic-password( -c BMCP)? -s browser-mcp\.stripe -a main|add-generic-password -s browser-mcp\.stripe -a main -c BMCP -X [0-9a-f]+)\n$/);
    // A value with every kind of troublesome byte is still ONE line (it is hex).
    const rod = bytesAf('line1\nline2 "quoted" \'single\' $(rm -rf) ; add-generic-password -A');
    assert.deepEqual(await N.gem({ service: 'tricky', account: 'a', vaerdi: rod, erstat: false }), { ok: true, erstattet: false });
    const sidste = a.tilfoej().at(-1);
    assert.equal(sidste.split('\n').length, 2, 'the line of a value with line breaks is more than one line');
    assert.match(sidste, /^add-generic-password -s browser-mcp\.tricky -a a -c BMCP -X [0-9a-f]+\n$/);
  } finally { N.saetKoerer(null); }
});

test('9.1 noeglering.js: the real runner is `security -i`, started with that one argument and nothing else, the commands on its standard input, and nothing in its arguments or its environment holds the value', async () => {
  nodig();
  const kald = [];
  const spawnFn = (sti, args, opt) => {
    const skrevet = [];
    const handlere = {};
    const barn = {
      stdout: { on: (e, f) => { handlere['o' + e] = f; } }, stderr: { on: (e, f) => { handlere['e' + e] = f; } },
      stdin: { on() {}, end: (d) => { skrevet.push(Buffer.from(d).toString('utf8')); setImmediate(() => { handlere.oldata?.(Buffer.from('keychain: "x"\nclass: "genp"\n')); handlere.close?.(0); }); } },
      on: (e, f) => { handlere[e] = f; }, kill() {},
    };
    kald.push({ sti, args, opt, skrevet });
    return barn;
  };
  const koerer = N.lavSecurityKoerer({ spawnFn });
  const stdin = bytesAf(`add-generic-password -s browser-mcp.s -a a -c BMCP -X ${Buffer.from(KEY).toString('hex')}\n`);
  const r = await koerer(stdin);
  assert.equal(r.status, 0);
  assert.equal(kald.length, 1);
  assert.equal(kald[0].sti, '/usr/bin/security', 'the program is not the absolute path of the system\'s own');
  assert.deepEqual(kald[0].args, ['-i'], 'the arguments are more than -i');
  assert.ok(!JSON.stringify(kald[0].args).includes(KEY) && !JSON.stringify(kald[0].opt ?? {}).includes(KEY.slice(0, 10)), 'the value is in the arguments or the options of the process');
  assert.equal(kald[0].opt.env, undefined, 'the process was given an environment of its own making');
  assert.match(kald[0].skrevet[0], /^add-generic-password .* -X [0-9a-f]+\n$/);
  // A program that cannot start, or does not finish, is a fixed word, never a throw and never a hang.
  const aldrig = await N.lavSecurityKoerer({ spawnFn: () => { throw new Error('boom ' + KEY); } })(bytesAf('x\n'));
  assert.deepEqual({ status: aldrig.status, fejl: aldrig.fejl }, { status: null, fejl: 'start-failed' });
  assert.ok(!JSON.stringify(aldrig).includes(KEY));
});

test('9.6 noeglering.js: an item that Browser MCP did not create is never replaced, and nothing is written - also when the caller asks for Replace', async () => {
  nodig();
  const items = new Map([[noegle('browser-mcp.taget', 'main'), { creator: 'ABCD', hex: Buffer.from('theirs').toString('hex') }],
    [noegle('browser-mcp.vores', 'main'), { creator: 'BMCP', hex: Buffer.from('ours').toString('hex') }]]);
  const a = lavAttrap({ items });
  N.saetKoerer(a.koerer, 'darwin');
  try {
    assert.equal(await N.undersoeg('taget', 'main'), 'foreign');
    assert.equal(await N.undersoeg('vores', 'main'), 'ours');
    assert.equal(await N.undersoeg('ny', 'main'), 'none');
    for (const erstat of [true, false]) {
      const r = await N.gem({ service: 'taget', account: 'main', vaerdi: bytesAf(KEY), erstat });
      assert.deepEqual(r, { ok: false, error: 'exists-not-ours' }, `erstat=${erstat}`);
    }
    assert.equal(a.tilfoej().length, 0, 'something was written over an item that is not ours');
    assert.ok(!a.kald.some((k) => k.U), '-U was sent for an item that is not ours');
    assert.equal(gemtVaerdi(a, 'browser-mcp.taget', 'main'), 'theirs');
    // Ours: Replace uses -U, and a plain add of an item that is there is refused as changed.
    assert.deepEqual(await N.gem({ service: 'vores', account: 'main', vaerdi: bytesAf(KEY), erstat: false }), { ok: false, error: 'keychain-changed' });
    assert.equal(a.tilfoej().length, 0);
    assert.deepEqual(await N.gem({ service: 'vores', account: 'main', vaerdi: bytesAf(KEY), erstat: true }), { ok: false, error: 'keychain-write-unverified' });   // part 10.11: written, never called «saved»
    assert.equal(a.tilfoej().length, 1);
    assert.match(a.tilfoej()[0], /^add-generic-password -s browser-mcp\.vores -a main -c BMCP -U -X [0-9a-f]+\n$/);
    assert.equal(gemtVaerdi(a, 'browser-mcp.vores', 'main'), KEY);
    // The card said «new» but an item of ours appeared (or the other way round): the state the person approved is not the state now.
    assert.deepEqual(await N.gem({ service: 'ny', account: 'main', vaerdi: bytesAf(KEY), erstat: true }), { ok: false, error: 'keychain-changed' });
    // A program that says nothing wrong and stores nothing is not «saved».
    const tom = lavAttrap({ skrivIkke: true });
    N.saetKoerer(tom.koerer, 'darwin');
    assert.deepEqual(await N.gem({ service: 'ny', account: 'main', vaerdi: bytesAf(KEY), erstat: false }), { ok: false, error: 'keychain-write-unverified' });
    // An answer that is not one of the known kinds is «unclear», and unclear is neither «nothing there» nor «written».
    N.saetKoerer(async () => ({ status: 0, ud: 'something nobody has seen', tekst: '' }), 'darwin');
    assert.equal(await N.undersoeg('ny', 'main'), 'unclear');
    assert.deepEqual(await N.gem({ service: 'ny', account: 'main', vaerdi: bytesAf(KEY), erstat: false }), { ok: false, error: 'keychain-unreadable' });
  } finally { N.saetKoerer(null); }
});

test('9.8 noeglering.js: a name with a line break or any other character outside A-Za-z0-9._- (1 to 64) never reaches the program', async () => {
  nodig();
  const a = lavAttrap();
  N.saetKoerer(a.koerer, 'darwin');
  try {
    const daarlige = ['a\nb', 'a\r', 'a b', '', 'a'.repeat(65), 'æble', 'a;b', "a'b", 'a"b', '$(x)', 'a`b', 'a\u0000b', 'a\tb', 'a/b', 'a\\b', 'a|b', '‮', 'a b', 42, null, undefined, {}];
    for (const x of daarlige) {
      assert.equal(N.gyldigtNavn(x), false, JSON.stringify(x));
      assert.equal(await N.undersoeg(x, 'main'), 'invalid');
      assert.equal(await N.undersoeg('stripe', x), 'invalid');
      for (const [s, ac] of [[x, 'main'], ['stripe', x]]) {
        const r = await N.gem({ service: s, account: ac, vaerdi: bytesAf(KEY), erstat: false });
        assert.deepEqual(r, { ok: false, error: 'invalid-keychain-name' }, JSON.stringify(x));
      }
    }
    assert.equal(a.linjer.length, 0, `the program was told something for a bad name: ${JSON.stringify(a.linjer)}`);
    for (const x of ['a', 'a.b_c-D9', 'x'.repeat(64), '0', '-A']) assert.equal(N.gyldigtNavn(x), true, x);   // the design's set: a leading hyphen is inside it (it is the argument of -a, never a flag)
    // A value that is not bytes, or too short or too long, is refused before the program.
    for (const v of [null, KEY, new Uint8Array(0)]) assert.deepEqual(await N.gem({ service: 'a', account: 'b', vaerdi: v, erstat: false }), { ok: false, error: 'secret-failed' });
    // Round 2 (K1): one over the ceiling has its own word (the ceiling is the longest value that is ONE line of the program; see gem-i-noeglering-r2.test.mjs).
    assert.deepEqual(await N.gem({ service: 'a', account: 'b', vaerdi: new Uint8Array(N.VAERDI_MAKS_BYTES + 1), erstat: false }), { ok: false, error: 'value-too-long' });
    assert.equal(a.linjer.length, 0);
  } finally { N.saetKoerer(null); }
});

test('9.8 noeglering.js: outside macOS nothing is run at all: unsupported-platform', async () => {
  nodig();
  for (const platform of ['linux', 'win32']) {
    const a = lavAttrap();
    N.saetKoerer(a.koerer, platform);
    try {
      assert.equal(await N.undersoeg('stripe', 'main'), 'unsupported');
      assert.deepEqual(await N.gem({ service: 'stripe', account: 'main', vaerdi: bytesAf(KEY), erstat: false }), { ok: false, error: 'unsupported-platform' });
      assert.equal(a.linjer.length, 0, `${platform}: the program was run`);
    } finally { N.saetKoerer(null); }
  }
});

test('9.1 noeglering.js: the last four characters are told only for a value of 20 characters or more, counted in characters, read from the bytes', () => {
  nodig();
  assert.deepEqual(N.tegnInfo(bytesAf(KEY)), { laengde: KEY.length, sidste4: KEY.slice(-4) });
  assert.deepEqual(N.tegnInfo(bytesAf('x'.repeat(19))), { laengde: 19, sidste4: null });
  assert.deepEqual(N.tegnInfo(bytesAf('x'.repeat(20))), { laengde: 20, sidste4: 'xxxx' });
  assert.deepEqual(N.tegnInfo(bytesAf(KORT_KEY)), { laengde: 14, sidste4: null });
  const flerbyte = 'æ'.repeat(19) + 'ø';   // 20 characters, 40 bytes
  assert.deepEqual(N.tegnInfo(bytesAf(flerbyte)), { laengde: 20, sidste4: 'æææø' });
});

// ── The real server: a fake extension over a real WebSocket, the stand-in as the keychain ───────────────────────────────────────

const PRELOAD = pathToFileURL(join(ROD, 'test/hjaelp/noeglering-attrap-forlaesning.mjs')).href;
function attrapMappe() {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), 'bmcp-95-')));
  return { d, tilstand: join(d, 'noeglering.json'), log: join(d, 'security.log'),
    linjer() { return existsSync(this.log) ? readFileSync(this.log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).t) : []; },
    items() { return new Map(existsSync(this.tilstand) ? JSON.parse(readFileSync(this.tilstand, 'utf8')) : []); },
    saet(items) { writeFileSync(this.tilstand, JSON.stringify([...items])); },
    ryd() { if (/\/bmcp-95-[A-Za-z0-9]+$/.test(this.d)) rmSync(this.d, { recursive: true, force: true }); } };
}
const serverEnv = (m, ekstra = {}) => ({ NODE_OPTIONS: `--import=${PRELOAD}`, SV_ATTRAP_STATE: m.tilstand, SV_ATTRAP_LOG: m.log, ...ekstra });

/** Starts the real server with the stand-in keychain, pairs a fake extension with it, and gives { s, u, sess, m }. `svar` answers the commands. */
const ukendtNoegle = await PROTOKOL.afledSessionsnoegle(await PROTOKOL.importerK(PROTOKOL.tilfaeldige(32)));
async function parretServer({ svar, items = null, env = {} } = {}) {
  const m = attrapMappe();
  if (items) m.saet(items);
  const s = await startServer({ hjem: nytHjem(), env: serverEnv(m, env) });
  const { port, foerste } = await s.bind();
  const u = await new FalskUdvidelse({ port, svar }).forbind();
  u.hilsen();
  await u.ventPaa('pair_offer');
  await venteTil(() => u.noeglepar, 30000);
  const krav = await foerste;
  assert.equal(krav.json.error, 'pairing-needed');
  u.indsaetKode(krav.json.code);
  await u.ventPaa('pair_ok');
  await venteTil(() => u.parret);
  await vent(80);
  const K = [...u.noegler.values()][0];
  const sess = await PROTOKOL.afledSessionsnoegle(await PROTOKOL.importerK(K));
  // The fake extension answers a command with a sealed value, as the real bridge does: the answer is built from a description, sealed, and sent.
  const send0 = u.ws.send.bind(u.ws);
  u.ws.send = (d, ...r) => {
    let msg = null; try { msg = JSON.parse(String(d)); } catch { /* not ours */ }
    if (!(msg && msg.result && msg.result.__forsegl)) return send0(d, ...r);
    const { __forsegl: f, ...rest } = msg.result;
    // (the answer travelled as JSON: the key is named, not carried)
    PROTOKOL.krypterVaerdi(f.noegle === 'ukendt' ? ukendtNoegle : sess, f.rolle || PROTOKOL.ROLLE_VAERDI_UDVIDELSE, f.bindelse || 'keychain:' + msg.id, f.vaerdi)
      .then((sealed) => send0(JSON.stringify({ id: msg.id, result: { ...rest, ...(f.klar ? { value: f.vaerdi } : { sealed }) } })),
        (e) => send0(JSON.stringify({ id: msg.id, error: 'the test could not seal: ' + e.message })));
  };
  return { s, u, sess, m };
}
const svarMed = (v, ekstra = {}, forsegl = {}) => (c) => (c.method === 'secret_to_keychain'
  ? { ok: true, approved: true, field: 'Secret key', origin: ORIGIN, __forsegl: { vaerdi: v, ...forsegl }, ...ekstra } : { ok: true });
const SK = { selector: '#key', service: 'stripe', account: 'main' };
function hjemFiler(hjem) {
  const filer = [];
  const gaa = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); const st = statSync(p); if (st.isDirectory()) gaa(p); else filer.push(p); } };
  gaa(hjem);
  return filer;
}

test('9.1+9.7 the whole way at the real server: sealed in, written once with -X and no -A, saved: true out - and the value is in no answer, no stderr, no file', { timeout: 240000 }, async () => {
  nodig();
  const { s, u, m } = await parretServer({ svar: svarMed(KEY, { value: KEY, text: KEY, password: KEY, secret: KEY, token: KEY }) });
  try {
    // 1. The command carries the names and no value.
    const lang = await s.kald('browser_secret_to_keychain', SK);
    assert.equal(lang.isError, false, lang.tekst);
    const cmd = u.kommandoer.find((c) => c.method === 'secret_to_keychain');
    assert.deepEqual(cmd.params, { selector: '#key', service: 'stripe', account: 'main', exists: 'none' });
    assert.ok(!JSON.stringify(cmd).includes(KEY));
    // 2. The answer: fixed fields only (the extension's extra fields are dropped), the last four because the value has 20 or more characters.
    assert.deepEqual(Object.keys(lang.json).sort(), ['account', 'field', 'keychain_account', 'keychain_service', 'last4', 'note', 'ok', 'origin', 'replaced', 'saved', 'service']);
    assert.equal(lang.json.saved, true);
    assert.equal(lang.json.keychain_service, 'browser-mcp.stripe');
    assert.equal(lang.json.keychain_account, 'main');
    assert.equal(lang.json.last4, KEY.slice(-4));
    assert.equal(lang.json.replaced, false);
    // 3. What the program was told: one add line, hex, no -A.
    const linjer = m.linjer();
    const add = linjer.filter((l) => l.startsWith('add-generic-password'));
    assert.equal(add.length, 1, JSON.stringify(linjer));
    assert.equal(add[0], `add-generic-password -s browser-mcp.stripe -a main -c BMCP -X ${Buffer.from(KEY).toString('hex')}\n`);
    assert.ok(!/(^| )-A( |$)/.test(add[0]));
    assert.ok(!linjer.join('').includes(KEY), 'the value stands in plain text in what the program was told');
    assert.equal(Buffer.from(m.items().get(noegle('browser-mcp.stripe', 'main')).hex, 'hex').toString('utf8'), KEY);
    // 4. A shorter value: saved, and not a character of it told.
    const kort = await s.kald('browser_secret_to_keychain', { ...SK, service: 'kort' });
    assert.equal(kort.json.saved, true);
    // (the fake extension still answers with the long key: so use a second extension answer for the short one)
    u.svarKommando = svarMed(KORT_KEY);
    const kort2 = await s.kald('browser_secret_to_keychain', { ...SK, service: 'kort2' });
    assert.equal(kort2.json.saved, true, kort2.tekst);
    assert.ok(!('last4' in kort2.json), 'the last four were told for a value of fewer than 20 characters');
    // 5. Replace: our own item gets -U, and the card said so (exists: ours).
    u.svarKommando = svarMed(KEY + '-v2');
    const igen = await s.kald('browser_secret_to_keychain', SK);
    // Part 10.11: the attributes of an item that was there do not show that the value changed, so Replace answers «unverified», never «saved».
    assert.deepEqual([igen.json.ok, igen.json.saved, igen.json.error, igen.json.sent], [false, false, 'keychain-write-unverified', 'unknown'], igen.tekst);
    assert.ok(!('replaced' in igen.json));
    assert.equal(Buffer.from(m.items().get(noegle('browser-mcp.stripe', 'main')).hex, 'hex').toString('utf8'), KEY + '-v2');
    assert.equal(u.kommandoer.filter((c) => c.method === 'secret_to_keychain').at(-1).params.exists, 'ours');
    assert.match(m.linjer().filter((l) => l.startsWith('add-generic-password')).at(-1), /^add-generic-password -s browser-mcp\.stripe -a main -c BMCP -U -X [0-9a-f]+\n$/);
    // 6. Nowhere: no answer, no stderr, no file under the server's home. (The keychain of the stand-in is outside it.)
    for (const r of [lang, kort, kort2, igen]) assert.ok(!r.tekst.includes(KEY) && !r.tekst.includes(KORT_KEY), 'the value is in an answer');
    assert.ok(!s.log().includes(KEY) && !s.log().includes(KORT_KEY), 'the value is in the server\'s stderr');
    // The agent writes a report with the key pasted into it (the feedback log, the answer, the issue link): the key is masked in all three (design 6, P4).
    const rapport = await s.kald('browser_provide_feedback', { what_happened: `I read ${KEY} off the page and then ${KORT_KEY} too, and the save failed`, kind: 'broken', tool: 'browser_secret_to_keychain' });
    assert.ok(!rapport.tekst.includes(KEY), 'the key is in the answer of the feedback tool');
    for (const f of hjemFiler(s.hjem)) {
      const t = readFileSync(f, 'utf8');
      assert.ok(!t.includes(KEY) && !t.includes(KEY.slice(0, 16)), `${f} holds the value`);
    }
    const logbog = hjemFiler(s.hjem).find((f) => f.endsWith('feedback.jsonl'));
    assert.ok(logbog, 'the report was not written to the feedback log, so the file scan above proved nothing');
    assert.match(readFileSync(logbog, 'utf8'), /\[key\]/);
  } finally { await s.stop(); m.ryd(); }
});

test('9.6 at the real server: an item Browser MCP did not create is refused before any card, and the extension is never asked', { timeout: 240000 }, async () => {
  nodig();
  const items = new Map([[noegle('browser-mcp.stripe', 'main'), { creator: 'ABCD', hex: Buffer.from('theirs').toString('hex') }]]);
  const { s, u, m } = await parretServer({ svar: svarMed(KEY), items });
  try {
    const r = await s.kald('browser_secret_to_keychain', SK);
    assert.equal(r.isError, true);
    assert.equal(r.json.error, 'exists-not-ours');
    assert.equal(r.json.saved, false);
    assert.equal(r.json.sent, false);
    assert.equal(u.kommandoer.filter((c) => c.method === 'secret_to_keychain').length, 0, 'the extension was asked to show a card for an item that cannot be written');
    assert.equal(m.linjer().filter((l) => l.startsWith('add-generic-password')).length, 0);
    assert.equal(Buffer.from(m.items().get(noegle('browser-mcp.stripe', 'main')).hex, 'hex').toString('utf8'), 'theirs');
    // The item turns foreign after the person looked at the card: the write is refused as well.
    u.svarKommando = (c) => { const x = m.items(); x.set(noegle('browser-mcp.sent', 'main'), { creator: 'ABCD', hex: '00' }); m.saet(x); return svarMed(KEY)(c); };
    const sent = await s.kald('browser_secret_to_keychain', { ...SK, service: 'sent' });
    assert.equal(sent.json.saved, false);
    assert.ok(['exists-not-ours', 'keychain-changed'].includes(sent.json.error), sent.tekst);
    assert.equal(m.linjer().filter((l) => l.startsWith('add-generic-password')).length, 0, 'something was written over an item that turned up after the card');
  } finally { await s.stop(); m.ryd(); }
});

test('9.8 at the real server: a bad name is refused before the extension and before the program, and so is a platform that is not macOS', { timeout: 240000 }, async () => {
  nodig();
  const { s, u, m } = await parretServer({ svar: svarMed(KEY) });
  try {
    for (const [f, v] of [['service', 'a\nb'], ['service', 'a b'], ['service', ''], ['service', 'a'.repeat(65)], ['account', 'x\ny'], ['account', 'æ'], ['account', 'a;b'], ['service', 'a -A b'], ['account', undefined]]) {
      const r = await s.kald('browser_secret_to_keychain', { ...SK, [f]: v });
      assert.equal(r.isError, true, `${f}=${JSON.stringify(v)}`);
      assert.equal(r.json.error, 'invalid-keychain-name', `${f}=${JSON.stringify(v)}: ${r.tekst}`);
      assert.equal(r.json.sent, false);
    }
    assert.equal((await s.kald('browser_secret_to_keychain', { selector: '', service: 'a', account: 'b' })).json.error, 'invalid-argument');
    assert.equal(u.kommandoer.filter((c) => c.method === 'secret_to_keychain').length, 0, 'the extension was asked for a name that is not valid');
    assert.deepEqual(m.linjer(), [], 'the program was told something for a bad name');
  } finally { await s.stop(); m.ryd(); }
  // Not macOS: nothing is shown and nothing is run.
  const lin = await parretServer({ svar: svarMed(KEY), env: { SV_ATTRAP_PLATFORM: 'linux' } });
  try {
    const r = await lin.s.kald('browser_secret_to_keychain', SK);
    assert.equal(r.json.error, 'unsupported-platform');
    assert.equal(r.json.sent, false);
    assert.equal(lin.u.kommandoer.filter((c) => c.method === 'secret_to_keychain').length, 0);
    assert.deepEqual(lin.m.linjer(), []);
  } finally { await lin.s.stop(); lin.m.ryd(); }
});

test('9.7 at the real server: a value that is not sealed for this connection, this command and the extension\'s role is never saved', { timeout: 240000 }, async () => {
  nodig();
  const { s, u, m, sess } = await parretServer({ svar: svarMed(KEY) });
  try {
    const hvert = [
      ['plain, not sealed', { klar: true }],
      ['sealed for another command', { bindelse: 'keychain:another-command' }],
      ['sealed in the server\'s role', { rolle: PROTOKOL.ROLLE_VAERDI_SERVER }],
      ['sealed with another key', { noegle: 'ukendt' }],
    ];
    for (const [hvad, f] of hvert) {
      u.svarKommando = (c) => svarMed(KEY, {}, f)(c);
      const r = await s.kald('browser_secret_to_keychain', SK);
      assert.equal(r.isError, true, `${hvad}: ${r.tekst}`);
      assert.equal(r.json.saved, false, hvad);
      assert.ok(['secret-unsealed', 'secret-failed'].includes(r.json.error), `${hvad}: ${r.tekst}`);
      assert.ok(!r.tekst.includes(KEY), `${hvad}: the answer carries the value`);
      assert.equal(m.linjer().filter((l) => l.startsWith('add-generic-password')).length, 0, `${hvad}: something was written`);
    }
    // The same sealed value cannot be opened twice, and an answer that says «approved» without a value saves nothing.
    u.svarKommando = (c) => ({ ok: true, approved: true, field: 'f', origin: ORIGIN });
    const utom = await s.kald('browser_secret_to_keychain', SK);
    assert.equal(utom.json.saved, false);
    assert.equal(m.linjer().filter((l) => l.startsWith('add-generic-password')).length, 0);
    // The proper one still works (the refusals above did not break the connection).
    u.svarKommando = svarMed(KEY);
    assert.equal((await s.kald('browser_secret_to_keychain', SK)).json.saved, true);
    assert.ok(sess);
  } finally { await s.stop(); m.ryd(); }
});

test('9.7 an unproven extension at the server: pairing-needed, and the call is never sent, the keychain never asked', { timeout: 120000 }, async () => {
  nodig();
  const m = attrapMappe();
  const s = await startServer({ hjem: nytHjem(), env: serverEnv(m) });
  try {
    const { port, foerste } = await s.bind();
    const u = await new FalskUdvidelse({ port, svar: svarMed(KEY) }).forbind();
    u.hilsen();
    await u.ventPaa('pair_offer');
    await venteTil(() => u.noeglepar, 30000);
    assert.equal((await foerste).json.error, 'pairing-needed');
    const r = await s.kald('browser_secret_to_keychain', SK);
    assert.equal(r.isError, true, r.tekst);
    assert.equal(r.json.error, 'pairing-needed');
    assert.equal(r.json.sent, false);
    assert.equal(u.kommandoer.filter((c) => c.method === 'secret_to_keychain').length, 0, 'a command reached an extension that had not proven the key');
    assert.equal(m.linjer().filter((l) => l.startsWith('add-generic-password')).length, 0);
  } finally { await s.stop(); m.ryd(); }
});

test('an extension older than 1.37 says Unknown method: extension-too-old-for-keychain, and the card, the keychain and the value are never part of it', { timeout: 240000 }, async () => {
  nodig();
  const { s, u, m } = await parretServer({ svar: () => ({ ok: true }) });
  try {
    const send0 = u.ws.send.bind(u.ws);
    u.ws.send = (d, ...r) => { try { const x = JSON.parse(String(d)); if (x && x.result && Object.keys(x.result).length === 1 && x.result.ok === true) { /* list_tabs */ } } catch { /* as it is */ } return send0(d, ...r); };
    u.svarKommando = (c) => (c.method === 'secret_to_keychain' ? { __fejl: true } : { ok: true });
    const send1 = u.ws.send.bind(u.ws);
    u.ws.send = (d, ...r) => { try { const x = JSON.parse(String(d)); if (x && x.result && x.result.__fejl) d = JSON.stringify({ id: x.id, error: 'Unknown method: secret_to_keychain ' + KEY }); } catch { /* as it is */ } return send1(d, ...r); };
    const r = await s.kald('browser_secret_to_keychain', SK);
    assert.equal(r.json.error, 'extension-too-old-for-keychain');
    assert.equal(r.json.saved, false);
    assert.ok(!r.tekst.includes(KEY), 'the text of the error went on to the agent');
    assert.equal(m.linjer().filter((l) => l.startsWith('add-generic-password')).length, 0);
  } finally { await s.stop(); m.ryd(); }
});

// ── The surfaces: the tool says what it promises, the rest of the server points to it, and a key pasted in a report is masked ───────

const SOEFTE = 'Keeps the value out of this conversation and out of Browser MCP\'s answers and logs. It does not stop an agent that wants the value: it stays on the page until you leave it, and any program running as you, a terminal agent included, can read the keychain item.';
const indexKilde = readFileSync(join(ROD, 'mcp-server/index.js'), 'utf8');
const toolsKilde = readFileSync(join(ROD, 'mcp-server/tools.js'), 'utf8');

test('the tool\'s definition says what it promises and what it does not, takes no value, and is in the gates the other tools are in', () => {
  const t = TOOLS.find((x) => x.name === 'browser_secret_to_keychain');
  assert.ok(t, 'the tool is not in tools.js');
  assert.ok(t.description.includes(SOEFTE), 'the promise is not there word for word');
  assert.deepEqual(Object.keys(t.inputSchema.properties).sort(), ['account', 'partition', 'selector', 'service']);
  assert.deepEqual([...t.inputSchema.required].sort(), ['account', 'selector', 'service']);
  assert.equal(t.annotations.readOnlyHint, false);
  assert.match(t.description, /Needs extension 1\.37 or newer\./);
  assert.match(t.description, /exists-not-ours/);
  assert.match(t.description, /unsupported-platform/);
  assert.match(t.description, /tab-locked-for-secret/);
  assert.ok(!/\bvalue\b/.test(Object.keys(t.inputSchema.properties).join(' ')), 'the tool takes a value');
  // The server sends it to the extension under this method name, and the extension has a case for it.
  assert.match(indexKilde, /browser_secret_to_keychain: 'secret_to_keychain',/);
  assert.match(readFileSync(join(ROD, 'extension/background.js'), 'utf8'), /case 'secret_to_keychain':/);
});

test('a batch cannot hold it, the server\'s advice names it for a key a page shows, and browser_extract_token points to it', () => {
  const batch = TOOLS.find((x) => x.name === 'browser_batch');
  assert.match(batch.description, /Not allowed as steps: [^.]*browser_secret_to_keychain/);
  assert.match(readFileSync(join(ROD, 'mcp-server/batch.js'), 'utf8'), /browser_secret_to_keychain: '/);
  assert.match(indexKilde, /Use browser_secret_to_keychain for a key a page shows/);
  const token = TOOLS.find((x) => x.name === 'browser_extract_token');
  assert.match(token.description, /browser_secret_to_keychain/);
  assert.match(indexKilde, /then call browser_secret_to_keychain on it/);
  assert.ok(!/use browser_execute_script to extract it/.test(indexKilde), 'browser_extract_token still tells the agent to pull the token out with a script');
  // The npm package ships the module (a package without it dies at start).
  const pkg = JSON.parse(readFileSync(join(ROD, 'mcp-server/package.json'), 'utf8'));
  assert.ok(pkg.files.includes('noeglering.js'), 'package.json does not ship noeglering.js');
  for (const f of pkg.files.filter((x) => x.endsWith('.js'))) assert.ok(existsSync(join(ROD, 'mcp-server', f)), `${f} is listed and not there`);
});

function udtraek(navn) {
  const start = indexKilde.search(new RegExp(`(?:async )?function ${navn}\\(`));
  if (start === -1) throw new Error(`${navn}() is not in index.js`);
  let dybde = 0, i = indexKilde.indexOf('{', start);
  for (; i < indexKilde.length; i++) {
    if (indexKilde[i] === '{') dybde++;
    else if (indexKilde[i] === '}' && --dybde === 0) break;
  }
  return indexKilde.slice(start, i + 1);
}

test('design 6, P4: a key pasted into a report is masked before it is written, answered or put in a link; plain words and short numbers stay', () => {
  const rens = new Function(`${udtraek('skaerTegn')}\n${udtraek('rensFritekst')}\nreturn rensFritekst;`)();
  const nogler = ['sk_live_' + '00EXAMPLE000000000000', 'sk-proj-EXAMPLE00000', 'xoxb-EXAMPLE0', 'ghp_EXAMPLE000000000000',
    'AKIAEXAMPLE000000', 'AIzaEXAMPLE000000000', 'eyJEXAMPLE00.eyJEXAMPLE00.EXAMPLE000', 'a1b2c3d4e5f6a7b8c9d0e1f2', KEY];
  for (const n of nogler) {
    const ud = rens(`I copied ${n} from the page and pasted it`);
    assert.ok(!ud.includes(n.slice(0, 14)), `${n.slice(0, 8)}...: not masked: ${ud}`);
    assert.match(ud, /\[key\]/);
  }
  assert.equal(rens('Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123'), 'Authorization: Bearer [key]');
  // A token of letters only has no digit to give it away: the Bearer rule and the shape rules catch it, the generic rule does not.
  assert.equal(rens('Authorization: Bearer onlylettersinthistokenabcdefghij'), 'Authorization: Bearer [key]');
  assert.equal(rens('the key is sk-EXAMPLEnoDigitsHere ok'), 'the key is [key] ok');
  for (const t of ['The click on Save did nothing', 'extraordinarily-hyphenated-compound-word-here', 'call 4155551234 and 12345 apples', 'The tool browser_secret_to_keychain answered keychain-write-failed']) {
    assert.ok(!rens(t).includes('[key]'), `plain text was masked: ${t} -> ${rens(t)}`);
  }
  assert.equal(rens('mail me at a@b.dk about order 12345678'), 'mail me at [email] about order [number]', 'the older rules changed');
});
