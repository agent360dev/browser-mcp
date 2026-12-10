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
