/**
 * 0.14-S15, S16 og S17 (gennemgang 2 af 0.14, 18/12): tre rester af S14, hvor installationstekstens orden og
 * «hent filerne foerst» ikke fulgte hinanden.
 *
 * S15: unpacked-afsnittet paa ALLE fire installationssider sender laeseren til «Navigate to ~/.browser-mcp/extension/».
 *      Mappen findes kun, hvis `npx @agent360/browser-mcp install` er koert (serveren opretter den ikke selv:
 *      autoUpdateExtension returnerer, hvis den mangler). Efter S14 staar kommandoen i Step 2, ikke foer unpacked-afsnittet,
 *      saa claude-code-siden sendte en unpacked-bruger til en mappe, der ikke findes. Cursor, VS Code og ZCode havde linjen.
 *      Proeven kraever, at «First get the extension files onto disk» og kommandoen staar FOER «Navigate to» i unpacked-afsnittet
 *      paa hver side, baade i kilden (content/) og i den genererede side (docs/docs/).
 * S16: the-long-version.md kalder sin orden «the same path» som README, men havde serveren som Step 1 og butikken som Step 2.
 *      README «## Install» har udvidelsen som 1 og serveren som 2. Proeven holder the-long-version i samme orden og lader hver
 *      «Step N»-henvisning i den pege paa det rigtige trin.
 * S17: Cursor-kortsvaret over «Step-by-step» sagde «paste that into mcp.json … reload Cursor, then load the Chrome extension
 *      once», altsaa serveren foer udvidelsen, modsat oversigten. Udvidelsen skal staa foerst.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const SIDER = ['claude-code', 'cursor', 'vscode', 'zcode'];
const les = (f) => readFileSync(join(rod, f), 'utf8');
const kilde = (p) => les(`content/browsermcp-docs-install-${p}.md`);
const side = (p) => les(`docs/docs/install-${p}/index.html`);

const INSTALL = 'npx @agent360/browser-mcp install';
const FOERST = 'First get the extension files onto disk';

// ---- S15 ------------------------------------------------------------------------------------------------------------------

// Unpacked-afsnittet: fra overskriften «Unpacked install (Developer mode)» til naeste overskrift/streg.
function unpackedMd(md) {
  const fra = md.search(/^### Unpacked install \(Developer mode\)\s*$/m);
  assert.ok(fra >= 0, 'afsnittet «Unpacked install (Developer mode)» mangler i kilden');
  const rest = md.slice(fra + 10);
  const til = rest.search(/^(#{1,3} |---\s*$)/m);
  return til < 0 ? md.slice(fra) : md.slice(fra, fra + 10 + til);
}
function unpackedHtml(html) {
  const fra = html.indexOf('<h3 id="unpacked-install-developer-mode">');
  assert.ok(fra >= 0, 'afsnittet «Unpacked install (Developer mode)» mangler paa siden');
  const rest = html.slice(fra + 10);
  const til = rest.search(/<h[1-3][ >]|<hr>/);
  return til < 0 ? html.slice(fra) : html.slice(fra, fra + 10 + til);
}
function foerNavigate(sektion, navigerRe, hvor) {
  const nav = sektion.search(navigerRe);
  assert.ok(nav >= 0, `${hvor}: «Navigate to ~/.browser-mcp/extension/» mangler i unpacked-afsnittet`);
  const kommando = sektion.indexOf(INSTALL), sætning = sektion.indexOf(FOERST);
  assert.ok(sætning >= 0, `${hvor}: «${FOERST}» mangler i unpacked-afsnittet`);
  assert.ok(kommando >= 0, `${hvor}: «${INSTALL}» mangler i unpacked-afsnittet`);
  assert.ok(sætning < kommando && kommando < nav,
    `${hvor}: «${FOERST}» og kommandoen skal staa FOER «Navigate to ~/.browser-mcp/extension/» (saetning ${sætning}, kommando ${kommando}, navigate ${nav})`);
}

for (const p of SIDER) {
  test(`install-${p} (kilde): unpacked-afsnittet henter filerne (${INSTALL}) foer «Navigate to ~/.browser-mcp/extension/»`, () => {
    foerNavigate(unpackedMd(kilde(p)), /Navigate to `~\/\.browser-mcp\/extension\/`/, `content/browsermcp-docs-install-${p}.md`);
  });
  test(`install-${p} (genereret side): unpacked-afsnittet henter filerne (${INSTALL}) foer «Navigate to ~/.browser-mcp/extension/»`, () => {
    foerNavigate(unpackedHtml(side(p)), /Navigate to <code[^>]*>~\/\.browser-mcp\/extension\/<\/code>/, `docs/docs/install-${p}/index.html`);
  });
}

// ---- S16 ------------------------------------------------------------------------------------------------------------------

// Hvad et trin er, ud fra det foerste ord: «Add the … extension» = udvidelse, «Register the …» = server.
const trinArt = (t) => (/^Add\b/i.test(t) && /extension/i.test(t) ? 'udvidelse' : /^Register\b/i.test(t) ? 'server' : 'ukendt');

function readmeOrden() {
  const r = les('README.md');
  const fra = r.indexOf('\n## Install');
  assert.ok(fra >= 0, 'README «## Install» mangler');
  const til = r.indexOf('\n## ', fra + 5);
  return [...r.slice(fra, til).matchAll(/^(\d)\. (.+)$/gm)].map((m) => ({ nr: Number(m[1]), art: trinArt(m[2]) }));
}
function langOrden(md) {
  return [...md.matchAll(/^### Step (\d+): (.+)$/gm)].map((m) => ({ nr: Number(m[1]), titel: m[2], art: trinArt(m[2]) }));
}

test('the-long-version: samme orden som README «## Install» (udvidelsen fra butikken 1, serveren 2)', () => {
  const r = readmeOrden(), l = langOrden(les('content/the-long-version.md'));
  assert.deepEqual(r.map((x) => x.art), ['udvidelse', 'server'], 'README «## Install» skal have udvidelsen som 1 og serveren som 2');
  assert.deepEqual(l.map((x) => x.nr), [1, 2], 'the-long-version skal have Step 1 og Step 2 i raekkefoelge');
  assert.deepEqual(l.map((x) => x.art), r.map((x) => x.art),
    `README: ${r.map((x) => `${x.nr} ${x.art}`).join(' | ')} - the-long-version: ${l.map((x) => `Step ${x.nr} ${x.titel} [${x.art}]`).join(' | ')}`);
});

test('the-long-version: hver «Step N»-henvisning peger paa det trin, den handler om', () => {
  const md = les('content/the-long-version.md');
  const nrFor = Object.fromEntries(langOrden(md).map((x) => [x.art, x.nr]));
  const tekst = md.replace(/^#{1,6} .*$/gm, ' ');
  const HENVISNINGER = [
    [/Instead of the store in Step (\d)/dg, 'udvidelse'],
    [/restart Claude Code, as in Step (\d)/dg, 'server'],
    [/This replaces Step (\d) only/dg, 'server'],
    [/still need the extension from Step (\d)/dg, 'udvidelse'],
  ];
  const daekket = new Map();
  for (const [mon, art] of HENVISNINGER) for (const m of tekst.matchAll(mon)) daekket.set(m.indices[1][0], { art, nr: Number(m[1]), tekst: m[0] });
  const fund = [...tekst.matchAll(/\bStep (\d)/g)];
  assert.ok(fund.length >= 2, `forventede mindst 2 trinhenvisninger i the-long-version, fandt ${fund.length}`);
  for (const m of fund) {
    const h = daekket.get(m.index + m[0].length - 1);
    assert.ok(h, `ukendt trinhenvisning (ret HENVISNINGER i testen, naar du har vurderet den): «${tekst.slice(Math.max(0, m.index - 40), m.index + 40)}»`);
    assert.equal(h.nr, nrFor[h.art], `«${h.tekst}» skal pege paa trinnet «${h.art}» (${nrFor[h.art]})`);
  }
});

test('the-long-version: den offentlige kopi i docs/ er den genererede kopi af kilden', () => {
  assert.equal(les('docs/the-long-version.md'), les('content/the-long-version.md'));
});

// ---- S17 ------------------------------------------------------------------------------------------------------------------

// Kortsvaret er afsnittet lige efter konfigurationsblokken; det slutter med «- done.» og fortsaetter med «51 browser tools».
function kortsvar(tekst, hvor) {
  const til = tekst.indexOf('51 browser tools, your actual cookies');
  assert.ok(til >= 0, `${hvor}: kortsvaret («51 browser tools, your actual cookies …») mangler`);
  const fra = Math.max(tekst.lastIndexOf('```', til), tekst.lastIndexOf('</pre>', til), tekst.lastIndexOf('</div>', til));
  return tekst.slice(fra, til).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
}
function udvidelseFoerServer(tekst, hvor) {
  const ks = kortsvar(tekst, hvor);
  const udv = ks.search(/Chrome extension/), server = ks.search(/mcp\.json/), genstart = ks.search(/reload Cursor/);
  assert.ok(udv >= 0 && server >= 0 && genstart >= 0, `${hvor}: kortsvaret skal nævne udvidelsen, mcp.json og genstart af Cursor: «${ks}»`);
  assert.ok(udv < server && udv < genstart, `${hvor}: kortsvaret skal nævne udvidelsen FOER serveren (mcp.json) og genstarten: «${ks}»`);
}

test('install-cursor (kilde): kortsvaret nævner udvidelsen før serveren', () => {
  udvidelseFoerServer(kilde('cursor'), 'content/browsermcp-docs-install-cursor.md');
});
test('install-cursor (genereret side): kortsvaret nævner udvidelsen før serveren', () => {
  udvidelseFoerServer(side('cursor'), 'docs/docs/install-cursor/index.html');
});
test('ingen installationsside siger «then load the Chrome extension» efter serveren (den gamle orden)', () => {
  for (const p of SIDER) for (const [t, hvor] of [[kilde(p), `content/…install-${p}.md`], [side(p), `docs/docs/install-${p}`]]) {
    assert.ok(!/reload \w+, then load the Chrome extension/i.test(t), `${hvor}: «…, then load the Chrome extension» er den gamle orden`);
  }
});
