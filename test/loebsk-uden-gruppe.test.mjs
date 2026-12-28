import './del-10-1-mirrors.mjs';
/**
 * 1.38 (OPERA-1, OPERA-2): the tab guard where the browser makes no tab group. Opera answers chrome.tabs.group with an id for one tab, but
 * no group exists (measured 26/12, see test/fane-og-gruppe.test.mjs). A runaway tab the session opened itself is closed there as well;
 * the person's own tab never is. The texts the agent reads do not promise a group. Real background.js, stand-in browser.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';
import { makeTabGuard } from '../mcp-server/fane-loft.js';
import { TOOLS } from '../mcp-server/tools.js';

const A = 9876, BRUGERENS = 500, GB = 1024 ** 3;
const rene = (x) => JSON.parse(JSON.stringify(x));

/** mindst: how many tabs a group needs (Opera 2, Chrome 1, Infinity: never). afviser: tabs.group throws. */
function browser({ mindst = 2, afviser = false } = {}) {
  const b = { mindst, afviser, lokal: {}, session: {}, faner: new Map(), grupper: new Set(), naeste: 1, heap: {}, tavs: null };   // tavs: a tab the browser never says anything about
  const fane = (id) => { const t = b.faner.get(id); if (!t) throw new Error(`No tab with id: ${id}.`); return t; };
  b.ny = (id, url) => { b.faner.set(id, { id, url, title: url, windowId: 1, active: false, status: 'complete', groupId: -1 }); return id; };
  b.ny(BRUGERENS, 'https://bank.example/');
  b.opryd = () => { for (const g of [...b.grupper]) { const i = [...b.faner.values()].filter((t) => t.groupId === g); if (i.length < Math.max(1, b.mindst)) { b.grupper.delete(g); for (const t of i) t.groupId = -1; } } b.meld(); };
  // Chrome tells the extension about every tab whose group changed (tabs.onUpdated).
  const kendt = new Map();
  b.meld = () => { for (const t of b.faner.values()) { if (t.id === b.tavs) continue; const foer = kendt.get(t.id) ?? -1; kendt.set(t.id, t.groupId); if (foer !== t.groupId) b.u.fyr('tabs.onUpdated', t.id, { groupId: t.groupId }, { ...t }); } };
  const laes = (lager) => (arg) => Object.fromEntries(Object.entries(arg || {}).map(([k, v]) => [k, k in lager ? rene(lager[k]) : v]));
  b.genstart = () => {   // a new service worker: only what is stored is left
    b.u = indlaesUdvidelse({ svar: {
      'storage.local.get': laes(b.lokal), 'storage.local.set': (o) => { Object.assign(b.lokal, rene(o)); },
      'storage.session.get': laes(b.session), 'storage.session.set': (o) => { Object.assign(b.session, rene(o)); },
      'tabs.get': (id) => ({ ...fane(id) }),
      'tabs.query': () => [...b.faner.values()].map((t) => ({ ...t })),
      'tabs.create': ({ url }) => ({ ...fane(b.ny(b.naeste++, url)) }),
      'tabs.remove': (id) => { fane(id); b.faner.delete(id); b.opryd(); },
      'tabs.group': ({ tabIds, groupId }) => {
        if (b.afviser) throw new Error('Grouping is not supported.');
        if (groupId !== undefined && !b.grupper.has(groupId)) throw new Error(`No group with id: ${groupId}.`);
        const g = groupId ?? 7000 + b.naeste++;
        b.grupper.add(g); for (const id of tabIds) fane(id).groupId = g;
        b.opryd();
        return g;
      },
      'tabGroups.update': (g) => { if (!b.grupper.has(g)) throw new Error(`No group with id: ${g}.`); return { id: g }; },
      'windows.getAll': () => [{ id: 1, type: 'normal', tabs: [...b.faner.values()] }],
      'debugger.attach': undefined, 'debugger.detach': undefined,
      'debugger.getTargets': () => [...b.faner.keys()].map((tabId) => ({ tabId, attached: true })),
      'debugger.sendCommand': (m, metode) => (metode === 'Performance.getMetrics'
        ? { metrics: [{ name: 'ProcessTime', value: 1 }, { name: 'JSHeapUsedSize', value: b.heap[m.tabId] || 1000 }] } : {}),
    } });
  };
  b.kald = async (metode, params = {}) => rene(await b.u.hent('dispatch')(A, metode, params));
  b.aabn = async (valg) => {
    b.u.hent('getSession')(A, A);
    const id = b.ny(b.naeste++, 'https://a.example/');
    await b.u.hent('addTabToSession')(A, id, valg);
    b.u.hent('sessions').get(A).activeTabId = id;
    return id;
  };
  // The server's own guard, on the JavaScript heap (no footprint), against this extension.
  b.vagt = async () => {
    const bane = {};
    const g = makeTabGuard({ lanes: () => [bane], ready: () => true, send: (_l, m, p) => b.kald(m, p), system: { hasFootprint: false }, setTimer: () => ({}), clearTimer() {} });
    g.noteCall(bane);
    await g.check(bane);
    return g.withNote(bane, { content: [] }).content.map((c) => c.text).join('\n');
  };
  b.spurgt = async () => (await b.kald('tab_metrics')).tabs.map((t) => t.tab_id);
  b.genstart();
  return b;
}

for (const [navn, valg] of [['Opera: an id, but no group', { mindst: 2 }], ['grouping is refused', { afviser: true }]]) {
  test(`without tab groups (${navn}): the agent's runaway tab is closed, and the answer says so`, async () => {
    const b = browser(valg);
    const id = await b.aabn();
    b.heap[id] = 3 * GB;
    const note = await b.vagt();
    assert.ok(!b.faner.has(id), 'the runaway tab still stands');
    assert.match(note, new RegExp(`closed tab ${id} `));
  });
}

// Rows named «kept:» hold on to something that already worked; they were not red before the fix. All other rows were.
test('without tab groups: the agent\'s own tab is looked at, and only it', async () => {
  const b = browser();
  const id = await b.aabn();
  assert.deepEqual(await b.spurgt(), [id]);
});

test('kept: without tab groups the person\'s own runaway tab stays', async () => {
  const b = browser();
  await b.aabn();
  b.heap[BRUGERENS] = 9 * GB;
  assert.equal(await b.vagt(), '');
  assert.ok(b.faner.has(BRUGERENS));
  await assert.rejects(b.kald('close_tab', { tab_id: BRUGERENS, require_group: true }), /does not belong to this session/);
});

test('kept: without tab groups a tab the session took over but did not open is left alone', async () => {
  const b = browser();
  const egen = await b.aabn();
  await b.aabn({ egen: false });
  b.faner.delete(egen); b.opryd();
  assert.deepEqual(await b.spurgt(), []);
});

test('Opera dissolves the group of two when one closes: the one left is still looked at, also by a new service worker', async () => {
  const b = browser();
  const en = await b.aabn(), to = await b.aabn();
  assert.deepEqual(await b.spurgt(), [en, to], 'both in the group');
  await b.kald('close_tab', { tab_id: en });
  assert.equal(b.faner.get(to).groupId, -1, 'the premise');
  assert.deepEqual(await b.spurgt(), [to]);
  b.genstart();
  await b.u.hent('restoreSessions')();
  assert.deepEqual(await b.spurgt(), [to]);
});

test('without tab groups: after a browser restart a stored id can be the person\'s tab, and it is not touched', async () => {
  const b = browser();
  const id = await b.aabn();
  assert.deepEqual(await b.spurgt(), [id], 'the premise');
  b.session = {}; b.genstart();   // storage.session ends with the browser
  await b.u.hent('restoreSessions')();
  assert.deepEqual(await b.spurgt(), []);
  assert.equal((await b.kald('close_tab', { tab_id: id, require_group: true })).error, 'tab-not-in-group');
});

test('without tab groups: a tab the person moved to another window, or put in a group of their own, is theirs', async () => {
  const b = browser();
  const id = await b.aabn();
  assert.deepEqual(await b.spurgt(), [id], 'the premise');
  b.faner.get(id).windowId = 2;
  assert.deepEqual(await b.spurgt(), []);
  Object.assign(b.faner.get(id), { windowId: 1, groupId: 42 });
  assert.equal((await b.kald('close_tab', { tab_id: id, require_group: true })).error, 'tab-not-in-group');
});

test('kept: with tab groups (Chrome) nothing changes: a tab dragged out of the group is not looked at', async () => {
  const b = browser({ mindst: 1 });
  const en = await b.aabn(), to = await b.aabn();
  b.faner.get(to).groupId = -1;
  assert.deepEqual(await b.spurgt(), [en]);
  b.faner.get(en).groupId = -1; b.opryd();
  assert.deepEqual(await b.spurgt(), []);
});

// The two real ways a session takes over a tab it did not open.
const OVERTAG = {
  get_new_tab: async (b, egen) => {
    b.ny(600, ''); b.faner.get(600).openerTabId = egen;
    await b.u.fyr('tabs.onCreated', { ...b.faner.get(600) });
    b.faner.get(600).url = 'https://popup.example/';
    assert.equal((await b.kald('get_new_tab', { tab_id: 600, wait_ms: 0 })).id, 600);
  },
  'sign-in popup': async (b, egen) => {
    b.ny(600, 'https://accounts.google.com/o/oauth2/auth'); b.faner.get(600).openerTabId = egen;
    await b.u.fyr('tabs.onCreated', { ...b.faner.get(600), pendingUrl: b.faner.get(600).url });
    for (let i = 0; i < 50 && b.u.hent('sessions').get(A).activeTabId !== 600; i++) await new Promise((ok) => setTimeout(ok, 10));
  },
};
for (const [vej, overtag] of Object.entries(OVERTAG)) {
  for (const [navn, valg] of [['with tab groups', { mindst: 1 }], ['without tab groups', { afviser: true }]]) {
    test(`${valg.afviser ? 'kept: ' : ''}${navn}: the guard leaves a tab taken over by ${vej}, also after a restart of the service worker`, async () => {
      const b = browser(valg);
      const egen = await b.aabn();
      await overtag(b, egen);
      assert.ok(b.u.hent('sessions').get(A).tabIds.has(600), 'the premise: taken over');
      b.heap[600] = 3 * GB;
      assert.equal(await b.vagt(), '');
      b.genstart(); await b.u.hent('restoreSessions')();
      assert.equal(await b.vagt(), '');
      assert.equal((await b.kald('close_tab', { tab_id: 600, require_group: true })).error, 'tab-not-in-group');
      assert.ok(b.faner.has(600));
    });
  }
  test(`the tab limit and the release leave a tab taken over by ${vej}, and close the session's own`, async () => {
    const b = browser({ mindst: 1 });
    const egen = await b.aabn();
    await overtag(b, egen);
    for (let i = 0; i < 21; i++) await b.aabn();
    assert.ok(b.faner.has(600), 'the tab limit closed it');
    assert.ok(!b.faner.has(egen), 'the oldest of its own goes');
    await b.u.hent('releaseSession')(A);
    assert.deepEqual([...b.faner.keys()].sort(), [BRUGERENS, 600]);
  });
}

test('closing a partition lets go of a tab taken over and leaves it open; the agent\'s own close_tab still closes one', async () => {
  const b = browser({ mindst: 1 });
  const egen = await b.aabn();
  await OVERTAG.get_new_tab(b, egen);
  assert.equal((await b.kald('close_tab', { tab_id: 600, release: true })).ok, true);
  assert.ok(b.faner.has(600), 'the person\'s tab was closed');
  assert.ok(!b.u.hent('sessions').get(A).tabIds.has(600), 'and the session has let go of it');
  assert.equal((await b.kald('close_tab', { tab_id: egen, release: true })).ok, true);
  assert.ok(!b.faner.has(egen), 'its own is closed');
  const c = browser({ mindst: 1 });
  await OVERTAG.get_new_tab(c, await c.aabn());
  assert.equal((await c.kald('close_tab', { tab_id: 600 })).ok, true);
  assert.ok(!c.faner.has(600), 'asked for by its id');
});

test('Opera: two first navigate calls at once are both noted, and the one left when the group dissolves is closed', async () => {
  const b = browser();
  const svar = await Promise.all(['https://first.example/', 'https://second.example/'].map((url) => b.kald('navigate', { url, new_tab: true })));
  const [en, to] = svar.map((r) => r.tab_id);
  assert.notEqual(en, to);
  assert.ok(b.faner.get(en).groupId >= 0 && b.faner.get(en).groupId === b.faner.get(to).groupId, 'the premise: one real group');
  await b.kald('close_tab', { tab_id: en });
  assert.equal(b.faner.get(to).groupId, -1, 'the premise: dissolved');
  b.heap[to] = 3 * GB;
  await b.vagt();
  assert.ok(!b.faner.has(to), 'the runaway tab still stands');
});

test('kept: with tab groups (Chrome) two tabs opened at once and dragged out are the person\'s', async () => {
  const b = browser({ mindst: 1 });
  const to = await Promise.all([b.aabn(), b.aabn()]);
  assert.equal(b.faner.get(to[0]).groupId, b.faner.get(to[1]).groupId, 'one group');
  for (const id of to) b.faner.get(id).groupId = -1;
  b.opryd();
  assert.deepEqual(await b.spurgt(), []);
});

test('kept: Opera: a tab dragged out while the group of the others lives is the person\'s', async () => {
  const b = browser();
  const [en, to, tre] = [await b.aabn(), await b.aabn(), await b.aabn()];
  b.faner.get(tre).groupId = -1; b.opryd();
  assert.deepEqual(await b.spurgt(), [en, to]);
  assert.equal((await b.kald('close_tab', { tab_id: tre, require_group: true })).error, 'tab-not-in-group');
});

const ro = () => new Promise((ok) => setTimeout(ok, 20));   // the extension has handled what the browser told it

test('Opera: a tab dragged out stays the person\'s when the group of the others dissolves afterwards, also for a new service worker', async () => {
  for (const genstart of [false, true]) {
    const b = browser();
    const [en, to, tre] = [await b.aabn(), await b.aabn(), await b.aabn()];
    b.faner.get(tre).groupId = -1; b.opryd(); await ro();
    if (genstart) { b.genstart(); await b.u.hent('restoreSessions')(); }
    await b.kald('close_tab', { tab_id: en }); await ro();
    assert.equal(b.faner.get(to).groupId, -1, 'the premise: dissolved');
    assert.deepEqual(await b.spurgt(), [to], 'only the one the session still has');
    b.heap[tre] = 9 * GB;
    await b.vagt();
    assert.ok(b.faner.has(tre), 'the tab the person took out was closed');
    assert.equal((await b.kald('close_tab', { tab_id: tre, require_group: true })).error, 'tab-not-in-group');
  }
});

test('Opera: with two tabs left nobody can say which one was dragged out, so neither is closed', async () => {
  for (const ude of [0, 1]) {
    const b = browser();
    const to = [await b.aabn(), await b.aabn()];
    b.faner.get(to[ude]).groupId = -1; b.opryd(); await ro();
    assert.deepEqual(to.map((id) => b.faner.get(id).groupId), [-1, -1], 'the premise: Opera dissolved the group');
    assert.deepEqual(await b.spurgt(), []);
  }
});

test('Opera: a tab the person put in a group of their own stays theirs when they take it out again', async () => {
  const b = browser();
  const [en, to, tre] = [await b.aabn(), await b.aabn(), await b.aabn()];
  b.faner.get(tre).groupId = 42; b.opryd(); await ro();
  await b.kald('close_tab', { tab_id: en }); await ro();
  b.faner.get(tre).groupId = -1; b.opryd(); await ro();
  assert.deepEqual(await b.spurgt(), [to]);
});

test('Opera: a tab dragged out is also remembered when the browser says nothing about it and the guard sees it', async () => {
  const b = browser();
  const [en, to, tre] = [await b.aabn(), await b.aabn(), await b.aabn()];
  b.faner.get(tre).groupId = -1;   // no event
  assert.deepEqual(await b.spurgt(), [en, to]);
  await b.kald('close_tab', { tab_id: en }); await ro();
  assert.ok(!(await b.spurgt()).includes(tre));
});

test('Opera: a tab dragged out, which the browser never says anything about, stays the person\'s when the group of the others dissolves', async () => {
  const b = browser();
  const [en, to, tre] = [await b.aabn(), await b.aabn(), await b.aabn()];
  b.tavs = tre; b.faner.get(tre).groupId = -1;
  assert.deepEqual(await b.spurgt(), [en, to], 'the guard sees that it is gone from the group');
  await b.kald('close_tab', { tab_id: en }); await ro();
  assert.equal(b.faner.get(to).groupId, -1, 'the premise: dissolved');
  assert.deepEqual(await b.spurgt(), [to], 'only the one the session still has');
  b.heap[tre] = 9 * GB;
  await b.vagt();
  assert.ok(b.faner.has(tre), 'the tab the person took out was closed');
});

// 1.35.1 did not store which tabs a session had taken over. After the update nobody knows, so none of them is closed for the agent.
for (const vej of ['restoreSessions', 'hydrerSessionerRaat']) {
  test(`a session stored by an older version (${vej}): its tabs are not closed by the guard, a partition or the release`, async () => {
    const b = browser({ mindst: 1 });
    const egen = await b.aabn();
    await OVERTAG.get_new_tab(b, egen);
    for (const s of Object.values(b.lokal.sessions)) delete s.overtagne;
    b.genstart(); await b.u.hent(vej)();
    b.heap[600] = 9 * GB;
    assert.equal(await b.vagt(), '');
    assert.ok(b.faner.has(600), 'closed by the memory limit');
    const ny = await b.aabn();
    assert.deepEqual(await b.spurgt(), [ny], 'a tab opened after the update is looked at');
    const svar = await b.kald('close_tab', { tab_id: 600, release: true });
    assert.equal(svar.left_open, true, JSON.stringify(svar));
    await b.u.hent('releaseSession')(A);
    assert.deepEqual([...b.faner.keys()].sort((x, y) => x - y), [egen, BRUGERENS, 600]);
  });
}

test('kept: without tab groups a closed tab is forgotten, also in the storage', async () => {
  const b = browser();
  const en = await b.aabn(), noteret = () => b.session.bmcpUdenGruppe.faner.map(([id]) => id);
  assert.deepEqual(noteret(), [en], 'the premise');
  b.faner.delete(en);
  await b.u.fyr('tabs.onRemoved', en, { windowId: 1, isWindowClosing: false });
  const to = await b.aabn();
  assert.deepEqual(noteret(), [to]);
});

test('kept: the tool definitions stay within 56,000 characters', () => {
  const tegn = JSON.stringify(TOOLS.map((t) => { const { title, ...h } = t.annotations; return { ...t, annotations: h }; })).length;
  assert.ok(tegn <= 56000, `${tegn} > 56000`);
});

test('the texts do not promise a tab group', () => {
  assert.match(TOOLS.find((t) => t.name === 'browser_set_group_label').description, /if the browser made one/);
  const index = readFileSync(new URL('../mcp-server/index.js', import.meta.url), 'utf8');
  for (const loefte of ['Each session gets its own color-coded Chrome Tab Group.', "navigate creates tabs in your session's tab group (visible", 'also share its tab group and', 'has its own tab group and']) assert.ok(!index.includes(loefte), loefte);
  assert.match(index, /Some browsers \(Opera\) make no group for a single tab/);
  assert.ok(!readFileSync(new URL('../mcp-server/fane-loft.js', import.meta.url), 'utf8').includes("the tab is not in this session's tab group any more.`"));
});
