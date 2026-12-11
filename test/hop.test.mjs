/**
 * Hop paa siden lander med indholdet i midten (Gustav 30/11-2026; samme regel som detdanskefolk.dk og gustavlouv.com).
 * Den rigtige maaling er browserproeven (rigtige museklik i hovedloes Chrome, computer og mobil), som ligger i husets plans;
 * her proeves (1) beregningen i docs/assets/hop.js med den AEGTE kode i en vm, og (2) at hver side i sitemappet indlaeser
 * filen med dens nuvaerende noegle - en side uden scriptet hopper med overskriften oeverst igen.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
const ren = (x) => JSON.parse(JSON.stringify(x));   // objekter fra en vm har en anden prototype

const rod = new URL('../', import.meta.url);
const kilde = readFileSync(new URL('docs/assets/hop.js', rod), 'utf8');

function indlaes() {
  const lyttere = {};
  const ctx = { document: { addEventListener: (t, f) => { lyttere[t] = f; }, querySelector: () => null, getElementById: () => null, body: {} },
    addEventListener: (t, f) => { lyttere['w:' + t] = f; }, location: { hash: '', href: 'https://browsermcp.dev/', origin: 'https://browsermcp.dev', pathname: '/', search: '' },
    getComputedStyle: () => ({ position: 'static', visibility: 'visible' }), performance: {}, requestAnimationFrame: (f) => f(), matchMedia: () => ({ matches: false }),
    scrollTo: () => {}, scrollY: 0, innerHeight: 800, URL };
  ctx.window = ctx;
  vm.runInNewContext(kilde, ctx);
  return { hop: ctx.bmcpHop, lyttere };
}

test('hop: kort indhold centreres i feltet under menuen; langt indhold faar browserens eget hop', () => {
  const { hop } = indlaes();
  // Skaermen 800 hoej, menuen 64: feltet er 736. Et afsnit paa 200 px, hvis top staar 1000 nede paa siden (rullet 0).
  const y = hop.maalY(0, { top: 1000, h: 200 }, 64, 800);
  assert.equal(y, 1000 - 64 - (736 - 200) / 2);
  // Efter rulningen staar afsnittets midte praecis midt i feltet.
  const midte = 1000 - y + 100;
  assert.equal(midte, 64 + 736 / 2);
  // Rullet halvvejs: samme maal paa siden.
  assert.equal(hop.maalY(500, { top: 500, h: 200 }, 64, 800), y);
  // Hoejere end feltet: intet (browserens hop med overskriften lige under menuen).
  assert.equal(hop.maalY(0, { top: 1000, h: 737 }, 64, 800), null);
  assert.equal(hop.maalY(0, { top: 1000, h: 736 }, 64, 800), 1000 - 64);
  // Aldrig over sidens top.
  assert.equal(hop.maalY(0, { top: 50, h: 100 }, 64, 800), 0);
});

test('hop: et afsnit ved sidens slutning faar praecis den plads under sidefoden, der mangler - og ellers ingen', () => {
  const tilfoejet = [];
  const mk = (scrollHeight) => {
    const el = { tagName: 'DIV', getBoundingClientRect: () => ({ top: 700, bottom: 900, height: 200 }) };
    const ctx = { document: { addEventListener: () => {}, querySelector: () => null, getElementById: (id) => (id === 'maal' ? el : ctx.__plads || null),
        documentElement: { scrollHeight }, body: { appendChild: (d) => { ctx.__plads = d; tilfoejet.push(d); } },
        createElement: () => ({ style: {}, setAttribute() {}, offsetHeight: 0 }) },
      addEventListener: () => {}, location: { hash: '', href: 'https://browsermcp.dev/', origin: 'https://browsermcp.dev', pathname: '/', search: '' },
      getComputedStyle: () => ({ position: 'static' }), performance: {}, requestAnimationFrame: (f) => f(), matchMedia: () => ({ matches: false }),
      scrollTo: () => {}, scrollY: 0, innerHeight: 800, URL };
    ctx.window = ctx;
    vm.runInNewContext(kilde, ctx);
    return ctx;
  };
  // Maalet: y = 700 - (800 - 200) / 2 = 400. Siden kan rulle til 1100 - 800 = 300: der mangler 100 px.
  const kort = mk(1100);
  kort.bmcpHop.hop('#maal', false);
  assert.equal(kort.__plads?.style.height, '100px', 'mellemrummet er ikke det, der manglede');
  // En lang side har plads nok: intet mellemrum.
  const lang = mk(3000);
  lang.bmcpHop.hop('#maal', false);
  assert.equal(lang.__plads, undefined, 'en side med plads nok fik et mellemrum');
});

test('hop: en overskrifts indhold er overskriften og det synlige efter den til naeste overskrift paa samme eller hoejere niveau', () => {
  const { hop } = indlaes();
  const el = (tag, top, h, ekstra = {}) => ({ tagName: tag, getBoundingClientRect: () => ({ top, bottom: top + h, height: h }), contains: () => false, checkVisibility: () => true, ...ekstra });
  const h2 = el('H2', 100, 40);
  const p1 = el('P', 150, 60), skjult = el('P', 220, 500, { checkVisibility: () => false }), h3 = el('H3', 230, 30), p2 = el('P', 270, 50), naeste = el('H2', 400, 40), efter = el('P', 450, 300);
  h2.closest = () => ({ querySelectorAll: () => [h2, p1, skjult, h3, p2, naeste, efter] });
  assert.deepEqual(ren(hop.blok(h2)), { top: 100, h: 220 }, 'indholdet skal vaere fra overskriften til foer naeste H2, kun det synlige');
  const div = el('DIV', 10, 77);
  assert.deepEqual(ren(hop.blok(div)), { top: 10, h: 77 }, 'et maal, der ikke er en overskrift, er sig selv');
});

test('hop: skip-linket og links til andre sider roeres ikke, og et klik med en modifier-tast heller ikke', () => {
  const { lyttere } = indlaes();
  let kaldt = 0;
  const k = (href, ekstra = {}) => lyttere.click({ target: { closest: () => ({ href, target: '' }) }, button: 0, ...ekstra });
  // getElementById svarer null i selen: naar hop alligevel kaldes, ses det paa decodeURIComponent-vejen - her taeller vi kun, at
  // klikket ikke kaster for de undtagne tilfaelde.
  for (const [href, ekstra] of [['https://browsermcp.dev/#main', {}], ['https://browsermcp.dev/docs/tools/#x', {}], ['https://browsermcp.dev/#x', { metaKey: true }], ['https://browsermcp.dev/#x', { button: 1 }]]) {
    assert.doesNotThrow(() => k(href, ekstra)); kaldt++;
  }
  assert.equal(kaldt, 4);
  assert.match(kilde, /hash === '#main'\) return;/, '«Skip to content» skal vaere undtaget');
  assert.match(kilde, /u\.pathname === location\.pathname && u\.search === location\.search/, 'et link til en anden side skal ikke centreres her (den side goer det selv ved indlaesning)');
  assert.match(kilde, /nav\.type === 'back_forward'\) return;/, 'tilbage-knappen maa ikke flytte siden');
});

test('hop: hver side i sitemappet indlaeser hop.js med filens nuvaerende noegle', () => {
  const noegle = createHash('sha256').update(readFileSync(new URL('docs/assets/hop.js', rod))).digest('hex').slice(0, 8);
  const sm = readFileSync(new URL('docs/sitemap.xml', rod), 'utf8');
  const sider = [...sm.matchAll(/<loc>https:\/\/browsermcp\.dev([^<]*)<\/loc>/g)].map((m) => m[1]);
  assert.ok(sider.length >= 40, `sitemappet har kun ${sider.length} sider`);
  const mangler = [];
  for (const s of sider) {
    const fil = s === '/' ? 'docs/index.html' : s.endsWith('.html') ? 'docs' + s : 'docs' + s.replace(/\/?$/, '/') + 'index.html';
    if (!existsSync(new URL(fil, rod))) { mangler.push(`${s}: ${fil} findes ikke`); continue; }
    const html = readFileSync(new URL(fil, rod), 'utf8');
    if (!html.includes(`<script src="/assets/hop.js?v=${noegle}"></script>`)) mangler.push(s);
  }
  assert.deepEqual(mangler, [], 'sider uden hop.js (eller med en gammel noegle) - koer scripts/generate-docs.py');
});
