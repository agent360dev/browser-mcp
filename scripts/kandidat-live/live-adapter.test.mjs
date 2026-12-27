import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import test from 'node:test';
import { lavRaaKald } from '../../test/flow/parring-chrome.mjs';
import { initialize, keepCliSession, measureCliFirstCalls, navigateSynthetic } from './live.mjs';
import { observeWelcome } from './welcome.mjs';

const welcome = 'https://browsermcp.dev/welcome/';
const url = 'http://127.0.0.1:8000';
const lib = {
  dataOf: result => result.data,
  answerOk: result => !result.isError && Array.isArray(result.data?.tabs),
};
const alive = () => ({ exitCode: null, signalCode: null });

test('inputsvaret fra 1.35 bruger tab_id; tabId accepteres ikke', async () => {
  const logged = [];
  const page = url + '/primaer';
  const client = {
    async call(tool, args) {
      assert.equal(tool, 'browser_navigate');
      assert.deepEqual(args, { url: page, new_tab: true });
      return { data: { ok: true, url: page, tab_id: 47, tabId: 99 } };
    },
  };
  assert.deepEqual(await navigateSynthetic(client, page, lib.dataOf, (...entry) => logged.push(entry)),
    { id: 47, url: page });
  assert.deepEqual(logged, [['syntetisk-fane', { id: 47, url: page }]]);
  const wrong = { call: async () => ({ data: { ok: true, url: page, tabId: 99 } }) };
  await assert.rejects(navigateSynthetic(wrong, page, lib.dataOf, () => {}), /Syntetisk navigation/);
});

test('serverens svar læses stadig efter initialize', async t => {
  // Reading the first answer with readline and closing it leaves stdout paused: every later call then timed out in the first live run.
  const proc = spawn(process.execPath, ['-e', `require('readline').createInterface({ input: process.stdin }).on('line', line => {
    const { id, method } = JSON.parse(line);
    const result = method === 'initialize' ? { serverInfo: { name: 'agent360-browser', version: '1.37.0' } }
      : { content: [{ type: 'text', text: '{"tabs":[]}' }] };
    if (id !== undefined) console.log(JSON.stringify({ jsonrpc: '2.0', id, result }));
  })`], { stdio: ['pipe', 'pipe', 'ignore'] });
  const exited = once(proc, 'exit');
  t.after(async () => { proc.kill(); await exited; });
  await initialize(proc, '1.37.0');
  assert.deepEqual((await lavRaaKald(proc)('browser_list_tabs', {}, 10000)).data, { tabs: [] });
});

test('CLI måler den samme levende 1.35-proces og port gennem opdatering; forkert port og timeout registreres', async t => {
  // A real child without network or product code makes premature exits observable.
  const proc = spawn(process.execPath, ['-e', 'process.stdin.resume()'], { stdio: ['pipe', 'ignore', 'ignore'] });
  const exited = once(proc, 'exit');
  t.after(async () => { proc.kill(); await exited; });
  const records = [];
  const calls = [];
  const base = { version: '1.35.1' };
  const page = url + '/anden';
  const tab = { id: 47, url: page };
  const baseline = { sessions: { 9877: { tabIds: [47] } } };
  let fail = false;
  let storage = baseline;
  let tabs = [tab];
  let restoreOnCall = false;
  const session = await keepCliSession({
    async server(bundle, cli, port) {
      assert.equal(bundle, base);
      assert.equal(cli, false);
      assert.equal(port, 9877);
      return { proc, port, async call(tool, args) {
        assert.equal(proc.exitCode, null);
        assert.equal(proc.stdin.destroyed, false);
        assert.deepEqual(args, tool === 'browser_navigate' ? { url: page, new_tab: true } : {});
        calls.push(tool);
        if (tool === 'browser_navigate') return { data: { ok: true, tab_id: tab.id, url: page } };
        if (fail) throw new Error('browser_list_tabs: timeout');
        if (restoreOnCall) storage = baseline;
        return { data: { tabs } };
      } };
    },
    base, navigate: (client, path) => navigateSynthetic(client, url + path, lib.dataOf, () => {}),
    readStorage: async () => storage, targets: async () => [{ type: 'page', url: page }], lib,
    record: (...entry) => records.push(entry), chrome: alive(), signal: new AbortController().signal,
  });
  const before = records[0][1];
  assert.equal((await session.after(true)).preserved, true);
  assert.deepEqual(calls, ['browser_navigate', 'browser_list_tabs', 'browser_list_tabs']);
  const after = records[1][1];
  assert.deepEqual([after.pid, after.port, after.tab], [before.pid, before.port, before.tab]);
  storage = { sessions: { 9878: { tabIds: [47] } } };
  assert.equal((await session.after(true)).preserved, null, 'samme fane kom tilbage selv om lageret afviger');
  assert.equal(records.at(-1)[1].callable, true);
  restoreOnCall = true;
  assert.equal((await session.after(true)).preserved, true, 'lageret skal aflæses efter kaldets genoprettelse');
  restoreOnCall = false;
  storage = { sessions: {} };
  tabs = [];
  assert.equal((await session.after(true)).preserved, false, 'kald og lager bekræfter tab af sessionens fane');
  assert.equal(records.at(-1)[1].outcome, 'TAB OBSERVERET');
  fail = true;
  assert.equal((await session.after(true)).preserved, null, 'timeout med tomt lager er også UMÅLT');
  storage = baseline;
  assert.equal((await session.after(true)).preserved, null);
  assert.equal(records.at(-1)[1].outcome, 'UMÅLT');
  assert.equal(records.at(-1)[1].firstCallOutcome, 'timeout');
  assert.equal(records.at(-1)[1].visible, true);
  assert.equal(records.at(-1)[1].stored, true);
  proc.stdin.end();
  await exited;
  assert.equal((await session.after(true)).preserved, null);
  assert.equal(records.at(-1)[1].firstCallOutcome, 'proces-afsluttet');
});

test('CLI-starttimeout skjuler hverken opgraderingen eller det første kald derefter', async () => {
  const startup = {}; // Promise.withResolvers findes først i Node 22, og prøvesættet kører også på Node 20.
  startup.promise = new Promise((resolve, reject) => Object.assign(startup, { resolve, reject }));
  let calls = 0;
  const records = [];
  const worker = { version: '1.36.0' };
  const client = { proc: alive(), async call() {
    return ++calls === 1 ? startup.promise : { data: { tabs: [] } };
  } };
  const result = await measureCliFirstCalls(client, lib, () => {
    assert.equal(calls, 1);
    startup.reject(new Error('timeout'));
    return worker;
  }, (...entry) => records.push(entry));
  assert.deepEqual(records, [['CLI-kald-ved-start', { ok: false, outcome: 'timeout' }]]);
  assert.equal(result.worker, worker);
  assert.equal(result.first.ok, true);
  const missing = await measureCliFirstCalls(client, lib, async () => { throw new Error('worker timeout'); }, () => {});
  assert.equal(missing.worker, null);
  assert.equal(missing.first.ok, true);
  assert.equal(calls, 3);
});

class Discovery extends EventEmitter {
  commands = [];
  send(json) {
    const { id, method, params } = JSON.parse(json);
    this.commands.push(method);
    assert.deepEqual(params.filter, [{ type: 'page' }, { exclude: true }]);
    queueMicrotask(() => this.emit('message', JSON.stringify({
      id, result: method === 'Target.getTargets' ? { targetInfos: [] } : {},
    })));
  }

  event(event, targetId, url) {
    this.emit('message', JSON.stringify({
      method: 'Target.' + event,
      params: { targetId, targetInfo: { targetId, type: 'page', url } },
    }));
  }

  close() {
    this.emit('close');
  }
}

test('CDP opdager lukket velkomstfane og velkomst via URL-skift, selv med tomt slutsnapshot', async () => {
  const socket = new Discovery();
  const observer = await observeWelcome(socket, welcome, new AbortController().signal);
  try {
    socket.event('targetCreated', 'short-lived', welcome);
    socket.event('targetDestroyed', 'short-lived');
    socket.event('targetCreated', 'navigated', 'about:blank');
    socket.event('targetInfoChanged', 'navigated', welcome);
    socket.event('targetInfoChanged', 'navigated', welcome);
    socket.event('targetInfoChanged', 'navigated', url);
    assert.equal(await observer.finish(), 2);
    assert.deepEqual(socket.commands, ['Target.setDiscoverTargets', 'Target.getTargets']);
  } finally { observer.close(); }
});

test('CDP kan måle nul og returnerer UMÅLT ved brud eller ugyldig observation', async () => {
  const signal = new AbortController().signal;
  const quiet = await observeWelcome(new Discovery(), welcome, signal);
  try { assert.equal(await quiet.finish(), 0); } finally { quiet.close(); }

  const broken = new Discovery();
  const first = await observeWelcome(broken, welcome, signal);
  broken.close();
  assert.equal(await first.finish(), null);

  const corrupt = new Discovery();
  const second = await observeWelcome(corrupt, welcome, signal);
  corrupt.event('targetInfoChanged', 'bad', undefined);
  assert.equal(await second.finish(), null);

  const unavailable = new Discovery();
  unavailable.send = () => unavailable.close();
  await assert.rejects(observeWelcome(unavailable, welcome, signal), /faneobservation/);
});
