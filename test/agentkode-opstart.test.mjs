import './hjaelp/ens-extension.mjs';
// Exercise the actual startup fixture with a deterministic slow child, not CPU load.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import vm from 'node:vm';

const source = readFileSync(new URL('./agentkode-server-frist.test.mjs', import.meta.url), 'utf8');
const begin = source.indexOf('async function startServer(');
const end = source.indexOf('/** Falsk udvidelse:', begin);
assert.ok(begin >= 0 && end > begin, 'startup fixture must exist');

async function startup({ initAfter = 0, bindAfter = 0, dies = false, diesAt = 50, missing = false, silent = false, refused = false } = {}) {
  let now = 0, initializedAt = null, bindAt = null, initSent = false, bound = false, killed = 0;
  const child = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stdin = new EventEmitter();
  child.exitCode = null;
  child.signalCode = null;
  child.stdin.write = bytes => {
    const msg = JSON.parse(bytes);
    if (msg.method === 'notifications/initialized') initializedAt = now;
    if (msg.method === 'tools/call') bindAt = now;
  };
  child.kill = () => { killed++; child.signalCode = 'SIGTERM'; };
  const context = {
    process, join, rod: '/fixture', STANDARD_MS: 3000, MARGEN_MS: 1500,
    ledigtSpaend: async () => 22120, tomtHjem: () => ({}), spawn: () => child,
    Date: { now: () => now },
    vent: async ms => {
      now += ms;
      if (now > 300000) throw new Error('fixture exceeded virtual time budget');
      if (missing && now === 50) child.emit('error', Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }));
      if (dies && now === diesAt) { child.exitCode = 1; child.stderr.emit('data', 'synthetic startup crash'); child.emit('exit', 1, null); }
      if (silent || missing || (dies && now >= diesAt)) return;
      if (!initSent && now >= initAfter) { initSent = true; child.stdout.emit('data', JSON.stringify({ jsonrpc: '2.0', id: 1, ...(refused ? { error: { code: -32603, message: 'INIT_REFUSED' } } : { result: {} }) }) + '\n'); }
      if (!bound && bindAt !== null && now - bindAt >= bindAfter) {
        bound = true; child.stderr.emit('data', 'listening on ws://127.0.0.1:22120\n');
      }
    },
  };
  const start = vm.runInNewContext(`(${source.slice(begin, end)})`, context);
  try {
    const result = await start();
    return { ok: true, result, now, initializedAt, bindAt, killed };
  } catch (error) { return { ok: false, error, now, initializedAt, bindAt, killed }; }
}

for (const [initAfter, bindAfter] of [[20000, 0], [0, 20000], [18000, 18000]]) {
  test(`startup waits for initialize (${initAfter} ms) and listening (${bindAfter} ms)`, async () => {
    const result = await startup({ initAfter, bindAfter });
    assert.equal(result.ok, true, result.error?.message);
    assert.ok(result.initializedAt >= initAfter, `initialized was sent at ${result.initializedAt}, before initialize at ${initAfter}`);
    assert.equal(result.result.port, 22120);
    assert.equal(result.killed, 0);
  });
}

test('startup reports a dead child promptly and cleans it up', async () => {
  const result = await startup({ dies: true });
  assert.equal(result.ok, false);
  assert.ok(result.now < 5000, `dead child waited ${result.now} ms`);
  assert.match(result.error.message, /synthetic startup crash/);
  assert.equal(result.killed, 1);
});

test('startup reports a child that dies after initialize but before listening promptly and cleans it up', async () => {
  const result = await startup({ dies: true, diesAt: 100, bindAfter: 20000 });
  assert.equal(result.initializedAt, 50);
  assert.equal(result.bindAt, 50);
  assert.equal(result.ok, false);
  assert.match(result.error.message, /synthetic startup crash/);
  assert.equal(result.killed, 1);
  assert.ok(result.now < 5000, `dead child during listening waited ${result.now} ms`);
});

test('startup reports spawn errors and cleans up', async () => {
  const result = await startup({ missing: true });
  assert.equal(result.ok, false);
  assert.match(result.error.message, /ENOENT/);
  assert.equal(result.killed, 1);
});

test('a silent child has a finite startup deadline and never receives initialized', async () => {
  const result = await startup({ silent: true });
  assert.equal(result.ok, false);
  assert.ok(result.now >= 30000 && result.now <= 120100, `startup deadline: ${result.now}`);
  assert.equal(result.initializedAt, null);
  assert.doesNotMatch(result.error.message, /virtual time budget/, 'an unbounded wait is not a startup deadline');
  assert.equal(result.killed, 1);
});

for (const initAfter of [0, 20000]) {
  test(`startup rejects initialize error after ${initAfter} ms without acknowledging or calling tools`, async () => {
    const result = await startup({ refused: true, initAfter });
    assert.equal(result.initializedAt, null, 'startup acknowledged rejected initialize');
    assert.equal(result.bindAt, null, 'startup called tools after rejected initialize');
    assert.equal(result.ok, false, 'startup accepted rejected initialize');
    assert.match(result.error.message, /initialize.*INIT_REFUSED/);
    assert.equal(result.killed, 1, 'rejected startup must clean up its child');
    assert.ok(result.now <= Math.max(50, initAfter) + 50, 'rejection must not wait for a deadline');
  });
}
