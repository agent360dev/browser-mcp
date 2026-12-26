/**
 * 2.3 round 6 (1.38): a login popup reaches the agent also when the browser does not name its opener at once.
 *
 * MEASURED 26/12 in Edge: tabs.onCreated for window.open with a size has no openerTabId and no address; webNavigation.onCreatedNavigationTarget
 * names the opener 1-2 ms later. The tab goes to a session only on that proof, in either order of the two events, and only once.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';

const A = 9876, B = 9877, FANE_A = 10, FANE_B = 20, BRUGERENS = 30, POPUP = 70;
const LOGIN = 'https://accounts.google.com/o/oauth2/auth';
async function start() {
  const faner = new Map([FANE_A, FANE_B, BRUGERENS].map((id) => [id, { id, url: `https://t${id}.example/`, title: 't', windowId: 1, groupId: -1 }]));
  const u = indlaesUdvidelse({ svar: {
    'tabs.get': (id) => { if (!faner.has(id)) throw new Error(`No tab with id: ${id}.`); return { ...faner.get(id) }; },
    'tabs.query': () => [...faner.values()],
    'tabs.group': () => 7, 'tabGroups.query': () => [{ id: 7 }],
  } });
  for (const [port, fane] of [[A, FANE_A], [B, FANE_B]]) {
    u.hent('getSession')(port, port); await u.hent('addTabToSession')(port, fane); u.hent('sessions').get(port).activeTabId = fane; u.hent('noterInput')(port);
  }
  const b = { u, faner, s: (port) => u.hent('sessions').get(port),
    ny: (port, params = {}) => u.hent('dispatch')(port, 'get_new_tab', { wait_ms: 0, ...params }),
    foedt: (tab = {}) => { const t = { id: POPUP, url: '', windowId: 2, groupId: -1, ...tab }; faner.set(t.id, { ...t, url: LOGIN }); return u.fyr('tabs.onCreated', t); },
    led: (kilde, url = 'https://login.example/') => u.fyr('webNavigation.onCreatedNavigationTarget', { sourceTabId: kilde, tabId: POPUP, url }) };
  return b;
}
const RAEKKER = { 'tab first': async (b, tab, kilde, url) => { await b.foedt(tab); await b.led(kilde, url); }, 'link first': async (b, tab, kilde, url) => { await b.led(kilde, url); await b.foedt(tab); } };
const ingen = async (b, hvorfor) => {
  for (const port of [A, B]) {
    const r = await b.ny(port);
    assert.equal(r.error, 'no-new-tab-yet', `${hvorfor}: ${JSON.stringify(r)}`);
    assert.equal(r.earlier_new_tabs.length, 0, hvorfor);
    assert.equal((await b.ny(port, { tab_id: POPUP })).error, 'not-a-new-tab-of-yours', hvorfor);
    assert.ok(!b.s(port).tabIds.has(POPUP), hvorfor);
  }
};

for (const [navn, haendelser] of Object.entries(RAEKKER)) {
  test(`${navn}: the popup goes to the session whose tab opened it, once, and to no other session`, async () => {
    const b = await start();
    await haendelser(b, {}, FANE_B);
    assert.equal(b.s(B).activeTabId, FANE_B, 'a popup that is not a login domain changed the active tab');
    assert.equal((await b.ny(A)).error, 'no-new-tab-yet');
    assert.equal((await b.ny(B)).id, POPUP);
    await b.led(FANE_B);   // a second link for the same tab does not offer it again
    const igen = await b.ny(B);
    assert.equal(igen.error, 'no-new-tab-yet', 'the tab was registered twice');
    assert.equal(igen.earlier_new_tabs.length, 0, 'the tab was registered twice');
    assert.ok(!b.s(A).tabIds.has(POPUP) && b.s(B).tabIds.has(POPUP));
  });
  test(`login ${navn}: the agent stays on its own tab, gets the popup when it asks, and still has its tab when the popup closes`, async () => {
    const b = await start();
    await haendelser(b, {}, FANE_A, LOGIN);
    assert.equal(b.s(A).activeTabId, FANE_A, 'the agent was moved to the popup');
    assert.ok(!b.s(A).tabIds.has(POPUP) && !b.s(A).tilbageTil, 'the popup was taken before the agent asked');
    assert.equal((await b.ny(A)).id, POPUP);
    assert.equal(b.s(A).activeTabId, FANE_A);
    b.faner.delete(POPUP); await b.u.fyr('tabs.onRemoved', POPUP, {}); await new Promise((r) => setTimeout(r, 20));
    assert.equal(b.s(A).activeTabId, FANE_A);
    assert.ok(!b.s(A).tabIds.has(POPUP));
  });
  test(`proof ${navn}: a tab opened by the person's own tab goes to nobody`, async () => {
    const b = await start(); await haendelser(b, {}, BRUGERENS, LOGIN); await ingen(b, 'the source is the person\'s tab');
  });
  test(`address ${navn}: a tab with an address from birth was opened by the person (shift+click, menu) and goes to nobody`, async () => {
    const b = await start(); await haendelser(b, { pendingUrl: 'https://bank.example/' }, FANE_A); await ingen(b, 'the tab had an address');
  });
  test(`opener ${navn}: with a known opener the opener decides, once, as before`, async () => {
    const b = await start();
    await haendelser(b, { openerTabId: FANE_A }, FANE_A, LOGIN);
    assert.equal(b.s(A).activeTabId, FANE_A, 'the browsers that name the opener changed');
    assert.equal((await b.ny(A)).id, POPUP);
    assert.equal((await b.ny(A)).error, 'no-new-tab-yet', 'the tab was registered twice');
    assert.equal((await b.ny(B)).error, 'no-new-tab-yet');
  });
}

test('alone: a tab without an opener and without a link goes to nobody', async () => {
  const b = await start(); await b.foedt(); await ingen(b, 'no proof');
});

test('late: the link comes after the agent has got the tab from its opener - it is not offered again', async () => {
  const b = await start(); await b.foedt({ openerTabId: FANE_A });
  assert.equal((await b.ny(A)).id, POPUP);
  await b.led(FANE_A);
  const r = await b.ny(A);
  assert.equal(r.error, 'no-new-tab-yet', 'the tab was registered twice');
  assert.equal(r.earlier_new_tabs.length, 0, 'the tab was registered twice');
});

test('secrets: the link still joins the two tabs for the secret fields, whoever opened them', async () => {
  const b = await start(); await b.led(BRUGERENS, 'chrome://settings/');
  assert.ok(vm.runInContext('hemmeligLed', b.u.ctx).get(BRUGERENS)?.has(POPUP));
});

test('copies: the two background.js are the same, and the manifest asks for nothing new', () => {
  const laes = (sti) => readFileSync(new URL(`../${sti}`, import.meta.url));
  assert.ok(laes('extension/background.js').equals(laes('mcp-server/extension/background.js')), 'only one of the two copies was changed');
  assert.ok(JSON.parse(laes('extension/manifest.json')).permissions.includes('webNavigation'));
});
