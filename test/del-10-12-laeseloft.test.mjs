import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import './hjaelp/del-10-12-ens.mjs';
import { lavLokalLaeser } from '../mcp-server/lokal-hemmelighed.js';

const home = mkdtempSync(join(tmpdir(), 'del-10-12-reader-'));
test.after(() => rmSync(home, { recursive: true, force: true }));
// Windows has no user ids, so there the limits are tried the way the server runs on Windows, with Chrome's folder there.
const POSIX = typeof process.getuid === 'function';
const CHROME = POSIX ? ['.config', 'google-chrome'] : ['AppData', 'Local', 'Google', 'Chrome', 'User Data'];
const request = (instans, extra = {}) => ({
  extensionId: 'jdehgalffmffhfhmmhaokfbfnafnmgcl', port: 22110,
  instans, nonce: 'A'.repeat(22) + '.' + 'B'.repeat(22),
  hjem: home, platform: POSIX ? 'linux' : 'win32', procesListe: async () => [], ...extra,
});
const A = '0000000000000001', B = '0000000000000002';

test('10.12 a: repeated connections of one instance leave a budget for another instance', async () => {
  const read = lavLokalLaeser({ pauser: [], runderPrMinut: 6, runderPrInstans: 2 });
  for (let n = 0; n < 6; n++) await read(request(A, { port: 22110 + n }));
  assert.equal((await read(request(B))).grund, 'not-found', 'one instance consumed the shared read budget');
});

test('10.12 a: changing ports or nonces does not reset the instance limit', async () => {
  const read = lavLokalLaeser({ pauser: [], runderPrMinut: 6, runderPrInstans: 2 });
  assert.equal((await read(request(A))).grund, 'not-found');
  assert.equal((await read(request(A, { port: 22111 }))).grund, 'not-found');
  assert.equal((await read(request(A, { nonce: 'C'.repeat(22) + '.' + 'D'.repeat(22) }))).grund, 'too-many-reads');
});

test('10.12 a: many different instances still meet the shared limit', async () => {
  const read = lavLokalLaeser({ pauser: [], runderPrMinut: 6, runderPrInstans: 2 });
  for (let n = 1; n <= 6; n++) assert.equal((await read(request(n.toString(16).padStart(16, '0')))).grund, 'not-found');
  assert.equal((await read(request('ffffffffffffffff'))).grund, 'too-many-reads');
});

test('10.12 a: the other profile can actually read its valid record after repeated connections', async () => {
  const home2 = mkdtempSync(join(home, 'profile-'));
  const dir = join(home2, ...CHROME, 'Default', 'Local Extension Settings', 'jdehgalffmffhfhmmhaokfbfnafnmgcl');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const post = { instans: B, port: 22110, nonce: request(B).nonce, hemmelighed: 'A'.repeat(43), tid: Date.now() };
  const piece = (text) => {
    const b = Buffer.from(text), v = []; let n = b.length;
    while (n > 127) { v.push((n & 127) | 128); n >>>= 7; } v.push(n);
    return Buffer.concat([Buffer.from(v), b]);
  };
  const head = Buffer.alloc(12); head.writeBigUInt64LE(1n); head.writeUInt32LE(1, 8);
  const batch = Buffer.concat([head, Buffer.from([1]), piece('bmcpLokal'), piece(JSON.stringify(post))]);
  const header = Buffer.alloc(7); header.writeUInt16LE(batch.length, 4); header[6] = 1;
  writeFileSync(join(dir, '000001.log'), Buffer.concat([header, batch]), { mode: 0o600 });
  const read = lavLokalLaeser({ pauser: [], runderPrMinut: 6, runderPrInstans: 2 });
  for (let i = 0; i < 6; i++) await read(request(A, { hjem: home2 }));
  const answer = await read(request(B, { hjem: home2 }));
  assert.equal(answer.ok, true, 'the valid profile must still get a filesystem read');
  assert.equal(answer.hemmelighed, post.hemmelighed);
});

test('10.12 a: the instance and shared budgets expire; denied attempts do not extend them', async (t) => {
  let now = 100;
  t.mock.method(performance, 'now', () => now);
  const read = lavLokalLaeser({ pauser: [], runderPrMinut: 2, runderPrInstans: 1 });
  assert.equal((await read(request(A))).grund, 'not-found');
  assert.equal((await read(request(B))).grund, 'not-found');
  now += 59_999;
  assert.equal((await read(request(A))).grund, 'too-many-reads');
  now++;
  assert.equal((await read(request(A))).grund, 'not-found');
  assert.equal((await read(request(B))).grund, 'not-found');
});

test('10.12 a: the DEFAULT limits let the same instance read again 32 s later, and another instance at any time', async (t) => {
  let now = 100;
  t.mock.method(performance, 'now', () => now);
  const read = lavLokalLaeser();
  const attempts = async (who, port) => {
    const answers = await Promise.all([1, 2, 3].map(() => read(request(who, { port }))));
    return answers.map((a) => a.grund);
  };
  const three = ['not-found', 'not-found', 'not-found'];
  assert.deepEqual(await attempts(A, 22110), three, 'the first connection (3 attempts of 3 rounds)');
  now += 32_000;
  assert.deepEqual(await attempts(A, 22110), three, 'the retry the server itself asks for was refused');
  assert.equal((await read(request(A))).grund, 'too-many-reads', 'one instance has no limit of its own by default');
  assert.deepEqual(await attempts(B, 22111), three, 'another instance could not read');
  for (let n = 3; n < 40; n++) await read(request(n.toString(16).padStart(16, '0')));
  assert.equal((await read(request('ffffffffffffffff'))).grund, 'too-many-reads', 'the shared limit is gone');
});
