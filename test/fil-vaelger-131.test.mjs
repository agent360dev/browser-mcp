/**
 * #131 (arasmileska, 27/11-2026): browser_drop_file med en tekstvaelger svarede kun «Error: Uncaught». Vaelgeren gik direkte i
 * document.querySelector, som kaster paa «text=Add photo». Samme svaghed i browser_upload_file. filVaelger finder tekstmaalet
 * med browser_click's egen finder (klikMaal), maerker det midlertidigt og giver resten af vejen en CSS-vaelger; en ugyldig
 * CSS-vaelger svarer invalid-selector som de andre vaerktoejer.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';

const bg = readFileSync(new URL('../extension/background.js', import.meta.url), 'utf8');

function sele({ fundet = true, ugyldig = null } = {}) {
  const udtryk = [];
  const u = indlaesUdvidelse({ svar: {
    'debugger.attach': undefined,
    'debugger.getTargets': [{ tabId: 1, attached: true }],
    'debugger.sendCommand': (_m, metode, p) => {
      if (metode === 'Runtime.evaluate') { udtryk.push(p.expression); return { result: { value: fundet } }; }
      return {};
    },
    'scripting.executeScript': () => [{ result: ugyldig }],
  } });
  return { u, udtryk };
}

test('#131: en tekstvaelger findes med browser_click\'s finder og bliver til en CSS-vaelger', async () => {
  for (const [vaelger, tekst, tag] of [['text=Add photo', 'Add photo', null], ['button:text(Add photo)', 'Add photo', 'button']]) {
    const { u, udtryk } = sele();
    const v = await u.hent('filVaelger')(1, vaelger, 'trigger-not-found');
    assert.equal(v.svar, undefined, `${vaelger} gav et fejlsvar: ${JSON.stringify(v.svar)}`);
    assert.match(v.css, /^\[data-bmcp-fil-sel="__bmcp_fil_sel_[a-z0-9]+"\]$/, `${vaelger} gav ingen maerke-vaelger: ${v.css}`);
    assert.ok(v.merke, 'maerket mangler - det kan saa ikke fjernes bagefter');
    const e = udtryk.find((x) => x.includes('data-bmcp-fil-sel'));
    assert.ok(e, 'tekstmaalet blev aldrig soegt i siden');
    assert.ok(e.includes('function klikMaal'), 'tekstmaalet findes ikke med browser_click\'s finder');
    assert.ok(e.includes(JSON.stringify(tekst)) && e.includes(JSON.stringify(tag)), 'teksten eller tagget kom ikke med til finderen');
    assert.ok(!udtryk.some((x) => x.includes(`querySelector(${JSON.stringify(vaelger)})`)), 'tekstvaelgeren gik stadig raat i querySelector');
  }
});

test('#131: et tekstmaal, der ikke findes, svarer trigger-not-found med vaelgeren - ikke «Uncaught»', async () => {
  const { u } = sele({ fundet: false });
  const v = await u.hent('filVaelger')(1, 'text=Findes ikke', 'trigger-not-found');
  // Objekter fra selens VM har en anden prototype - sammenlign indholdet.
  assert.deepEqual(JSON.parse(JSON.stringify(v.svar)), { ok: false, error: 'trigger-not-found', detail: 'text=Findes ikke' });
});

test('#131: en ugyldig CSS-vaelger svarer invalid-selector, og en gyldig gaar uaendret videre', async () => {
  const { u } = sele({ ugyldig: "'a[' is not a valid selector" });
  const v = await u.hent('filVaelger')(1, 'a[', 'trigger-not-found');
  assert.equal(v.svar?.error, 'invalid-selector', `en ugyldig vaelger gav ${JSON.stringify(v)}`);
  const g = sele();
  const ok = await g.u.hent('filVaelger')(1, '#f_btn', 'trigger-not-found');
  assert.deepEqual(JSON.parse(JSON.stringify(ok)), { css: '#f_btn', merke: null }, 'en gyldig CSS-vaelger blev aendret');
  assert.equal(g.udtryk.length, 0, 'en CSS-vaelger maa ikke koste et ekstra kald i siden');
});

test('#131: drop_file og upload_file bruger filVaelger og fjerner maerket igen', () => {
  const drop = bg.slice(bg.indexOf("case 'drop_file'"), bg.indexOf("case 'drop_file'") + 900);
  assert.match(drop, /filVaelger\(tab\.id, params\.selector \|\| 'body', 'trigger-not-found'\)/, 'drop_file bruger ikke filVaelger');
  assert.match(drop, /finally \{ await fjernFilMaerke\(tab\.id, v\); \}/, 'drop_file fjerner ikke maerket');
  const i = bg.indexOf("case 'upload_file'");
  const up = bg.slice(i, bg.indexOf("case 'reload_extension'", i));
  assert.match(up, /filVaelger\(tab\.id, raaVaelger, 'trigger-not-found'\)/, 'upload_file bruger ikke filVaelger');
  assert.match(up, /finally \{\s*await fjernFilMaerke\(tab\.id, fv\);/, 'upload_file fjerner ikke maerket');
});

// The refusal used to be lost once (24/12): the target did not exist, and the file went on to a null selector.
test('#131: drop_file paa et maal, der ikke findes, svarer trigger-not-found og roerer ingen fil', async () => {
  const kald = [];
  const u = indlaesUdvidelse({ svar: {
    'debugger.attach': undefined,
    'debugger.getTargets': [{ tabId: 1, attached: true }],
    'debugger.sendCommand': (_m, metode) => { kald.push(metode); return metode === 'Runtime.evaluate' ? { result: { value: false } } : {}; },
    'tabs.get': { id: 1, windowId: 1, active: true, status: 'complete', url: 'https://shop.example/', title: 'x' },
    'scripting.executeScript': () => [{ result: null }],
  } });
  const session = u.hent('getSession')(9876);
  session.tabIds.add(1);
  session.activeTabId = 1;
  const svar = await u.hent('dispatchMetode')(9876, 'drop_file', { selector: 'text=Findes ikke', files: ['/x/a.png'] }, Date.now(), null, null);
  assert.deepEqual(JSON.parse(JSON.stringify(svar)), { ok: false, error: 'trigger-not-found', detail: 'text=Findes ikke' });
  assert.ok(!kald.includes('DOM.setFileInputFiles'), 'filen blev lagt i et felt, selv om maalet ikke fandtes');
});

// F7 (24/12): the page's own chooser had opened, Chrome was slow to confirm the files, and the deadline then sent a simulated drop on top.
test('drop_file: naar siden har aabnet sin filvaelger, sender en frist aldrig et ekstra drop', async () => {
  for (const aabner of [true, false]) {
    const kald = [];
    let u;
    u = indlaesUdvidelse({ svar: {
      'debugger.attach': undefined, 'debugger.getTargets': [{ tabId: 1, attached: true }], 'tabs.get': { id: 1, url: 'https://shop.example/', windowId: 1 },
      'debugger.sendCommand': (_m, metode, p = {}) => {
        kald.push(metode);
        if (metode === 'DOM.resolveNode') return { object: { objectId: 'felt' } };
        if (metode === 'DOM.setFileInputFiles') return new Promise(() => {});
        return {};
      },
    } });
    const rigtig = setTimeout;
    u.ctx.setTimeout = (f, ms, ...r) => rigtig(f, Math.ceil(ms / 100), ...r);
    u.ctx.resolveElement = async () => ({ x: 1, y: 1 });
    u.ctx.debuggerClick = async () => { if (aabner) u.fyr('debugger.onEvent', { tabId: 1 }, 'Page.fileChooserOpened', { backendNodeId: 5, mode: 'selectSingle' }); };
    const r = await u.hent('interceptFileChooser')(1, '#knap', ['/x/a.png']);
    if (!aabner) { assert.equal(r, null, 'uden filvaelger proeves den naeste vej'); continue; }
    assert.ok(kald.includes('DOM.setFileInputFiles'));
    assert.equal(r?.ok, false, 'null sender kalderen videre til et simuleret drop');
    assert.equal(r.error, 'file-chooser-unconfirmed');
    assert.equal(r.maybe_landed, true);
  }
});

// F14 (24/12): the click on the target was a link, so the file was dropped on the page that came after it.
test('drop_file: skifter klikket side, faar den nye side ikke filen', async () => {
  for (const skifter of [true, false]) {
    let loader = 'foer'; const slip = [];
    const u = indlaesUdvidelse({ svar: {
      'debugger.attach': undefined, 'debugger.getTargets': [{ tabId: 1, attached: true }],
      'tabs.get': () => ({ id: 1, url: loader === 'foer' ? 'https://shop.example/a' : 'https://shop.example/b', title: 'Shop', windowId: 1 }),
      'debugger.sendCommand': (_m, metode, p = {}) => {
        if (metode === 'Page.getFrameTree') return { frameTree: { frame: { id: 'top', loaderId: loader } } };
        if (metode === 'Runtime.evaluate') return { result: { value: p.expression.includes('data-bmcp-drop-tag') ? '{"found":false}' : '[]' } };
        return {};
      },
    } });
    u.ctx.interceptFileChooser = async () => { if (skifter) loader = 'efter'; return null; };
    u.ctx.slipFiler = async (_t, _s, f) => { slip.push(f); return { ok: true, method: 'simulated-drop' }; };
    const r = await u.hent('dropFileOnTarget')(1, '#link', ['/x/a.png']);
    if (!skifter) { assert.equal(r.ok, true, `uden sideskift slippes filen: ${JSON.stringify(r)}`); assert.equal(slip.length, 1); continue; }
    assert.equal(slip.length, 0, 'filen blev sluppet paa den nye side');
    assert.equal(r.ok, false); assert.equal(r.error, 'page-changed'); assert.equal(r.maybe_landed, true);
    assert.equal(r.url, 'https://shop.example/b', 'svaret siger ikke, hvor fanen er nu');
  }
});
