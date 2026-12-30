import './del-10-1-mirrors.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';
import { stopwatch } from './del-10-1-ur.mjs';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const hang = () => new Promise(() => {});
const clean = x => JSON.parse(JSON.stringify(x));
async function bounded(p, ms = 1000) {
  let timer;
  try { return await Promise.race([p, new Promise(r => { timer = setTimeout(() => r({ timeout: true }), ms); })]); }
  finally { clearTimeout(timer); }
}
function harness({ store = {}, remove = hang, script = hang, page = null } = {}) {
  let u;
  u = indlaesUdvidelse({ svar: {
    'storage.session.get': key => ({ [key]: store[key] }),
    'storage.session.set': obj => Object.assign(store, clean(obj)),
    'tabs.get': id => ({ id, windowId: 9, groupId: 1, active: true, url: 'https://example.test/form' }),
    'tabs.update': id => ({ id, windowId: 9, active: true, url: 'https://example.test/form' }),
    'tabs.query': [],
    'windows.getAll': [{ id: 9, tabs: [{ id: 1 }, { id: 2 }] }],
    'tabs.remove': remove,
    'scripting.executeScript': script,
    'debugger.getTargets': [{ tabId: 1, attached: true }, { tabId: 2, attached: true }],
    'debugger.sendCommand': (target, method, params) => {
      if (page) return page(method);
      if (method === 'Page.handleJavaScriptDialog') queueMicrotask(() => u.fyr('debugger.onEvent', target, 'Page.javascriptDialogClosed', { result: params.accept }));
      if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main', loaderId: 'old' } } };
      return {};
    },
  } });
  const session = { tabIds: new Set([1, 2]), activeTabId: 1, groupId: 1, label: 'test', color: 'blue', gen: 'current', faneGen: new Map([[1, 'old'], [2, 'current']]) };
  u.hent('sessions').set(20020, session);
  u.hent('LUK_FANE').ms = 80;
  u.hent('LUK_FANE').svarMs = 30;
  const call = (method, params = {}) => u.hent('dispatch')(20020, method, params);
  const open = (type = 'confirm', tabId = 1) => u.fyr('debugger.onEvent', { tabId }, 'Page.javascriptDialogOpening', { type, message: 'A choice' });
  const answers = () => u.optager.til('debugger.sendCommand').filter(c => c.args[1] === 'Page.handleJavaScriptDialog');
  return { u, session, store, call, open, answers, closes: () => u.optager.til('tabs.remove') };
}

for (const type of ['confirm', 'prompt']) {
  for (const wait of [false, true]) test(`F2 omitted action leaves open ${type}, wait=${wait}`, async () => {
    const h = harness(); await h.open(type);
    const r = await bounded(h.call('handle_dialog', { wait }));
    assert.equal(r.error, 'action-required', JSON.stringify(r));
    assert.equal(h.answers().length, 0);
    assert.equal(h.u.hent('dialogFaner').get(1).boks.type, type);
  });
  for (const wait of [false, true]) test(`F2 omitted action never answers later ${type}, wait=${wait}`, async () => {
    const h = harness();
    try {
      const result = h.call('handle_dialog', { wait, timeout: 500 });
      for (let i = 0; i < 100 && !h.u.hent('armeredeDialoger').size; i++) await sleep(2);
      assert.equal(h.u.hent('armeredeDialoger').size, 1);
      await h.open(type); await bounded(result);
      assert.equal(h.answers().length, 0);
      assert.equal(h.u.hent('dialogFaner').get(1).boks.type, type);
    } finally { h.u.hent('afvaebnDialog')(1); }
  });
}
for (const action of ['maybe', '', null, 0, true, 'ACCEPT']) {
  for (const open of [false, true]) test(`F8 invalid action ${JSON.stringify(action)}, open=${open}`, async () => {
    const h = harness();
    try {
      if (open) await h.open('alert');
      const r = await bounded(h.call('handle_dialog', { action, timeout: 100 }));
      assert.equal(r.error, 'invalid-action', JSON.stringify(r));
      assert.equal(r.sent, false);
      assert.equal(h.answers().length, 0);
      assert.equal(h.u.hent('armeredeDialoger').size, 0);
    } finally { h.u.hent('afvaebnDialog')(1); }
  });
}
test('F2 controls: explicit choices and leave_page consent still work', async () => {
  for (const action of ['accept', 'dismiss']) {
    const h = harness(); await h.open();
    assert.equal((await h.call('handle_dialog', { action })).action, action);
  }
  const h = harness(); await h.open('beforeunload');
  assert.equal((await h.call('handle_dialog', { action: 'accept' })).error, 'leave-page-required');
  assert.equal(h.answers().length, 0);
  assert.equal((await h.call('handle_dialog', { action: 'accept', leave_page: true })).action, 'accept');
});
for (const gen of [null, 'old']) {
  for (const known of [false, true]) test(`F3 release does not send close twice, gen=${gen}, known=${known}`, async () => {
    const h = harness();
    // Keep the release limited to the tab with the pending close.
    h.session.tabIds.delete(2);
    await h.call('close_tab', { tab_id: 1 });
    if (known) await h.open('beforeunload');
    await bounded(h.u.hent('releaseSession')(20020, gen), 300);
    assert.equal(h.closes().length, 1, 'release sent a second close past the beforeunload guard');
    assert.ok(h.u.hent('sessions').get(20020)?.tabIds.has(1), 'the blocked tab lost its session');
    assert.equal(h.u.optager.antal('debugger.detach'), 0, 'release detached the debugger before preserving the dialog');
  });
}
test('F3 control: release still closes an ordinary tab', async () => {
  const h = harness({ remove: () => undefined, script: () => [{ result: true }] });
  h.session.tabIds.delete(2);
  await h.u.hent('releaseSession')(20020);
  assert.equal(h.closes().length, 1);
  assert.equal(h.u.hent('sessions').has(20020), false);
});
test('F4 concurrent closes of the same tab send exactly one remove', async () => {
  const h = harness();
  const results = await Promise.all([h.call('close_tab', { tab_id: 1 }), h.call('close_tab', { tab_id: 1 })]);
  assert.equal(h.closes().length, 1, JSON.stringify(results));
  assert.ok(results.some(r => r.error === 'dialog-open' && r.sent === false));
});
test('F4 control: a pending close does not block another tab', async () => {
  const h = harness();
  await Promise.all([h.call('close_tab', { tab_id: 1 }), h.call('close_tab', { tab_id: 2 })]);
  assert.deepEqual(h.closes().map(c => c.args[0]).sort(), [1, 2]);
});
test('F5 pending close survives worker restart with an unknown dialog', async () => {
  const store = {};
  const first = harness({ store });
  await first.call('close_tab', { tab_id: 1 });
  // New VM: only Chrome session storage survives, not any JS variable.
  const second = harness({ store });
  const r = await second.call('close_tab', { tab_id: 1 });
  assert.equal(second.closes().length, 0, JSON.stringify({ r, store }));
  assert.equal(r.error, 'dialog-open');
  assert.equal(r.sent, false);
});
test('F5 control: after restart a responsive page can be closed again', async () => {
  const store = {};
  const first = harness({ store }); await first.call('close_tab', { tab_id: 1 });
  const second = harness({ store, remove: () => undefined, script: () => [{ result: true }] });
  assert.equal((await second.call('close_tab', { tab_id: 1 })).ok, true);
  const third = harness({ store, remove: () => undefined });
  assert.equal((await third.call('close_tab', { tab_id: 1 })).ok, true, 'completed close left a stale marker');
});

for (const delay of [170, 400]) for (const stage of ['fieldBlocked', 'fieldKind']) test(`F6 dialog at ${delay}ms interrupts ${stage} promptly`, async () => {
  const h = harness({ script: () => [{ result: true }] });
  // Only page discovery and click are replaced; dispatch, delayed reads and the dialog coordinator are real.
  h.u.ctx.resolveElement = async () => ({ x: 10, y: 10, tag: 'INPUT' });
  h.u.ctx.omridsVis = async () => false;
  h.u.ctx.debuggerClick = async () => { setTimeout(() => h.open('alert'), delay); return { landed: true }; };
  let reads = 0;
  h.u.ctx.debuggerEval = async () => {
    reads++;
    if (reads >= (stage === 'fieldBlocked' ? 2 : 3)) return hang();
    return null;
  };
  let emptied = 0, typed = 0;
  h.u.ctx.rydFokusFelt = async () => { emptied++; return true; };
  h.u.ctx.debuggerType = async () => { typed++; return {}; };
  const start = Date.now();
  const r = await bounded(h.call('fill', { selector: 'text=Name', value: 'new' }), 1500);
  assert.equal(r.error, 'dialog-open', JSON.stringify(r));
  assert.equal(r.sent, false);
  assert.ok(Date.now() - start < 900);
  assert.equal(emptied, 0); assert.equal(typed, 0);
});
for (const event of ['main-new-url', 'main-reload', 'challenge-frame']) test(`F7 auth card ends on ${event}`, async () => {
  const h = harness();
  const challenge = { requestId: 'fake-request', frameId: 'auth-frame', request: { url: 'https://example.test/login' }, authChallenge: { source: 'Server', scheme: 'basic', origin: 'https://example.test', realm: 'Test' } };
  await h.u.fyr('debugger.onEvent', { tabId: 1 }, 'Fetch.authRequired', challenge);
  try {
    assert.equal(vm.runInContext('hemmelighed?.art', h.u.ctx), 'basic-auth');
    // Normal loading and an unrelated frame must keep the card.
    await h.u.fyr('tabs.onUpdated', 1, { status: 'loading' });
    await h.u.fyr('debugger.onEvent', { tabId: 1 }, 'Page.frameNavigated', { frame: { id: 'other', parentId: 'main', url: 'https://example.test/other' } });
    assert.equal(vm.runInContext('hemmelighed?.art', h.u.ctx), 'basic-auth');
    const frame = event === 'challenge-frame' ? { id: 'auth-frame', parentId: 'main' } : { id: 'main' };
    frame.url = event === 'main-reload' ? challenge.request.url : 'https://example.test/left';
    await h.u.fyr('debugger.onEvent', { tabId: 1 }, 'Page.frameNavigated', { frame });
    assert.equal(vm.runInContext('hemmelighed', h.u.ctx), null, 'card survived navigation and would wait for its 2 minute expiry');
    const auth = h.u.optager.til('debugger.sendCommand').filter(c => c.args[1] === 'Fetch.continueWithAuth');
    assert.deepEqual(auth.map(c => c.args[2].authChallengeResponse.response), ['CancelAuth']);
  } finally { vm.runInContext('if (hemmelighed) afsluttHemmelig(hemmelighed, null)', h.u.ctx); }
});

test('F4 concurrent closes cannot duplicate remove even while the page still answers', async () => {
  const h = harness({ script: () => [{ result: true }] });
  const r = await Promise.all([h.call('close_tab', { tab_id: 1 }), h.call('close_tab', { tab_id: 1 })]);
  assert.equal(h.closes().length, 1, JSON.stringify(r));
  assert.ok(r.some(x => x.error === 'tab-closing' && x.sent === false));
});
test('F3 simultaneous close and session release share the same close guard', async () => {
  const h = harness(); h.session.tabIds.delete(2);
  const close = h.call('close_tab', { tab_id: 1 });
  // Wait until the explicit close enters the serialized preparation, not until it finishes.
  for (let i = 0; i < 50 && !h.closes().length; i++) await sleep(1);
  const release = h.u.hent('releaseSession')(20020);
  await bounded(Promise.all([close, release]), 400);
  assert.equal(h.closes().length, 1);
  assert.ok(h.u.hent('sessions').get(20020)?.tabIds.has(1));
});
test('F5 pending marker must be stored before Chrome receives remove', async () => {
  const h = harness();
  let finish;
  h.u.chrome.storage.session.set = () => new Promise(r => { finish = r; });
  const p = h.call('close_tab', { tab_id: 1 });
  for (let i = 0; i < 50 && !finish; i++) await sleep(1);
  try { assert.equal(h.closes().length, 0, 'remove preceded persistent storage'); }
  finally { finish?.(); await bounded(p, 200); }
});
test('F5 storage failure refuses the close instead of losing the restart guard', async () => {
  const h = harness();
  h.u.chrome.storage.session.set = () => Promise.reject(new Error('storage unavailable'));
  await bounded(h.call('close_tab', { tab_id: 1 }).catch(e => ({ error: e.message })), 200);
  assert.equal(h.closes().length, 0, 'remove was sent without a persistent marker');
});

for (const known of [false, true]) test(`F3 eviction preserves pending tab, known=${known}`, async () => {
  const h = harness();
  await h.call('close_tab', { tab_id: 1 });
  if (known) await h.open('beforeunload');
  h.session.activeTabId = 2;
  for (let id = 3; id < 60; id++) h.session.tabIds.add(id);
  const attempted = [];
  h.u.chrome.tabs.remove = async id => { attempted.push(id); if (id === 1) throw new Error('second close'); };
  await bounded(h.u.hent('evictOldestTabs')(h.session, 59), 1000);
  assert.ok(h.session.tabIds.has(1), 'eviction forgot the pending tab');
  assert.ok(!attempted.includes(1), 'eviction sent a second close');
  assert.equal(h.closes().length, 1);
});
for (const stage of ['resolveElement', 'beforeClick']) test(`F6 dialog interrupts text= ${stage}`, async () => {
  const h = harness({ script: () => [{ result: true }] });
  h.u.ctx.resolveElement = async () => stage === 'resolveElement' ? hang() : { x: 10, y: 10, tag: 'INPUT' };
  h.u.ctx.omridsVis = async () => false;
  h.u.ctx.debuggerEval = hang;
  let clicks = 0;
  h.u.ctx.debuggerClick = async () => { clicks++; return {}; };
  const p = h.call('fill', { selector: 'text=Name', value: 'new' });
  await sleep(50); await h.open('confirm');
  const r = await bounded(p, 1000);
  assert.equal(r.error, 'dialog-open', JSON.stringify(r));
  assert.equal(r.sent, false);
  assert.equal(clicks, 0);
});

// A dialog that opened before anything listened: Chrome tells us nothing, the page is silent, and every tool must still answer within 3 s.
const silentPage = method => (/^(Page\.enable|Runtime\.|Page\.getFrameTree|Page\.captureScreenshot|DOM\.|Input\.)/.test(method) ? hang() : {});
const PAGE_CALLS = [['execute_script', { code: 'document.title' }], ['fill', { selector: 'text=Name', value: 'new' }], ['fill', { selector: '#name', value: 'new' }],
  ['click', { selector: 'text=Delete' }], ['click', { selector: '#go' }], ['snapshot', {}], ['get_page_content', {}], ['screenshot', {}], ['press_key', { key: 'Enter' }], ['wait', { selector: '#x' }], ['emulate', { width: 400, height: 700 }], ['pdf', {}]];
test('F1 an UNKNOWN dialog: every page tool answers under 3 s, says nothing was sent, and sends nothing', async () => {
  await Promise.all(PAGE_CALLS.map(async ([method, params]) => {
    const h = harness({ page: silentPage });
    const elapsed = stopwatch();
    const r = await bounded(h.call(method, params), 4000);
    const ms = elapsed();
    assert.equal(r.error, 'tab-not-responding', `${method}: ${JSON.stringify(r)}`);
    assert.equal(r.sent, false, method);
    assert.ok(ms < 3000, `${method} took ${ms} ms`);
    assert.equal(h.u.optager.til('debugger.sendCommand').filter(c => /^(Runtime|Input)\./.test(c.args[1])).length, 0, `${method} sent something into the page`);
  }));
});
test('F1 an UNKNOWN dialog: switch_tab, handle_dialog and navigate answer under 3 s without claiming a dialog', async () => {
  await Promise.all([['switch_tab', { tab_id: 1 }], ['handle_dialog', { action: 'accept' }], ['handle_dialog', {}], ['navigate', { url: 'https://example.test/next' }]].map(async ([method, params]) => {
    const h = harness({ page: silentPage });
    const elapsed = stopwatch();
    const r = await bounded(h.call(method, params), 4000);
    const ms = elapsed();
    assert.ok(!r.timeout && ms < 3000, `${method} took ${ms} ms: ${JSON.stringify(r)}`);
    assert.equal(r.dialog_open, undefined, method);
    if (method === 'switch_tab') { assert.equal(r.visibility, null); assert.match(r.note, /did not answer within 2\.5 s/); }
    else assert.equal(r.error, 'tab-not-responding', `${method}: ${JSON.stringify(r)}`);
    assert.equal(h.answers().length, 0, method);
  }));
});
test('F1 control: a tab we have listened to all along is busy, not held - the page tools are not refused after 2 s', async () => {
  const h = harness({ script: () => [{ result: true }] });
  await h.u.hent('debuggerAttach')(1);
  for (let i = 0; i < 100 && !vm.runInContext('sideLytter.has(1)', h.u.ctx); i++) await sleep(5);
  h.u.chrome.scripting.executeScript = hang;
  assert.equal(await bounded(h.u.hent('tavsSideSvar')(20020, 'execute_script'), 200), null);
  assert.equal(vm.runInContext('portFrist(1)', h.u.ctx), 8000);
  h.u.hent('debuggerForceDetach')(1);
  assert.equal(vm.runInContext('portFrist(1)', h.u.ctx), 2500, 'after a detach a dialog can open unseen again');
});
test('F1 control: a page that refuses scripts, or sleeps, is not called silent', async () => {
  const refuses = harness({ script: () => { throw new Error('Cannot access contents of the page'); } });
  assert.equal(await bounded(refuses.u.hent('tavsSideSvar')(20020, 'snapshot'), 1000), null);
  const sleeps = harness(); vm.runInContext('TAVS_SIDE.ms = 50', sleeps.u.ctx);
  sleeps.u.chrome.tabs.get = async id => ({ id, discarded: true });
  assert.equal(await bounded(sleeps.u.hent('tavsSideSvar')(20020, 'snapshot'), 1000), null);
});
test('F1 a tab switch while the page is being asked stops the call: it must not run in the other tab', async () => {
  for (const method of ['execute_script', 'get_page_content']) {
    const h = harness({ page: silentPage });
    setTimeout(() => { h.session.activeTabId = 2; }, 40);
    const r = await bounded(h.call(method, { code: 'document.title' }).catch(e => ({ thrown: e.message })), 4000);
    assert.match(String(r.thrown), /active tab changed/, `${method}: ${JSON.stringify(r)}`);
    assert.equal(h.u.optager.til('debugger.sendCommand').filter(c => c.args[1] === 'Runtime.evaluate').length, 0);
  }
});

// A page whose main thread is busy: whatever is asked of it is answered when it is free again.
function busyHarness(ms) {
  const free = Date.now() + ms;
  let runs = 0;
  const h = harness({
    script: async () => { await sleep(Math.max(0, free - Date.now())); return [{ result: true }]; },
    page: async method => {
      if (method === 'Runtime.evaluate') runs++;
      if (/^(Page\.enable|Runtime\.)/.test(method)) await sleep(Math.max(0, free - Date.now()));
      return method === 'Runtime.evaluate' ? { result: { value: 42 } } : {};
    },
  });
  return { ...h, runs: () => runs };
}
test('F1 a page busy for 2 s at the first call still gives its real answer', async () => {
  const h = busyHarness(2000);
  const r = await bounded(h.call('execute_script', { code: 'window.n = (window.n || 0) + 1' }), 4000);
  assert.equal(r.result, 42, JSON.stringify(r));
  assert.equal(h.runs(), 1);
});
test('F1 a page busy for 5 s: nothing was sent, no dialog is claimed, the code has not run, and the next call succeeds', async () => {
  const h = busyHarness(5000);
  const start = Date.now(), elapsed = stopwatch();
  const r = await bounded(h.call('execute_script', { code: 'window.n = (window.n || 0) + 1' }), 4000);
  const ms = elapsed();
  assert.ok(ms < 3000, `${ms} ms`);
  assert.equal(r.error, 'tab-not-responding', JSON.stringify(r));
  assert.equal(r.sent, false);
  assert.match(r.note, /^Nothing was sent; the page has not answered since the extension attached: it is busy, or a dialog opened before that\./);
  assert.equal(r.dialog_type, undefined);
  await sleep(Math.max(0, start + 5100 - Date.now()));
  assert.equal(h.runs(), 0, 'the code was sent to the busy page');
  assert.equal((await bounded(h.call('execute_script', { code: '1' }), 2000)).result, 42);
  assert.equal(h.runs(), 1);
});
test('F1 the refusal holds after the Page.enable of the attach has given up (8 s): the second call sends nothing either', async () => {
  const h = harness({ page: silentPage });
  const first = await bounded(h.call('execute_script', { code: '1' }), 4000);
  assert.equal(first.error, 'tab-not-responding');
  await sleep(6500);
  const elapsed = stopwatch();
  const r = await bounded(h.call('execute_script', { code: '1' }), 4000);
  const ms = elapsed();
  assert.equal(r.error, 'tab-not-responding', JSON.stringify(r));
  assert.ok(ms < 3000, `${ms} ms`);
  assert.equal(h.u.optager.til('debugger.sendCommand').filter(c => c.args[1] === 'Runtime.evaluate').length, 0);
});
test('F1 a new connection starts unproven: the mark of the old one does not carry over', async () => {
  let silent = false;
  const h = harness({ script: () => [{ result: true }], page: method => (silent && /^(Page\.enable|Runtime\.)/.test(method) ? hang() : { result: { value: 42 } }) });
  const marked = () => vm.runInContext('sideLytter.has(1)', h.u.ctx);
  assert.equal((await h.call('execute_script', { code: '1' })).result, 42);
  assert.equal(marked(), true);
  silent = true;
  h.u.hent('debuggerForceDetach')(1);
  const r = await bounded(h.call('execute_script', { code: '1' }), 4000);
  assert.equal(r.error, 'tab-not-responding', JSON.stringify(r));
  assert.equal(marked(), false);
});
