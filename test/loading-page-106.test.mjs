import './loading-page-106.mirror.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';

// Chrome's default waits for document_idle. This model leaves that promise
// pending until the test releases the document; it does not invent a timeout.
function harness(kilde = 'extension/background.js', url = 'http://127.0.0.1/loading') {
  const pending = [];
  const u = indlaesUdvidelse({ kilde, svar: {
    'tabs.get': { id: 7, url },
    'scripting.executeScript': (options) => options.injectImmediately === true
      ? [{ result: 'available DOM' }]
      : new Promise((resolve) => pending.push(() => resolve([{ result: 'available DOM' }]))),
  } });
  return { u, release: () => pending.splice(0).forEach((resolve) => resolve()) };
}

async function beforeDocumentIdle(action, release) {
  let timer;
  try {
    return await Promise.race([
      action,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('injection waited for document_idle')), 100);
      }),
    ]);
  } finally { clearTimeout(timer); release(); await action.catch(() => {}); }
}

for (const source of ['extension/background.js', 'mcp-server/extension/background.js']) {
  test(`${source}: safeExecuteScript reads the available DOM in both worlds`, async () => {
    for (const world of ['MAIN', 'ISOLATED']) {
      const { u, release } = harness(source);
      const r = await beforeDocumentIdle(u.hent('safeExecuteScript')(7, () => {}, [], world), release);
      assert.equal(r.result, 'available DOM');
      assert.equal(r.usedDebugger, false);
      assert.equal(u.optager.antal('debugger.attach'), 0);
    }
  });

  test(`${source}: direct injections also run before document_idle and retain their options`, async () => {
    const { u, release } = harness(source);
    const func = () => 'page';
    const options = Object.freeze({ target: { tabId: 7, frameIds: [0] }, world: 'ISOLATED', func, args: ['x'] });
    const r = await beforeDocumentIdle(u.hent('indsproejt')(options), release);
    assert.equal(r[0].result, 'available DOM');
    const sent = u.optager.sidste('scripting.executeScript').args[0];
    for (const key of Object.keys(options)) assert.equal(sent[key], options[key], key);
    assert.equal(Object.hasOwn(options, 'injectImmediately'), false, 'caller options must not be mutated');
  });

  test(`${source}: an explicit deferred injection remains deferred`, async () => {
    const { u, release } = harness(source);
    let completed = false;
    const action = u.hent('indsproejt')({ target: { tabId: 7 }, func: () => {}, injectImmediately: false })
      .then(() => { completed = true; });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(completed, false);
    assert.equal(u.optager.sidste('scripting.executeScript').args[0].injectImmediately, false);
    release();
    await action;
  });

  test(`${source}: the own-page guard still runs before the send callback`, async () => {
    const { u } = harness(source, 'chrome-extension://test/popup.html');
    let called = false;
    await assert.rejects(u.hent('indsproejt')({ target: { tabId: 7 }, func: () => {} }, () => { called = true; }));
    assert.equal(called, false);
    assert.equal(u.optager.antal('scripting.executeScript'), 0);
  });

  test(`${source}: a cancelled send injects nothing`, async () => {
    const { u } = harness(source);
    const r = await u.hent('indsproejt')({ target: { tabId: 7 }, func: () => {} }, () => false);
    assert.equal(r.length, 0);
    assert.equal(u.optager.antal('scripting.executeScript'), 0);
  });
}

// Model the document lifecycle, not Chrome's implementation. The actual injected
// readiness function runs in a separate world with a controllable document/clock.
import vm from 'node:vm';
function loadingDocument(source) {
  const listeners = new Set(), timers = new Map();
  let nextTimer = 0, calls = 0;
  const doc = { readyState: 'loading', text: 'first',
    addEventListener: (_, fn) => listeners.add(fn),
    removeEventListener: (_, fn) => listeners.delete(fn) };
  const page = vm.createContext({ document: doc,
    setTimeout: (fn, ms) => { const id = ++nextTimer; timers.set(id, { fn, ms }); return id; },
    clearTimeout: (id) => timers.delete(id) });
  const tab = { id: 7, url: 'http://127.0.0.1/loading', status: 'loading' };
  const action = () => {};
  const u = indlaesUdvidelse({ kilde: source, svar: {
    'tabs.get': () => ({ ...tab }),
    'scripting.executeScript': async (options) => {
      if (options.func === action) { calls++; return [{ result: doc.text }]; }
      assert.equal(options.world, 'ISOLATED');
      assert.equal(options.injectImmediately, true);
      return [{ result: await vm.runInContext(`(${options.func.toString()})()`, page) }];
    },
  } });
  const send = (extra = {}, callback = null) => u.hent('indsproejt')({ target: { tabId: 7 }, func: action, ...extra }, callback);
  return { u, doc, tab, timers, send, calls: () => calls, listeners,
    finish: () => { doc.text = 'first and last'; doc.readyState = 'interactive'; for (const fn of [...listeners]) fn(); },
    expire: () => { for (const { fn } of [...timers.values()]) fn(); } };
}
const tick = () => new Promise(resolve => setImmediate(resolve));
for (const source of ['extension/background.js', 'mcp-server/extension/background.js']) {
  test(`${source}: finite loading waits for the tail before sending the action`, async () => {
    const h = loadingDocument(source);
    const action = h.send();
    await tick();
    assert.equal(h.calls(), 0, 'must not read the partial document');
    h.finish();
    assert.equal((await action)[0].result, 'first and last');
    assert.equal(h.calls(), 1);
    assert.equal(h.listeners.size, 0);
    assert.equal(h.timers.size, 0);
  });
  test(`${source}: a stuck document has one bounded wait and no deferred duplicate action`, async () => {
    const h = loadingDocument(source);
    const action = h.send();
    await tick();
    assert.equal(h.calls(), 0);
    assert.equal(h.timers.size, 1);
    assert.ok([...h.timers.values()][0].ms < 5000);
    h.expire();
    assert.equal((await action)[0].result, 'first');
    assert.equal((await h.send())[0].result, 'first');
    assert.equal(h.calls(), 2);
    h.finish();
    await tick();
    assert.equal(h.calls(), 2, 'finishing the document must not repeat either action');
    assert.equal(h.listeners.size, 0);
    assert.equal(h.timers.size, 0);
  });
  test(`${source}: navigation to an extension page during the wait blocks the action`, async () => {
    const h = loadingDocument(source);
    const action = h.send();
    const rejected = assert.rejects(action, error => error.egenSide === true);
    await tick();
    h.tab.url = 'chrome-extension://test/popup.html';
    h.finish();
    await rejected;
    assert.equal(h.calls(), 0);
  });
  test(`${source}: explicit immediate and cancelled guarded sends do not wait`, async () => {
    const h = loadingDocument(source);
    assert.equal((await h.send({ injectImmediately: true }))[0].result, 'first');
    assert.equal((await h.send({}, () => false)).length, 0);
    assert.equal(h.calls(), 1);
    assert.equal(h.timers.size, 0);
  });
  test(`${source}: a guarded send on a loading tab has no wait between guard and send`, async () => {
    const h = loadingDocument(source);
    let open = true;
    const action = h.send({}, () => open);
    await tick();
    open = false; // the call has ended; nothing may be sent after this
    h.expire();
    await action;
    assert.equal(h.timers.size, 0);
    assert.equal(h.calls(), 1);
    const late = loadingDocument(source);
    let asked = 0;
    const sent = late.send({}, () => { asked++; return true; });
    await tick();
    assert.equal(asked, 1);
    assert.equal(late.calls(), 1, 'the send must follow the guard at once');
    late.expire(); await sent;
  });
}
