import './del-10-1-mirrors.mjs';
/**
 * Closing a partition: a popup the session took over may close itself before it is released. Then it must not be named as left open.
 * Real background.js and the server's own lukPartition, stand-in browser.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';

const A = 9876, BRUGERENS = 500;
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
      'tabs.get': (id) => { if (b.optaget === id) throw new Error('Tabs cannot be edited right now (user may be dragging a tab).'); return { ...fane(id) }; },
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
  b.genstart();
  return b;
}

/** a popup from the agent's own tab, taken over with get_new_tab */
async function overtag(b, egen) {
  b.ny(600, ''); b.faner.get(600).openerTabId = egen;
  await b.u.fyr('tabs.onCreated', { ...b.faner.get(600) });
  b.faner.get(600).url = 'https://popup.example/';
  assert.equal((await b.kald('get_new_tab', { tab_id: 600, wait_ms: 0 })).id, 600);
}

// The server's own lukPartition (cut out of index.js) against this extension. afvis(method, params) may answer in the extension's place.
function server(b, afvis = () => null) {
  const source = readFileSync(new URL('../mcp-server/index.js', import.meta.url), 'utf8');
  const start = source.indexOf('async function lukPartition(id) {');
  const end = source.indexOf('\n// ── MCP Server', start);
  const bane = { vaekkere: [], activePort: A };
  const c = vm.createContext({
    partitioner: new Map([['p1', { id: 'p1', bane, brugt: true }]]), pending: new Map(), baner: new Set([bane]),
    activeConnection: () => true,
    sendTilBane: async (_bane, method, params) => afvis(method, params) ?? b.kald(method, params),
    frigivPort: () => { bane.activePort = null; }, clearTimeout, setTimeout,
  });
  vm.runInContext(source.slice(start, end), c);
  return async () => rene(await vm.runInContext("lukPartition('p1')", c));
}

test('a popup closed before release is not reported as left open', async () => {
  const b = browser({ mindst: 1 });
  await overtag(b, await b.aabn());
  await b.aabn(); // keep an owned tab until after the popup has closed
  let closePopup = true;
  const luk = server(b, (method, params) => {
    if (closePopup && method === 'close_tab' && params.tab_id === 600) {
      closePopup = false;
      return (async () => {
        b.faner.delete(600);
        await b.u.fyr('tabs.onRemoved', 600, { windowId: 1, isWindowClosing: false });
        await new Promise(resolve => setTimeout(resolve, 0));
        return b.kald(method, params);
      })();
    }
    return null;
  });
  const first = await luk();
  assert.equal(first.error, 'partition-not-closed');
  const again = await luk();
  assert.ok(!first.tabs_left_open?.includes(600), JSON.stringify({ first, again }));
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.ok(!b.faner.has(600));
  assert.ok(!again.tabs_left_open?.includes(600), JSON.stringify(again));
  assert.equal(again.tabs_closed, true, JSON.stringify(again));
});

test('a lost release request does not duplicate the tab left open', async () => {
  const b = browser({ mindst: 1 });
  await overtag(b, await b.aabn());
  let lose = true;
  const luk = server(b, (method, params) => {
    if (lose && method === 'close_tab' && params.tab_id === 600) {
      lose = false;
      return Promise.reject(new Error('request timed out before delivery'));
    }
    return null;
  });
  const first = await luk();
  assert.equal(first.error, 'partition-not-closed');
  const again = await luk();
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.deepEqual(again.tabs_left_open, [600], JSON.stringify(again));
  assert.equal(again.tabs_closed, false);
  assert.ok(b.faner.has(600));
});

test('a failed lookup keeps the tab on the list', async () => {
  const b = browser({ mindst: 1 });
  await overtag(b, await b.aabn());
  let asked = false;
  const luk = server(b, (method, params) => {
    if (method === 'list_tabs' && params.check_closed) {
      asked = true;
      return Promise.reject(new Error('request timed out'));
    }
    return null;
  });
  const done = await luk();
  assert.ok(asked);
  assert.equal(done.ok, true, JSON.stringify(done));
  assert.deepEqual(done.tabs_left_open, [600], JSON.stringify(done));
  assert.ok(b.faner.has(600));
});

test('a browser that cannot answer about a tab right now does not make it a closed one', async () => {
  const b = browser({ mindst: 1 });
  await overtag(b, await b.aabn());
  const luk = server(b, (method, params) => {
    if (method === 'list_tabs' && params.check_closed) b.optaget = 600;
    return null;
  });
  const done = await luk();
  assert.equal(b.optaget, 600, 'the premise');
  assert.deepEqual(done.tabs_left_open, [600], JSON.stringify(done));
});

test('only the closed popup leaves the list when another adopted tab stays open', async () => {
  const b = browser({ mindst: 1 });
  const own = await b.aabn();
  await overtag(b, own);
  b.ny(601, ''); b.faner.get(601).openerTabId = own;
  await b.u.fyr('tabs.onCreated', { ...b.faner.get(601) });
  b.faner.get(601).url = 'https://popup.example/';
  assert.equal((await b.kald('get_new_tab', { tab_id: 601, wait_ms: 0 })).id, 601);
  await b.aabn();
  let close = true;
  const luk = server(b, (method, params) => {
    if (close && method === 'close_tab' && params.tab_id === 601) {
      close = false;
      return (async () => {
        b.faner.delete(601);
        await b.u.fyr('tabs.onRemoved', 601, { windowId: 1, isWindowClosing: false });
        await new Promise(resolve => setTimeout(resolve, 0));
        return b.kald(method, params);
      })();
    }
    return null;
  });
  const first = await luk();
  assert.deepEqual(first.tabs_left_open, [600], JSON.stringify(first));
  const again = await luk();
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.deepEqual(again.tabs_left_open, [600], JSON.stringify(again));
  assert.ok(b.faner.has(600) && !b.faner.has(601));
});

for (const [when, restart] of [['', false], [' and the service worker has restarted', true]]) {
  test(`a released tab the browser gave a new id${when} is named as open, by its new id`, async () => {
    const b = browser({ mindst: 1 });
    await overtag(b, await b.aabn());
    const replace = async (from, to) => {
      const old = b.faner.get(from);
      b.faner.delete(from);
      b.faner.set(to, { ...old, id: to });
      await b.u.fyr('tabs.onReplaced', to, from);
    };
    let replaced = false;
    const luk = server(b, (method, params) => {
      if (replaced || method !== 'close_tab' || params.tab_id !== 600) return null;
      return (async () => {
        const answer = await b.kald(method, params);
        assert.equal(answer.left_open, true);
        await replace(600, 602); await replace(602, 603);
        await new Promise(resolve => setTimeout(resolve, 5));
        if (restart) b.genstart();
        replaced = true;
        return answer;
      })();
    });
    const done = await luk();
    assert.ok(replaced && b.faner.has(603));
    assert.equal(done.tabs_closed, false, JSON.stringify(done));
    assert.deepEqual(done.tabs_left_open, [603], JSON.stringify(done));
  });
}
