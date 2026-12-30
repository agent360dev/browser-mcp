import './del-10-1-mirrors.mjs';
/**
 * 1.38: tabs the session took over, in the tab guard and when a partition is closed. They do not use up the guard's measuring places, and
 * the close answer names the ones it left open. Real background.js and the server's own lukPartition, stand-in browser.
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
  const b = { mindst, afviser, lokal: {}, session: {}, faner: new Map(), grupper: new Set(), naeste: 1, heap: {} };
  const fane = (id) => { const t = b.faner.get(id); if (!t) throw new Error(`No tab with id: ${id}.`); return t; };
  b.ny = (id, url) => { b.faner.set(id, { id, url, title: url, windowId: 1, active: false, status: 'complete', groupId: -1 }); return id; };
  b.ny(BRUGERENS, 'https://bank.example/');
  b.opryd = () => { for (const g of [...b.grupper]) { const i = [...b.faner.values()].filter((t) => t.groupId === g); if (i.length < Math.max(1, b.mindst)) { b.grupper.delete(g); for (const t of i) t.groupId = -1; } } };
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

import vm from 'node:vm';

test('releasing an older generation leaves adopted tabs open', async () => {
  const b = browser({ mindst: 1 });
  const egen = await b.aabn();
  await OVERTAG.get_new_tab(b, egen);
  const session = b.u.hent('sessions').get(A);
  session.gen = 'new';
  session.faneGen.set(egen, 'old');
  session.faneGen.set(600, 'old');
  await b.u.hent('releaseSession')(A, 'old');
  assert.ok(b.faner.has(600), 'adopted tab closed by old-generation release');
  assert.ok(!b.faner.has(egen), 'own tab must close');
});

test('two first tabs opened at once stay guarded after one is closed', async () => {
  const b = browser();
  const svar = await Promise.all(['https://first.example/', 'https://second.example/'].map((url) => b.kald('navigate', { url, new_tab: true })));
  const [en, to] = svar.map(r => r.tab_id);
  await b.kald('close_tab', { tab_id: to });
  b.heap[en] = 3 * GB;
  await b.vagt();
  assert.ok(!b.faner.has(en), 'first concurrent runaway tab left open');
});

test('adopted tabs do not crowd the own runaway out of the guard measurements', async () => {
  const b = browser({ mindst: 1 });
  const egen = await b.aabn();
  for (let id = 600; id < 631; id++) {
    b.ny(id, ''); b.faner.get(id).openerTabId = egen;
    await b.u.fyr('tabs.onCreated', { ...b.faner.get(id) });
    b.faner.get(id).url = 'https://popup.example/';
    assert.equal((await b.kald('get_new_tab', { tab_id: id, wait_ms: 0 })).id, id);
  }
  const id = await b.aabn();
  b.heap[id] = 3 * GB;
  const measured = await b.spurgt();
  await b.vagt();
  assert.ok(!b.faner.has(id), `own runaway ${id} after 31 adopted tabs still stands; measured: ${JSON.stringify(measured)}`);
});

// The server's own lukPartition (cut out of index.js) against this extension. afvis(method, params) may answer in the extension's place.
function server(b, afvis = () => null, version = undefined) {
  const source = readFileSync(new URL('../mcp-server/index.js', import.meta.url), 'utf8');
  const start = source.indexOf('async function lukPartition(id) {');
  const end = source.indexOf('\n// ── MCP Server', start);
  const bane = { vaekkere: [], activePort: A };
  const c = vm.createContext({
    partitioner: new Map([['p1', { id: 'p1', bane, brugt: true }]]), pending: new Map(), baner: new Set([bane]),
    activeConnection: () => (version ? { version } : true),
    sendTilBane: async (_bane, method, params) => afvis(method, params) ?? b.kald(method, params),
    frigivPort: () => { bane.activePort = null; }, clearTimeout, setTimeout,
  });
  const cmp = source.indexOf('function cmpVersion(');
  vm.runInContext(source.slice(cmp, source.indexOf('\n}\n', cmp) + 2) + source.slice(start, end), c);
  return async () => rene(await vm.runInContext("lukPartition('p1')", c));
}

test('closing a partition reports that an adopted tab was left open', async () => {
  const b = browser({ mindst: 1 });
  await OVERTAG.get_new_tab(b, await b.aabn());
  const result = await server(b)();
  assert.ok(result.tabs_closed !== true || !b.faner.has(600) || result.tabs_left_open?.includes(600), JSON.stringify(result));
});

test('closing a partition with an extension older than 1.38 says that a tab taken over was closed as well', async () => {
  const luk = async (version) => {
    const b = browser({ mindst: 1 });
    await OVERTAG.get_new_tab(b, await b.aabn());
    // 1.35.1 knows neither release nor adopted.
    const gammel = (method, params) => (method === 'close_tab' ? b.kald(method, { tab_id: params.tab_id })
      : b.kald(method, params).then((r) => ({ tabs: r.tabs.map(({ adopted, ...t }) => t) })));
    return [b, await server(b, version === '1.38.0' ? undefined : gammel, version)()];
  };
  const [b, svar] = await luk('1.35.1');
  assert.ok(!b.faner.has(600), 'the premise: the old extension closes it');
  assert.match(svar.note, /extension 1\.35\.1 .*also one the agent took over/, JSON.stringify(svar));
  const [, ny] = await luk('1.38.0');
  assert.doesNotMatch(ny.note, /older|1\.35/);
  assert.deepEqual(ny.tabs_left_open, [600]);
});

test('a tab left open is still reported when the close has to be run again', async () => {
  const b = browser({ mindst: 1 });
  await OVERTAG.get_new_tab(b, await b.aabn());
  const fast = await b.aabn();
  let afvis = true;
  const luk = server(b, (method, params) => (afvis && method === 'close_tab' && params.tab_id === fast ? { ok: false, error: 'tab-busy' } : null));
  const first = await luk();
  assert.equal(first.error, 'partition-not-closed', JSON.stringify(first));
  assert.deepEqual(first.tabs_left_open, [600], JSON.stringify(first));
  afvis = false;
  const again = await luk();
  assert.equal(again.port_released, true, JSON.stringify(again));
  assert.equal(again.tabs_closed, false, JSON.stringify(again));
  assert.deepEqual(again.tabs_left_open, [600], JSON.stringify(again));
  assert.ok(b.faner.has(600) && !b.faner.has(fast));
});

test('a lost release reply does not turn a tab left open into a closed one', async () => {
  const b = browser({ mindst: 1 });
  await OVERTAG.get_new_tab(b, await b.aabn());
  let lose = true;
  // The extension releases the tab, but its answer never reaches the server.
  const luk = server(b, (method, params) => (lose && method === 'close_tab' && params.tab_id === 600
    ? (lose = false, b.kald(method, params).then(() => { throw new Error('reply timed out'); })) : null));
  const first = await luk();
  assert.equal(first.error, 'partition-not-closed', JSON.stringify(first));
  const again = await luk();
  assert.equal(again.port_released, true, JSON.stringify(again));
  assert.equal(again.tabs_closed, false, JSON.stringify(again));
  assert.deepEqual(again.tabs_left_open, [600], JSON.stringify(again));
  assert.ok(b.faner.has(600), 'the tab taken over must still be open');
});
