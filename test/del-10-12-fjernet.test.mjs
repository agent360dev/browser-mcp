// 10.12 g: the user's «Remove» survives that Chrome clears IndexedDB. Real offscreen.js, and the real message handler of background.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import './hjaelp/del-10-12-ens.mjs';
import { lavBro, saetNoegle, vent, FalskIDB, UDV_ID } from './hjaelp/bro-i-vm.mjs';
import { indlaesUdvidelse, OFFSCREEN_AFSENDER, BAGGRUND_AFSENDER } from './hjaelp/udvidelses-sele.mjs';

const ID = '1234567890abcdef1234567890abcdef', OTHER = 'f'.repeat(32);
function background() {
  const store = {};
  const u = indlaesUdvidelse({ svar: {
    'storage.local.get': (q) => (typeof q === 'object' && q ? Object.fromEntries(Object.entries(q).map(([k, v]) => [k, k in store ? store[k] : v])) : { ...store }),
    'storage.local.set': (o) => { Object.assign(store, JSON.parse(JSON.stringify(o))); },
    'storage.local.remove': (k) => { for (const n of [k].flat()) delete store[n]; },
  } });
  const send = (msg, sender = OFFSCREEN_AFSENDER) => new Promise((ok) => {
    u.fyr('runtime.onMessage', msg, sender, (r) => ok(r === undefined ? r : JSON.parse(JSON.stringify(r))));
  });
  return { store, send };
}
function bridge(bg, idb = new FalskIDB(), fail = () => false) {
  const runtime = { id: UDV_ID, getURL: (f) => `chrome-extension://${UDV_ID}/${f}`, onMessage: { addListener() {} },
    sendMessage: async (m) => (m.type !== 'bmcp_fjernet' ? { ok: true } : fail(m) ? { ok: false, fejl: 'storage-failed' } : bg.send(m)) };
  return lavBro({ idb, globale: { chrome: { runtime } } });
}
const mayTry = (b, id = ID) => b.ctx.maaProeveLokalt(id, false, null);

test('10.12 g: Remove in the popup still means no after IndexedDB is cleared and the bridge is new', async () => {
  const bg = background(), idb = new FalskIDB();
  const a = bridge(bg, idb);
  await saetNoegle(idb, ID);
  assert.equal(await mayTry(a), true);
  assert.equal((await a.ctx.parringsOp({ op: 'fjern', server: ID.slice(0, 8) })).ok, true);
  assert.equal(await mayTry(a), false);
  const b = bridge(bg, new FalskIDB());
  assert.equal(await mayTry(b), false, 'the removed server may pair by itself again');
  assert.equal(await mayTry(b, OTHER), true, 'another server must not be hit');
  a.stop(); b.stop();
});

test('10.12 g: a mark from an older version is copied at start', async () => {
  const bg = background(), idb = new FalskIDB();
  idb.saet('bmcp-parring', 'bevist', 'serverId', { serverId: ID, senest: 1, fjernet: 2 });
  const a = bridge(bg, idb);
  for (let n = 0; n < 200 && !bg.store.bmcpFjernet?.[ID]; n++) await vent(10);
  const b = bridge(bg, new FalskIDB());
  assert.equal(await mayTry(b), false, 'the mark of 1.37 was lost');
  a.stop(); b.stop();
});

test('10.12 g: only a code clears the mark, in both places', async () => {
  const bg = background(), a = bridge(bg);
  await a.ctx.fjernNoegle(ID);
  await assert.rejects(a.ctx.gemNoegle(ID, {}, { lokal: true, via: 'local' }), /removed by the user/);
  assert.equal(await mayTry(a), false);
  await a.ctx.gemNoegle(ID, {});
  assert.equal(await mayTry(a), true);
  const b = bridge(bg);
  assert.equal(await mayTry(b), true, 'the copy was left behind after a pairing with a code');
  a.stop(); b.stop();
});

test('10.12 g: a copy that cannot be read means the code, and a failed save or clear does not break Remove or the pairing', async () => {
  const bg = background();
  const a = bridge(bg, new FalskIDB(), () => true);
  assert.equal(await mayTry(a), false, 'an unreadable mark was taken as a yes');
  await a.ctx.fjernNoegle(ID);
  assert.equal(await a.ctx.erFjernet(ID), true);
  await a.ctx.gemNoegle(ID, {});
  assert.equal(await a.ctx.erFjernet(ID), false, 'the key made by the code outranks a copy that was not cleared');
  a.stop();
});

test('10.12 g: the background takes the message only from the bridge page, and only with a server id', async () => {
  const bg = background();
  for (const sender of [BAGGRUND_AFSENDER, { ...OFFSCREEN_AFSENDER, tab: { id: 5 } }]) {
    assert.equal((await bg.send({ type: 'bmcp_fjernet', op: 'saet', serverId: ID }, sender)).fejl, 'refused');
  }
  for (const m of [{ op: 'saet', serverId: '__proto__' }, { op: 'andet', serverId: ID }, { op: 'hent' }]) {
    assert.equal((await bg.send({ type: 'bmcp_fjernet', ...m })).fejl, 'bad-request');
  }
  assert.equal(bg.store.bmcpFjernet, undefined);
  await Promise.all([ID, OTHER].map((serverId) => bg.send({ type: 'bmcp_fjernet', op: 'saet', serverId })));
  assert.deepEqual(Object.keys(bg.store.bmcpFjernet).sort(), [ID, OTHER].sort(), 'two marks at once: one was lost');
});

test('10.12 g: a code pairing during migration must not regain a stale Remove mark', async () => {
  const bg = background(), idb = new FalskIDB();
  const first = '00000000000000000000000000000001';
  idb.saet('bmcp-parring', 'bevist', 'serverId', { serverId: first, senest: 1, fjernet: 2 });
  idb.saet('bmcp-parring', 'bevist', 'serverId', { serverId: ID, senest: 1, fjernet: 2 });
  let release, started;
  const waiting = new Promise((ok) => { started = ok; });
  const gate = new Promise((ok) => { release = ok; });
  const delayed = { send: async (msg) => {
    if (msg.op === 'saet' && msg.serverId === first) { started(); await gate; }
    return bg.send(msg);
  } };
  const a = bridge(delayed, idb);
  let b;
  try {
    await waiting;
    const code = a.ctx.gemNoegle(ID, {});
    await vent(50);
    release();
    await code;
    await vent(50);
    b = bridge(bg, new FalskIDB());
    assert.equal(await mayTry(b), true, 'the completed code pairing was blocked again after IndexedDB eviction');
  } finally { release(); a.stop(); b?.stop(); }
});
