import { test, beforeEach } from 'node:test';
import { assertMirrors } from './klik-10-4-spejl.mjs';
beforeEach(assertMirrors);
import assert from 'node:assert/strict';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';

function harness({ error, gone = false, lookupFails = false } = {}) {
  const tab = { id: 1, url: 'https://example.test/', windowId: 1, active: true };
  let after = false, fallback = 0;
  const u = indlaesUdvidelse({ svar: {
    'tabs.get': () => { if (after && gone) throw new Error('No tab with given id 1.'); if (after && lookupFails) throw new Error('Temporary service failure'); return tab; },
    'tabs.query': [tab], 'debugger.attach': undefined, 'debugger.detach': undefined,
    'debugger.getTargets': [{ tabId: 1, attached: true }],
    'debugger.sendCommand': () => ({ result: { value: null } }),
  } });
  u.hent('sessions').set(9876, { tabIds: new Set([1]), activeTabId: 1, groupId: 1, label: 'test', color: 'blue' });
  u.ctx.resolveElement = async () => ({ x: 10, y: 10, tag: 'BUTTON' });
  u.ctx.debuggerClick = async () => { after = true; if (error) throw error; return { landed: false, fallbackFired: false, intetMaal: true }; };
  u.ctx.scriptingClick = async () => { fallback++; return { ok: false, reason: 'not_found' }; };
  return { u, run: method => u.hent('dispatch')(9876, method, method === 'click' ? { selector: '#target' } : { x: -1, y: 100 }), fallback: () => fallback };
}
for (const method of ['click', 'click_xy']) {
  for (const sent of [false, true]) test(`${method}: closed tab preserves whether the press was sent (${sent})`, async () => {
    const error = new Error('Debugger attach failed after 3 attempts'); if (sent) error.trykSendt = true;
    const h = harness({ error, gone: true }); const r = await h.run(method);
    assert.equal(r.error, 'tab-closed'); assert.equal(r.ok, false);
    assert.equal(r.landed, sent ? null : false); assert.equal(r.maybe_landed, sent);
    assert.equal(h.fallback(), 0, 'must not attempt a second click on a closed tab');
    assert.match(r.note, /closed/i); assert.doesNotMatch(r.note, /restart Chrome/i);
  });
  test(`${method}: a failed tab lookup is not evidence that the tab closed`, async () => {
    const error = new Error('transport lost'); error.trykSendt = true;
    const h = harness({ error, lookupFails: true }); const r = await h.run(method);
    assert.notEqual(r.error, 'tab-closed'); assert.equal(r.maybe_landed, true);
  });
  test(`${method}: live tab keeps the post-send uncertainty and never clicks again`, async () => {
    const error = new Error('Debugger detached'); error.trykSendt = true;
    const h = harness({ error }); const r = await h.run(method);
    assert.notEqual(r.error, 'tab-closed'); assert.equal(r.maybe_landed, true); assert.equal(h.fallback(), 0);
  });
}
test('click_xy: no hit has a useful explanation', async () => {
  const h = harness(); const r = await h.run('click_xy');
  assert.equal(r.ok, false); assert.equal(r.landed, false);
  assert.match(r.note || '', /no element|outside/i); assert.match(r.note || '', /CSS|viewport/i);
});
test('click: an open tab still uses its existing debugger fallback', async () => {
  const h = harness({ error: new Error('Debugger attach failed after 3 attempts') });
  h.u.ctx.scriptingClick = async () => ({ ok: true, landed: true, tag: 'BUTTON' });
  const r = await h.run('click'); assert.equal(r.ok, true); assert.equal(r.method, 'scripting-fallback');
});
