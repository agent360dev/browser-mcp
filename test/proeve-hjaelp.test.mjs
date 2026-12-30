import './kopier-1014.mjs';
// The two helpers the tests lean on: neither may turn a real failure into a pass.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { paaSammeDag } from './hjaelp/samme-dag.mjs';
import { slaaTil } from './hjaelp/ryd-paa-windows.mjs';

test('same day: a failure stands, and the test is not run again', async () => {
  let kald = 0;
  await assert.rejects(paaSammeDag(async () => { kald += 1; throw new Error('red'); }, () => 'monday')(), /red/);
  assert.equal(kald, 1);
});

test('the day changed: the test is run exactly once more, and a second failure stands', async () => {
  const dage = () => { let n = 0; return () => `day ${n++}`; };
  let kald = 0;
  assert.equal(await paaSammeDag(async () => { kald += 1; if (kald === 1) throw new Error('midnight'); return 'ok'; }, dage())(), 'ok');
  assert.equal(kald, 2);
  kald = 0;
  await assert.rejects(paaSammeDag(async () => { kald += 1; throw new Error(`red ${kald}`); }, dage())(), /red 2/);
  assert.equal(kald, 2);
});

test('the day is read from the clock, both in UTC and in local time', async (t) => {
  for (const [fra, til, gange] of [['2026-12-30T23:59:59Z', '2026-12-31T00:00:01Z', 2], ['2026-12-30T12:00:00Z', '2026-12-30T12:00:02Z', 1]]) {
    t.mock.timers.enable({ apis: ['Date'], now: new Date(fra) });
    let kald = 0;
    const p = paaSammeDag(async () => { kald += 1; if (kald === 1) { t.mock.timers.setTime(+new Date(til)); throw new Error('midnight'); } })();
    if (gange === 2) await p; else await assert.rejects(p, /midnight/);
    assert.equal(kald, gange, `${fra} -> ${til}`);
    t.mock.timers.reset();
  }
});

// A stand-in for node:fs on Windows: rmSync answers `kode` the first `optaget` times.
function windows({ optaget, kode = 'EBUSY', ...valg }) {
  const kald = [], pauser = [];
  const mod = {
    mkdtempSync: (start) => `${start}Ab12Cd`,
    rmSync: (...a) => { kald.push(a); if (kald.length <= optaget) throw Object.assign(new Error(kode), { code: kode }); },
  };
  assert.equal(slaaTil(mod, { platform: 'win32', pause: (ms) => pauser.push(ms), ...valg }), true);
  return { mod, kald, pauser };
}

test('clean-up: the folder the test made itself is tried again, with a pause, and only as long as agreed', () => {
  for (const kode of ['EBUSY', 'EPERM', 'ENOTEMPTY']) {
    const { mod, kald, pauser } = windows({ optaget: 3, kode });
    const mappe = mod.mkdtempSync('/tmp/m/x-'), valg = { recursive: true, force: true };
    mod.rmSync(mappe, valg);
    assert.deepEqual(kald, Array(4).fill([mappe, valg]), kode);
    assert.deepEqual(pauser, [250, 250, 250]);
  }
  const { mod, kald } = windows({ optaget: 99, gange: 5 });
  const mappe = mod.mkdtempSync('/tmp/m/x-');
  assert.throws(() => mod.rmSync(mappe), /EBUSY/);
  assert.equal(kald.length, 6);
});

test('clean-up: Windows has a short and a full name for the same folder, and both count', () => {
  const { mod, kald } = windows({ optaget: 1, fuldt: (m) => m.replace('/RUNNER~1/', '/runneradmin/') });
  assert.equal(mod.mkdtempSync('/tmp/RUNNER~1/x-'), '/tmp/RUNNER~1/x-Ab12Cd');
  mod.rmSync('/tmp/runneradmin/x-Ab12Cd');
  assert.equal(kald.length, 2);
});

test('clean-up: a file inside the folder, a shared path such as the port lock, another error and the server\'s own code get no second try', () => {
  const server = () => `Error\n    at mod.rmSync (${new URL('./hjaelp/ryd-paa-windows.mjs', import.meta.url)}:26:1)\n    at stop (${new URL('../mcp-server/optagelse.js', import.meta.url)}:5:1)\n    at ${import.meta.url}:5:1`;
  const egen = '/tmp/m/x-Ab12Cd';
  for (const [kode, sti, valg] of [['EPERM', '/tmp/m/bmcp-ledigt-spaend-laas'], ['EBUSY', '/tmp/m'], ['EBUSY', `${egen}/pairing/key.json`], ['EBUSY', `${egen}/../y`], ['EBUSY', `${egen}2`], ['ENOENT', egen], ['EBUSY', egen, { stak: server }]]) {
    const { mod, kald } = windows({ optaget: 1, kode, ...valg });
    assert.equal(mod.mkdtempSync('/tmp/m/x-'), egen);
    assert.throws(() => mod.rmSync(sti), new RegExp(kode), sti);
    assert.equal(kald.length, 1, `${kode} ${sti}`);
  }
});

test('clean-up: nothing is changed on a Mac or on Linux', () => {
  const mod = { mkdtempSync() {}, rmSync() {} }, foer = { ...mod };
  for (const platform of ['darwin', 'linux']) assert.equal(slaaTil(mod, { platform }), false);
  assert.deepEqual(mod, foer);
});

test('the Windows job loads the clean-up, and runs the same files as npm test', () => {
  const flow = readFileSync(new URL('../.github/workflows/tests.yml', import.meta.url), 'utf8');
  const pakke = JSON.parse(readFileSync(new URL('../mcp-server/package.json', import.meta.url), 'utf8'));
  assert.equal(pakke.scripts.test, 'node --test ../test/*.test.mjs');
  assert.match(flow, /^ +run: node --import \.\.\/test\/hjaelp\/ryd-paa-windows\.mjs --test \.\.\/test\/\*\.test\.mjs$/m);
});
