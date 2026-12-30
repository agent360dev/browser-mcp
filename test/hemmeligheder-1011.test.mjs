/** 10.11: real production modules; fake keychain and Chrome, no real secrets. */
import { test, beforeEach } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import * as N from '../mcp-server/noeglering.js';
import { lavAttrap, noegle, gemtVaerdi } from './hjaelp/noeglering-attrap.mjs';
import { lavHarness, fyldViaKort, TAB, P, LAGER_NOEGLE } from './hjaelp/hemmelig-sele.mjs';

const fil = (sti) => readFileSync(new URL('../' + sti, import.meta.url));
// The harness loads extension/. The npm package ships the copy, so every test here is red when the two differ.
beforeEach(() => assert.ok(fil('extension/background.js').equals(fil('mcp-server/extension/background.js')), 'extension/ and mcp-server/extension/ must be the same, byte for byte'));

for (const oldValue of ['old-value', 'new-value']) {
  test(`Replace cannot confirm an unchanged existing item (${oldValue})`, async () => {
    const items = new Map([[noegle('browser-mcp.test', 'main'), { creator: 'BMCP', hex: Buffer.from(oldValue).toString('hex') }]]);
    const a = lavAttrap({ items, skrivIkke: true });
    const bytes = new TextEncoder().encode('new-value');
    N.saetKoerer(a.koerer, 'darwin');
    try {
      const answer = await N.gem({ service: 'test', account: 'main', vaerdi: bytes, erstat: true });
      assert.equal(a.tilfoej().length, 1, 'Replace must still attempt the authorized write');
      assert.equal(gemtVaerdi(a, 'browser-mcp.test', 'main'), oldValue);
      assert.ok(bytes.every(x => x === 0));
      assert.deepEqual(answer, { ok: false, error: 'keychain-write-unverified' });
    } finally { N.saetKoerer(null); }
  });
}

test('successful replacement is attempted but attribute-only verification remains uncertain', async () => {
  const a = lavAttrap({ items: new Map([[noegle('browser-mcp.test', 'main'), { creator: 'BMCP', hex: '6f6c64' }]]) });
  N.saetKoerer(a.koerer, 'darwin');
  try {
    const r = await N.gem({ service: 'test', account: 'main', vaerdi: new TextEncoder().encode('replacement'), erstat: true });
    assert.equal(gemtVaerdi(a, 'browser-mcp.test', 'main'), 'replacement');
    assert.deepEqual(r, { ok: false, error: 'keychain-write-unverified' });
    assert.ok(a.kald.every(k => !k.w && !k.g && !k.A && !k.T), 'no secret read or relaxed keychain access');
  } finally { N.saetKoerer(null); }
});

for (const skip of [false, true]) test(`new item is confirmed only when it appears (skip=${skip})`, async () => {
  const a = lavAttrap({ skrivIkke: skip });
  N.saetKoerer(a.koerer, 'darwin');
  try {
    const r = await N.gem({ service: 'new', account: 'main', vaerdi: new TextEncoder().encode('value'), erstat: false });
    assert.deepEqual(r, skip ? { ok: false, error: 'keychain-write-unverified' } : { ok: true, erstattet: false });
  } finally { N.saetKoerer(null); }
});

const LOGIN = 'https://login.example/signin';
const HEMMELIG_URL = 'https://other.example/result?secret=synthetic-marker';
/** The extension with several tabs. Everything goes in as Chrome's own events, in the order measured in Chrome 159: onCreated, onCreatedNavigationTarget, onCommitted. */
function harness({ lager = new Map(), faner = new Map([[TAB, { id: TAB, url: LOGIN, doc: 'doc-1' }]]), laas = null } = {}) {
  let slip = null;
  const port = laas ? new Promise((ok) => { slip = ok; }) : null;   // laas: the store does not answer until o.slip() is called
  const h = lavHarness({ lager, svar: {
    'tabs.get': (id) => { const t = faner.get(id); if (!t) throw new Error('No tab'); return { windowId: 1, status: 'complete', title: 'synthetic-marker', ...t }; },
    'tabs.query': () => [...faner.values()].map((t) => ({ windowId: 1, title: 'synthetic-marker', ...t })),
    'webNavigation.getFrame': (q) => { const t = faner.get(q.tabId); return t && t.doc ? { documentId: t.doc, url: t.url, frameId: 0, parentFrameId: -1 } : null; },
    ...(laas ? { 'storage.local.get': (spec) => {
      if (spec && typeof spec === 'object' && LAGER_NOEGLE in spec) return port.then(() => ({ ...spec, [LAGER_NOEGLE]: lager.get(LAGER_NOEGLE) ?? null }));
      return { ...spec, sessions: { [P]: { tabIds: [TAB], activeTabId: TAB, pid: 4242, gen: 'g1', nummer: 1 } } };
    } } : {}),
  } });
  const kald = (navn, ...a) => h.u.hent(navn)(...a);
  const o = { h, faner, lager, kald, slip,
    aktiv: (id) => { const s = h.u.hent('sessions').get(P); s.tabIds.add(id); s.activeTabId = id; },
    laast: (id) => kald('hemmeligLaast', id),
    vis: (id, doc, url) => { Object.assign(faner.get(id), { doc, url }); return h.u.fyr('webNavigation.onCommitted', { tabId: id, frameId: 0, documentId: doc, url }); },
    // led: the tab the page's window link names (null = no such event); gaet: Chrome's openerTabId (null = none)
    aabn: (id, led, gaet = led) => {
      const t = { id, url: '', doc: null, ...(gaet == null ? {} : { openerTabId: gaet }) };
      faner.set(id, t);
      return Promise.all([h.u.fyr('tabs.onCreated', { ...t }), led == null ? null : h.u.fyr('webNavigation.onCreatedNavigationTarget', { sourceTabId: led, tabId: id, url: HEMMELIG_URL })]);
    },
    luk: (id) => { faner.delete(id); return h.u.fyr('tabs.onRemoved', id, { isWindowClosing: false }); },
    gem: () => kald('hemmeligGemFoerKort'),
    site: (metode, params = {}) => kald('hemmeligSiteSvar', P, metode, params, false),
  };
  return o;
}
async function klar(o) { assert.equal(await o.kald('hemmeligLaesLager'), true); return o; }
async function laastSide(o = harness()) { await klar(o); assert.equal((await fyldViaKort(o.h)).ok, true); assert.equal(await o.laast(TAB), true); return o; }

for (const [navn, led, gaet] of [['the window link', TAB, null], ['only the opener', null, TAB], ['both', TAB, TAB]]) {
  test(`a tab the locked page opens is locked for its first document, and only that one (known by ${navn})`, async () => {
    const o = await laastSide();
    await o.aabn(8, led, gaet);
    assert.equal(await o.laast(8), true, 'before it has a document');
    await o.vis(8, 'barn-1', HEMMELIG_URL);
    assert.equal(await o.laast(8), true, 'the first document');
    const liste = await o.kald('hemmeligSkjulSide', P, { tabs: [{ ...o.faner.get(8), title: 'synthetic-marker' }] });
    assert.equal(liste.tabs[0].url, 'https://other.example/');
    assert.ok(!JSON.stringify(liste).includes('synthetic-marker'));
    o.aktiv(8);
    const nej = await o.h.send('execute_script', { code: '1' });
    assert.equal(nej.error, 'tab-locked-for-secret', 'not only the address: reading is refused');
    assert.match(nej.note, /on this document or on the page that opened this tab/);
    assert.equal((await o.site('get_local_storage'))?.error, 'tab-locked-for-secret');
    await o.vis(8, 'barn-2', 'https://other.example/next');
    assert.equal(await o.laast(8), false, 'the lock ends at the next document');
    assert.notEqual((await o.h.send('execute_script', { code: '1' })).error, 'tab-locked-for-secret');
    assert.equal(await o.site('get_local_storage'), null);
    await o.vis(8, 'barn-1', HEMMELIG_URL);
    assert.equal(await o.laast(8), true, 'the same document from the back/forward cache');
  });
}

test('about:blank does not use up the lock: window.open("") gets its address afterwards', async () => {
  const o = await laastSide();
  await o.aabn(8, TAB);
  await o.vis(8, 'tom', 'about:blank');
  assert.equal(await o.laast(8), true);
  await o.vis(8, 'barn-1', HEMMELIG_URL);
  assert.equal(await o.laast(8), true);
  await o.vis(8, 'barn-2', 'https://other.example/next');
  assert.equal(await o.laast(8), false);
});

test('after the login: the next page is readable, and so are the tabs it opens', async () => {
  const o = await laastSide();
  await o.vis(TAB, 'doc-2', 'https://login.example/home');
  await o.aabn(8, TAB);
  await o.vis(8, 'barn-1', 'https://login.example/report');
  assert.deepEqual([await o.laast(TAB), await o.laast(8)], [false, false]);
  for (const metode of ['get_local_storage', 'get_cookies', 'execute_script', 'select_frame']) assert.equal(await o.site(metode, { domain: 'login.example' }), null, metode);
  assert.notEqual((await o.h.send('execute_script', { code: '1' })).error, 'tab-locked-for-secret', 'no lock of the whole site');
  await o.gem();
  assert.deepEqual(Object.keys(o.lager.get(LAGER_NOEGLE).laas), [String(TAB)]);
});

for (const luk of [false, true]) test(`no secret was used: a tab opened while the store is unread is never locked (opener closes=${luk})`, async () => {
  const o = harness({ laas: true });
  const a = o.aabn(8, TAB);
  const b = o.aabn(9, 8);
  const c = o.vis(8, 'barn-1', 'https://clean.example/a');
  if (luk) await o.luk(TAB);
  o.slip();
  await Promise.all([a, b, c]);
  await klar(o);
  await o.vis(9, 'barn-2', 'https://clean.example/b');
  for (const id of [TAB, 8, 9]) if (o.faner.has(id)) assert.equal(await o.laast(id), false, `tab ${id}`);
  await o.gem();
  assert.deepEqual(o.lager.get(LAGER_NOEGLE).laas, {});
});

for (const luk of [false, true]) test(`the store is unread and holds a lock: the new tab and the one it opens are locked (tabs between close=${luk})`, async () => {
  const lager = new Map([[LAGER_NOEGLE, { laas: { [TAB]: ['doc-1'] }, kode: {} }]]);
  const o = harness({ lager, laas: true });
  const a = o.aabn(8, TAB);
  const b = o.vis(8, 'barn-1', HEMMELIG_URL);
  const c = o.aabn(9, 8);
  const d = o.vis(9, 'barnebarn-1', HEMMELIG_URL);
  if (luk) { await o.luk(TAB); await o.luk(8); }
  o.slip();
  await Promise.all([a, b, c, d]);
  await klar(o);
  if (!luk) assert.equal(await o.laast(8), true);
  assert.equal(await o.laast(9), true);
  await o.vis(9, 'barnebarn-2', 'https://other.example/next');
  assert.equal(await o.laast(9), false, 'bound to the first document, also when it came before the read');
});

test('the unread store holds the lock of an EARLIER document: the new tab is not locked', async () => {
  const lager = new Map([[LAGER_NOEGLE, { laas: { [TAB]: ['login-doc'] }, kode: {} }]]);
  const o = harness({ lager, laas: true });
  const a = o.aabn(8, TAB);
  const b = o.vis(8, 'barn-1', 'https://login.example/report');
  o.slip();
  await Promise.all([a, b]);
  await klar(o);
  assert.equal(await o.laast(8), false);
});

test('the opener closes, or moves on, in the same moment: the new tab is locked', async () => {
  const o = await laastSide();
  const a = o.aabn(8, TAB);
  o.faner.get(TAB).doc = 'doc-2';
  const b = o.vis(TAB, 'doc-2', 'https://login.example/home');
  await Promise.all([a, b]);
  await o.vis(8, 'barn-1', HEMMELIG_URL);
  assert.equal(await o.laast(8), true, 'moved on');
  const p = await laastSide();
  const c = p.aabn(8, TAB);
  await p.luk(TAB);
  await c;
  assert.equal(await p.laast(8), true, 'closed');
  await p.vis(8, 'barn-1', HEMMELIG_URL);
  assert.equal(await p.laast(8), true, 'closed, first document');
});

test('the opener shows its new document already when Chrome is asked: the new tab is locked', async () => {
  const lager = new Map([[LAGER_NOEGLE, { laas: { [TAB]: ['doc-1'] }, kode: {} }]]);
  const o = harness({ lager, laas: true });   // a worker that slept: the events wait in line, the tab is further on
  o.faner.get(TAB).doc = 'doc-2';
  const a = o.aabn(8, TAB);
  const b = o.vis(TAB, 'doc-2', 'https://login.example/home');
  const c = o.vis(8, 'barn-1', HEMMELIG_URL);
  o.slip();
  await Promise.all([a, b, c]);
  await klar(o);
  assert.equal(await o.laast(8), true);
  assert.equal(await o.laast(TAB), false);
});

test("the window link decides, not the tab strip's guess", async () => {
  const o = await laastSide();
  o.faner.set(6, { id: 6, url: 'https://clean.example/', doc: 'ren-1' });
  await o.aabn(8, 6, TAB);
  await o.vis(8, 'barn-1', 'https://clean.example/a');
  assert.equal(await o.laast(8), false, 'opened by a clean page beside the locked tab');
  await o.aabn(9, TAB, 6);
  await o.vis(9, 'barn-2', HEMMELIG_URL);
  assert.equal(await o.laast(9), true, 'opened by the locked page, whatever the guess says');
});

test('a tab opened by the new tab is locked too, until the new tab has moved on', async () => {
  const o = await laastSide();
  await o.aabn(8, TAB);
  await o.vis(8, 'barn-1', HEMMELIG_URL);
  await o.aabn(9, 8);
  await o.vis(9, 'barnebarn-1', HEMMELIG_URL);
  assert.equal(await o.laast(9), true);
  await o.vis(8, 'barn-2', 'https://other.example/next');
  await o.aabn(10, 8);
  await o.vis(10, 'barnebarn-2', 'https://other.example/x');
  assert.equal(await o.laast(10), false);
  assert.equal(await o.laast(9), true, 'its own first document still counts');
});

test("a person's new tab, the agent's own tab and unrelated tabs stay readable", async () => {
  const o = await laastSide();
  o.faner.set(8, { id: 8, url: 'chrome://newtab/', doc: 'ny', openerTabId: TAB });
  await o.h.u.fyr('tabs.onCreated', o.faner.get(8));
  await o.aabn(9, null, null);   // chrome.tabs.create: Chrome 159 names no opener
  await o.vis(9, 'agent-1', 'https://clean.example/path');
  assert.deepEqual([await o.laast(8), await o.laast(9)], [false, false]);
});

test('the lock of a new tab survives a restart of the worker, before and after its first document', async () => {
  const o = await laastSide();
  await o.aabn(8, TAB);
  await o.gem();
  const p = harness({ lager: o.lager, faner: o.faner });
  await p.vis(8, 'barn-1', HEMMELIG_URL);   // the event that starts the worker
  assert.equal(await p.laast(8), true);
  await p.h.u.hent('hemmeligGemKoe');   // stored by itself: a tab that moves on while the worker sleeps must not be locked for one document more
  assert.deepEqual(o.lager.get(LAGER_NOEGLE).laas[8], ['barn-1']);
  const q = await klar(harness({ lager: o.lager, faner: o.faner }));
  assert.equal(await q.laast(8), true);
  await q.vis(8, 'barn-2', 'https://other.example/next');
  assert.equal(await q.laast(8), false);
});

test('the first document came while the extension was reloaded: what the tab shows is the document', async () => {
  const o = await laastSide();
  await o.aabn(8, TAB);
  await o.gem();
  Object.assign(o.faner.get(8), { doc: 'barn-1', url: HEMMELIG_URL });
  const p = await klar(harness({ lager: o.lager, faner: o.faner }));
  assert.equal(await p.laast(8), true);
  await p.vis(8, 'barn-2', 'https://other.example/next');
  assert.equal(await p.laast(8), false);
});

test('the store holds ids only: no address, no site, no title, no value', async () => {
  const o = await laastSide();
  await o.aabn(8, TAB);
  await o.vis(8, 'barn-1', HEMMELIG_URL);
  await o.gem();
  const t = o.lager.get(LAGER_NOEGLE);
  assert.deepEqual(Object.keys(t).sort(), ['kode', 'laas', 'led']);
  assert.deepEqual(t.laas, { [TAB]: ['doc-1'], 8: ['barn-1'] });
  for (const x of ['http', 'example', 'synthetic', 'Zq9!hunter2']) assert.ok(!JSON.stringify(t).includes(x), x);
});

test('KNOWN LIMIT: a tab the page opened BEFORE the card is not locked', async () => {
  const o = await klar(harness());
  await o.aabn(8, TAB);
  await o.vis(8, 'barn-1', 'https://other.example/');
  await laastSide(o);
  assert.equal(await o.laast(8), false);
});

// DOM2: an initially blank child can load an iframe before its first real top document.
test('DOM2 an iframe must not consume the new tab lock', async () => {
  const o = await laastSide();
  await o.aabn(8, TAB);
  await o.vis(8, 'blank-top', 'about:blank');
  await o.h.u.fyr('webNavigation.onCommitted', {
    tabId: 8, frameId: 4, documentId: 'iframe-doc', url: 'https://other.example/frame'
  });
  await o.vis(8, 'barn-1', HEMMELIG_URL);
  assert.equal(await o.laast(8), true, 'an iframe must not unlock the first real top document');
  const shown = await o.kald('hemmeligSkjulSide', P, { tabs: [{ ...o.faner.get(8), title: 'synthetic-marker' }] });
  assert.ok(!JSON.stringify(shown).includes('synthetic-marker'));
});
