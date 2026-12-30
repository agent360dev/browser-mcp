import './kopier-1014.mjs';
// The two helpers the tests lean on: neither may turn a real failure into a pass.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { paaSammeDag } from './hjaelp/samme-dag.mjs';
import { medGentag } from './hjaelp/ryd-paa-windows.mjs';

test('same day: a failure stands, and the test is not run again', async () => {
  let kald = 0;
  await assert.rejects(paaSammeDag(() => { kald += 1; throw new Error('red'); }, () => 'monday')(), /red/);
  assert.equal(kald, 1);
});

test('the day changed: the test is run exactly once more, and a second failure stands', async () => {
  const dage = () => { let n = 0; return () => `day ${n++}`; };
  let kald = 0;
  assert.equal(await paaSammeDag(() => { kald += 1; if (kald === 1) throw new Error('midnight'); return 'ok'; }, dage())(), 'ok');
  assert.equal(kald, 2);
  kald = 0;
  await assert.rejects(paaSammeDag(() => { kald += 1; throw new Error(`red ${kald}`); }, dage())(), /red 2/);
  assert.equal(kald, 2);
});

const optaget = (gange, kode = 'EBUSY') => { let n = 0; const rm = () => { n += 1; if (n <= gange) throw Object.assign(new Error(kode), { code: kode }); }; return { rm, kald: () => n }; };
const FRA_PROEVE = () => 'Error\n    at rmSync (file:///D:/a/test/hjaelp/ryd-paa-windows.mjs:20:1)\n    at file:///D:/a/test/x.test.mjs:5:1';
const FRA_SERVER = () => 'Error\n    at rmSync (file:///D:/a/test/hjaelp/ryd-paa-windows.mjs:20:1)\n    at stop (file:///D:/a/mcp-server/optagelse.js:5:1)\n    at file:///D:/a/test/x.test.mjs:5:1';
const RAMME = { mappe: '/tmp/m', pause: () => {}, stak: FRA_PROEVE };

test('clean-up: a folder Windows still holds is tried again, and only as long as agreed', () => {
  const a = optaget(3); medGentag(a.rm, RAMME)('/tmp/m/x'); assert.equal(a.kald(), 4);
  const b = optaget(99); assert.throws(() => medGentag(b.rm, { ...RAMME, gange: 5 })('/tmp/m/x'), /EBUSY/); assert.equal(b.kald(), 6);
});

test('clean-up: other errors, other folders and the server\'s own code get no second try', () => {
  for (const [kode, sti, ekstra] of [['ENOENT', '/tmp/m/x', {}], ['EBUSY', '/home/me/x', {}], ['EBUSY', '/tmp/m', {}], ['EBUSY', '/tmp/m/../x', {}], ['EBUSY', '/tmp/m/x', { stak: FRA_SERVER }]]) {
    const a = optaget(1, kode);
    assert.throws(() => medGentag(a.rm, { ...RAMME, ...ekstra })(sti), new RegExp(kode), sti); assert.equal(a.kald(), 1, `${kode} ${sti}`);
  }
});

test('the Windows job loads the clean-up, and runs the same files as npm test', () => {
  const flow = readFileSync(new URL('../.github/workflows/tests.yml', import.meta.url), 'utf8');
  const pakke = JSON.parse(readFileSync(new URL('../mcp-server/package.json', import.meta.url), 'utf8'));
  assert.equal(pakke.scripts.test, 'node --test ../test/*.test.mjs');
  assert.match(flow, /run: node --import \.\.\/test\/hjaelp\/ryd-paa-windows\.mjs --test \.\.\/test\/\*\.test\.mjs/);
});
