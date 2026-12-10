/**
 * Popuppens opbygning: hvert id, popup.js slaar op, findes i popup.html; stjerne-linjen er skjult i CSS'en, til den faar .show;
 * den staar efter 1.35-blokkene (parring, stop, optagelse) og foer opsaetningen; og den ligger ikke inde i en skjult beholder.
 *
 * Findes fordi (panelets runde 2 paa kandidat-12, 9/12-2026): fire fejl overlevede alle 8 popup-proever - stjernen flyttet foran
 * parringen (MQ1), de 7 .star-linjer i CSS'en tabt (MQ4: stjernen vises altid, og «×» goer intet synligt), stjernen inde i det skjulte
 * #pair (MQ5) og id'et stavet om i html'en (MQ7). Proeverne koerer popup.js i en vm-attrap, som laver et element for hvert id, der slaas
 * op - derfor saa ingen af dem html'en. Tjekkene her laeser html'en selv, og kalibreringen nederst fodrer dem netop de fire fejl.
 *
 * Kun laesning af de to kopier (extension/ og mcp-server/extension/, som release-coherence holder byte-ens).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const laes = (sti) => readFileSync(fileURLToPath(new URL(sti, import.meta.url)), 'utf8');
const KOPIER = ['../extension/', '../mcp-server/extension/'];

const TOMME = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);

/** Kommentarer, <style> og <script> blankes med mellemrum af samme laengde, saa positionerne passer. */
function blank(html) {
  return html.replace(/<!--[\s\S]*?-->|<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, (m) => ' '.repeat(m.length));
}

/** Forfaedrene (aabne tags) ved positionen pos, yderst foerst. */
function forfaedre(html, pos) {
  const ren = blank(html).slice(0, pos);
  const stak = [];
  for (const m of ren.matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9-]*)([^>]*)>/g)) {
    const [, slut, navn, attr] = m;
    const n = navn.toLowerCase();
    if (slut) { const i = stak.map((e) => e.navn).lastIndexOf(n); if (i >= 0) stak.length = i; continue; }
    if (TOMME.has(n) || /\/\s*$/.test(attr)) continue;
    stak.push({ navn: n, attr });
  }
  return stak;
}

const idPos = (html, id) => {
  const ren = blank(html);
  const alle = [...ren.matchAll(new RegExp(`<[a-zA-Z][^>]*\\sid="${id}"[^>]*>`, 'g'))];
  return { antal: alle.length, pos: alle.length ? alle[0].index : -1 };
};

/** Alle fejl i popuppens opbygning som en liste; tom = i orden. */
export function opbygningsfejl(html, js) {
  const fejl = [];
  // MQ7: hvert id, popup.js slaar op, staar praecis én gang i html'en.
  const ids = [...new Set([...js.matchAll(/getElementById\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]))];
  if (ids.length === 0) fejl.push('popup.js slaar ingen id op - proeven maaler intet');
  for (const id of ids) {
    const { antal } = idPos(html, id);
    if (antal !== 1) fejl.push(`id «${id}» staar ${antal} gange i popup.html (popup.js slaar det op)`);
  }
  // MQ4: .star er skjult, til den faar .show.
  const css = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join('\n');
  if (!/(^|[\s}])\.star\s*\{[^}]*display\s*:\s*none/.test(css)) fejl.push('CSS: .star { display: none } mangler - stjernen vises altid');
  if (!/(^|[\s}])\.star\.show\s*\{[^}]*display\s*:\s*block/.test(css)) fejl.push('CSS: .star.show { display: block } mangler - stjernen kan ikke vises');
  // MQ1: raekkefoelgen parring -> stop -> optagelse -> stjerne -> opsaetning.
  const orden = ['pair', 'stopbar', 'recording', 'starHint', 'setup'];
  const pos = orden.map((id) => idPos(html, id).pos);
  if (pos.some((p) => p < 0)) fejl.push(`et af ${orden.join(', ')} mangler i popup.html`);
  else for (let i = 1; i < pos.length; i++) {
    if (pos[i] < pos[i - 1]) fejl.push(`raekkefoelgen: «${orden[i]}» staar foer «${orden[i - 1]}»`);
  }
  // MQ5: stjernen ligger ikke inde i en beholder, der er skjult, naar popuppen aabner.
  const s = idPos(html, 'starHint').pos;
  if (s >= 0) {
    for (const f of forfaedre(html, s)) {
      if (/(^|\s)hidden(\s|=|$)/.test(f.attr)) fejl.push(`stjernen ligger inde i et skjult <${f.navn}${f.attr}>`);
    }
  }
  return fejl;
}

for (const kopi of KOPIER) {
  test(`popuppens opbygning er hel (${kopi})`, () => {
    assert.deepEqual(opbygningsfejl(laes(`${kopi}popup.html`), laes(`${kopi}popup.js`)), []);
  });
}

// Kalibrering: de fire fejl fra panelets runde 2 skal hver give netop sin fejl. Bygget af den rigtige html, saa de foelger med.
const HTML = laes('../extension/popup.html');
const JS = laes('../extension/popup.js');
const STJERNE = HTML.match(/\n {2}<div class="star" id="starHint">[\s\S]*?\n {2}<\/div>\n/)?.[0];

test('kalibrering: stjerne-blokken findes, og den rigtige popup giver ingen fejl', () => {
  assert.ok(STJERNE, 'stjerne-blokken blev ikke fundet i popup.html - kalibreringen maaler intet');
  assert.deepEqual(opbygningsfejl(HTML, JS), []);
});

test('kalibrering MQ1: stjernen flyttet foran parringen bliver roed', () => {
  const m = HTML.replace(STJERNE, '\n').replace('\n  <!-- 1.35 (#188)', `${STJERNE}  <!-- 1.35 (#188)`);
  assert.notEqual(m, HTML);
  assert.deepEqual(opbygningsfejl(m, JS), ['raekkefoelgen: «starHint» staar foer «recording»']);
});

test('kalibrering MQ4: .star-linjerne i CSS\'en tabt bliver roed', () => {
  const m = HTML.split('\n').filter((l) => !/^\s*\.star[\s.{:]/.test(l)).join('\n');
  assert.ok(HTML.split('\n').length - m.split('\n').length >= 2, 'ingen .star-linjer fjernet - kalibreringen maaler intet');
  assert.deepEqual(opbygningsfejl(m, JS), ['CSS: .star { display: none } mangler - stjernen vises altid',
    'CSS: .star.show { display: block } mangler - stjernen kan ikke vises']);
});

test('kalibrering MQ5: stjernen inde i det skjulte #pair bliver roed', () => {
  const m = HTML.replace(STJERNE, '\n').replace('<div id="pair" hidden>\n', `<div id="pair" hidden>${STJERNE}`);
  assert.notEqual(m, HTML);
  assert.ok(opbygningsfejl(m, JS).some((f) => /skjult <div id="pair" hidden>/.test(f)), opbygningsfejl(m, JS).join(' | '));
});

test('kalibrering MQ7: id\'et stavet starhint i html\'en bliver roed', () => {
  const m = HTML.replace('id="starHint"', 'id="starhint"');
  assert.notEqual(m, HTML);
  assert.ok(opbygningsfejl(m, JS).some((f) => /id «starHint» staar 0 gange/.test(f)), opbygningsfejl(m, JS).join(' | '));
});
