/**
 * browser_screenshot when Chrome gives no picture (1.38).
 *
 * Measured in Chrome 159: the fallback capture (fromSurface: false) is always refused with "Only screenshots from surface are
 * allowed.". When the standard capture never answered either, the extension took the LAST error of the two, so the agent got that
 * sentence after 20 s instead of `window-covered`. The rule: a refused fallback never decides the answer; the standard capture's
 * own error does.
 *
 * The time limits are scaled down, in the same order as the real ones (first limit < Chrome's own limit < budget); the first test
 * checks that order on the real numbers.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';

const REFUSED = '{"code":-32000,"message":"Only screenshots from surface are allowed."}';
const never = () => new Promise(() => {});
const later = (ms, fn) => new Promise((ok, no) => setTimeout(() => { try { ok(fn()); } catch (e) { no(e); } }, ms));
const refuse = () => { throw new Error(REFUSED); };

function browser({ standard, fallback = refuse }) {
  const seen = { raised: false, captures: [] };
  const u = indlaesUdvidelse({ svar: {
    'debugger.attach': undefined,
    'debugger.getTargets': [{ tabId: 1, attached: true }],
    'tabs.get': { id: 1, url: 'https://agent.example', active: true, windowId: 9 },
    'tabs.query': [{ id: 1, url: 'https://agent.example', active: true, windowId: 9 }],
    'debugger.sendCommand': (_target, method, p) => {
      if (method !== 'Page.captureScreenshot') return {};
      const isFallback = p?.fromSurface === false;
      seen.captures.push(isFallback ? 'fallback' : 'standard');
      return (isFallback ? fallback : standard)(seen);
    },
    'windows.getLastFocused': { id: 9 },
    'windows.update': () => { seen.raised = true; },
    'tabs.update': undefined,
  } });
  u.hent('sessions').set(9876, { tabIds: new Set([1]), activeTabId: 1, groupId: 1, label: 't', color: 'blue' });
  return { u, seen };
}

const BUDGET = 6000;
async function shoot(setup, params = {}) {
  const { u, seen } = browser(setup);
  // The real numbers are 10 s, 20 s, 29.5 s and 8 s.
  u.ctx.skaermbilledeFrister = () => ({ foersteMs: 200, samletMs: BUDGET, haevMs: 2000 });
  const real = u.ctx.cdpFrist;
  u.ctx.cdpFrist = (method, p) => (method === 'Page.captureScreenshot' ? 1200 : real(method, p));
  const t0 = Date.now();
  const answer = await u.hent('dispatch')(9876, 'screenshot', params).catch((e) => ({ thrown: e.message }));
  return { answer, ms: Date.now() - t0, seen, u, text: JSON.stringify(answer).slice(0, 300) };
}
const untouched = ({ u }) => {
  assert.equal(u.optager.antal('windows.update'), 0, 'the window was raised without bring_to_front');
  assert.ok(!u.optager.kald.some((k) => k.sti === 'tabs.update' && k.args?.[1]?.active === true), 'the tab was switched without bring_to_front');
};

test('the scaled limits stand in the same order as the real ones', () => {
  const { u } = browser({ standard: never });
  const { foersteMs, samletMs, haevMs } = u.ctx.skaermbilledeFrister();
  const own = u.ctx.cdpFrist('Page.captureScreenshot', { format: 'png' });
  assert.ok(foersteMs < own && own < samletMs - haevMs, `${foersteMs} < ${own} < ${samletMs} - ${haevMs}`);
});

test('a: Chrome 159, the capture never answers: window-covered inside the budget, not the refusal of the fallback', async () => {
  const r = await shoot({ standard: never });
  assert.equal(r.answer.error, 'window-covered', r.text);
  assert.doesNotMatch(r.text, /Only screenshots from surface/);
  assert.match(String(r.answer.detail), /did not respond within/);
  assert.equal(r.answer.image, undefined);
  assert.ok(r.ms < BUDGET, `the answer took ${r.ms} ms of ${BUDGET}`);
  untouched(r);
});

test('a: Chrome 159, the capture answers "image readback failed": window-covered as well', async () => {
  const r = await shoot({ standard: () => { throw new Error('Unable to capture screenshot: image readback failed'); } });
  assert.equal(r.answer.error, 'window-covered', r.text);
  assert.match(String(r.answer.detail), /image readback failed/);
  untouched(r);
});

test('b: the standard capture comes late, but inside the budget: the picture is delivered', async () => {
  const r = await shoot({ standard: () => later(600, () => ({ data: 'LATE' })) });
  assert.match(String(r.answer.image), /LATE$/, r.text);
  assert.deepEqual(r.seen.captures, ['standard', 'fallback']);
  untouched(r);
});

test('c: a Chrome where the fallback works: its picture is delivered, without waiting for the standard capture', async () => {
  const r = await shoot({ standard: never, fallback: () => ({ data: 'FALLBACK' }) });
  assert.match(String(r.answer.image), /FALLBACK$/, r.text);
  assert.ok(r.ms < 1100, `waited ${r.ms} ms, so the standard capture's own limit (1200 ms) decided`);
  untouched(r);
});

for (const [name, standard, fallback] of [
  ['at once, and the fallback is refused', () => { throw new Error('CDP is down'); }, refuse],
  ['after the first limit, and the fallback is refused', () => later(600, () => { throw new Error('CDP is down'); }), refuse],
  ['at once, and the fallback never answers', () => { throw new Error('CDP is down'); }, never],
  ['after the first limit, and the fallback never answers', () => later(600, () => { throw new Error('CDP is down'); }), never],
]) {
  test(`d: another error of the standard capture ${name}: reported as it is`, async () => {
    const r = await shoot({ standard, fallback });
    assert.match(String(r.answer.thrown), /CDP is down/, r.text);
    assert.notEqual(r.answer.error, 'window-covered', r.text);
    untouched(r);
  });
}

test('e: Chrome 159 with a covered window: raised only with bring_to_front: true, and then the picture comes', async () => {
  const standard = (seen) => (seen.raised ? { data: 'RAISED' } : never());
  for (const params of [{}, { bring_to_front: false }]) {
    const no = await shoot({ standard }, params);
    assert.equal(no.answer.error, 'window-covered', no.text);
    untouched(no);
  }
  const yes = await shoot({ standard }, { bring_to_front: true });
  assert.match(String(yes.answer.image), /RAISED$/, yes.text);
  assert.ok(yes.u.optager.antal('windows.update') >= 1, 'the window was never raised');
});
