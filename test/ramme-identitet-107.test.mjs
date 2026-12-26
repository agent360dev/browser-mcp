import './spejl-107.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';

// The real dispatcher, persistent session storage, and a counted boundary to page code.
// Real Chrome covers actual frame writes and reads in laesevaerktoejer-107.mjs.
function fixture() {
  const tab = { id: 1, url: 'https://frame.example/', active: true, windowId: 1 };
  const state = { frames: [
    { frameId: 0, documentId: 'top', parentFrameId: -1, url: tab.url },
    { frameId: 7, documentId: 'old', parentFrameId: 0, url: 'about:srcdoc' },
    { frameId: 9, documentId: 'survivor', parentFrameId: 0, url: 'about:srcdoc' },
  ], stored: {}, sent: [], lookups: 0, cleaned: 0, race: false };
  const u = indlaesUdvidelse({ svar: {
    'tabs.get': tab, 'tabs.query': [tab],
    'storage.session.get': key => ({ [key]: state.stored[key] }),
    'storage.session.set': value => Object.assign(state.stored, structuredClone(value)),
    'webNavigation.getAllFrames': () => structuredClone(state.frames),
    'webNavigation.getFrame': ({ frameId }) => state.frames.find(f => f.frameId === frameId),
  } });
  const session = { tabIds: new Set([1]), activeTabId: 1, groupId: 1, label: 'test', color: 'blue', gen: 1 };
  u.hent('sessions').set(9876, session);
  u.ctx.findFrameKontekst = async (_tab, _frames, selected) => {
    state.lookups++;
    if (state.race) state.frames.find(f => f.frameId === selected.frameId).documentId = 'replacement';
    return { kontekst: { documentId: selected.documentId }, adresse: selected.url,
      ryd: async () => { state.cleaned++; } };
  };
  u.ctx.koerAgentKode = async (_tab, code, context) => {
    state.sent.push({ code, context });
    return { ok: true, result: 'PAGE CONTENT' };
  };
  return { state, session, call: (method, params = {}) => u.hent('dispatch')(9876, method, params) };
}
function refused(r) {
  assert.equal(r.sent, false, JSON.stringify(r));
  assert.equal(r.error, 'frame-list-stale', JSON.stringify(r));
  assert.match(r.note, /browser_list_frames/);
  assert.equal(r.result, undefined);
}
for (const code of [undefined, 'window.changed = true']) {
  test('F3 stale document rejects ' + (code ? 'writing' : 'implicit reading'), async () => {
    const f = fixture();
    await f.call('list_frames');
    f.state.frames[1].documentId = 'replacement';
    refused(await f.call('select_frame', { frame_index: 1, code }));
    assert.equal(f.state.lookups, 0);
    assert.equal(f.state.sent.length, 0);
    await f.call('list_frames');
    assert.equal((await f.call('select_frame', { frame_index: 1, code })).ok, true);
    assert.equal(f.state.sent[0].context.documentId, 'replacement');
  });
}
test('F3 removed frame is rejected and surviving frame keeps its index', async () => {
  const f = fixture();
  await f.call('list_frames');
  f.state.frames.splice(1, 1);
  refused(await f.call('select_frame', { frame_index: 1 }));
  assert.equal(f.state.sent.length, 0);
  assert.equal((await f.call('select_frame', { frame_index: 2 })).ok, true);
  assert.equal(f.state.sent[0].context.documentId, 'survivor');
});
test('F3 changed connection rejects old indices until list_frames', async () => {
  const f = fixture();
  await f.call('list_frames');
  f.session.gen++;
  for (const code of [undefined, 'window.changed = true']) refused(await f.call('select_frame', { frame_index: 1, code }));
  assert.equal(f.state.lookups, 0);
  assert.equal(f.state.sent.length, 0);
  await f.call('list_frames');
  assert.equal((await f.call('select_frame', { frame_index: 1 })).ok, true);
});
test('F3 document change during context lookup sends neither read nor write', async () => {
  for (const code of [undefined, 'window.changed = true']) {
    const f = fixture();
    await f.call('list_frames');
    f.state.race = true;
    refused(await f.call('select_frame', { frame_index: 1, code }));
    assert.equal(f.state.lookups, 1);
    assert.equal(f.state.sent.length, 0);
    assert.equal(f.state.cleaned, 1);
  }
});
test('F3 first select creates a stable list for later calls', async () => {
  const f = fixture();
  assert.equal((await f.call('select_frame', { frame_index: 1 })).ok, true);
  f.state.frames[1].documentId = 'replacement';
  refused(await f.call('select_frame', { frame_index: 1 }));
  assert.equal(f.state.sent.length, 1);
});
