/**
 * 2.3 (1.37): the answer of browser_set_group_label when the tab is open but in no tab group, and who gets a new tab.
 *
 * MEASURED 26/12 on Linux: Opera makes no group for one tab (chrome.tabs.group answers an id, chrome.tabGroups.update says «No group with id»),
 * makes one when the session has two tabs, and dissolves it when one of them closes. browser_set_group_label then answered «no tab group yet …
 * open a tab first», although a tab was open. Vivaldi does the same, but says yes to the name, and the answer was «applied».
 * The answer now follows from what the tabs say when it is asked, never from the browser's name.
 * The middle holds the border: without a group a session still sees, uses and closes its own tabs only.
 * Last: Ctrl+T in Opera gives chrome://startpageshared/ with the agent's tab as its opener, and browser_get_new_tab handed it to the agent.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';

const OPERA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36 OPR/142.0.0.0';
const CHROME = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
const A = 9876, B = 9877, BRUGERENS = 500;

/** A browser with tabs and groups. mindst: how many tabs a group needs (Opera 2, Chrome 1, Infinity: never). Can be changed along the way. */
function browser({ ua = OPERA, mindst = 2, lager = {} } = {}) {
  const b = { mindst, lager, faner: new Map(), grupper: new Map(), naeste: 1 };
  const nyFane = (url) => { const t = { id: b.naeste++, url, title: url, windowId: 1, active: false, status: 'complete', groupId: -1 }; b.faner.set(t.id, t); return t; };
  const fane = (id) => { const t = b.faner.get(id); if (!t) throw new Error(`No tab with id: ${id}.`); return t; };
  b.faner.set(BRUGERENS, { ...nyFane('https://bank.example/'), id: BRUGERENS, active: true });
  b.faner.delete(1);
  // A group with too few tabs is dissolved, as the browser does it itself.
  b.opryd = () => { for (const g of [...b.grupper.keys()]) { const i = [...b.faner.values()].filter((t) => t.groupId === g); if (i.length < Math.max(1, b.mindst)) { b.grupper.delete(g); for (const t of i) t.groupId = -1; } } };
  b.genstart = () => {
    b.u = indlaesUdvidelse({ svar: {
      'navigator.userAgent': ua,
      'storage.local.get': (arg) => Object.fromEntries(Object.entries(arg || {}).map(([k, v]) => [k, k in b.lager ? structuredClone(b.lager[k]) : v])),
      'storage.local.set': (o) => { Object.assign(b.lager, JSON.parse(JSON.stringify(o))); },
      'tabs.get': (id) => ({ ...fane(id) }),
      'tabs.query': () => [...b.faner.values()].map((t) => ({ ...t })),
      'tabs.remove': (id) => { fane(id); b.faner.delete(id); b.opryd(); },
      'tabs.update': (id, aendring) => ({ ...Object.assign(fane(id), aendring) }),
      'tabs.group': ({ tabIds, groupId }) => {
        if (groupId !== undefined && !b.grupper.has(groupId)) throw new Error(`No group with id: ${groupId}.`);
        const g = groupId ?? 7000 + b.naeste++;
        b.grupper.set(g, b.grupper.get(g) || {}); for (const id of tabIds) fane(id).groupId = g;
        b.opryd();
        return g;
      },
      'tabGroups.update': (g, aendring) => { if (b.laast) throw new Error('Tabs cannot be edited right now (user may be dragging a tab).'); if (!b.grupper.has(g)) { if (b.sigerJa) return { id: g }; throw new Error(`No group with id: ${g}.`); } return Object.assign(b.grupper.get(g), aendring); },
      'tabGroups.query': () => [...b.grupper].map(([id, g]) => ({ id, ...g })),
      'windows.getAll': () => [{ id: 1, type: 'normal', tabs: [...b.faner.values()] }],
      'scripting.executeScript': () => [{ result: 'visible' }],
    } });
    return b;
  };
  b.kald = async (port, metode, params = {}) => JSON.parse(JSON.stringify(await b.u.hent('dispatch')(port, metode, params)));
  // The same function navigate, the popup claim and get_new_tab use when a session gets a tab.
  b.aabn = async (port, url) => {
    b.u.hent('getSession')(port, port);
    const t = nyFane(url);
    await b.u.hent('addTabToSession')(port, t.id);
    b.u.hent('sessions').get(port).activeTabId = t.id;
    return t.id;
  };
  return b.genstart();
}
const GAMMEL = /open a tab first/;
const AERLIG = 'Your tab is open, but it is not in a tab group, so the name is not shown. Do not open another tab to get a group: go on in the tab you have.';
const navn = (b) => b.kald(A, 'set_group_label', { label: 'Invoices' });

test('answer: the tab is open but in no group - the answer says so and does not ask for another tab', async () => {
  const b = browser();
  await b.aabn(A, 'https://a.example/');
  const r = await b.kald(A, 'set_group_label', { label: 'Invoices' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.applied, false, 'a group that does not exist was called applied');
  assert.equal(r.note, AERLIG);
});

test('name: the same thing in a browser with another name gives the same answer', async () => {
  const svar = [];
  for (const ua of [OPERA, CHROME]) {
    const b = browser({ ua });
    await b.aabn(A, 'https://a.example/');
    svar.push(await b.kald(A, 'set_group_label', { label: 'Invoices' }));
  }
  assert.deepEqual(svar[1], svar[0], 'the answer follows the name of the browser, not what happened');
});

test('one again: one tab, two tabs, one tab - the answer follows, also after the service worker has slept', async () => {
  const b = browser();
  await b.aabn(A, 'https://a.example/');
  assert.equal((await navn(b)).note, AERLIG);
  const to = await b.aabn(A, 'https://a2.example/');
  const r = await navn(b);
  assert.equal(r.applied, true, JSON.stringify(r));
  assert.equal('note' in r, false);
  assert.deepEqual([...b.grupper.values()].map((g) => g.title), ['Invoices']);
  assert.equal((await b.kald(A, 'close_tab', { tab_id: to })).ok, true);
  assert.equal(b.grupper.size, 0, 'the model kept a group with one tab');
  assert.equal((await navn(b)).note, AERLIG);
  b.genstart();
  await b.u.hent('restoreSessions')();
  assert.equal((await navn(b)).note, AERLIG);
  assert.equal(b.u.hent('sessions').get(A).groupId, null, 'the id of the dissolved group was kept');
  b.genstart();
  await b.u.hent('restoreSessions')();
  assert.equal((await navn(b)).note, AERLIG);
});

test('says yes: a browser that accepts a name for a group it does not have (measured in Vivaldi) is not believed', async () => {
  const b = browser({ ua: CHROME });
  b.sigerJa = true;
  await b.aabn(A, 'https://a.example/');
  const r = await navn(b);
  assert.equal(r.applied, false, 'a group that does not exist was called applied');
  assert.equal(r.note, AERLIG);
  await b.aabn(A, 'https://a2.example/');
  const to = await navn(b);
  assert.equal(to.applied, true, JSON.stringify(to));
  assert.deepEqual([...b.grupper.values()].map((g) => g.title), ['Invoices']);
});

test('dissolved: the person dissolves the group in Chrome - the answer says so, and a new tab groups the session again', async () => {
  const b = browser({ ua: CHROME, mindst: 1 });
  const id = await b.aabn(A, 'https://a.example/');
  const r = await navn(b);
  assert.equal(r.applied, true, JSON.stringify(r));
  assert.equal('note' in r, false);
  b.grupper.clear(); b.faner.get(id).groupId = -1;
  assert.equal((await navn(b)).note, AERLIG);
  const ny = await b.aabn(A, 'https://a2.example/');
  assert.equal(b.faner.get(ny).groupId, b.faner.get(id).groupId);
  assert.equal(b.grupper.get(b.faner.get(ny).groupId)?.title, 'Invoices');
  assert.equal((await navn(b)).applied, true);
});

test('no tab: the agent is asked to open one, before the first tab and after the last', async () => {
  for (const mindst of [1, 2]) {
    const b = browser({ mindst });
    b.u.hent('getSession')(A, A);
    assert.match((await navn(b)).note, GAMMEL);
    const id = await b.aabn(A, 'https://a.example/');
    assert.equal((await b.kald(A, 'close_tab', { tab_id: id })).ok, true);
    assert.match((await navn(b)).note, GAMMEL);
  }
});

test('group exists: a rename the browser refuses for a moment is not called a missing group', async () => {
  const b = browser({ ua: CHROME, mindst: 1 });
  await b.aabn(A, 'https://a.example/');
  // A tab in a window of its own is in no group (R57); the session's group is there all the same.
  b.u.hent('sessions').get(A).tabIds.add((() => { const t = { id: 900, url: 'https://own.example/', windowId: 2, groupId: -1 }; b.faner.set(900, t); return 900; })());
  b.laast = true;
  const r = await navn(b);
  assert.equal(r.applied, false);
  assert.notEqual(r.note, AERLIG);
  assert.doesNotMatch(r.note, GAMMEL);
  assert.match(r.note, /call again in a moment/);
  b.laast = false;
  assert.equal((await navn(b)).applied, true, 'the group was forgotten although it exists');
});

async function toSessioner() {
  const b = browser();
  const a = await b.aabn(A, 'https://a.example/');
  const bb = await b.aabn(B, 'https://b.example/');
  for (const id of [a, bb, BRUGERENS]) assert.equal(b.faner.get(id).groupId, -1, 'the model grouped a tab');
  return { b, a, bb };
}

test('see: without groups a session lists its own tabs only', async () => {
  const { b, a, bb } = await toSessioner();
  assert.deepEqual((await b.kald(A, 'list_tabs')).tabs.map((t) => t.id), [a]);
  assert.deepEqual((await b.kald(B, 'list_tabs')).tabs.map((t) => t.id), [bb]);
});

test('use: without groups a session cannot switch to the other session\'s tab or the person\'s', async () => {
  const { b, a, bb } = await toSessioner();
  for (const [port, fremmede] of [[A, [bb, BRUGERENS]], [B, [a, BRUGERENS]]]) {
    for (const id of fremmede) await assert.rejects(b.kald(port, 'switch_tab', { tab_id: id }), /does not belong to this session/);
  }
  assert.equal((await b.kald(A, 'switch_tab', { tab_id: a })).id, a, 'its own tab was refused');
  // A session whose own tab is gone does not take over a tab that happens to be open.
  b.faner.delete(a);
  await b.u.fyr('tabs.onRemoved', a, {});
  const valgt = await b.u.hent('getSessionTab')(A).catch(() => null);
  assert.ok(![bb, BRUGERENS].includes(valgt?.id), `the session took over tab ${valgt?.id}`);
});

test('close: without groups a session closes its own tab only, also when the tab guard asks', async () => {
  const { b, a, bb } = await toSessioner();
  for (const [port, fremmede] of [[A, [bb, BRUGERENS]], [B, [a, BRUGERENS]]]) {
    for (const id of fremmede) for (const vagt of [{}, { require_group: true }]) {
      await b.kald(port, 'close_tab', { tab_id: id, ...vagt }).catch(() => {});
      assert.ok(b.faner.has(id), `session ${port} closed tab ${id}`);
    }
  }
  // The guard only closes what the browser shows as the session's own. With no group it cannot see that, so it leaves the tab alone.
  assert.equal((await b.kald(A, 'close_tab', { tab_id: a, require_group: true })).error, 'tab-not-in-group');
  assert.deepEqual((await b.kald(A, 'tab_metrics')).tabs, []);
  assert.equal((await b.kald(A, 'close_tab', { tab_id: a })).ok, true);
  assert.deepEqual([...b.faner.keys()].sort((x, y) => x - y), [bb, BRUGERENS].sort((x, y) => x - y));
  // Session B's connection ends: its tab goes, the person's stays.
  await b.u.hent('releaseSession')(B);
  assert.deepEqual([...b.faner.keys()], [BRUGERENS]);
});

// ── Who gets a new tab ──
/** The agent's tab is active, the agent has just clicked, and a tab appears. Answers what browser_get_new_tab says. */
async function nyFane(tab) {
  const b = browser();
  const agent = await b.aabn(A, 'https://a.example/');
  b.u.hent('noterInput')(A);
  const t = { id: 700, url: '', windowId: 1, active: true, groupId: -1, openerTabId: agent, ...tab };
  if (tab.openerTabId === null) delete t.openerTabId;
  b.faner.set(700, t);
  await b.u.fyr('tabs.onCreated', { ...t });
  if (t.pendingUrl) { t.url = t.pendingUrl; delete t.pendingUrl; }
  return { b, svar: await b.kald(A, 'get_new_tab', { wait_ms: 0 }) };
}

test('own new tab: an empty tab the person opens is never handed to the agent, whatever the browser calls it', async () => {
  // The first four were measured with Ctrl+T (Opera, Vivaldi, Brave and Chrome, Edge); the last three stand for a browser nobody has listed.
  for (const pendingUrl of ['chrome://startpageshared/', 'chrome://vivaldi-webui/startpage?section=Speed-dials', 'chrome://newtab/', 'edge://newtab/', 'chrome://new-tab-page/', 'opera://startpage/', 'somebrowser://start/']) {
    const { b, svar } = await nyFane({ pendingUrl });
    assert.equal(svar.error, 'no-new-tab-yet', `${pendingUrl}: ${JSON.stringify(svar)}`);
    assert.deepEqual(svar.earlier_new_tabs, []);
    assert.equal((await b.kald(A, 'get_new_tab', { tab_id: 700 })).error, 'not-a-new-tab-of-yours');
    assert.ok(!(await b.kald(A, 'list_tabs')).tabs.some((t) => t.id === 700));
  }
});

test('page tabs: what a page opens still comes to the agent', async () => {
  // Measured in all browsers: a tab a page opens has no address yet in onCreated. The addresses are here too, in case a browser says them.
  for (const tab of [{}, { url: 'about:blank' }, { pendingUrl: 'about:blank' }, { pendingUrl: 'https://login.example/' }, { pendingUrl: 'http://a.example/' }, { pendingUrl: 'blob:https://a.example/1' }]) {
    const { svar } = await nyFane(tab);
    assert.equal(svar.id, 700, `${JSON.stringify(tab)}: ${JSON.stringify(svar)}`);
  }
});

test('unknown owner: a tab without a known opener is the person\'s', async () => {
  for (const tab of [{ openerTabId: null }, { openerTabId: null, pendingUrl: 'https://bank.example/' }, { openerTabId: BRUGERENS, pendingUrl: 'https://bank.example/' }]) {
    const { svar } = await nyFane(tab);
    assert.equal(svar.error, 'no-new-tab-yet', JSON.stringify(svar));
  }
});

test('secrets: no address a page can open is taken for the browser\'s own, so every such tab stays joined to its opener', async () => {
  const b = browser();
  const er = vm.runInContext('erNyFaneSide', b.u.ctx);
  for (const url of ['', undefined, 'about:blank', 'about:srcdoc', 'http://a/', 'HTTPS://a/', 'file:///a.html', 'ftp://a/', 'blob:https://a/1', 'filesystem:https://a/t', 'data:text/html,x', 'data://x', 'javascript://x', 'view-source:https://a/', 'mailto:a@b', 'chrome-extension://abc/x.html']) assert.equal(er(url), false, String(url));
  const led = vm.runInContext('hemmeligLed', b.u.ctx);
  const agent = await b.aabn(A, 'https://a.example/');
  let id = 800;
  for (const tab of [{ url: '' }, { pendingUrl: 'about:blank' }, { pendingUrl: 'https://b.example/' }, { pendingUrl: 'blob:https://a.example/1' }, { pendingUrl: 'chrome-extension://abc/x.html' }]) {
    const t = { id: id++, url: '', openerTabId: agent, ...tab };
    b.faner.set(t.id, t);
    await b.u.fyr('tabs.onCreated', { ...t });
    assert.ok(led.get(agent)?.has(t.id), `${JSON.stringify(tab)} was not joined to its opener`);
    assert.ok((await b.u.hent('hemmeligAabnerKreds')(agent)).has(t.id));
    // A kept link counts also when the tab shows one of the browser's own pages later.
    t.url = 'chrome://settings/'; delete t.pendingUrl;
    assert.ok((await b.u.hent('hemmeligAabnerKreds')(agent)).has(t.id), 'the kept link was dropped');
  }
  // The event for the window link does not look at the address at all.
  await b.u.fyr('webNavigation.onCreatedNavigationTarget', { sourceTabId: agent, tabId: 890, url: 'chrome://startpageshared/' });
  assert.ok(led.get(agent).has(890));
});

test('copies: extension/ and mcp-server/extension/ have the same background.js', () => {
  const laes = (sti) => readFileSync(new URL(`../${sti}/background.js`, import.meta.url));
  assert.ok(laes('extension').equals(laes('mcp-server/extension')), 'only one of the two copies was changed');
});

// Independent round-2 review: failed observation must not be reported as applied.
test('DOM2: group query fails after Vivaldi accepted a nonexistent group', async () => {
  const b = browser();
  b.sigerJa = true;
  await b.aabn(A, 'https://a.example/');
  b.u.ctx.chrome.tabGroups.query = async () => { throw new Error('Temporary query failure'); };
  const r = await navn(b);
  console.log('DOM2_GROUP', JSON.stringify({groups: [...b.grupper], answer: r}));
  assert.equal(r.applied, false, 'no group exists and observation failed');
});

test('DOM2: tab query fails with an owned Opera tab still open', async () => {
  const b = browser();
  await b.aabn(A, 'https://a.example/');
  b.u.ctx.chrome.tabs.query = async () => { throw new Error('Temporary query failure'); };
  const r = await navn(b);
  console.log('DOM2_TABS', JSON.stringify({tabs: [...b.faner.keys()], answer: r}));
  assert.doesNotMatch(r.note, /open a tab first/, 'an unsuccessful measurement cannot mean zero tabs');
});

test('DOM2: a failed lookup forgets neither the group nor the name - the next call names the same group', async () => {
  for (const lookup of ['tabGroups', 'tabs']) {
    const b = browser({ ua: CHROME, mindst: 1 });
    await b.aabn(A, 'https://a.example/');
    const session = b.u.hent('sessions').get(A), group = session.groupId;
    assert.ok(b.grupper.has(group), 'the model made no group');
    const { query } = b.u.ctx.chrome[lookup];
    b.laast = true;   // the browser also refuses the name, so the name must come from the next call
    b.u.ctx.chrome[lookup].query = async () => { throw new Error('Temporary query failure'); };
    const first = await navn(b);
    assert.equal(first.applied, false, `${lookup}: ${JSON.stringify(first)}`);
    assert.equal(session.groupId, group, `${lookup}: the failed lookup dropped the group`);
    assert.equal(session.label, 'Invoices', `${lookup}: the failed lookup dropped the name`);
    b.laast = false;
    b.u.ctx.chrome[lookup].query = query;
    const next = await navn(b);
    assert.equal(next.applied, true, `${lookup}: ${JSON.stringify(next)}`);
    assert.deepEqual([...b.grupper].map(([id, g]) => [id, g.title]), [[group, 'Invoices']], `${lookup}: the name is not on the same group`);
  }
});

test('DOM2: an answer that is not a list confirms nothing, and the call does not throw', async () => {
  for (const lookup of ['tabGroups', 'tabs']) {
    const b = browser({ ua: CHROME, mindst: 1 });
    await b.aabn(A, 'https://a.example/');
    b.laast = lookup === 'tabs';   // the tabs are only asked when the name was not applied
    b.u.ctx.chrome[lookup].query = async () => undefined;
    const r = await navn(b).catch((e) => ({ thrown: e.message }));
    assert.equal(r.thrown, undefined, `${lookup}: the call threw: ${r.thrown}`);
    assert.equal(r.applied, false, `${lookup}: ${JSON.stringify(r)}`);
    assert.match(r.note, /^The browser did not confirm /, lookup);
  }
});
