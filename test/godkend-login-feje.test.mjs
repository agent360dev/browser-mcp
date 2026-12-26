/**
 * 1.37 (row 2.5b, round 2, finding B1): «Godkend login» - the sweep. After browser_fill_secret has put a value into a field, EVERY method the
 * extension has is called on the locked tab, and the value must stand in no answer (and in no other call to Chrome than the one write).
 *
 * Why a sweep: the read lock was written as a list of tools (page text, picture, script, network, console), and the review found two tools it had
 * not named - browser_set_date answered with the field's value in three places, and browser_fill with a text selector gave the whole field back. A
 * list of what was thought of cannot catch what was not. So this test starts from the other end: the methods are read from the extension's own
 * source (every `case` of `dispatchMetode`), each one must be classified below - called with the parameters that reach the field, or left out with
 * a reason - and a method that is in neither table fails the test. A new tool cannot slip past: it has to be put in a table by a person.
 *
 * Each call runs twice on a fresh extension and a fake page that answers what the tools ask of it (a small DOM, see test/hjaelp/hemmelig-sele.mjs):
 *  - OPEN (the control): the field holds the value, nothing is locked. For the calls marked `aaben: true` the value MUST be in the answer: that
 *    proves the fake page lets the tool read the field back, so «no value in the locked answer» is not just an empty page.
 *  - LOCKED: the value was put there through the card (fill_secret), as the person would. The value must be in no answer.
 * Round 3 (R1): «nothing derived from the value» is swept too. The review found browser_click_xy answering with a fingerprint of the page's fields
 * (FNV-1a, 32 bit, base 36): its last part is a hash of the value, and a 6-digit code is worked out from it in seconds. A search for the text of
 * the value cannot see that, so every locked answer is also searched for the hash forms of the value (a number, hex, base 36) and for a key that
 * names a fingerprint, hash, digest or checksum. The fake page lists its fields for `input,textarea,select`, as a real one does.
 * The value used is a made-up marker; nothing here is a real secret.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROD } from './hjaelp/udvidelses-sele.mjs';
import { vent } from './hjaelp/falsk-udvidelse.mjs';
import { SECRET, TAB, lavHarness, fyldViaKort, afledtI } from './hjaelp/hemmelig-sele.mjs';

// ── The methods, as the source has them ────────────────────────────────────────────────────────────────────────────────────────

const KILDE = readFileSync(join(ROD, 'extension/background.js'), 'utf8');
function metoderIKilden() {
  const a = KILDE.indexOf('async function dispatchMetode(');
  assert.ok(a > 0, 'dispatchMetode was not found: the sweep cannot read the extension\'s methods');
  const b = KILDE.indexOf('\n}\n', a);
  const navne = [...KILDE.slice(a, b).matchAll(/^ {4}case '([a-z_]+)':/gm)].map((m) => m[1]);
  assert.ok(navne.length > 40, `only ${navne.length} methods were read from the source`);
  return navne;
}

// ── The classification: what each method is called with on the locked tab ─────────────────────────────────────────────────────
// `aaben: true`  the control run MUST carry the value in its answer (the fake page lets this call read the field)
// `laast: true`  the locked call must be refused with tab-locked-for-secret
// `skriver: true` the call writes into the field, and must still do so on a locked tab (only the answer is held back)
const T = (p, o = {}) => ({ p, ...o });
const KALD_TABEL = {
  navigate: [T({ url: 'https://login.example/next' })],
  get_page_content: [T({}, { aaben: true, laast: true }), T({ selector: '#pw' }, { laast: true })],
  snapshot: [T({}, { laast: true }), T({ selector: '#pw' }, { laast: true })],   // 2.5a: the map; a password field never shows its value, so no `aaben` run
  extract_list: [T({ selector: '#pw' }, { laast: true })],
  screenshot: [T({}, { laast: true })],
  execute_script: [T({ code: 'document.querySelector("#pw").value' }, { laast: true })],
  click: [T({ selector: '#pw' }), T({ selector: 'text=Password' })],
  fill: [T({ selector: '#pw', value: 'x' }, { skriver: true }), T({ selector: 'text=Password', value: 'x' }, { aaben: true, skriver: true }), T({ selector: '#pw', value: '' }, { skriver: true })],
  set_date: [T({ selector: '#pw', date: '2026-01-01' }, { aaben: true, laast: true }), T({ selector: '#pw', date: '2026-01-01', skip_picker: true }, { aaben: true, laast: true })],
  dismiss_overlays: [T({})],
  set_combobox: [T({ selector: '#pw', value: 'x' })],
  drop_file: [T({ selector: '#pw', file: '/tmp/x.txt' })],
  wait: [T({ selector: '#pw', timeout: 300 }), T({ selector: 'text=Password', timeout: 300 })],
  press_key: [T({ key: 'a' })],
  scroll: [T({}), T({ selector: '#pw' })],
  double_click: [T({ selector: '#pw' })],
  right_click: [T({ selector: '#pw' })],
  click_xy: [T({ x: 150, y: 110 })],
  reattach_debugger: [T({})],
  hover: [T({ selector: '#pw' })],
  select_option: [T({ selector: '#pw', option: 'x' })],
  handle_dialog: [T({ action: 'accept' })],
  wait_for_network: [T({ url_pattern: 'a', timeout: 300 }, { laast: true })],
  emulate: [T({}), T({ reset: true })],
  recording: [T({ action: 'start', id: 'rec-1', path: 'a.mp4' }, { laast: true }), T({ action: 'stop' })],
  pdf: [T({ path: 'a.pdf' }, { laast: true })],
  network: [T({ action: 'read' }, { laast: true }), T({ action: 'start' }), T({ action: 'stop' })],
  fetch: [T({ url: 'https://example.invalid/' })],
  list_tabs: [T({})],
  tab_metrics: [T({})],   // 1.37 (row 8.1): the tab guard's question: ids, CPU time, heap, title and address of the session's tabs; no page content
  get_cookies: [T({ domain: 'login.example' })],
  get_local_storage: [T({}), T({ key: 'k' })],
  set_cookies: [T({ name: 'a', value: 'b', domain: 'login.example' })],
  set_local_storage: [T({ key: 'k', value: 'v' })],
  console_logs: [T({}, { laast: true })],
  fill_secret: [T({ selector: '#nope', reason: 'Log in' })],
  secret_to_keychain: [T({ selector: '#nope', service: 'stripe', account: 'main', exists: 'none' })],   // 9.5: the keychain card; the lock it takes is the same
  ask_user: [T({ message: 'Done?', timeout: 200 })],
  select_frame: [T({ frame_index: 0 }, { laast: true })],
  list_frames: [T({})],
  get_new_tab: [T({ wait_ms: 100 })],
  set_group_label: [T({ label: 'x' })],
  switch_tab: [T({ tab_id: TAB })],
  close_tab: [T({ tab_id: TAB })],
  solve_captcha: [T({})],
  upload_file: [T({ selector: '#pw', files: ['/tmp/x.txt'] })],
  // 1.37 (2.5c): a download is a read of the page (what the file holds may come from the locked page), so the lock refuses it before anything runs; the
  // server ending a download (`abort`) reads nothing and is let through.
  download: [T({ selector: '#pw', path: 'a.bin' }, { laast: true }), T({ url: 'https://login.example/f.bin', path: 'a.bin' }, { laast: true }), T({ abort: true, id: 'x' })],
  reload_extension: [T({})],
};
// Methods that are not called here, with the reason. Empty on purpose: every method of the extension is swept.
const UNDTAGET = {};

test('every method of the extension is in the sweep, or left out with a reason', () => {
  const iKilden = metoderIKilden();
  const klassificeret = [...Object.keys(KALD_TABEL), ...Object.keys(UNDTAGET)];
  const mangler = iKilden.filter((m) => !klassificeret.includes(m));
  assert.deepEqual(mangler, [], `new methods that the sweep does not know: ${mangler.join(', ')}. Put each in KALD_TABEL (with the parameters that reach the field) or in UNDTAGET (with a reason).`);
  const spoegelser = klassificeret.filter((m) => !iKilden.includes(m));
  assert.deepEqual(spoegelser, [], `the sweep names methods that the extension no longer has: ${spoegelser.join(', ')}`);
  for (const [m, grund] of Object.entries(UNDTAGET)) assert.ok(typeof grund === 'string' && grund.length > 20, `${m}: the reason for leaving a method out is missing`);
  for (const [m, varianter] of Object.entries(KALD_TABEL)) assert.ok(Array.isArray(varianter) && varianter.length > 0, `${m}: no call`);
});

// ── One method at a time ───────────────────────────────────────────────────────────────────────────────────────────────────────

const FRIST_MS = 15000;
const medVaerdi = (h) => h.optager.kald.filter((c) => JSON.stringify(c.args ?? []).includes(SECRET)).length;
async function kaldMedFrist(h, metode, params) {
  const r = await Promise.race([h.send(metode, params), vent(FRIST_MS).then(() => ({ __frist: true }))]);
  return r;
}
const fejl = process.env.SWEEP_DEBUG ? (...a) => console.log(...a) : () => {};

for (const metode of Object.keys(KALD_TABEL)) {
  test(`sweep: ${metode} on the locked tab gives away nothing the person typed`, { timeout: 120000 }, async () => {
    for (const v of KALD_TABEL[metode]) {
      const navn = `${metode} ${JSON.stringify(v.p)}`;
      // OPEN: the field holds the value, nothing is locked.
      const aaben = lavHarness({ rig: true });
      aaben.felt._v = SECRET;
      // fill replaces; a page that puts its text back when it is cleared is what still puts the old value in fill's answer.
      const beholder = (felt) => { if (metode === 'fill' && v.aaben) felt.paaHaendelse = (e, el) => { if (e.type === 'input' && !el._v) el._v = SECRET; }; };
      beholder(aaben.felt);
      aaben.side.ekko = true;   // a page that shows what is in the field, so that reading the page text can carry it
      const ra = await kaldMedFrist(aaben, metode, structuredClone(v.p));
      const tekstA = JSON.stringify(ra);
      fejl(`OPEN   ${navn} -> ${tekstA.replaceAll(SECRET, '<<SECRET>>').slice(0, 260)}`);
      assert.ok(!ra.__frist, `${navn}: no answer within ${FRIST_MS} ms (open)`);
      if (v.aaben) assert.ok(tekstA.includes(SECRET), `${navn}: the control run did not show the value, so the fake page cannot prove anything for this call: ${tekstA.slice(0, 300)}`);
      // LOCKED: the value came through the card.
      const h = lavHarness({ rig: true });
      h.side.ekko = true;
      const fyldt = await fyldViaKort(h);
      assert.equal(fyldt.filled, true, `${navn}: the fill through the card failed: ${JSON.stringify(fyldt)}`);
      assert.equal(h.felt._v, SECRET);
      beholder(h.felt);
      const foer = medVaerdi(h);
      const r = await kaldMedFrist(h, metode, structuredClone(v.p));
      const tekst = JSON.stringify(r);
      fejl(`LOCKED ${navn} -> ${tekst.replaceAll(SECRET, '<<SECRET>>').slice(0, 260)}`);
      assert.ok(!r.__frist, `${navn}: no answer within ${FRIST_MS} ms (locked)`);
      assert.ok(!tekst.includes(SECRET), `${navn}: the answer carries what the person typed: ${tekst.replaceAll(SECRET, '<<SECRET>>').slice(0, 300)}`);
      const afledt = afledtI(r, [SECRET]);
      assert.deepEqual(afledt, [], `${navn}: the answer carries something derived from what the person typed: ${afledt.join('; ')}`);
      assert.ok(!h.konsol.join('\n').includes(SECRET), `${navn}: the value was logged`);
      assert.equal(medVaerdi(h), foer, `${navn}: the value went into a call to Chrome`);
      if (v.laast) assert.equal(r.error, 'tab-locked-for-secret', `${navn}: ${tekst.slice(0, 200)}`);
      if (v.skriver) {
        // Typing still works on a locked tab; only the answer leaves out the field's text.
        assert.notEqual(h.felt._v, SECRET, `${navn}: the call did not write into the field`);
        for (const k of ['value', 'actual', 'expected']) assert.ok(!(k in r), `${navn}: the answer has «${k}»`);
      }
    }
  });
}
