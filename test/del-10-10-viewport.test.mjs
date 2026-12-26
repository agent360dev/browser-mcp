import { test, describe, beforeEach } from 'node:test';
import { assertExtensionMirrors } from './del-10-10-spejle.mjs';
import assert from 'node:assert/strict';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';

assertExtensionMirrors();
for (const kilde of ['extension/background.js', 'mcp-server/extension/background.js']) {
describe(kilde, () => {
beforeEach(() => assertExtensionMirrors());

// Header bytes suffice: the production function only reads PNG IHDR dimensions.
function png(width, height) {
  const b = Buffer.alloc(33);
  b.write('IHDR', 12); b.writeUInt32BE(width, 16); b.writeUInt32BE(height, 20);
  return 'data:image/png;base64,' + b.toString('base64');
}
function setup({ width, height, dpr, scale = 1, applied = true, themeOnly = false, scrollbar = 0 }) {
  const u = indlaesUdvidelse({ kilde });
  const css = { clientWidth: width - scrollbar, clientHeight: height, scale };
  u.ctx.cdpSend = async () => ({ cssVisualViewport: css, visualViewport: { ...css,
    clientWidth: css.clientWidth * (applied && !themeOnly ? 1 : dpr) } });
  u.hent('emulering').set(1, themeOnly ? { color_scheme: 'dark', applied: true }
    : { width: Math.round(width * scale), height: Math.round(height * scale), device_scale_factor: dpr, mobile: true, applied });
  return u;
}
for (const dpr of [1, 2, 3]) {
  test(`emulated DPR ${dpr}: scaled mobile viewport uses page CSS coordinates`, async () => {
    const scale = 390 / 980;
    const u = setup({ width: 980, height: 844 / scale, dpr, scale });
    const vp = await u.hent('screenshotViewport')(1, png(390 * dpr, 844 * dpr));
    assert.equal(vp.css_width, 980);
    assert.equal(vp.css_height, 2121);
    assert.equal(vp.device_pixel_ratio, dpr, 'the page scale does not change window.devicePixelRatio');
    assert.equal(vp.image_width, 390 * dpr);
    assert.equal(vp.image_height, 844 * dpr);
  });
  test(`emulated DPR ${dpr}: responsive page remains unchanged`, async () => {
    const u = setup({ width: 390, height: 844, dpr });
    const vp = await u.hent('screenshotViewport')(1, png(390 * dpr, 844 * dpr));
    assert.equal(vp.css_width, 390);
    assert.equal(vp.css_height, 844);
    assert.equal(vp.device_pixel_ratio, dpr);
  });
}
test('scaled fractional DPR and another viewport size are not hard-coded', async () => {
  // Exact CSS metrics measured in Chrome 159: the PNG has already lost this fractional precision.
  const scale = 0.4204081594944, dpr = 2.625;
  const u = setup({ width: 980.0000610351562, height: 2176.456298828125, dpr, scale });
  const vp = await u.hent('screenshotViewport')(1, png(1082, 2402));
  assert.equal(vp.css_width, 981);
  assert.equal(vp.css_height, 2177);
  assert.equal(vp.device_pixel_ratio, dpr);
});
test('a classic scrollbar is included in the screenshot CSS width', async () => {
  const u = setup({ width: 1000, height: 600, scrollbar: 15, dpr: 2 });
  const vp = await u.hent('screenshotViewport')(1, png(2000, 1200));
  assert.equal(vp.css_width, 1000);
  assert.equal(vp.css_height, 600);
});
for (const config of [{ applied: false }, { themeOnly: true }]) {
  test(`inactive or theme-only emulation uses native metrics: ${JSON.stringify(config)}`, async () => {
    const u = setup({ width: 1000, height: 600, dpr: 2, scale: 0.5, ...config });
    const vp = await u.hent('screenshotViewport')(1, png(2000, 1200));
    assert.equal(vp.css_width, 1000);
    assert.equal(vp.css_height, 600);
    assert.equal(vp.device_pixel_ratio, 2);
  });
}
test('unavailable metrics and an exhausted budget still omit optional metadata', async () => {
  const u = indlaesUdvidelse({ kilde });
  u.ctx.cdpSend = async () => { throw new Error('unavailable'); };
  assert.equal(await u.hent('screenshotViewport')(1, png(390, 844)), undefined);
  assert.equal(await u.hent('screenshotViewport')(1, png(390, 844), 0), undefined);
});

});
}
