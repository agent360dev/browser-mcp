import test from 'node:test';
import assert from 'node:assert/strict';
import { runInContext } from 'node:vm';
import { join } from 'node:path';
import './hjaelp/del-10-12-ens.mjs';
import { BAGGRUND, lavBro, lavServerProces, nyMappe, saetNoegle, venteTil, vent } from './hjaelp/bro-i-vm.mjs';
import { lavLager, lavParring } from '../mcp-server/parring.js';

function localServer(b, read) {
  const mappe = nyMappe();
  const lager = lavLager({ mappe: join(mappe, '.browser-mcp') });
  return lavServerProces({ mappe, parring: lavParring({ lager, erTilladt: async () => true,
    lokalLaeser: read || (async ({ nonce, port }) => {
      const last = b.sendt('bmcp_lokal').at(-1);
      const post = last?.op === 'skriv' ? last.post : null;
      return post?.nonce === nonce && post.port === port ? { ok: true, hemmelighed: post.hemmelighed } : { ok: false, grund: 'not-found' };
    }),
  }) });
}
const store = () => {
  const data = new Map();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) };
};

test('10.12 f: a second document waits for the reload already ordered by the first', async () => {
  const localStorage = store();
  const options = { identitetSvar: () => ({ ok: true, instance: '0123456789abcdef' }), globale: { localStorage } };
  const first = lavBro(options);
  await venteTil(() => first.sendt('mcp_command').some((m) => m.method === 'reload_extension'));
  const second = lavBro(options);
  let released = false;
  const ready = runInContext('baggrundTjekket', second.ctx).then(() => { released = true; });
  await vent(650);
  assert.equal(released, false, 'the second document can open sockets during the pending reload');
  assert.equal(second.sendt('mcp_command').filter((m) => m.method === 'reload_extension').length, 0, 'must not order another reload');
  await Promise.race([ready, vent(4000)]);
  assert.equal(released, true, 'a stale reload marker must not block recovery forever');
  first.stop(); second.stop();
});


const notFound = async () => ({ ok: false, grund: 'not-found' });
// A clock the test moves, so a pause is an exact number. The queue-inclusive deadline (20 s) runs after 0.4 s; every other timer is real.
function clock({ fastDeadline = false } = {}) {
  const c = { now: Date.now() };
  class Clock extends Date { static now() { return c.now; } }
  c.globale = { Date: Clock, ...(fastDeadline ? { setTimeout: (f, ms, ...a) => { const t = setTimeout(f, ms > 7000 && ms <= 20000 && ms !== 8000 ? 400 : ms, ...a); t.unref?.(); return t; } } : {}) };
  return c;
}
const PORT = 22110;
const pauseOf = (b, c) => Math.max(0, (runInContext(`afvisteIndtil.get(${PORT})`, b.ctx) || 0) - c.now);
async function giveUp(b, server, end = 'tilbud') {
  const s = await b.aabn(PORT, server);
  await venteTil(() => b.forb(s)?.tilstand === end, 15000);
  return s;
}
// A socket the scanner made is never opened here: it ends before the bridge's own 8 s limit closes it.
const stop = (b) => { for (const w of b.sokler) w.lukFraServer(); b.stop(); };
const rescan = (b) => { runInContext('skanner = false; iLuften.clear()', b.ctx); return b.ctx.scanPorts(); };

test('10.12 b: after the FIRST give-up the scanner connects at once (the 1013 retry, or the agent restarted on the port)', async () => {
  const c = clock();
  const b = lavBro({ search: `?v=1.35.0&i=0123456789abcdef&porte=${PORT}-${PORT + 1}`, probe: (p) => (p === PORT ? 426 : 0), globale: c.globale });
  try {
    const s = await giveUp(b, localServer(b, notFound));
    assert.equal(b.forb(s).lokaleForsoeg, 3);
    s.lukFraServer();
    await rescan(b);
    assert.equal(b.sokler.length, 2, 'a real server that asks for a retry had to wait');
  } finally { stop(b); }
});

test('10.12 b: give-ups in a row wait 0, 10, 20, 30, 30 s; the scanner obeys, a typed code still works, and the pause ends', async () => {
  const c = clock();
  const b = lavBro({ search: `?v=1.35.0&i=0123456789abcdef&porte=${PORT}-${PORT + 1}`, probe: (p) => (p === PORT ? 426 : 0), globale: c.globale });
  try {
    const waits = [];
    let s, server;
    for (let n = 0; n < 5; n++) {
      s = await giveUp(b, server = localServer(b, notFound));   // a new server id every time: the count belongs to the port
      waits.push(pauseOf(b, c));
      if (n < 4) { s.lukFraServer(); c.now += waits[n] + 1; }
    }
    assert.deepEqual(waits, [0, 10000, 20000, 30000, 30000]);
    const before = b.sokler.length;
    s.lukFraServer();
    await rescan(b);
    assert.equal(b.sokler.length, before, 'the scanner opened a connection during the pause');
    c.now += 30001;
    await rescan(b);
    assert.equal(b.sokler.length, before + 1, 'the pause did not end');
    b.sokler.at(-1).lukFraServer();
    s = await giveUp(b, server = localServer(b, notFound));
    assert.ok(pauseOf(b, c) > 0);
    assert.equal((await b.op('kode', { kode: server.kode().tekst }, BAGGRUND, 5000)).ok, true);
    await venteTil(() => b.forb(s)?.tilstand === 'bevist', 6000);
    assert.equal(pauseOf(b, c), 0, 'a proof ends the pause');
    s.lukFraServer();
    await giveUp(b, localServer(b, notFound));
    assert.equal(pauseOf(b, c), 0, 'a proof did not forget the earlier give-ups');
  } finally { stop(b); }
});

test('10.12 b: give-ups at the 20 s deadline count exactly like three used attempts', async () => {
  for (const order of ['deadline first', 'deadline last']) {
    const c = clock({ fastDeadline: true });
    const b = lavBro({ globale: c.globale });
    try {
      const silent = () => new Promise(() => {});
      for (const [n, read] of (order === 'deadline first' ? [silent, notFound] : [notFound, silent]).entries()) {
        const s = await giveUp(b, localServer(b, read));
        assert.equal(b.forb(s).lokaleForsoeg, read === silent ? 1 : 3, 'the test did not take the road it is about');
        assert.equal(pauseOf(b, c), n ? 10000 : 0, `${order}, give-up ${n + 1}`);
        s.close();
        await vent(20);
      }
    } finally { stop(b); }
  }
});

test('10.12 b: the count is the same when we hold a key to the server, and ten quiet minutes forget it', async () => {
  const c = clock();
  const b = lavBro({ globale: c.globale });
  try {
    const server = localServer(b, notFound);
    await saetNoegle(b.idb, server.serverId(), undefined, { senest: c.now - 1000 });
    for (const wait of [0, 10000]) {
      const s = await giveUp(b, server, 'tilbud-afvist');
      assert.equal(pauseOf(b, c), wait);
      s.close();
    }
    c.now += 10 * 60 * 1000;
    await giveUp(b, server, 'tilbud-afvist');
    assert.equal(pauseOf(b, c), 0);
  } finally { stop(b); }
});

test('10.12 b: a healthy local pairing has no pause', async () => {
  const b = lavBro();
  const s = await b.aabn(PORT, localServer(b));
  try {
    await venteTil(() => b.forb(s)?.tilstand === 'bevist', 6000);
    assert.equal(runInContext(`afvisteIndtil.has(${PORT}) || (typeof opgivet !== 'undefined' && opgivet.has(${PORT}))`, b.ctx), false);
  } finally { s.close(); b.stop(); }
});
