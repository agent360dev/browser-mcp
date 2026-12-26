import './del-10-1-mirrors.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { broModel } from './hjaelp/bro-model.mjs';

// Real close/release functions; only the transport is replaced, no sockets needed.
for (const outcome of ['dialog-open', 'tab-not-closed', 'tab-closing', 'remaining', 'lost-connection', 'throw', 'malformed', 'closed']) {
  test(`F3 partition close is truthful: ${outcome}`, async () => {
    const m = broModel({ BROWSER_MCP_BASE_PORT: '22000', BROWSER_MCP_MAX_PORT: '22004' });
    const calls = [];
    try {
      m.k(`var b = lavBane('p1', false); b.activePort = 22001; baner.add(b);
        partitioner.set('p1', { id: 'p1', bane: b, brugt: true, klar: true, lukket: false });`);
      m.ctx.activeConnection = () => outcome === 'lost-connection' ? null : {};
      let lists = 0;
      m.ctx.sendTilBane = async (bane, method) => {
        calls.push(method);
        if (outcome === 'throw') throw new Error('transport failed');
        if (method === 'list_tabs') {
          if (outcome === 'malformed') return {};
          return { tabs: ++lists === 1 || outcome !== 'closed' ? [{ id: 1 }] : [] };
        }
        return outcome === 'closed' || outcome === 'remaining' ? { ok: true } : { ok: false, error: outcome, sent: false };
      };
      const r = await m.k("lukPartition('p1')");
      if (outcome === 'closed') {
        assert.equal(r.ok, true); assert.equal(r.tabs_closed, true); assert.equal(r.port_released, true);
        assert.equal(m.k('b.activePort'), null);
      } else {
        assert.equal(r.ok, false, JSON.stringify(r));
        assert.equal(r.port_released, false);
        assert.notEqual(r.tabs_closed, true);
        assert.equal(m.k('b.activePort'), 22001);
        assert.equal(m.k('b.lukket'), false);
        assert.equal(m.k("partitioner.get('p1').lukket"), false);
        assert.equal(m.k('baner.has(b)'), true);
        assert.equal(m.k("baneForKald('p1') === b"), true);
        assert.doesNotMatch(r.note, /is closed and its port is free|closes them by itself/);
      }
      assert.ok(calls.filter(x => x === 'close_tab').length <= 1);
    } finally { m.luk(); }
  });
}

test('F3 a blocked close tells waiting callers the truth and allows a later retry', async () => {
  const m = broModel({ BROWSER_MCP_BASE_PORT: '22000', BROWSER_MCP_MAX_PORT: '22004' });
  try {
    m.k(`var b = lavBane('p1', false); b.activePort = 22001; baner.add(b);
      partitioner.set('p1', { id: 'p1', bane: b, brugt: true, klar: true, lukket: false });`);
    let pendingReply;
    m.ctx.reply = e => { pendingReply = e.svar; };
    m.k(`pending.set(99, { bane: b, timer: null, reject: reply });`);
    m.ctx.activeConnection = () => ({});
    let release, lists = 0;
    m.ctx.sendTilBane = async (bane, method) => {
      if (method === 'list_tabs') {
        if (++lists === 1) await new Promise(r => { release = r; });
        return { tabs: [{ id: 1 }] };
      }
      return { ok: false, error: 'dialog-open', sent: false };
    };
    const closing = m.k("lukPartition('p1')");
    assert.throws(() => m.k("baneForKald('p1')"), e => e.svar?.error === 'partition-closing' && e.svar.sent === false);
    await assert.rejects(m.k("lukPartition('p1')"), e => e.svar?.error === 'partition-closing');
    assert.equal(pendingReply.error, 'partition-closing');
    assert.equal(pendingReply.sent, true);
    assert.doesNotMatch(pendingReply.note, /was closed|is closed/);
    assert.equal(m.k('pending.size'), 0);
    release();
    assert.equal((await closing).error, 'partition-not-closed');
    assert.equal(m.k("baneForKald('p1') === b"), true);
    m.ctx.sendTilBane = async () => ({ tabs: [] });
    const retried = await m.k("lukPartition('p1')");
    assert.equal(retried.ok, true);
    assert.equal(retried.port_released, true);
    assert.equal(retried.tabs_closed, true);
  } finally { m.luk(); }
});

test('F3 a partition whose port is already released can be closed, and the answer does not claim that it keeps a port', async () => {
  const m = broModel({ BROWSER_MCP_BASE_PORT: '22000', BROWSER_MCP_MAX_PORT: '22004' });
  try {
    m.k(`var b = lavBane('p1', false); baner.add(b);
      partitioner.set('p1', { id: 'p1', bane: b, brugt: true, klar: true, lukket: false });`);
    m.ctx.activeConnection = () => null;
    const r = await m.k("lukPartition('p1')");
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.port_released, false);
    assert.equal(r.tabs_closed, 'unknown');
    assert.match(r.note, /could not be asked about its tabs/);
    assert.equal(m.k('baner.has(b)'), false);
  } finally { m.luk(); }
});
