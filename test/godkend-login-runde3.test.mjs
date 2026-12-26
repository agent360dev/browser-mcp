/**
 * 1.37 (row 2.5b, round 3): the rest of the read lock, from the second review (fund/6-2.5b-gennemgang-opus-r2.md). Every test here runs the REAL
 * extension/background.js in the house's VM harness (test/hjaelp/hemmelig-sele.mjs). The value used is a made-up marker; nothing here is a real secret.
 *
 *  R1  no answer carries a hash of a value (browser_click_xy answered with a fingerprint of the page's fields: a 6-digit code could be worked out of it)
 *  R2  the lock is measured before the call as well as after it (a page that moves on while browser_fill reads the field back)
 *  R3  the lock and the «not clean» mark live in chrome.storage.local (they outlive a reload or an update of the extension); a store that does not
 *      answer is not an empty store (everything is locked, nothing is overwritten); a closed tab's entry goes, and so do the entries of tabs that are gone
 *  R5  the lock looks for the capture of browser_network read the way the tool does, old broken-off captures cleared first
 *  MI  a recording that starts while the field is looked up ends the request (the second recording check of browser_fill_secret)
 *  N4  a recording that runs on takes no picture while the tab shows a locked document, and says so once
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { vent } from './hjaelp/falsk-udvidelse.mjs';
import { SECRET, P, TAB, ren, ventPaa, lavHarness, KALD, fyldViaKort, LAGER_NOEGLE, afledtI, afledteFormer } from './hjaelp/hemmelig-sele.mjs';

const LAAST_KALD = [['get_page_content', {}], ['extract_list', { selector: 'li' }], ['screenshot', {}], ['pdf', { path: 'a.pdf' }], ['recording', { action: 'start', path: 'a.mp4' }],
  ['execute_script', { code: '1' }], ['select_frame', { frame_index: 0, code: '1' }], ['network', { action: 'read' }], ['wait_for_network', { url_pattern: 'a' }], ['console_logs', {}],
  ['set_date', { selector: '#pw', date: '2026-01-01' }]];
const kortVent = (h, ms) => vm.runInContext(`HEMMELIG_LAGER_MS = ${ms}`, h.u.ctx);   // the wait for the store (a test shortens it)
const sat = (h, v) => vm.runInContext(`optagelse = ${v}`, h.u.ctx);
const skrevet = (h) => h.optager.til('storage.local.set').filter((c) => c.args[0] && LAGER_NOEGLE in c.args[0]);

// ── R1 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('R1 browser_click_xy answers with nothing derived from what is in the page\'s fields - a one-time code cannot be worked out of an answer', async () => {
  const KODE = '483920';
  // The detector first: it sees the old fingerprint (the hash as the last part, base 36), a number, hex and a key that names a fingerprint ...
  const f = afledteFormer(KODE);
  assert.deepEqual(afledtI({ ok: true, landed: true, tab_id: 7 }, [KODE]), []);
  assert.ok(afledtI({ x: `12|abc|https://x/|0|0|${f.base36}` }, [KODE]).length === 1, 'the detector does not see the base 36 form');
  assert.ok(afledtI({ n: Number(f.decimal) }, [KODE]).length === 1, 'the detector does not see the number');
  assert.ok(afledtI({ x: `h=${f.hex8}` }, [KODE]).length === 1, 'the detector does not see the hex form');
  assert.ok(afledtI({ aftrykEfter: 'x' }, [KODE]).length === 1, 'the detector does not see a key that names a fingerprint');
  // ... and the answers: on a locked tab (the code was typed in the card) and on an open one (the code is in the field).
  for (const laast of [true, false]) {
    const h = lavHarness({ rig: true });
    if (laast) {
      const svar = h.send('fill_secret', KALD);
      const k = await h.kort();
      assert.equal((await h.popup({ op: 'udfyld', id: k.id, vaerdi: KODE })).ok, true);
      assert.equal((await svar).filled, true);
    } else h.felt._v = KODE;
    assert.equal(h.felt._v, KODE);
    const r = await h.send('click_xy', { x: 150, y: 110 });
    const navn = laast ? 'locked' : 'open';
    assert.equal(r.fallbackFired, true, `${navn}: the click did not take the path that made the fingerprint, so this proves nothing: ${JSON.stringify(r).slice(0, 200)}`);
    assert.deepEqual(afledtI(r, [KODE]), [], `${navn}: the answer carries something derived from the code: ${JSON.stringify(r).slice(0, 300)}`);
    for (const k of ['aftrykFoer', 'aftrykEfter']) assert.ok(!(k in r), `${navn}: the answer has «${k}»`);
  }
});

// ── R2 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A fill with a text selector types next to what is in the field and reads it back: `during` runs when it is read back after the write. */
async function fillMedHaendelse(h, during) {
  let sket = false;
  Object.defineProperty(h.felt, 'value', { configurable: true,
    get() { const v = this._v ?? ''; if (!sket && String(v).endsWith('x')) { sket = true; during(); } return v; },
    set(v) { this._v = String(v); } });
  // fill replaces; a page that puts its text back when it is cleared keeps the old value in the answer.
  const gammel = h.felt._v;
  h.felt.paaHaendelse = (e, el) => { if (e.type === 'input' && !el._v) el._v = gammel; };
  const r = await h.send('fill', { selector: 'text=Password', value: 'x' });
  assert.ok(sket, 'the event did not happen during the call');
  return r;
}

test('R2 a page that moves on while browser_fill reads the field back does not get the field\'s text in the answer', async () => {
  const h = lavHarness({ rig: true });
  assert.equal((await fyldViaKort(h)).filled, true);
  const r = await fillMedHaendelse(h, () => h.nytDokument('doc-2'));
  assert.ok(!JSON.stringify(r).includes(SECRET), `the answer carries the value: ${JSON.stringify(r).replaceAll(SECRET, '<<SECRET>>').slice(0, 300)}`);
  for (const k of ['value', 'actual', 'expected']) assert.ok(!(k in r), `the answer has «${k}»`);
  assert.equal(r.field_text_hidden, true);
});

test('R2 a tab that closes while browser_fill runs was locked when the call began, and the answer stays clean', async () => {
  const h = lavHarness({ rig: true });
  assert.equal((await fyldViaKort(h)).filled, true);
  const r = await fillMedHaendelse(h, () => h.u.fyr('tabs.onRemoved', TAB));
  assert.ok(!JSON.stringify(r).includes(SECRET), `the answer carries the value: ${JSON.stringify(r).replaceAll(SECRET, '<<SECRET>>').slice(0, 300)}`);
  for (const k of ['value', 'actual', 'expected']) assert.ok(!(k in r), `the answer has «${k}»`);
});

test('R2 control: on a tab that was never locked browser_fill answers as before, with the field\'s text', async () => {
  const h = lavHarness({ rig: true });
  h.felt._v = SECRET;   // a field with a value in it, and no card
  const r = await fillMedHaendelse(h, () => h.nytDokument('doc-2'));
  assert.ok(JSON.stringify(r).includes(SECRET), 'a tab that was never locked got an answer without the text: the cleaning is too wide');
  assert.ok(!('field_text_hidden' in r));
});

/** The answer of the page's own look at a text selector: the element's text is what the person gave (the page has put it there). */
const klikPaaVaerdien = (m, metode, p) => (p?.expression?.includes('function klikMaal(')
  ? { result: { type: 'object', value: { found: true, x: 200, y: 112, tag: 'INPUT', text: SECRET, hidden: false, covered: null, rullet: false, rekt: { x: 100, y: 100, w: 200, h: 24 } } } } : undefined);

test('R2 the tools that act answer without the page\'s own text on a locked tab: a click on «text=…» gives the text of what it hit', async () => {
  for (const metode of ['click', 'double_click', 'right_click', 'hover']) {
    const aaben = lavHarness({ rig: true, cdp: klikPaaVaerdien });
    const foer = await aaben.send(metode, { selector: 'text=Password' });
    assert.ok(JSON.stringify(foer).includes(SECRET), `${metode}: a tab that was never locked answers without the text, so this proves nothing: ${JSON.stringify(foer).slice(0, 200)}`);
    assert.ok(!('field_text_hidden' in foer), metode);
    const h = lavHarness({ rig: true, cdp: klikPaaVaerdien });
    assert.equal((await fyldViaKort(h)).filled, true);
    const r = await h.send(metode, { selector: 'text=Password' });
    assert.ok(!JSON.stringify(r).includes(SECRET), `${metode}: the answer carries the value: ${JSON.stringify(r).replaceAll(SECRET, '<<SECRET>>').slice(0, 300)}`);
    assert.equal(r.field_text_hidden, true, metode);
  }
});

test('R2 on a locked tab the answers of select_option, set_combobox and a covered click keep their words and lose the page\'s text', async () => {
  const h = lavHarness({ rig: true });
  assert.equal((await fyldViaKort(h)).filled, true);
  const rens = (metode, svar) => h.u.hent('hemmeligRens')(P, metode, { selector: '#pw' }, svar, true).then(ren);
  const valg = await rens('select_option', { ok: false, error: `browser_select_option: set "x", the field is on "${SECRET}", and nothing on the page moved`, available: [SECRET, 'b'] });
  assert.equal(valg.error, 'browser_select_option, and nothing on the page moved');
  assert.ok(!('available' in valg));
  const nulstillet = await rens('select_option', { ok: true, landed: false, note: `The field reset itself to "${SECRET}", and the page changed.` });
  assert.equal(nulstillet.note, 'The field reset itself, and the page changed.');
  const liste = await rens('set_combobox', { ok: true, results: [{ value: 'a', selected: SECRET, ok: true }, { value: 'b', ok: false, clicked: SECRET, field_text: SECRET }], visible_errors: [SECRET] });
  assert.deepEqual(liste.results, [{ value: 'a', ok: true }, { value: 'b', ok: false }]);
  const daekket = await rens('click', { ok: false, covered_by: { tag: 'DIV', text: SECRET }, blokeret: { tag: 'DIV', text: SECRET } });
  assert.deepEqual([daekket.covered_by, daekket.blokeret], [{ tag: 'DIV' }, { tag: 'DIV' }]);
  for (const s of [valg, nulstillet, liste, daekket]) { assert.ok(!JSON.stringify(s).includes(SECRET)); assert.equal(s.field_text_hidden, true); }
  assert.deepEqual(await rens('click', { ok: true, landed: true }), { ok: true, landed: true }, 'an answer with nothing of the page in it was marked');
});

// ── R3 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('R3 the lock and the «not clean» mark are kept in chrome.storage.local: they outlive a reload of the extension, and a closed tab\'s entry goes', async () => {
  const lager = new Map();
  const a = lavHarness({ lager });
  await a.send('execute_script', { code: '1' });
  await vent(30);
  assert.deepEqual(ren(lager.get(LAGER_NOEGLE)), { laas: {}, kode: { [TAB]: ['doc-1'] } }, 'the mark is not in the local store, as ids');
  // A reload or an update of the extension: Chrome clears the memory-only store, and the worker starts on the same page. The harness has none.
  const efter = lavHarness({ side: a.side, lager });
  const sogt0 = efter.side.exec.length;
  assert.equal((await efter.send('fill_secret', KALD)).error, 'document-not-clean', 'a reloaded extension forgot that the agent\'s code had run here');
  assert.equal(efter.side.exec.length, sogt0, 'the page was searched');
  // The lock: a card is shown and filled.
  const lager2 = new Map();
  const b = lavHarness({ lager: lager2 });
  assert.equal((await fyldViaKort(b)).filled, true);
  await vent(30);
  assert.deepEqual(ren(lager2.get(LAGER_NOEGLE)), { laas: { [TAB]: ['doc-1'] }, kode: {} }, 'the lock is not in the local store, as ids');
  assert.ok(!b.optager.til('storage.session.set').some((c) => JSON.stringify(c.args).includes(LAGER_NOEGLE)), 'the lock is kept in memory-only storage, which Chrome clears on a reload');
  for (const c of b.optager.kald.filter((x) => /^storage\./.test(x.sti))) assert.ok(!JSON.stringify(c.args).includes(SECRET), `${c.sti} carries the value`);
  const c = lavHarness({ side: b.side, lager: lager2 });
  for (const [metode, params] of LAAST_KALD) assert.equal((await c.send(metode, params)).error, 'tab-locked-for-secret', `${metode}: a reloaded extension gave the page back`);
  // Another document ends it, the first one coming back brings it back.
  c.nytDokument('doc-2');
  assert.equal(await c.u.hent('laeseLaasSvar')(P, 'get_page_content', {}), null);
  c.nytDokument('doc-1');
  assert.equal((await c.send('get_page_content', {})).error, 'tab-locked-for-secret');
  // A closed tab: its entry is gone from the store, and a worker that starts afterwards has no lock.
  c.u.fyr('tabs.onRemoved', TAB);
  await vent(30);
  assert.deepEqual(ren(lager2.get(LAGER_NOEGLE)), { laas: {}, kode: {} }, 'the closed tab\'s entry is still in the store');
  const d = lavHarness({ side: b.side, lager: lager2 });
  assert.equal(await d.u.hent('laeseLaasSvar')(P, 'get_page_content', {}), null);
});

test('R3 at start the entries of tabs that no longer exist are removed - and none is removed when Chrome cannot say which tabs exist', async () => {
  const gammel = () => new Map([[LAGER_NOEGLE, { laas: { [TAB]: ['doc-1'], 99: ['doc-x', 'doc-y'] }, kode: { [TAB]: ['doc-1'], 98: ['unknown'] } }]]);
  // Tab 7 exists (the harness lists it); 98 and 99 do not.
  const lager = gammel();
  const h = lavHarness({ lager });
  assert.equal((await h.send('get_page_content', {})).error, 'tab-locked-for-secret', 'the entry of the tab that exists was dropped');
  await vent(50);
  assert.deepEqual(ren(lager.get(LAGER_NOEGLE)), { laas: { [TAB]: ['doc-1'] }, kode: { [TAB]: ['doc-1'] } }, 'the entries of the tabs that are gone are still in the store');
  // Chrome cannot list the tabs: the stored entries all stay.
  const lager2 = gammel();
  const g = lavHarness({ lager: lager2, svar: { 'tabs.query': () => { throw new Error('no tabs'); } } });
  assert.equal((await g.send('get_page_content', {})).error, 'tab-locked-for-secret');
  await vent(50);
  assert.deepEqual(ren(lager2.get(LAGER_NOEGLE)), ren(gammel().get(LAGER_NOEGLE)), 'an entry was removed although Chrome could not say which tabs exist');
  assert.equal(skrevet(g).length, 0, 'the store was written although nothing changed');
  // Chrome answers, but not with a list of tabs: the same - an answer that is not a list is no list of the tabs that exist.
  for (const [navn, svar] of [['undefined', () => undefined], ['an object', () => ({})], ['null', () => null]]) {
    const lager3 = gammel();
    const k = lavHarness({ lager: lager3, svar: { 'tabs.query': svar } });
    assert.equal((await k.send('get_page_content', {})).error, 'tab-locked-for-secret', `tabs.query answered ${navn}`);
    await vent(50);
    assert.deepEqual(ren(lager3.get(LAGER_NOEGLE)), ren(gammel().get(LAGER_NOEGLE)), `entries were removed although tabs.query answered ${navn}`);
    assert.equal(skrevet(k).length, 0, `the store was written although tabs.query answered ${navn}`);
  }
});

test('R3 a store that does not answer in time is not an empty store: every tab counts as locked, nothing is written over what is stored, and the read is tried again', { timeout: 90000 }, async () => {
  const lager = new Map();
  const a = lavHarness({ lager });
  assert.equal((await fyldViaKort(a)).filled, true);
  await vent(30);
  const gemt = ren(lager.get(LAGER_NOEGLE));
  assert.deepEqual(gemt, { laas: { [TAB]: ['doc-1'] }, kode: {} });

  // The extension starts again, and the store does not answer.
  const haenger = { pa: true };
  const b = lavHarness({ side: a.side, lager, lagerHaenger: haenger, rig: true });
  kortVent(b, 60);
  const sogt0 = b.side.exec.length;
  for (const [metode, params] of LAAST_KALD) {
    const r = await b.send(metode, params);
    assert.equal(r.error, 'tab-locked-for-secret', `${metode}: an unreadable lock was taken for no lock: ${JSON.stringify(r).slice(0, 160)}`);
    assert.match(r.note, /could not read which tabs are locked/, metode);
  }
  // The unknown is locked on every tab and every document: another document does not end it.
  b.nytDokument('doc-2');
  assert.equal((await b.send('get_page_content', {})).error, 'tab-locked-for-secret', 'the lock fell with the document although the store could not be read');
  // No card is shown (the marks are not known either), and the page is not even searched.
  const fs = await b.send('fill_secret', KALD);
  assert.equal(fs.error, 'document-unknown');
  assert.equal(fs.filled, false);
  assert.equal(b.side.exec.length, sogt0, 'the page was searched although the marks were unknown');
  // browser_fill still writes, but answers without the field's text.
  const fi = await b.send('fill', { selector: 'text=Password', value: 'x' });
  assert.ok(!JSON.stringify(fi).includes(SECRET), `fill answered with the value: ${JSON.stringify(fi).replaceAll(SECRET, '<<SECRET>>').slice(0, 200)}`);
  // What does not read the page is not held up.
  assert.notEqual((await b.send('list_tabs')).error, 'tab-locked-for-secret');
  // Nothing was written over the stored state, not even by a tab that closed meanwhile.
  assert.deepEqual(ren(lager.get(LAGER_NOEGLE)), gemt, 'the stored state was overwritten');
  assert.equal(skrevet(b).length, 0, 'the store was written while its content was unknown');

  // The store answers again: the lock is back as it was, and nothing was lost.
  haenger.pa = false;
  b.nytDokument('doc-1');
  const igen = await b.send('get_page_content', {});
  assert.equal(igen.error, 'tab-locked-for-secret');
  assert.doesNotMatch(igen.note, /could not read which tabs are locked/, 'the lock is still taken for unknown after the store answered');
  b.nytDokument('doc-2');
  assert.equal(await b.u.hent('laeseLaasSvar')(P, 'get_page_content', {}), null, 'the stored lock did not come back after the store answered');
  b.nytDokument('doc-1');
  assert.equal((await b.send('get_page_content', {})).error, 'tab-locked-for-secret');
  await vent(30);
  assert.equal(skrevet(b).length, 0, 'the store was written with nothing changed');
  assert.deepEqual(ren(lager.get(LAGER_NOEGLE)), gemt);
});

test('R3 a tab that closes while the store does not answer is not read back in, and its entry is removed once the store answers', { timeout: 90000 }, async () => {
  const lager = new Map();
  const a = lavHarness({ lager });
  assert.equal((await fyldViaKort(a)).filled, true);
  await vent(30);
  const haenger = { pa: true };
  const b = lavHarness({ side: a.side, lager, lagerHaenger: haenger });
  kortVent(b, 60);
  assert.equal((await b.send('get_page_content', {})).error, 'tab-locked-for-secret');
  b.u.fyr('tabs.onRemoved', TAB);   // the tab closes while the stored state is unknown
  assert.equal((await b.send('get_page_content', {})).error, 'tab-locked-for-secret', 'unknown is locked, also after the tab closed');
  assert.deepEqual(ren(lager.get(LAGER_NOEGLE)), { laas: { [TAB]: ['doc-1'] }, kode: {} }, 'the store was written while its content was unknown');
  assert.equal(skrevet(b).length, 0);
  haenger.pa = false;
  assert.equal(await b.u.hent('laeseLaasSvar')(P, 'get_page_content', {}), null, 'the closed tab\'s stored entry came back in');
  await vent(80);
  assert.deepEqual(ren(lager.get(LAGER_NOEGLE)), { laas: {}, kode: {} }, 'the closed tab\'s entry is still in the store');
});

test('R3 what changed while the store did not answer is stored the moment it answers - also when the call that finds out is browser_fill, which does not read the page', { timeout: 90000 }, async () => {
  const lager = new Map();
  const a = lavHarness({ lager });
  assert.equal((await fyldViaKort(a)).filled, true);
  await vent(30);
  const haenger = { pa: true };
  const b = lavHarness({ side: a.side, lager, lagerHaenger: haenger });
  kortVent(b, 60);
  assert.equal((await b.send('get_page_content', {})).error, 'tab-locked-for-secret');
  b.u.fyr('tabs.onRemoved', TAB);   // a change in memory while the stored state is unknown: the closed tab's entry must go
  await vent(150);
  assert.equal(skrevet(b).length, 0, 'the store was written while its content was unknown');
  haenger.pa = false;
  await b.send('fill', { selector: 'text=Password', value: 'x' });   // a call that reads the store but is not itself held up by the lock
  await vent(150);
  assert.deepEqual(ren(lager.get(LAGER_NOEGLE)), { laas: {}, kode: {} }, 'the change made while the store was unknown was not stored when the store answered');
});

// ── R5 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('R5 the lock finds the capture the way browser_network read does: an old, broken-off capture on another tab is cleared first', async () => {
  const h = lavHarness();
  const s = await h.send('network', { action: 'start' });
  assert.equal(s.ok, true, JSON.stringify(s));
  assert.equal((await fyldViaKort(h)).filled, true);
  const ejer = h.u.hent('sessions').get(P);
  assert.equal((await h.send('network', { action: 'read' })).error, 'tab-locked-for-secret');
  // This session has an old capture on tab 8 that broke off more than 10 minutes ago (the tool clears it before it looks), and looks at tab 9.
  h.u.hent('netOptagelser').set(8, { aktiv: false, ejer, startet: 0, brugt: 0, naeste: 1, poster: [], vedRid: new Map(), droppet: 0, afbrudt: 'x', afbrudtVed: 1 });
  ejer.activeTabId = 9;
  const r = await h.send('network', { action: 'read' });
  assert.equal(r.error, 'tab-locked-for-secret', `the tool read the locked tab's capture: ${JSON.stringify(r).slice(0, 200)}`);
  assert.equal(r.tab_id, TAB);
});

// ── MI ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('MI a recording that starts while the field is looked up ends the request: recording-active, no card, nothing locked', async () => {
  const h = lavHarness();
  // The page's own function asks the field for its box: at that moment a recording starts on this tab.
  const rekt = h.felt.getBoundingClientRect;
  h.felt.getBoundingClientRect = (...a) => { sat(h, '{ tabId: 7, slutter: false, session: null }'); return rekt(...a); };
  const r = await h.send('fill_secret', KALD);
  assert.ok(h.side.exec.some((e) => e.handling === 'find'), 'the field was never looked up, so the second check is not what answered');
  assert.equal(r.error, 'recording-active', JSON.stringify(r).slice(0, 200));
  assert.equal(r.filled, false);
  assert.equal((await h.popup({ op: 'status' })).kort, null, 'a card was shown');
  assert.equal(await h.u.hent('laeseLaasSvar')(P, 'get_page_content', {}), null, 'a refused request locked the tab');
  sat(h, 'null');
});

// ── N4-rest ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

const MAAL = { cssVisualViewport: { clientWidth: 1000, clientHeight: 800, pageX: 0, pageY: 0 }, visualViewport: { clientWidth: 1000, clientHeight: 800 } };
/** A recording in the harness: pictures go to a fake offscreen document, which says yes to everything. */
function optagerSele(opt = {}) {
  const billeder = [];
  const fangster = [];
  const h = lavHarness({
    svar: { 'runtime.sendMessage': (m) => { if (m?.type === 'bmcp_rec_frame') billeder.push(m.id); return m?.type === 'bmcp_rec_tick' ? { kendt: true } : { ok: true }; } },
    cdp: (m, metode) => {
      if (metode === 'Page.getLayoutMetrics') return MAAL;
      if (metode === 'Page.captureScreenshot') { fangster.push(Date.now()); return opt.fangst ? opt.fangst(h) : { data: 'QUJD' }; }
      return undefined;
    },
  });
  return { h, billeder, fangster, start: () => h.send('recording', { action: 'start', id: 'rec-1', max_fps: 2, max_width: 1280, max_duration_s: 600 }) };
}
const linjer = (h) => h.konsol.filter((l) => /pictures of tab 7 are skipped while it shows a document locked/.test(l));

test('N4 a recording started on another document takes no picture while the locked document is shown (it comes back from the back/forward cache), and says so once', { timeout: 60000 }, async () => {
  const { h, billeder, fangster, start } = optagerSele();
  assert.equal((await fyldViaKort(h)).filled, true);   // doc-1 is locked
  h.nytDokument('doc-2');                                 // the person (or the page) moves on
  const s = await start();
  assert.equal(s.ok, true, JSON.stringify(s));
  try {
    await ventPaa(() => billeder.length >= 2, 15000);    // pictures are taken of doc-2
    assert.equal(linjer(h).length, 0, 'a line was written before the locked document came back');
    h.nytDokument('doc-1');                               // the locked document comes back
    await vent(1200);                                     // a picture that was under way finishes
    const n = billeder.length;
    const f = fangster.length;
    await vent(3000);
    assert.equal(billeder.length, n, `${billeder.length - n} pictures of the locked document were sent on`);
    assert.equal(fangster.length, f, `${fangster.length - f} pictures of the locked document were taken`);
    assert.equal(linjer(h).length, 1, `the log should say once that pictures are skipped: ${JSON.stringify(h.konsol)}`);
    assert.ok(!h.konsol.join('\n').includes(SECRET));
    // Another document: pictures again.
    h.nytDokument('doc-3');
    await ventPaa(() => billeder.length > n, 15000);
  } finally { await h.send('recording', { action: 'stop', id: 'rec-1' }); }
});

test('N4 a picture that was taken as the locked document came back is thrown away, not sent on', { timeout: 60000 }, async () => {
  let kommet = false;
  const { h, billeder, fangster, start } = optagerSele({ fangst: async (hh) => { await vent(60); if (!kommet) { kommet = true; hh.nytDokument('doc-1'); } return { data: 'QUJD' }; } });
  assert.equal((await fyldViaKort(h)).filled, true);
  h.nytDokument('doc-2');
  const s = await start();
  assert.equal(s.ok, true, JSON.stringify(s));
  try {
    await ventPaa(() => kommet, 15000);                   // the first picture was taken, and the locked document came back during it
    await vent(1500);
    assert.equal(billeder.length, 0, 'the picture taken as the locked document came back was sent on');
    assert.equal(fangster.length, 1, 'more pictures were taken of the locked document');
    assert.equal(linjer(h).length, 1);
  } finally { await h.send('recording', { action: 'stop', id: 'rec-1' }); }
});
