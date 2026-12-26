import './kopier-1014.mjs';
/**
 * 0.14-S18 (gennemgang 2 af 0.14, 18/12): kopiknappen (.copy) maa aldrig daekke kodetekst - hverken ved scrollLeft 0 eller rullet
 * til enden. Det gjorde den to steder:
 *  (a) paa telefon laa knappen i et 3rem hoejt stykke oeverst i pre, men er 2.75rem hoej fra 0.55rem under oeverkanten
 *      (@media (pointer:coarse) .copy{min-height:2.75rem}), saa den gik 3 px ind over foerste kodelinje;
 *  (b) over 40rem laa knappen absolut oven paa pre, og pre reserverede kun pladsen med padding-right (4.8rem). Padding i en
 *      rulle-boks holder kun plads helt ude til hoejre: ved scrollLeft 0 loeber en lang linje (vscode:mcp/install?… er 1646 px)
 *      hen under knappen. En knap, der skifter tekst til «Select & copy» (docs.js), er desuden bredere end 4.8rem.
 * Retten er strukturel: over 40rem er knappen en flex-soesken til pre (pre faar resten af bredden, knappens egen bredde afgoer
 * hvor meget), under 40rem ligger den i en stribe oeverst i pre, der er hoejere end knappen. Dette er en statisk proeve af
 * reglerne i docs/assets/docs.css. Geometrien kan desuden maales i en browser med Range.getClientRects
 * mod knappens rektangel ved forskellige bredder og ved baade rul 0 og maksimum.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const css = readFileSync(join(rod, 'docs/assets/docs.css'), 'utf8');

// Minimal CSS-laeser: [{ media, vaelgere, d: {egenskab: vaerdi}, nr }] i kildens raekkefoelge.
function regler(tekst) {
  const ud = []; const t = tekst.replace(/\/\*[\s\S]*?\*\//g, '');
  const gennemgaa = (s, media) => {
    let pos = 0;
    while (pos < s.length) {
      const o = s.indexOf('{', pos); if (o < 0) break;
      const sel = s.slice(pos, o).trim();
      let d = 1, j = o + 1; while (j < s.length && d) { if (s[j] === '{') d++; else if (s[j] === '}') d--; j++; }
      const krop = s.slice(o + 1, j - 1);
      if (sel.startsWith('@media')) gennemgaa(krop, sel.slice(6).trim().replace(/\s+/g, ''));
      else if (!sel.startsWith('@')) {
        const dekl = {};
        for (const x of krop.split(';')) { const k = x.indexOf(':'); if (k > 0) dekl[x.slice(0, k).trim()] = x.slice(k + 1).trim().replace(/\s*!important$/, ''); }
        ud.push({ media, vaelgere: sel.split(',').map((x) => x.trim()), d: dekl, nr: ud.length });
      }
      pos = j;
    }
  };
  gennemgaa(t, null);
  return ud;
}
const R = regler(css);

// Gaeldende vaerdi af en egenskab for en vaelger: sidste regel i kilden, hvis media er null eller i `medier`.
function vaerdi(vaelger, egenskab, medier = []) {
  const ramt = R.filter((r) => r.vaelgere.includes(vaelger) && (r.media === null || medier.includes(r.media)) && egenskab in r.d);
  return ramt.length ? ramt[ramt.length - 1].d[egenskab] : undefined;
}
const rem = (v, hvor) => { const m = /^(-?[\d.]+)rem$/.exec(String(v).trim()); assert.ok(m || v === '0', `${hvor}: forventede en rem-vaerdi, fik «${v}»`); return m ? parseFloat(m[1]) : 0; };
// padding/margin-genvej -> [top, hoejre, bund, venstre] i rem
function fire(v, hvor) {
  const d = String(v).trim().split(/\s+/).map((x) => rem(x, hvor));
  return d.length === 1 ? [d[0], d[0], d[0], d[0]] : d.length === 2 ? [d[0], d[1], d[0], d[1]] : d.length === 3 ? [d[0], d[1], d[2], d[1]] : d;
}

const SMAL = '(max-width:40rem)', BEROERING = '(pointer:coarse)';

test('kopiknap: kalibrering - reglerne findes i docs.css', () => {
  for (const v of ['.code', '.code pre', '.copy']) assert.ok(R.some((r) => r.vaelgere.includes(v) && r.media === null), `grundregel for ${v} mangler`);
  assert.ok(R.some((r) => r.media === SMAL && r.vaelgere.includes('.code pre')), `regel for .code pre under ${SMAL} mangler`);
  assert.ok(R.some((r) => r.media === BEROERING && r.vaelgere.includes('.copy')), `regel for .copy under ${BEROERING} mangler`);
});

test('kopiknap over 40rem: knappen er flex-soesken til pre, ikke lagt oven paa den', () => {
  assert.equal(vaerdi('.code', 'display'), 'flex', '.code skal vaere flex, saa knappen faar sin egen plads ved siden af pre');
  const pos = vaerdi('.copy', 'position');
  assert.ok(!pos || pos === 'static' || pos === 'relative', `.copy maa ikke vaere absolut over 40rem (position: ${pos}) - saa daekker den kode, der loeber hen under den`);
  assert.match(String(vaerdi('.code pre', 'flex')), /^1\b/, '.code pre skal tage resten af bredden (flex:1 …)');
  assert.equal(vaerdi('.code pre', 'min-width'), '0', '.code pre skal kunne blive smallere end sit indhold (min-width:0), ellers skubber lange linjer knappen ud');
});

test('kopiknap over 40rem: pre reserverer ikke plads med padding-right (den holder kun helt til hoejre i rulleboksen)', () => {
  const [, hoejre] = fire(vaerdi('.code pre', 'padding'), '.code pre padding');
  assert.ok(hoejre <= 1.2, `.code pre padding-right er ${hoejre}rem - en stor hoejre-padding er den gamle reservation, som lange linjer loeber ind under ved scrollLeft 0`);
});

test('kopiknap under 40rem: knappen ligger i en stribe oeverst, der er hoejere end knappen paa beroeringsskaerme', () => {
  const medier = [SMAL, BEROERING];
  assert.equal(vaerdi('.code .copy', 'position', medier) ?? vaerdi('.copy', 'position', medier), 'absolute', 'under 40rem skal knappen ligge i striben oeverst');
  const top = rem(vaerdi('.code .copy', 'top', medier) ?? vaerdi('.copy', 'top', medier), '.copy top');
  const hoejde = rem(vaerdi('.copy', 'min-height', medier), '.copy min-height (beroering)');
  const stribe = fire(vaerdi('.code pre', 'padding', [SMAL]), '.code pre padding under 40rem')[0];
  assert.ok(hoejde >= 2.75, `knappens minimumshoejde paa beroeringsskaerme er ${hoejde}rem (WCAG 2.5.8 kraever 44 px)`);
  assert.ok(stribe >= top + hoejde, `striben oeverst i pre er ${stribe}rem; knappen gaar til ${top} + ${hoejde} = ${top + hoejde}rem - den skal vaere mindst lige saa hoej`);
  const mr = fire(vaerdi('.code pre', 'margin', [SMAL]) ?? '0', '.code pre margin under 40rem')[1];
  assert.equal(mr, 0, 'under 40rem er der ingen hoejre-margen paa pre (knappen ligger over striben, ikke ved siden af)');
});

test('kopiknap under 40rem: .code er block og knappen absolut i striben (ikke et flex-barn, der faar kode ved siden af sig)', () => {
  // Under 40rem er koden under striben, saa en bredere knaptekst («Select & copy», docs.js) ikke kan ramme den.
  // Over 40rem er knappen flex-soesken, saa pre bliver smallere, naar knappen bliver bredere.
  const medier = [SMAL];
  const pos = vaerdi('.code .copy', 'position', medier) ?? vaerdi('.copy', 'position', medier);
  const disp = vaerdi('.code', 'display', medier);
  assert.ok(pos === 'absolute' && disp === 'block', `under 40rem: .copy er «${pos}» og .code «${disp}» - forventede absolute og block`);
});
