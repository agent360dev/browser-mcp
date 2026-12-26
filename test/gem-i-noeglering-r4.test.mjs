/**
 * 1.37 (row 9.5), round 4: the third security review (fund/6-9.5-gennemgang-opus-r3.md, probes in fund/6-9.5-bevis-r3/proeve/probe-95-r3.test.mjs). Next to
 * test/gem-i-noeglering.test.mjs, -r2 and -r3. Every test runs the real extension/background.js in the house's VM (test/hjaelp/hemmelig-sele.mjs); none
 * starts `security`, none uses a browser. The values are made-up markers; nothing here is a real key.
 *
 *  R1x-k  the «not clean» mark followed only Chrome's `openerTabId`, which is the tab strip's guess and not the window link between pages. It is forgotten when
 *         a new active tab comes from a link (G1, G3), it is the ACTIVE tab and not the page that opened the tab (G2), and a pop-up window has none (G4). The
 *         extension now also keeps the links Chrome names itself (`webNavigation.onCreatedNavigationTarget`: sourceTabId -> tabId) and the opener at birth,
 *         as tab ids in the store of the marks, until a tab closes - and when it closes, what hung on it is joined directly. They are used next to openerTabId,
 *         for the keychain card and for browser_fill_secret (2.5b).
 *  B1     a linked refusal tells how to get on when another tab opened this one (a sign-in pop-up), word for word.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TAB, SECRET, KALD, lavFelt, lavHarness, LAGER_NOEGLE, ventPaa } from './hjaelp/hemmelig-sele.mjs';
import { vent } from './hjaelp/falsk-udvidelse.mjs';

const AEGTE = 'notakey_51GENUINEgenuineGENUINE00WXYZ';
const AGENTENS = 'notakey_51AGENTSagentsAGENTSA00WXYZ';
const KAL = { selector: '#key', service: 'stripe', account: 'main', exists: 'none' };
const AABNER_VEJ = 'If another tab opened this one (a sign-in pop-up), close both, open the first page again in a new tab (browser_navigate with new_tab: true), run no script there, and open this page from it again.';
// the first half of the linked note (document-not-clean-linked and the tap): the new page goes in a NEW tab, because browser_navigate reuses the current tab by default
const NY_FANE = 'Close the tab (browser_close_tab), open the page in a new tab (browser_navigate with new_tab: true), run no script on it, and call again. ' + AABNER_VEJ;
const NAV = 'webNavigation.onCreatedNavigationTarget';

function tekstEl(tekst, label) {
  const el = lavFelt({ tag: 'CODE', label });
  el.textContent = tekst; el.innerText = tekst;
  return el;
}
/** Tabs as Chrome lists them: { id: { opener, url, active } }. tabs.get and tabs.query answer from it (a test may change it between two calls). */
function fane(id, x) {
  return { id, url: x.url || (id === TAB ? 'https://login.example/keys' : 'https://login.example/other'), windowId: 1, active: !!x.active, status: 'complete', title: 'T',
    ...(x.opener != null ? { openerTabId: x.opener } : {}) };
}
function faner(t) {
  return {
    'tabs.get': (id) => { if (!t[id]) throw new Error('No tab with id ' + id); return fane(id, t[id]); },
    'tabs.query': () => Object.entries(t).map(([id, x]) => fane(Number(id), x)),
  };
}
/** The call and the card, whichever comes first; a card that was made is tapped so that the call ends. */
async function medEllerUdenKort(h, kald, tryk = { op: 'gem' }) {
  const utfald = await Promise.race([kald.then((r) => ({ svar: r })), h.kort().then((k) => ({ kort: k }), () => ({ intet: true }))]);
  if (!utfald.kort) return utfald.svar ? utfald : { svar: await kald };
  await vent(20);
  await h.popup({ ...tryk, id: utfald.kort.id });
  return { kort: utfald.kort, svar: await kald };
}
const beskriv = (u) => (u.kort ? `a card was shown (${u.kort.origin}, ${u.kort.visning}), sealed ${u.svar.__forsegl?.vaerdi ?? '-'}` : `no card: ${u.svar.error}`);
/** The keychain tool on the card's tab, with the page showing the agent's key. The key must never be sealed, and no card is shown. */
async function ingenKortMedNoegle(h, el) {
  el.textContent = AGENTENS; el.innerText = AGENTENS;
  const u = await medEllerUdenKort(h, h.send('secret_to_keychain', KAL));
  assert.notEqual(u.svar.__forsegl?.vaerdi, AGENTENS, 'the agent\'s key was sealed with the page\'s own origin: ' + beskriv(u));
  assert.equal(u.svar.error, 'document-not-clean', beskriv(u));
  assert.equal(u.kort, undefined, 'a card was shown');
  assert.equal(u.svar.__forsegl, undefined);
  assert.ok(!JSON.stringify(u.svar).includes(AGENTENS) && !JSON.stringify(u.svar).includes(AEGTE));
  return u;
}
const nav = (h, kilde, maal) => h.u.fyr(NAV, { sourceTabId: kilde, sourceFrameId: 0, sourceProcessId: 11, tabId: maal, url: 'https://login.example/keys', timeStamp: 1 });
const oprettet = (h, id, extra = {}) => h.u.fyr('tabs.onCreated', { id, windowId: 1, active: false, index: 3, pendingUrl: 'https://login.example/keys', ...extra });
const luk = (h, t, id) => { delete t[id]; return h.u.fyr('tabs.onRemoved', id); };
const mark = (h) => h.u.hent('markerAgentKode');
const renNote = (h, tab, dok = 'doc-x') => h.u.hent('hemmeligAgentKodeBrugt')(tab, dok);
const maerket = (h, tab) => !!renNote(h, tab);
const nyHarness = (t, el) => lavHarness({ felter: { '#pw': lavFelt(), '#key': el || tekstEl(AEGTE, 'Secret key') }, svar: faner(t) });

// ── The listener ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('r4 R1x-k the listener on webNavigation.onCreatedNavigationTarget is registered in the first turn of the worker (MV3), once', () => {
  const h = lavHarness();
  assert.equal((h.u.lyttere.get(NAV) || []).length, 1, 'the extension does not listen for the window link');
});

// ── G · the four ways Opus found, as the house's tests ────────────────────────────────────────────────────────────────────────

test('r4 G1 the opener is forgotten after the birth: tab 7 was opened by 9 before the mark, Chrome clears openerTabId, the agent\'s code in 9 reaches 7 through a handle - refused (the opener at birth is kept)', async () => {
  const el = tekstEl(AEGTE, 'Secret key');
  const t = { [TAB]: { opener: 9 }, 9: { active: true } };
  const h = nyHarness(t, el);
  await oprettet(h, TAB, { openerTabId: 9 });   // the birth: 9 is not marked yet
  t[13] = { opener: 9 };
  await oprettet(h, 13, { openerTabId: 9, pendingUrl: 'https://login.example/docs' });   // a link with target=_blank: a new active tab, Chrome forgets the other links of the window
  delete t[TAB].opener;
  await mark(h)(9);   // browser_execute_script in 9: w = window.open('', 'keys') gives the handle to tab 7
  await ingenKortMedNoegle(h, el);
});

test('r4 G1 the same when Chrome also says it with the window link (the event comes after tabs.onCreated)', async () => {
  const el = tekstEl(AEGTE, 'Secret key');
  const t = { [TAB]: { opener: 9 }, 9: { active: true } };
  const h = nyHarness(t, el);
  await oprettet(h, TAB, { openerTabId: 9 });
  await nav(h, 9, TAB);
  t[13] = { opener: 9 };
  await oprettet(h, 13, { openerTabId: 9, pendingUrl: 'https://login.example/docs' });
  await nav(h, 9, 13);
  delete t[TAB].opener;
  await mark(h)(9);
  await ingenKortMedNoegle(h, el);
});

test('r4 G2 the opener is the ACTIVE tab, not the page that opened the tab: the pop-up from marked tab 9 gets openerTabId 5, and only the window link says 9 - refused', async () => {
  const el = tekstEl(AEGTE, 'Secret key');
  const t = { 9: {}, 5: { active: true } };
  const h = nyHarness(t, el);
  await mark(h)(9);   // a click in 9, then execute_script: setTimeout(() => w = window.open('/keys'), 1500); the agent switches to tab 5
  t[TAB] = { opener: 5 };
  await oprettet(h, TAB, { openerTabId: 5 });
  await nav(h, 9, TAB);
  await ingenKortMedNoegle(h, el);
});

test('r4 G3 forgotten opener + a new page in the same tab: pop-up 12 (marked at birth) writes into tab 7\'s new page through window.opener - refused', async () => {
  const el = tekstEl(AEGTE, 'Secret key');
  const t = { [TAB]: { active: true } };
  const h = nyHarness(t, el);
  await mark(h)(TAB);   // the agent's code in tab 7, doc-1: opens pop-up 12 and plants code in it
  t[12] = { opener: TAB };
  await oprettet(h, 12, { openerTabId: TAB, pendingUrl: 'https://login.example/popup' });
  await nav(h, TAB, 12);
  t[14] = { opener: TAB };   // a link with target=_blank in tab 7: a new active tab, Chrome forgets the other links
  delete t[12].opener;
  h.nytDokument('doc-2');
  assert.ok(renNote(h, 12, 'x'), 'pop-up 12 was not marked at birth: the test proves nothing');
  await ingenKortMedNoegle(h, el);
});

test('r4 G4 a pop-up WINDOW: the code in marked tab 9 calls window.open(\'/keys\', \'k\', \'width=600,height=700\'); the tab lies in its own window with no openerTabId - refused (keychain card)', async () => {
  const el = tekstEl(AEGTE, 'Secret key');
  const t = { 9: { active: true } };
  const h = nyHarness(t, el);
  await mark(h)(9);
  t[TAB] = {};
  await oprettet(h, TAB, { windowId: 2 });   // no openerTabId: a new window has its own tab strip
  await nav(h, 9, TAB);
  await ingenKortMedNoegle(h, el);
});

test('r4 G4 the same in browser_fill_secret (2.5b): nothing is typed into the pop-up window', async () => {
  const t = { 9: { active: true } };
  const h = lavHarness({ svar: faner(t) });
  await mark(h)(9);
  t[TAB] = {};
  await oprettet(h, TAB, { windowId: 2 });
  await nav(h, 9, TAB);
  const u = await medEllerUdenKort(h, h.send('fill_secret', KALD), { op: 'udfyld', vaerdi: SECRET });
  assert.equal(u.kort, undefined, 'a card was shown');
  assert.equal(u.svar.error, 'document-not-clean');
  assert.equal(u.svar.filled, false);
  assert.equal(h.felt._v, undefined, 'the value was typed into the page');
  assert.equal(h.side.exec.length, 0);
});

test('r4 R1x-k the event can come BEFORE tabs.onCreated: the link and the mark are made all the same', async () => {
  const el = tekstEl(AEGTE, 'Secret key');
  const t = { 9: { active: true } };
  const h = nyHarness(t, el);
  await mark(h)(9);
  await nav(h, 9, TAB);   // the tab is not made yet as far as tabs.onCreated is concerned
  t[TAB] = {};
  await oprettet(h, TAB, { windowId: 2 });
  await ingenKortMedNoegle(h, el);
});

test('r4 R1x-k the event can come AFTER the agent\'s code ran in the new tab: the tab that opened it is marked, and the card tab is refused', async () => {
  // Tab 7 (the card's tab) opened pop-up 12; the agent's code ran in 12 before the event reached the worker; the code in 12 reaches tab 7 through window.opener.
  const el = tekstEl(AEGTE, 'Secret key');
  const t = { [TAB]: { active: true }, 12: {} };
  const h = nyHarness(t, el);
  await mark(h)(12);
  assert.equal(maerket(h, TAB), false, 'tab 7 was marked before the link was known: the test proves nothing');
  await nav(h, TAB, 12);
  assert.equal(maerket(h, TAB), true, 'the link did not carry the mark to the tab that opened the marked one');
  await ingenKortMedNoegle(h, el);
});

test('r4 R1x-k the link is used when the script is sent in the new tab, too: the tab that opened it is marked at once', async () => {
  const t = { [TAB]: { active: true }, 12: {} };
  const h = nyHarness(t);
  await nav(h, TAB, 12);
  await mark(h)(12);
  assert.equal(maerket(h, TAB), true);
});

test('r4 R1x-k a chain of links over several tabs: code in the first reaches the last (A opened B, B opened C, C opened the card tab)', async () => {
  const el = tekstEl(AEGTE, 'Secret key');
  const h = nyHarness({ 20: {}, 21: {}, 22: {}, [TAB]: { active: true } }, el);
  await nav(h, 20, 21);
  await nav(h, 21, 22);
  await nav(h, 22, TAB);
  await mark(h)(20);
  for (const id of [21, 22, TAB]) assert.equal(maerket(h, id), true, `tab ${id} of the chain is not marked`);
  await ingenKortMedNoegle(h, el);
});

test('r4 R1x-k Chrome does not have to answer: the kept links mark the tabs when neither tabs.query nor tabs.get does', async () => {
  const h = lavHarness({ svar: { 'tabs.query': () => new Promise(() => {}), 'tabs.get': (id) => (id === TAB ? { id: TAB, url: 'https://login.example/keys', windowId: 1, active: true } : new Promise(() => {})) } });
  await nav(h, 9, TAB);
  const t0 = Date.now();
  await mark(h)(9);
  assert.ok(Date.now() - t0 < 3000, `the script call waited ${Date.now() - t0} ms`);
  assert.equal(maerket(h, TAB), true);
});

// ── A tab closes ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('r4 R1x-k siblings stay joined when their opener closes: 9 opened tab 7 and tab 11, then 9 closes; the agent\'s code in 11 reaches 7 through a handle it got from 9 - refused', async () => {
  const el = tekstEl(AEGTE, 'Secret key');
  const t = { 9: {}, [TAB]: { active: true }, 11: {} };
  const h = nyHarness(t, el);
  await nav(h, 9, TAB);
  await nav(h, 9, 11);
  await luk(h, t, 9);
  assert.equal(maerket(h, TAB), false, 'tab 7 was marked before any script ran: the test proves nothing');
  await mark(h)(11);
  assert.equal(maerket(h, TAB), true, 'the sibling lost its link when the opener closed');
  await ingenKortMedNoegle(h, el);
});

test('r4 R1x-k the opener and the child are joined when the tab between them closes: 9 -> 11 -> tab 7, then 11 closes; code in 9 is refused on tab 7', async () => {
  const el = tekstEl(AEGTE, 'Secret key');
  const t = { 9: {}, 11: {}, [TAB]: { active: true } };
  const h = nyHarness(t, el);
  await nav(h, 9, 11);
  await nav(h, 11, TAB);
  await luk(h, t, 11);
  await mark(h)(9);
  assert.equal(maerket(h, TAB), true, 'the child lost its link to the opener when the tab between them closed');
  await ingenKortMedNoegle(h, el);
});

test('r4 R1x-k the other way too: code in the child reaches the opener after the tab between them closed', async () => {
  const t = { 9: {}, 11: {}, [TAB]: { active: true } };
  const h = nyHarness(t);
  await nav(h, 9, 11);
  await nav(h, 11, TAB);
  await luk(h, t, 11);
  await mark(h)(TAB);
  assert.equal(maerket(h, 9), true);
});

test('r4 R1x-k a closed tab takes its links with it: nothing is kept for a tab that is gone (the store has no link left), and an unrelated tab is not touched', async () => {
  const lager = new Map();
  const t = { 9: {}, [TAB]: { active: true }, 30: {} };
  const h = lavHarness({ lager, svar: faner(t) });
  await nav(h, 9, TAB);
  await ventPaa(() => lager.get(LAGER_NOEGLE)?.led);
  await luk(h, t, 9);   // tab 7 hung on 9 alone: nothing is left to hang on
  await ventPaa(() => lager.has(LAGER_NOEGLE) && lager.get(LAGER_NOEGLE).led === undefined);
  await mark(h)(30);
  assert.equal(maerket(h, TAB), false);
  await h.u.fyr('tabs.onRemoved', 12345);   // a tab with no links: nothing to do, nothing thrown
});

test('r4 R1x-k the mark stays on a tab made by a link when the marked tab that opened it closes before the card', async () => {
  const el = tekstEl(AEGTE, 'Secret key');
  const t = { 9: {}, [TAB]: { active: true } };
  const h = nyHarness(t, el);
  await mark(h)(9);
  await nav(h, 9, TAB);   // the link is made while 9 is marked: tab 7 is marked at once
  await luk(h, t, 9);     // the marked tab closes; its own mark goes with it
  assert.equal(maerket(h, 9), false);
  await ingenKortMedNoegle(h, el);
});

// ── The store ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('r4 R1x-k the links are stored as tab ids and nothing else, and a restarted worker has them', async () => {
  const lager = new Map();
  const t = { [TAB]: { active: true }, 9: {} };
  const h = lavHarness({ lager, svar: faner(t) });
  await nav(h, 9, TAB);
  await ventPaa(() => lager.has(LAGER_NOEGLE) && lager.get(LAGER_NOEGLE).led);
  assert.deepEqual(JSON.parse(JSON.stringify(lager.get(LAGER_NOEGLE))), { laas: {}, kode: {}, led: { 9: [TAB], [TAB]: [9] } }, 'the stored state is more than tab ids');
  // the worker is started again: the agent's code runs in 9, and the card tab is refused
  const efter = lavHarness({ side: h.side, lager, svar: faner(t) });
  await efter.u.hent('hemmeligLaesLager')();
  await mark(efter)(9);
  assert.equal(maerket(efter, TAB), true, 'a restarted worker forgot the link');
});

test('r4 R1x-k a link that was kept while the card tab was open still marks it after the worker restarts in the middle of a call', async () => {
  const lager = new Map();
  const t = { [TAB]: { active: true }, 9: {} };
  const h = lavHarness({ lager, svar: faner(t) });
  await nav(h, 9, TAB);
  await mark(h)(9);
  await ventPaa(() => lager.has(LAGER_NOEGLE) && JSON.stringify(lager.get(LAGER_NOEGLE)).includes('linked'));
  const efter = lavHarness({ side: h.side, lager, svar: faner(t) });
  const u = await medEllerUdenKort(efter, efter.send('secret_to_keychain', KAL));
  assert.equal(u.svar.error, 'document-not-clean');
  assert.equal(efter.side.exec.length, 0);
});

test('r4 R1x-k a tab that closed while the worker slept is joined past when the links are read: its opener and its child still hang together', async () => {
  const lager = new Map();
  lager.set(LAGER_NOEGLE, { laas: {}, kode: {}, led: { 9: [TAB, 11], [TAB]: [9], 11: [9] } });   // 9 opened tab 7 and tab 11; then 9 closed
  const t = { [TAB]: { active: true }, 11: {} };
  const h = lavHarness({ lager, svar: faner(t) });
  await h.u.hent('hemmeligLaesLager')();
  await mark(h)(11);
  assert.equal(maerket(h, TAB), true, 'the links of a tab that is gone were dropped, and the siblings lost each other');
  // the store is cleaned: no link is kept for the tab that is gone, the two that hung on it are joined
  await ventPaa(() => JSON.stringify(lager.get(LAGER_NOEGLE).led) === JSON.stringify({ [TAB]: [11], 11: [TAB] }));
});

test('r4 R1x-k a tab that closes while the store is unknown is joined past after the read', async () => {
  const lager = new Map();
  lager.set(LAGER_NOEGLE, { laas: {}, kode: {}, led: { 9: [TAB, 11], [TAB]: [9], 11: [9] } });
  const haenger = { pa: true };
  const t = { 9: {}, [TAB]: { active: true }, 11: {} };
  const h = lavHarness({ lager, lagerHaenger: haenger, svar: faner(t) });
  await luk(h, t, 9);   // the store does not answer: the worker cannot know what hung on 9
  haenger.pa = false;
  await ventPaa(async () => (await h.u.hent('hemmeligLaesLager')()) === true);   // the read that hung ends first; the next one gets through
  await mark(h)(11);
  assert.equal(maerket(h, TAB), true, 'the sibling lost its link');
  await ventPaa(() => JSON.stringify(lager.get(LAGER_NOEGLE).led) === JSON.stringify({ [TAB]: [11], 11: [TAB] }));   // and the store has no link left for tab 9
});

test('r4 R1x-k when the store cannot be read, a tab made by a link is marked anyway, and nothing is written', async () => {
  const lager = new Map(), haenger = { pa: true };
  const h = lavHarness({ lager, lagerHaenger: haenger });
  await nav(h, 9, 12);
  assert.equal(maerket(h, 12), true, 'with an unreadable store the new tab was taken for clean');
  assert.equal(lager.has(LAGER_NOEGLE), false, 'something was written while the state was unknown');
});

test('r4 R1x-k what the store holds that is not a list of tab ids is ignored, and the valid rest is used', async () => {
  const lager = new Map();
  lager.set(LAGER_NOEGLE, { laas: {}, kode: {}, led: { x: [5], 9: 'no', 8: [null, 'a', 7.5, -1, TAB], '[object Object]': {}, 10: {} } });
  const h = lavHarness({ lager, svar: faner({ [TAB]: { active: true }, 8: {}, 9: {} }) });
  assert.equal(await h.u.hent('hemmeligLaesLager')(), true);
  await mark(h)(8);
  assert.equal(maerket(h, TAB), true, 'the valid link 8 - 7 was lost with the rest');
  const h2 = lavHarness({ lager: new Map([[LAGER_NOEGLE, { led: [1, 2] }]]) });
  assert.equal(await h2.u.hent('hemmeligLaesLager')(), true);
  const h3 = lavHarness({ lager: new Map([[LAGER_NOEGLE, { led: 'x' }]]) });
  assert.equal(await h3.u.hent('hemmeligLaesLager')(), true);
});

// ── Not wider than it has to be ────────────────────────────────────────────────────────────────────────────────────────────────

test('r4 R1x-k a link from an unmarked tab marks nothing, tabs that hang on nothing marked are clean, and the card for such a tab is shown and sealed', async () => {
  const t = { 9: {}, 12: {}, [TAB]: { active: true }, 30: {} };
  const h = nyHarness(t);
  await nav(h, 9, 12);
  await mark(h)(30);   // an unrelated tab
  for (const id of [9, 12, TAB]) assert.equal(maerket(h, id), false, `tab ${id} was marked`);
  const u = await medEllerUdenKort(h, h.send('secret_to_keychain', KAL));
  assert.ok(u.kort, 'no card for a tab that hangs on nothing marked');
  assert.deepEqual(u.svar.__forsegl, { vaerdi: AEGTE });
  // a link to tab 7 from a tab nobody ran code in is no mark either
  const g = nyHarness(t);
  await nav(g, 9, TAB);
  const v = await medEllerUdenKort(g, g.send('secret_to_keychain', KAL));
  assert.deepEqual(v.svar.__forsegl, { vaerdi: AEGTE });
});

test('r4 R1x-k a source that is no tab (-1) and events with no ids join nothing and throw nothing', async () => {
  const lager = new Map();
  const h = lavHarness({ lager, svar: faner({ 12: {}, 13: {}, [TAB]: { active: true } }) });
  await nav(h, -1, 12);
  await nav(h, -1, 13);
  await h.u.fyr(NAV, undefined);
  await h.u.fyr(NAV, null);
  await h.u.fyr(NAV, {});
  await h.u.fyr(NAV, { sourceTabId: '9', tabId: '12' });
  await h.u.fyr(NAV, { sourceTabId: 9, tabId: 9 });
  await h.u.fyr('tabs.onCreated', { id: 14, openerTabId: -1, windowId: 1, pendingUrl: 'https://login.example/keys' });
  await mark(h)(12);
  for (const id of [13, 14, 9]) assert.equal(maerket(h, id), false, `tab ${id} was joined to tab 12`);
  await vent(60);   // a write that was started would be in the store by now
  assert.equal(lager.get(LAGER_NOEGLE)?.led, undefined, 'a link that is no link was stored');
});

test('r4 R1x-k an empty new tab (Cmd+T) is not kept as a link: code in it does not reach the tab that was active, and code in that tab does not reach it', async () => {
  const lister = () => faner({ 9: { active: true }, 13: { url: 'chrome://newtab/' } });   // the list says nothing about an opener: only a kept link could carry the mark
  const h = lavHarness({ svar: lister() });
  await oprettet(h, 13, { openerTabId: 9, pendingUrl: 'chrome://newtab/' });   // Cmd+T: Chrome names the active tab as its opener
  await mark(h)(9);
  assert.equal(maerket(h, 13), false, 'the new-tab page was marked');
  const g = lavHarness({ svar: lister() });
  await oprettet(g, 13, { openerTabId: 9, pendingUrl: 'chrome://newtab/' });
  await mark(g)(13);
  assert.equal(maerket(g, 9), false, 'the new-tab page was kept as a link to the tab that was active');
});

// ── B1 · the way on ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('r4 B1 the refusal for a linked tab tells what to do with a sign-in pop-up, word for word', async () => {
  const t = { [TAB]: { opener: 9 }, 9: {} };
  const h = nyHarness(t);
  await mark(h)(9);
  const u = await medEllerUdenKort(h, h.send('secret_to_keychain', KAL));
  assert.equal(u.svar.error, 'document-not-clean');
  assert.match(u.svar.note, /linked/);
  assert.ok(u.svar.note.includes(AABNER_VEJ), `the note does not carry the text: ${u.svar.note}`);
  assert.ok(u.svar.note.includes(NY_FANE), `the linked note does not send the agent to a NEW tab: ${u.svar.note}`);
  assert.ok(u.svar.note.endsWith('Nothing was shown.'), 'the note changed beyond the added sentence');
  const f = lavHarness({ svar: faner(t) });
  await mark(f)(9);
  const v = await medEllerUdenKort(f, f.send('fill_secret', KALD), { op: 'udfyld', vaerdi: SECRET });
  assert.ok(v.svar.note.includes(AABNER_VEJ), 'browser_fill_secret: the note does not carry the text');
  assert.ok(v.svar.note.includes(NY_FANE), 'browser_fill_secret: the linked note does not send the agent to a NEW tab');
});

test('r4 B1 the refusal at the tap says it too (keychain card and fill), and only when the mark comes from a linked tab', async () => {
  for (const [art, tryk] of [['keychain', { op: 'gem' }], ['fill', { op: 'udfyld', vaerdi: SECRET }]]) {
    const h = lavHarness({ felter: { '#pw': lavFelt(), '#key': tekstEl(AEGTE, 'Secret key') }, svar: faner({ [TAB]: { opener: 9 }, 9: {} }) });
    const kald = art === 'keychain' ? h.send('secret_to_keychain', KAL) : h.send('fill_secret', KALD);
    const k = await h.kort();
    await mark(h)(9);   // the agent's code is sent in the opener while the card is open
    const r = await h.popup({ ...tryk, id: k.id });
    const svar = await kald;
    assert.deepEqual(r, { ok: false, fejl: 'page-changed' }, art);
    assert.equal(svar.error, 'document-not-clean', art);
    assert.ok(svar.note.includes(AABNER_VEJ), `${art}: the note at the tap does not carry the text: ${svar.note}`);
    assert.ok(svar.note.includes(NY_FANE), `${art}: the note at the tap does not send the agent to a NEW tab: ${svar.note}`);
    assert.match(svar.note, art === 'keychain' ? /Nothing was saved/ : /Nothing was filled/);
  }
  // the code ran in the card's own document: the old advice stays, with no pop-up sentence
  const g = lavHarness({ felter: { '#pw': lavFelt(), '#key': tekstEl(AEGTE, 'Secret key') } });
  const kald = g.send('secret_to_keychain', KAL);
  const k = await g.kort();
  await mark(g)(TAB);
  await g.popup({ op: 'gem', id: k.id });
  const svar = await kald;
  assert.equal(svar.error, 'document-not-clean');
  assert.ok(!svar.note.includes('sign-in pop-up'), 'the pop-up advice is in a refusal that has nothing to do with another tab');
  assert.match(svar.note, /Load the page again/);
});

test('r4 B1 the notes of the other marks are as they were: the own document and the unknown document do not carry the pop-up sentence', async () => {
  const h = nyHarness({ [TAB]: { active: true } });
  await mark(h)(TAB);   // hovedDokument answers: the document's own id is marked
  const eget = await medEllerUdenKort(h, h.send('secret_to_keychain', KAL));
  assert.equal(eget.svar.error, 'document-not-clean');
  assert.ok(!String(eget.svar.note).includes('sign-in pop-up'));
  const g = lavHarness({ svar: { ...faner({ [TAB]: { active: true } }), 'webNavigation.getFrame': () => null } });
  await mark(g)(TAB);   // the document cannot be named: the mark is «unknown»
  const ukendt = renNote(g, TAB, 'doc-1');
  assert.match(ukendt[1].note, /could not tell which document/);
  assert.ok(!ukendt[1].note.includes('sign-in pop-up'));
  assert.ok(ukendt[1].note.includes('Close the tab (browser_close_tab), open the page in a new tab (browser_navigate with new_tab: true), run no script on it, and call again. Nothing was shown.'), `the unknown note does not send the agent to a NEW tab: ${ukendt[1].note}`);
});

test('r4 B1 (Opus\' sequence) a sign-in pop-up from a main tab that once ran a script is refused with the way on, and the way on works: the pop-up from a fresh, script-free tab gets its card', async () => {
  const t = { 9: { active: true, url: 'https://app.example/' } };
  const dok9 = { id: '9-a' };
  let h = null;
  const ramme = (q) => {
    if (q.tabId === TAB && h) return { documentId: h.side.doc.documentId, url: h.side.doc.url, frameId: 0, parentFrameId: -1, documentLifecycle: 'active', errorOccurred: false };
    if (q.tabId === 9 || q.tabId === 16) return { documentId: q.tabId === 9 ? dok9.id : '16-a', url: 'https://app.example/', frameId: 0, parentFrameId: -1, documentLifecycle: 'active', errorOccurred: false };
    return null;
  };
  h = lavHarness({ url: 'https://accounts.login.example/signin', svar: { ...faner(t), 'webNavigation.getFrame': ramme } });
  const popup = async (aabner) => {
    t[TAB] = aabner == null ? { url: 'https://accounts.login.example/signin' } : { opener: aabner, url: 'https://accounts.login.example/signin' };
    await oprettet(h, TAB, { ...(aabner == null ? {} : { openerTabId: aabner }), pendingUrl: 'https://accounts.login.example/signin' });
    if (aabner != null) await nav(h, aabner, TAB);
    return medEllerUdenKort(h, h.send('fill_secret', KALD), { op: 'udfyld', vaerdi: SECRET });
  };
  await mark(h)(9);   // one script on the first page of the main tab
  dok9.id = '9-b';    // the main tab loads a new page, no script on it
  const a = await popup(9);
  assert.equal(a.svar.error, 'document-not-clean');
  assert.ok(a.svar.note.includes(AABNER_VEJ), 'the refusal does not say how to get on');
  await luk(h, t, TAB);
  // the way on: close both, open the first page in a new tab (no script), open the pop-up from it
  await luk(h, t, 9);
  t[16] = { active: true, url: 'https://app.example/' };
  const d = await popup(16);
  assert.ok(d.kort && d.svar.filled === true, 'the way on does not lead to a card: ' + JSON.stringify(d.svar));
});

test('r5 CHANGELOG: the linked-tab sentence stands in the keychain paragraph as well as in the browser_fill_secret one', async () => {
  const { readFileSync } = await import('node:fs');
  const changelog = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
  const udgave = changelog.split(/^## 1\.37\.0\b/m)[1]?.split(/^## /m)[0];
  assert.ok(udgave, 'the 1.37 changelog section is missing');
  const SAETNING = 'A tab that opened such a tab, or was opened by it, is refused as well until it is closed.';
  const punkt = (overskrift) => {
    const fra = udgave.indexOf(overskrift);
    assert.ok(fra >= 0, `the bullet is missing: ${overskrift}`);
    const til = udgave.indexOf('\n- **', fra + 1);
    return udgave.slice(fra, til < 0 ? undefined : til).replace(/\s+/g, ' ');
  };
  assert.ok(punkt('- **Only your own page, only an editable text field:**').includes(SAETNING), 'browser_fill_secret: the sentence is missing');
  assert.ok(punkt('- **Only text that is shown:**').includes(SAETNING), 'the keychain paragraph: the sentence is missing');
});
