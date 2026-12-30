/**
 * 1.37 (row 2.5b, round 4): the third review of the read lock (fund/6-2.5b-gennemgang-opus-r3.md). Every test here runs the REAL
 * extension/background.js in the house's VM harness (test/hjaelp/hemmelig-sele.mjs). The values used are made-up markers; nothing here is a real secret.
 *
 *  F1  the lock is looked at AFTER a reading tool has answered, not only before (the locked document comes back from the back/forward cache while
 *      the tool reads or takes its picture): nothing of the answer is passed on
 *  F1-rest (round 5)  the look after the call is a snapshot: the locked document may be shown while the call runs and be gone again (a navigation) by the
 *      time of the look. The id of the tab's top document is kept from BEFORE the call (only for a tab that has lock entries), and the answer is
 *      refused when it is another one afterwards, or was not known
 *  F3  a recording that runs on throws a picture away when the tab shows another document than before the picture, also when the locked document
 *      came and went again inside one capture
 *  F4  a lock that cannot be stored fails closed: the card is not shown before the lock is in the store, and a reload cannot lose it
 *  F5  `recording status` says `waiting: locked-for-secret` while the loop skips pictures (extension and server)
 *  F6  the refusal for the «unknown» mark tells the agent to close the tab: a new page does not help
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { vent } from './hjaelp/falsk-udvidelse.mjs';
import { SECRET, P, TAB, ren, ventPaa, lavHarness, KALD, fyldViaKort, LAGER_NOEGLE } from './hjaelp/hemmelig-sele.mjs';
import { lavOptagelser } from '../mcp-server/optagelse.js';

const LAAST = 'tab-locked-for-secret';
const LAAST_BILLEDE = 'TEFBU1QtRE9LVU1FTlQ=';   // «LAAST-DOKUMENT» in base 64: the harness cannot draw, so the picture of the locked document is a marker
const linjer = (h) => h.konsol.filter((l) => /pictures of tab 7 are skipped while it shows a document locked/.test(l));
const MAAL = { cssVisualViewport: { clientWidth: 1000, clientHeight: 800, pageX: 0, pageY: 0 }, visualViewport: { clientWidth: 1000, clientHeight: 800 },
  cssLayoutViewport: { clientWidth: 1000, clientHeight: 800, pageX: 0, pageY: 0 }, cssContentSize: { x: 0, y: 0, width: 1000, height: 800 } };

// ── F1 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('F1 browser_screenshot: the locked document comes back while the picture is taken - the picture is not passed on', { timeout: 60000 }, async () => {
  let h = null;
  let skiftet = false;
  h = lavHarness({ cdp: (m, metode) => {
    if (metode === 'Page.getLayoutMetrics') return MAAL;
    if (metode === 'Page.captureScreenshot') {
      if (!skiftet) { skiftet = true; h.nytDokument('doc-1'); }   // the locked document is shown again, as the picture is taken
      return { data: h.side.doc.documentId === 'doc-1' ? LAAST_BILLEDE : 'QUJD' };
    }
    return undefined;
  } });
  assert.equal((await fyldViaKort(h)).filled, true);
  assert.equal((await h.send('screenshot', {})).error, LAAST, 'on the locked document itself the picture is refused');
  h.nytDokument('doc-2');
  const r = await h.send('screenshot', {});
  assert.ok(skiftet, 'the picture was never taken');
  assert.ok(!JSON.stringify(r).includes(LAAST_BILLEDE), 'the picture of the locked document was passed on');
  assert.equal(r.error, LAAST, JSON.stringify(r).slice(0, 200));
  assert.equal(r.tab_id, TAB);
  assert.match(r.note, /nothing the call returned is passed on/);
  // Control: another document the whole time - the picture is given.
  h.nytDokument('doc-3');
  const ok = await h.send('screenshot', {});
  assert.notEqual(ok.error, LAAST, 'a picture of an unlocked document was refused: the check is too wide');
  assert.ok(JSON.stringify(ok).includes('QUJD'), JSON.stringify(ok).slice(0, 200));
});

test('F1 browser_get_page_content: the field\'s text is not passed on when the locked document comes back while the page is read', async () => {
  const h = lavHarness({ rig: true });
  assert.equal((await fyldViaKort(h)).filled, true);
  assert.equal(h.felt._v, SECRET);
  h.nytDokument('doc-2');
  let skiftet = false;
  // The page shows the field's value in its text, as a page that echoes it does. Reading the text is what brings the locked document back.
  Object.defineProperty(h.side, 'ekko', { configurable: true, get() { if (!skiftet) { skiftet = true; h.nytDokument('doc-1'); } return true; } });
  const r = await h.send('get_page_content', {});
  assert.ok(skiftet, 'the page was never read');
  assert.ok(!JSON.stringify(r).includes(SECRET), `the answer carries the value: ${JSON.stringify(r).replaceAll(SECRET, '<<SECRET>>').slice(0, 200)}`);
  assert.equal(r.error, LAAST);
  // Control: nothing moves under the call - the page is read (another document, which does not hold the value).
  h.nytDokument('doc-3');
  Object.defineProperty(h.side, 'ekko', { configurable: true, get() { return false; } });
  const ok = await h.send('get_page_content', {});
  assert.notEqual(ok.error, LAAST, JSON.stringify(ok).slice(0, 200));
  assert.match(String(ok.content), /Sign in/);
});

test('F1 browser_execute_script: a script on the open document that sends the tab back (history.back) gets no answer when the locked document is shown', async () => {
  const h = lavHarness({ rig: true, cdp: (m, metode, p) => {
    if (metode === 'Runtime.evaluate' && String(p?.expression).includes('history.back()')) { h.nytDokument('doc-1'); return { result: { type: 'string', value: LAAST_BILLEDE } }; }
    return undefined;
  } });
  assert.equal((await fyldViaKort(h)).filled, true);
  h.nytDokument('doc-2');
  const r = await h.send('execute_script', { code: '(() => { history.back(); return "x"; })()' });
  assert.equal(h.side.doc.documentId, 'doc-1', 'the script never ran');
  assert.ok(!JSON.stringify(r).includes(LAAST_BILLEDE), `the script's answer was passed on: ${JSON.stringify(r).slice(0, 200)}`);
  assert.equal(r.error, LAAST, JSON.stringify(r).slice(0, 200));
  assert.equal(r.sent, true, 'the script did run: the answer must not say that nothing was sent');
});

test('F1 every reading tool of the lock is looked at after the call; the tools it does not cover, and a recording that starts, answer as before', async () => {
  const h = lavHarness({ rig: true });
  assert.equal((await fyldViaKort(h)).filled, true);
  // dispatchMetode answers with a marker, and moves the tab back to the locked document while it does.
  const svarer = (f) => { h.u.ctx.__ny = f; vm.runInContext('dispatchMetode = __ny', h.u.ctx); };
  svarer(async () => { h.nytDokument('doc-1'); return { ok: true, marker: 'ANSWER-MARKER' }; });
  const LAESENDE = [['get_page_content', {}], ['extract_list', { selector: 'li' }], ['screenshot', {}], ['pdf', { path: 'a.pdf' }], ['execute_script', { code: '1' }],
    ['select_frame', { frame_index: 0, code: '1' }], ['network', { action: 'read' }], ['wait_for_network', { url_pattern: 'a' }], ['console_logs', {}],
    ['set_date', { selector: '#pw', date: '2026-01-01' }]];
  for (const [metode, params] of LAESENDE) {
    h.nytDokument('doc-2');
    const r = await h.send(metode, params);
    assert.equal(r.error, LAAST, `${metode}: the answer of a call that ended on the locked document was passed on: ${JSON.stringify(r).slice(0, 160)}`);
    assert.ok(!JSON.stringify(r).includes('ANSWER-MARKER'), metode);
  }
  // The same call on a tab that stays on an unlocked document is not touched.
  svarer(async () => ({ ok: true, marker: 'ANSWER-MARKER' }));
  for (const [metode, params] of LAESENDE) {
    h.nytDokument('doc-2');
    assert.equal((await h.send(metode, params)).marker, 'ANSWER-MARKER', `${metode}: an answer on an unlocked document was held back`);
  }
  // Tools the lock does not cover are not held back (they read nothing from the page), and neither is the start of a recording, whose answer carries nothing from the
  // page (the recording loop takes no picture of the locked document, and `recording status` says so, F5).
  svarer(async () => { h.nytDokument('doc-1'); return { ok: true, marker: 'ANSWER-MARKER' }; });
  for (const [metode, params] of [['list_tabs', {}], ['scroll', { direction: 'down' }], ['network', { action: 'start' }], ['recording', { action: 'start', path: 'a.mp4' }], ['recording', { action: 'stop' }]]) {
    h.nytDokument('doc-2');
    assert.equal((await h.send(metode, params)).marker, 'ANSWER-MARKER', `${metode} ${params.action ?? ''}: held back although it does not read the page`);
  }
});

test('F1 no lock, no extra step: a reading tool on a tab that was never locked is answered as before, also when the document changes under it', async () => {
  const h = lavHarness({ rig: true });
  h.u.ctx.__ny = async () => { h.nytDokument('doc-9'); return { ok: true, marker: 'ANSWER-MARKER' }; };
  vm.runInContext('dispatchMetode = __ny', h.u.ctx);
  assert.equal((await h.send('screenshot', {})).marker, 'ANSWER-MARKER');
  assert.equal((await h.send('get_page_content', {})).marker, 'ANSWER-MARKER');
});

test('F1 the tab the call read is measured before it runs AND as it is afterwards: a call that moves the session to the locked tab, or away from it, does not get its answer through', async () => {
  const h = lavHarness({ rig: true });
  assert.equal((await fyldViaKort(h)).filled, true);   // tab 7 shows the locked doc-1
  const session = h.u.hent('sessions').get(P);
  const svarer = (f) => { h.u.ctx.__ny = f; vm.runInContext('dispatchMetode = __ny', h.u.ctx); };
  // (a) The call began on tab 9 (no lock there) and the session is on the locked tab 7 when it answers: the tab the tool read is the one it picked, which may be the new one.
  session.activeTabId = 9;
  svarer(async () => { session.activeTabId = TAB; return { ok: true, marker: 'ANSWER-MARKER' }; });
  const a = await h.send('get_page_content', {});
  assert.equal(a.error, LAAST, `the session moved to the locked tab during the call and the answer was passed on: ${JSON.stringify(a).slice(0, 160)}`);
  assert.ok(!JSON.stringify(a).includes('ANSWER-MARKER'));
  // (b) The call began on the locked tab 7 (its document is shown) and the session is on tab 9 when it answers: the tab the call was measured on still counts.
  session.activeTabId = TAB;
  h.nytDokument('doc-2');   // not locked at the gate ...
  svarer(async () => { session.activeTabId = 9; h.nytDokument('doc-1'); return { ok: true, marker: 'ANSWER-MARKER' }; });   // ... locked again when the call ends, and the session has moved on
  const b = await h.send('get_page_content', {});
  assert.equal(b.error, LAAST, `the session moved away from the tab that showed the locked document and the answer was passed on: ${JSON.stringify(b).slice(0, 160)}`);
  session.activeTabId = TAB;
});

test('F1 (R5) the gate before the call still finds the capture the way browser_network read does: nothing is read (sent: false), the after-look is not what refuses', async () => {
  const h = lavHarness();
  assert.equal((await h.send('network', { action: 'start' })).ok, true);
  assert.equal((await fyldViaKort(h)).filled, true);
  const ejer = h.u.hent('sessions').get(P);
  h.u.hent('netOptagelser').set(8, { aktiv: false, ejer, startet: 0, brugt: 0, naeste: 1, poster: [], vedRid: new Map(), droppet: 0, afbrudt: 'x', afbrudtVed: 1 });
  ejer.activeTabId = 9;
  const r = await h.send('network', { action: 'read' });
  assert.equal(r.error, LAAST, JSON.stringify(r).slice(0, 200));
  assert.equal(r.tab_id, TAB);
  assert.equal(r.sent, false, 'the call ran before it was refused: the gate did not see the locked tab, and only the look after the call held the answer back');
  assert.match(r.note, /Nothing was read/);
});

// ── F1-rest (round 5) ───────────────────────────────────────────────────────────────────────────────────────────────────────────

test('F1 (rest) browser_screenshot: doc-2, the locked doc-1 while the picture is taken, doc-3 before the look after - the picture of doc-1 is not passed on', { timeout: 60000 }, async () => {
  let h = null;
  let gjort = false;
  h = lavHarness({ cdp: (m, metode) => {
    if (metode === 'Page.getLayoutMetrics') return MAAL;
    if (metode === 'Page.captureScreenshot') {
      if (!gjort) {
        gjort = true;
        h.nytDokument('doc-1');            // Back: the locked document comes out of the back/forward cache
        const data = LAAST_BILLEDE;         // the picture is taken of it
        h.nytDokument('doc-3');            // and a navigation (the agent's own browser_navigate) moves the tab on before anyone looks
        return { data };
      }
      return { data: 'QUJD' };
    }
    return undefined;
  } });
  assert.equal((await fyldViaKort(h)).filled, true);
  assert.equal((await h.send('screenshot', {})).error, LAAST, 'on the locked document itself the picture is refused');
  h.nytDokument('doc-2');
  const r = await h.send('screenshot', {});
  assert.ok(gjort, 'the picture was never taken');
  assert.ok(!JSON.stringify(r).includes(LAAST_BILLEDE), `the picture of the locked document was passed on: ${Object.keys(r)}`);
  assert.equal(r.error, LAAST, JSON.stringify(r).slice(0, 200));
  assert.equal(r.sent, true, 'the call ran: the answer must not say that nothing was sent');
  assert.equal(r.tab_id, TAB);
  assert.match(r.note, /nothing the call returned is passed on/);
  assert.match(r.note, /moved to another document/, 'the note does not say that the tab moved on');
  // Control: the same tab and the same document before and after (doc-3, which holds no value): the picture is given.
  const ok = await h.send('screenshot', {});
  assert.notEqual(ok.error, LAAST, 'a picture of an unlocked document that stayed put was refused: the check is too wide');
  assert.ok(JSON.stringify(ok).includes('QUJD'), JSON.stringify(ok).slice(0, 200));
});

test('F1 (rest) browser_get_page_content: the field\'s text is not passed on when the locked document was shown while the page was read and the tab has moved on', async () => {
  const h = lavHarness({ rig: true });
  assert.equal((await fyldViaKort(h)).filled, true);
  assert.equal(h.felt._v, SECRET);
  h.nytDokument('doc-2');
  let gjort = false;
  // Reading the page's text is when the locked document is shown (the page echoes the value), and the tab is on doc-3 straight after.
  Object.defineProperty(h.side, 'ekko', { configurable: true, get() { if (!gjort) { gjort = true; h.nytDokument('doc-1'); h.nytDokument('doc-3'); } return true; } });
  const r = await h.send('get_page_content', {});
  assert.ok(gjort, 'the page was never read');
  assert.ok(!JSON.stringify(r).includes(SECRET), `the answer carries the value: ${JSON.stringify(r).replaceAll(SECRET, '<<SECRET>>').slice(0, 200)}`);
  assert.equal(r.error, LAAST);
  assert.equal(r.sent, true);
  // Control: doc-3 the whole time - the page is read.
  Object.defineProperty(h.side, 'ekko', { configurable: true, get() { return false; } });
  const ok = await h.send('get_page_content', {});
  assert.notEqual(ok.error, LAAST, JSON.stringify(ok).slice(0, 200));
  assert.match(String(ok.content), /Sign in/);
});

/**
 * A harness whose getFrame is steered. `foer(n, h)` says what the n-th look BEFORE the call answers (n = 1 is the gate, n = 2 the id before the call; an id, or null
 * for «Chrome does not say»); after the call the answer is the document as it is. `svarer(f)` puts a stand-in for the tool itself (after the card has been filled):
 * it runs `f(h)` and answers with a marker.
 */
function styretSele(foer) {
  let h = null;
  const stand = { fase: 0, foer: 0, aktiv: false };
  const ramme = (id) => ({ documentId: id, url: h.side.doc.url, frameId: 0, parentFrameId: -1, documentLifecycle: 'active', errorOccurred: false });
  h = lavHarness({ rig: true, svar: { 'webNavigation.getFrame': (q) => {
    if (q.tabId !== TAB || q.frameId !== 0) return null;
    if (stand.aktiv && stand.fase === 0) { const x = foer(++stand.foer, h); return x === null ? null : ramme(x); }
    return h.side.dokUkendt ? null : ramme(h.side.doc.documentId);
  } } });
  const svarer = (f = null) => {
    h.u.ctx.__ny = async () => { stand.fase = 1; if (f) await f(h); return { ok: true, marker: 'ANSWER-MARKER' }; };
    vm.runInContext('dispatchMetode = __ny', h.u.ctx);
  };
  const klar = () => { stand.aktiv = true; stand.fase = 0; stand.foer = 0; };
  return { h, svarer, klar };
}

test('F1 (rest) an id that was not known before the call refuses the answer, and so does another id afterwards; the same id passes', async () => {
  // (a) Chrome does not say which document the tab shows at the look before the call (the gate saw doc-2): refused.
  const a = styretSele((n, hh) => (n === 2 ? null : hh.side.doc.documentId));
  assert.equal((await fyldViaKort(a.h)).filled, true);
  a.h.nytDokument('doc-2');
  a.svarer(); a.klar();
  const ra = await a.h.send('screenshot', {});
  assert.equal(ra.error, LAAST, `the id was not known before the call and the answer was passed on: ${JSON.stringify(ra).slice(0, 160)}`);
  assert.equal(ra.sent, true);
  assert.ok(!JSON.stringify(ra).includes('ANSWER-MARKER'));
  // (b) The document is another one afterwards (the call moved the tab on, to a document that holds no value): refused.
  const b = styretSele((n, hh) => hh.side.doc.documentId);
  assert.equal((await fyldViaKort(b.h)).filled, true);
  b.h.nytDokument('doc-2');
  b.svarer((hh) => hh.nytDokument('doc-3')); b.klar();
  const rb = await b.h.send('get_page_content', {});
  assert.equal(rb.error, LAAST, `the tab changed document during the call and the answer was passed on: ${JSON.stringify(rb).slice(0, 160)}`);
  assert.ok(!JSON.stringify(rb).includes('ANSWER-MARKER'));
  // (c) Control: the same document before and after, on a tab that has lock entries: the answer is given.
  const c = styretSele((n, hh) => hh.side.doc.documentId);
  assert.equal((await fyldViaKort(c.h)).filled, true);
  c.h.nytDokument('doc-2');
  c.svarer(); c.klar();
  assert.equal((await c.h.send('get_page_content', {})).marker, 'ANSWER-MARKER', 'an answer of a tab that stayed on the same document was held back');
});

test('F1 (rest) an id that was not known before the call refuses the answer although the look at the lock and the id look after the call disagree (unknown before, locked doc-1 shown during the call, doc-3 at the look at the lock, unknown again at the id look)', { timeout: 60000 }, async () => {
  let h = null;
  let koe = [];
  h = lavHarness({
    cdp: (m, metode) => {
      if (metode === 'Page.getLayoutMetrics') return MAAL;
      if (metode === 'Page.captureScreenshot') {
        h.nytDokument('doc-1'); const data = LAAST_BILLEDE; h.nytDokument('doc-3');   // the locked document is shown while the picture is taken, and the tab moves on
        koe = ['ægte', 'intet'];                                                       // the two looks after the call: the lock sees doc-3, the id look gets no answer
        return { data };
      }
      return undefined;
    },
    svar: { 'webNavigation.getFrame': (q) => {
      const plan = koe.length ? koe.shift() : 'ægte';
      if (plan === 'intet' || q.tabId !== TAB || q.frameId !== 0) return null;
      return { documentId: h.side.doc.documentId, url: h.side.doc.url, frameId: 0, parentFrameId: -1, documentLifecycle: 'active', errorOccurred: false };
    } },
  });
  assert.equal((await fyldViaKort(h)).filled, true);
  h.nytDokument('doc-2');
  koe = ['ægte', 'intet'];   // the gate sees doc-2; the id before the call gets no answer
  const r = await h.send('screenshot', {});
  assert.equal(h.side.doc.documentId, 'doc-3', 'the picture was never taken');
  assert.ok(!JSON.stringify(r).includes(LAAST_BILLEDE), 'the picture of the locked document was passed on');
  assert.equal(r.error, LAAST, JSON.stringify(r).slice(0, 200));
  assert.equal(r.sent, true);
});

test('F1 (rest) the locked document that is shown between the gate and the id before the call stays refused: the id comparison does not replace the look at the lock', async () => {
  // The gate sees doc-2 (open); the next look - the id before the call - sees the locked doc-1, and it stays. Before and after are the same id, so only
  // the look at the lock after the call can refuse the answer.
  const { h, svarer, klar } = styretSele((n, hh) => { if (n === 2) hh.nytDokument('doc-1'); return hh.side.doc.documentId; });
  assert.equal((await fyldViaKort(h)).filled, true);
  h.nytDokument('doc-2');
  svarer(); klar();
  const r = await h.send('get_page_content', {});
  assert.equal(h.side.doc.documentId, 'doc-1', 'the locked document was never shown');
  assert.equal(r.error, LAAST, `the answer of a call that ended on the locked document was passed on: ${JSON.stringify(r).slice(0, 160)}`);
  assert.ok(!JSON.stringify(r).includes('ANSWER-MARKER'));
  // The same, and the session has moved to another tab by the time the call answers: the tab the call was measured on still counts.
  const b = styretSele((n, hh) => { if (n === 2) hh.nytDokument('doc-1'); return hh.side.doc.documentId; });
  assert.equal((await fyldViaKort(b.h)).filled, true);
  b.h.nytDokument('doc-2');
  b.svarer((hh) => { hh.u.hent('sessions').get(P).activeTabId = 9; }); b.klar();
  const rb = await b.h.send('get_page_content', {});
  assert.equal(rb.error, LAAST, `the session moved on and the answer of the tab that ended on the locked document was passed on: ${JSON.stringify(rb).slice(0, 160)}`);
  b.h.u.hent('sessions').get(P).activeTabId = TAB;
});

test('F1 (rest) a tab that has no lock entries is not held up when another tab has one, although its document changes while the call runs', async () => {
  const h = lavHarness({ rig: true });
  vm.runInContext('laeseLaase', h.u.ctx).set(99, new Set(['doc-x']));   // another tab holds a lock: the shortcut «no lock, no extra step» does not apply
  h.u.ctx.__ny = async () => { h.nytDokument('doc-9'); return { ok: true, marker: 'ANSWER-MARKER' }; };
  vm.runInContext('dispatchMetode = __ny', h.u.ctx);
  for (const [metode, params] of [['get_page_content', {}], ['screenshot', {}]]) {
    h.nytDokument('doc-1');
    assert.equal((await h.send(metode, params)).marker, 'ANSWER-MARKER', `${metode}: the answer of a tab with no lock entries was held back (the id is measured on every tab)`);
  }
  assert.equal(h.optager.til('webNavigation.getFrame').length, 0, 'a tab with no lock entries was looked at');
});

// ── F3 and F5: the recording ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** A recording in the harness: pictures and ticks go to a fake offscreen document, which says yes to everything. A picture is its data. */
function optagerSele(fangst, ekstra = {}) {
  const billeder = [];
  const ticks = [];
  const h = lavHarness({
    svar: { 'runtime.sendMessage': (m) => {
      if (m?.type === 'bmcp_rec_frame') billeder.push(m.data);
      if (m?.type === 'bmcp_rec_tick') { ticks.push(m.stats); return { kendt: true }; }
      return { ok: true };
    }, ...ekstra },
    cdp: (m, metode) => {
      if (metode === 'Page.getLayoutMetrics') return MAAL;
      if (metode === 'Page.captureScreenshot') return fangst(h);
      return undefined;
    },
  });
  return { h, billeder, ticks, start: () => h.send('recording', { action: 'start', id: 'rec-1', max_fps: 2, max_width: 1280, max_duration_s: 600 }) };
}

test('F3 the locked document comes and goes again inside ONE picture: the picture is thrown away (a look before and a look after would both see an unlocked document)', { timeout: 60000 }, async () => {
  let gjort = false;
  const { h, billeder, start } = optagerSele(async (hh) => {
    if (!gjort) { gjort = true; hh.nytDokument('doc-1'); await vent(40); hh.nytDokument('doc-3'); return { data: LAAST_BILLEDE }; }   // L is shown in the middle of the capture
    return { data: 'QUJD' };
  });
  assert.equal((await fyldViaKort(h)).filled, true);
  h.nytDokument('doc-2');
  assert.equal((await start()).ok, true);
  try {
    await ventPaa(() => gjort, 15000);
    await ventPaa(() => billeder.includes('QUJD'), 15000);   // the loop goes on: pictures of doc-3 are sent
    assert.ok(!billeder.includes(LAAST_BILLEDE), 'the picture taken while the locked document was shown was sent on');
  } finally { await h.send('recording', { action: 'stop', id: 'rec-1' }); }
});

test('F3 (N4b) the locked document is shown between the look at the lock and the id before the picture: the id before and after are the same, and only the look at the lock after the picture throws the picture away', { timeout: 60000 }, async () => {
  let h = null;
  let armeret = false;
  let skiftet = false;
  let fangster = 0;
  const sele = optagerSele(async () => {
    fangster++;
    if (fangster === 1) setTimeout(() => { armeret = true; }, 150);   // armed while the loop sleeps before the next picture
    return { data: h.side.doc.documentId === 'doc-1' ? LAAST_BILLEDE : 'QUJD' };
  }, {
    'webNavigation.getFrame': (q) => {
      const svar = { documentId: h.side.doc.documentId, url: h.side.doc.url, frameId: 0, parentFrameId: -1, documentLifecycle: 'active', errorOccurred: false };
      if (armeret && !skiftet) { skiftet = true; h.nytDokument('doc-1'); }   // this answer is doc-2 (the look at the lock); straight after, the tab shows doc-1
      return q.tabId === TAB && q.frameId === 0 ? svar : null;
    },
  });
  h = sele.h;
  assert.equal((await fyldViaKort(h)).filled, true);
  h.nytDokument('doc-2');
  assert.equal((await sele.start()).ok, true);
  try {
    await ventPaa(() => skiftet, 15000);
    await ventPaa(() => fangster >= 2, 5000).catch(() => null);
    await vent(300);
    assert.ok(fangster >= 2, 'the loop took no second picture');
    assert.ok(!sele.billeder.includes(LAAST_BILLEDE), 'the picture of the locked document was sent on');
    assert.equal(linjer(h).length, 1, 'the log should say once that pictures are skipped');
  } finally { await h.send('recording', { action: 'stop', id: 'rec-1' }); }
});

test('F3 control: a recording on a tab that has no lock entries takes and sends its pictures as before (no extra look at the document)', { timeout: 60000 }, async () => {
  const { h, billeder, start } = optagerSele(async () => ({ data: 'QUJD' }));
  assert.equal((await start()).ok, true);
  try {
    await ventPaa(() => billeder.length >= 2, 15000);
    assert.equal(h.optager.til('webNavigation.getFrame').length, 0, 'the loop looked at the document of a tab that has no lock');
  } finally { await h.send('recording', { action: 'stop', id: 'rec-1' }); }
});

test('F5 the recording says it is waiting for the lock: waiting is locked-for-secret in the numbers it reports while the tab shows the locked document, and not after', { timeout: 60000 }, async () => {
  const { h, billeder, ticks, start } = optagerSele(async () => ({ data: 'QUJD' }));
  assert.equal((await fyldViaKort(h)).filled, true);
  h.nytDokument('doc-2');
  assert.equal((await start()).ok, true);
  try {
    await ventPaa(() => billeder.length >= 1, 15000);
    assert.equal(vm.runInContext('optStats(optagelse)', h.u.ctx).waiting, null, 'it waits for nothing while another document is shown');
    h.nytDokument('doc-1');   // the locked document comes back
    await ventPaa(() => vm.runInContext('optStats(optagelse)', h.u.ctx).waiting === 'locked-for-secret', 5000);
    await ventPaa(() => ticks.some((s) => s.waiting === 'locked-for-secret'), 8000);   // the numbers the extension sends on (and the server shows) carry it
    h.nytDokument('doc-3');
    await ventPaa(async () => vm.runInContext('optStats(optagelse)', h.u.ctx).waiting === null, 8000);
  } finally { await h.send('recording', { action: 'stop', id: 'rec-1' }); }
});

let mapper = [];
afterEach(() => { for (const m of mapper) fs.rmSync(m, { recursive: true, force: true }); mapper = []; });

test('F5 the server passes `waiting: locked-for-secret` on to `recording status`, and still throws away what it does not know', () => {
  const m = fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(), 'bmcp-opt4-')));
  mapper.push(m);
  const o = lavOptagelser({ fs: { ...fs, statfsSync: () => ({ bavail: 1e7, bsize: 4096 }) }, log: () => {}, naarSlut: () => {} });
  const reg = o.aabn({ sti: join(m, 'a.mp4'), rodReel: m });
  o.noter(reg.id, { waiting: 'locked-for-secret' });
  assert.equal(o.svar(reg).waiting, 'locked-for-secret');
  o.noter(reg.id, { waiting: 'something-the-server-does-not-know' });
  assert.equal(o.svar(reg).waiting, 'locked-for-secret', 'an unknown value replaced the known one');
  o.noter(reg.id, { waiting: null });
  assert.equal(o.svar(reg).waiting, undefined);
});

// ── F4 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A store whose write fails the first `fejl` times (a full store, a disk that fails) and then works. */
function lagerMedFejl(fejl) {
  const lager = new Map();
  const taeller = { forsoeg: 0 };
  const svar = { 'storage.local.set': (o) => {
    if (!o || !(LAGER_NOEGLE in o)) return;
    taeller.forsoeg++;
    if (taeller.forsoeg <= fejl) throw new Error('QUOTA_BYTES quota exceeded');
    lager.set(LAGER_NOEGLE, ren(o[LAGER_NOEGLE]));
  } };
  return { lager, svar, taeller };
}
/** fill_secret without anyone answering the card: the answer if one comes at once, else the card that was shown (it is refused, so the call ends). */
async function udenSvar(h) {
  const svar = h.send('fill_secret', KALD);
  const hurtig = await Promise.race([svar, vent(700).then(() => null)]);
  if (hurtig) return { svar: hurtig, kort: null };
  const kort = (await h.popup({ op: 'status' })).kort;
  if (kort) await h.popup({ op: 'afvis', id: kort.id });
  return { svar: await svar, kort };
}

test('F4 a write that fails once does not lose the lock: the card waits for the lock to be stored, and a reload straight after - with or without a call in between - finds the tab locked', async () => {
  for (const mellemkald of [false, true]) {
    const { lager, svar } = lagerMedFejl(1);
    const h = lavHarness({ lager, svar });
    assert.equal((await fyldViaKort(h)).filled, true);
    await vent(30);
    assert.deepEqual(ren(lager.get(LAGER_NOEGLE)), { laas: { [TAB]: ['doc-1'] }, kode: {} }, `the lock was not in the store when the card could be filled (call in between: ${mellemkald})`);
    if (mellemkald) { await h.send('get_page_content', {}); await vent(30); }
    const ny = lavHarness({ side: h.side, lager });   // the extension is reloaded: memory is gone, the store stays
    const r = await ny.send('get_page_content', {});
    assert.equal(r.error, LAAST, `a reload lost the lock (call in between: ${mellemkald}): ${JSON.stringify(r).replaceAll(SECRET, '<<SECRET>>').slice(0, 160)}`);
  }
});

test('F4 a store that does not take the write: no card is shown (nothing can be typed), the request is refused, and no value reaches the field', async () => {
  const { svar, taeller } = lagerMedFejl(1e9);
  const h = lavHarness({ lager: new Map(), svar });
  const u = await udenSvar(h);
  assert.equal(u.kort, null, 'a card was shown although the lock could not be stored');
  assert.equal(u.svar.error, 'document-unknown', JSON.stringify(u.svar).slice(0, 200));
  assert.equal(u.svar.filled, false);
  assert.match(u.svar.note, /store/);
  assert.ok(taeller.forsoeg >= 2, `the store was tried ${taeller.forsoeg} time(s)`);
  assert.equal((await h.popup({ op: 'udfyld', id: 'x', vaerdi: SECRET })).ok, false, 'the popup took a value');
  assert.ok(!h.optager.kald.some((c) => /^scripting\./.test(c.sti) && JSON.stringify(c.args).includes(SECRET)), 'the value was written to the page');
});

test('F4 a lock that could not be stored is tried again by the next call that reads the lock - it is not forgotten', async () => {
  const { lager, svar } = lagerMedFejl(2);   // both tries of the request fail, the next write works
  const h = lavHarness({ lager, svar });
  const u = await udenSvar(h);
  assert.equal(u.kort, null, 'a card was shown although the lock could not be stored');
  assert.equal(u.svar.error, 'document-unknown');
  assert.equal(lager.get(LAGER_NOEGLE), undefined, 'the store has the lock although every write failed');
  // The lock is in memory: the tab is locked, and the read that finds it tries the write again.
  assert.equal((await h.send('get_page_content', {})).error, LAAST);
  await vent(60);
  assert.deepEqual(ren(lager.get(LAGER_NOEGLE)), { laas: { [TAB]: ['doc-1'] }, kode: {} }, 'the lock was not stored by the call that found it');
  // And a new request on the same document now gets its card.
  assert.equal((await fyldViaKort(h)).filled, true);
});

// ── F6 ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('F6 a script that ran in a document the extension could not name marks the tab until it closes: the refusal says to close the tab, not to load the page again', async () => {
  const lager = new Map([[LAGER_NOEGLE, { laas: {}, kode: { [TAB]: ['unknown'] } }]]);
  const h = lavHarness({ lager });
  const s1 = await h.send('fill_secret', KALD);
  h.nytDokument('doc-9');
  const s2 = await h.send('fill_secret', KALD);
  for (const s of [s1, s2]) {
    assert.equal(s.error, 'document-not-clean');
    assert.match(s.note, /Close the tab \(browser_close_tab\), open the page in a new tab \(browser_navigate with new_tab: true\)/);
    assert.doesNotMatch(s.note, /Load the page again/, 'the note advises what cannot help');
  }
  // Control: a script that ran in a document the extension DID name is cleared by a new page, and the note still says so.
  const lager2 = new Map([[LAGER_NOEGLE, { laas: {}, kode: { [TAB]: ['doc-1'] } }]]);
  const k = lavHarness({ lager: lager2 });
  const s3 = await k.send('fill_secret', KALD);
  assert.equal(s3.error, 'document-not-clean');
  assert.match(s3.note, /Load the page again \(browser_navigate\)/);
});

test('a-1 the other ways to the page are closed on the locked tab: storage, cookies, frame list, title, address and dialog text', { timeout: 60000 }, async () => {
  const fane = { title: 'Sign in', url: 'https://login.example/signin' };
  const nu = () => ({ id: TAB, windowId: 1, active: true, status: 'complete', ...fane });
  const h = lavHarness({ rig: true, svar: {
    'tabs.get': (id) => { if (id === TAB) return nu(); throw new Error('No tab with id ' + id); },
    'cookies.getAllCookieStores': [],
    'cookies.getAll': () => [{ name: 'copy', value: SECRET, domain: 'login.example', path: '/', hostOnly: true, secure: false }],
  } });
  h.u.ctx.localStorage = { getItem: () => SECRET, copy: SECRET };
  assert.equal((await fyldViaKort(h)).filled, true);
  Object.assign(fane, { title: 'T ' + SECRET, url: 'https://login.example/signin#' + SECRET });   // the page copies what was typed
  for (const [metode, params] of [['get_local_storage', {}], ['get_local_storage', { key: 'copy' }], ['get_cookies', { domain: 'login.example' }],
    ['get_cookies', { domain: 'example' }], ['get_cookies', { domain: '.Login.Example' }], ['get_cookies', { domain: 'www.login.example' }], ['list_frames', {}]]) {
    const r = await h.send(metode, params);
    assert.equal(r.error, LAAST, `${metode} ${JSON.stringify(params)} answered on a locked tab: ${JSON.stringify(r).slice(0, 200)}`);
    assert.ok(!JSON.stringify(r).includes(SECRET), metode);
  }
  for (const [metode, params] of [['list_tabs', {}], ['switch_tab', { tab_id: TAB }]]) {
    const r = await h.send(metode, params);
    assert.ok(!JSON.stringify(r).includes(SECRET), `${metode}: ${JSON.stringify(r).slice(0, 200)}`);
    const post = r.tabs ? r.tabs[0] : r;
    assert.equal(post.url, 'https://login.example/', metode);
    assert.equal(post.title, '', metode);
    assert.equal(post.page_text_hidden, true, metode);
  }
  vm.runInContext(`dialogFane(${TAB}).boks = { type: 'alert', message: ${JSON.stringify(SECRET)} }`, h.u.ctx);
  const boks = await h.send('click', { selector: '#pw' });
  assert.equal(boks.error, 'dialog-open');
  assert.ok(!JSON.stringify(boks).includes(SECRET), JSON.stringify(boks).slice(0, 200));
  vm.runInContext(`dialogFane(${TAB}).boks = null`, h.u.ctx);
  // A dialog the click itself opens, an error, and the list of tabs in the error without an active tab.
  h.u.ctx.__ny = async () => ({ ok: false, maybe_landed: true, dialogInfo: { type: 'alert', message: SECRET }, dialog_open: { type: 'alert', message: SECRET } });
  vm.runInContext('globalThis.__foer = dispatchMetode; dispatchMetode = __ny', h.u.ctx);
  const aabnet = await h.send('click', { selector: '#pw' });
  assert.ok(!JSON.stringify(aabnet).includes(SECRET), JSON.stringify(aabnet).slice(0, 300));
  assert.equal(aabnet.dialogInfo.type, 'alert');
  h.u.ctx.__ny = async () => { throw new Error('nej'); };
  vm.runInContext('dispatchMetode = __ny', h.u.ctx);
  const kastet = await h.send('click', { selector: '#pw' });
  assert.equal(kastet.__error, 'nej');
  assert.equal(kastet.url, 'https://login.example/', JSON.stringify(kastet));
  // The page sends its form with the click: the new document is not locked, but its address carries the value.
  h.u.ctx.__ny = async () => { h.nytDokument('doc-9'); return { ok: true, navigated: true, url: 'https://login.example/find?q=' + SECRET }; };
  vm.runInContext('dispatchMetode = __ny', h.u.ctx);
  assert.equal((await h.send('click', { selector: '#pw' })).url, 'https://login.example/');
  h.nytDokument('doc-1');
  vm.runInContext('dispatchMetode = __foer', h.u.ctx);
  const session = h.u.hent('sessions').get(P);
  session.activeTabId = null;
  const uden = await h.send('scroll', { direction: 'down' });
  assert.match(String(uden.__error), /no active tab/, JSON.stringify(uden));
  assert.ok(!JSON.stringify(uden).includes(SECRET), JSON.stringify(uden).slice(0, 400));
  assert.match(uden.__error, /7 "" https:\/\/login\.example\//);
  session.activeTabId = TAB;
  h.u.ctx.__ny = async () => ({ ok: true, dismissed: [{ role: 'dialog', label: SECRET }] });
  vm.runInContext('globalThis.__foer = dispatchMetode; dispatchMetode = __ny', h.u.ctx);
  assert.ok(!JSON.stringify(await h.send('dismiss_overlays', {})).includes(SECRET), 'dismiss_overlays passed on the text of the button');
  vm.runInContext('dispatchMetode = __foer', h.u.ctx);
  assert.notEqual((await h.send('get_cookies', { domain: 'other.test' })).error, LAAST, 'a site that is not locked was refused');
  // Another document: the lock is off, and everything answers as before.
  h.nytDokument('doc-2');
  Object.assign(fane, { title: 'Home', url: 'https://login.example/home?a=1' });
  assert.equal((await h.send('list_tabs', {})).tabs[0].url, fane.url);
  assert.equal((await h.send('get_cookies', { domain: 'login.example' })).cookies.length, 1);
  assert.ok((await h.send('get_local_storage', { key: 'copy' })).value);
});
