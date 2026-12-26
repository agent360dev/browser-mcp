import './docs-install-1015-common.mjs';
/**
 * 0.14-S14: paa de fire installationssider skal trinene staa i SAMME orden i oversigten («The whole thing, in four steps»)
 * og i «Step-by-step». Samlerens gennemlaesning 18/12 fandt, at oversigten sagde 1 = udvidelsen fra butikken, 2 = serveren,
 * 3 = genstart, mens «Step-by-step» havde Step 1 = serveren, Step 2 = butikken. En laeser, der fulgte «Step 1», installerede
 * serveren foerst og kom til butikken som trin 2, og hver henvisning («Instead of the store in Step 2», «Step 1 may already
 * be done», «config block from Step 1 above») fulgte den gamle orden.
 *
 * Tre ting holdes her:
 * 1. Orden: oversigtens trin = udvidelse, server, genstart, test; «Step-by-step» har de tre foerste i samme orden.
 * 2. Henvisninger: hver «Step N» i teksten (ikke overskrifterne) peger paa det trin, den handler om. Hver henvisning staar
 *    i tabellen HENVISNINGER; en ny, ukendt «Step N» fejler, saa nogen skal vurdere hvilket trin den meaner.
 * 3. Ankre: intet link i docs/, content/, README'erne eller llms-install.md peger paa et #step-…-anker, der ikke findes
 *    paa installationssiden (efter omnummereringen hedder ankrene f.eks. #step-1-add-the-extension-… og #step-2-register-…).
 * Prøverne laeser de genererede sider (docs/docs/install-*), saa en fejl i generatoren ogsaa fanges.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const SIDER = ['claude-code', 'cursor', 'vscode', 'zcode'];
const siden = (p) => readFileSync(join(rod, 'docs/docs', `install-${p}`, 'index.html'), 'utf8');

// Hvad et trin handler om, ud fra overskriften. Raekkefoelgen i if-kaeden er vigtig: «Start the server» er en genstart,
// ikke serverregistrering, og «Add the extension» maa ikke ramme «Add the MCP server».
function art(titel) {
  if (/extension/i.test(titel)) return 'udvidelse';
  if (/restart|reload|start the server|enabled/i.test(titel)) return 'genstart';
  if (/server/i.test(titel)) return 'server';
  if (/check|verify/i.test(titel)) return 'test';
  return 'ukendt';
}
const ORDEN = ['udvidelse', 'server', 'genstart', 'test'];

// Oversigten: <p><b>N - Titel.</b> mellem «The whole thing, in four steps» og det naeste <h2>.
function oversigt(html) {
  const fra = html.indexOf('<h2 id="the-whole-thing-in-four-steps">');
  assert.ok(fra >= 0, 'oversigten «The whole thing, in four steps» mangler');
  const til = html.indexOf('<h2', fra + 10);
  return [...html.slice(fra, til).matchAll(/<p><b>(\d+) - ([^<]*?)\.?<\/b>/g)].map((m) => ({ nr: Number(m[1]), titel: m[2], art: art(m[2]) }));
}

// «Step-by-step»: <h3 id="step-N-…">Step N - Titel</h3> mellem «Step-by-step install» og det naeste <h2>.
function trin(html) {
  const fra = html.indexOf('<h2 id="step-by-step-install');
  assert.ok(fra >= 0, 'afsnittet «Step-by-step install» mangler');
  const til = html.indexOf('<h2', fra + 10);
  return [...html.slice(fra, til).matchAll(/<h3 id="([^"]+)">Step (\d+) - ([^<]*)<\/h3>/g)]
    .map((m) => ({ id: m[1], nr: Number(m[2]), titel: m[3], art: art(m[3]) }));
}

for (const p of SIDER) {
  test(`install-${p}: oversigt og «Step-by-step» har trinene i samme orden (udvidelse, server, genstart)`, () => {
    const html = siden(p);
    const o = oversigt(html), t = trin(html);
    assert.deepEqual(o.map((x) => x.nr), [1, 2, 3, 4], 'oversigten skal have trin 1-4 i rækkefølge');
    assert.deepEqual(o.map((x) => x.art), ORDEN, `oversigten: ${o.map((x) => `${x.nr} ${x.titel} [${x.art}]`).join(' | ')}`);
    assert.deepEqual(t.map((x) => x.nr), [1, 2, 3], 'Step-by-step skal have Step 1-3 i raekkefoelge');
    assert.deepEqual(t.map((x) => x.art), o.slice(0, 3).map((x) => x.art),
      `oversigt: ${o.slice(0, 3).map((x) => x.titel).join(' | ')} - Step-by-step: ${t.map((x) => `Step ${x.nr} ${x.titel}`).join(' | ')}`);
  });
}

// Hvert «Step N» i teksten (overskrifterne fjernet) hoerer til en beskrivelse af, hvad trinnet er. Tallet SKAL vaere det
// trin, der har den art paa siden. De smaa «step N» (oversigten: «until step 4», «shown in step 2») tages med.
const HENVISNINGER = [
  [/Instead of the store in Step (\d)/dg, 'udvidelse'],
  [/you still need Step (\d);/dg, 'server'],
  [/if you only run Step (\d),/dg, 'server'],
  [/, you still need Step (\d)\./dg, 'udvidelse'],
  [/That is Step (\d) missing/dg, 'server'],
  [/command in Step (\d) and restart/dg, 'server'],
  [/so Step (\d) may already be done/dg, 'server'],
  [/block from Step (\d)/dg, 'server'],
  [/After you save the config \(Step (\d)\)/dg, 'server'],
  [/so Step (\d) is what wires it into ZCode/dg, 'server'],
  [/differ only in Step (\d) - how each client/dg, 'server'],
  [/extension once \(Step (\d)\)/dg, 'udvidelse'],
  [/Only Step (\d) - how you register/dg, 'server'],
  [/no badge until step (\d) - the server only takes a port/dg, 'test'],
  [/config shown in step (\d), URL-encoded/dg, 'server'],
  [/This replaces Step (\d), not Step \d/dg, 'server'],
  [/, not Step (\d) - the plugin/dg, 'udvidelse'],
  [/extension still comes from Step (\d)/dg, 'udvidelse'],
];

for (const p of SIDER) {
  test(`install-${p}: hver «Step N»-henvisning peger paa det rigtige trin`, () => {
    const html = siden(p);
    const nrFor = Object.fromEntries(oversigt(html).map((x) => [x.art, x.nr]));
    const tekst = html.replace(/<h[1-6][^>]*>.*?<\/h[1-6]>/gs, ' ').replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    const daekket = new Map();
    for (const [mon, kind] of HENVISNINGER) for (const m of tekst.matchAll(mon)) daekket.set(m.indices[1][0], { kind, nr: Number(m[1]), tekst: m[0] });
    const fund = [...tekst.matchAll(/\bstep (\d)/gi)];
    assert.ok(fund.length >= 4, `forventede mindst 4 trinhenvisninger paa siden, fandt ${fund.length}`);
    for (const m of fund) {
      const h = daekket.get(m.index + m[0].length - 1);
      assert.ok(h, `ukendt trinhenvisning (ret HENVISNINGER i testen, naar du har vurderet den): «${tekst.slice(Math.max(0, m.index - 40), m.index + 50)}»`);
      assert.equal(h.nr, nrFor[h.kind], `«${h.tekst}» skal pege paa trinnet «${h.kind}» (${nrFor[h.kind]})`);
    }
  });
}

// Ankre: link til #step-… paa en af de fire sider skal ramme et id, der findes der. Den bare «#step-…» (uden side) tjekkes
// kun i selve installationssiderne og i deres kilder; i andre sider hoerer den til dem selv.
function filer(mappe, ud = []) {
  for (const n of readdirSync(mappe)) {
    if (n === 'node_modules' || n === '.git') continue;
    const f = join(mappe, n);
    if (statSync(f).isDirectory()) filer(f, ud); else if (/\.(html|md|txt)$/.test(n)) ud.push(f);
  }
  return ud;
}

test('intet link i docs/, README og llms-filerne peger paa et #step-… der ikke findes paa installationssiden', () => {
  const idder = Object.fromEntries(SIDER.map((p) => [p, new Set([...siden(p).matchAll(/ id="([^"]+)"/g)].map((m) => m[1]))]));
  const scannet = [...filer(join(rod, 'docs')), ...filer(join(rod, 'content')),
    ...['README.md', 'mcp-server/README.md', 'llms-install.md'].map((f) => join(rod, f))];
  const fejl = [];
  for (const f of scannet) {
    const t = readFileSync(f, 'utf8');
    const egen = SIDER.find((p) => f === join(rod, 'docs/docs', `install-${p}`, 'index.html') || f === join(rod, 'content', `browsermcp-docs-install-${p}.md`));
    for (const m of t.matchAll(/(?:\/docs\/install-(claude-code|cursor|vscode|zcode)\/?)?#(step-[a-z0-9-]+)/g)) {
      const side = m[1] || egen;
      if (!side) continue;
      if (!idder[side].has(m[2])) fejl.push(`${relative(rod, f)}: #${m[2]} findes ikke paa install-${side}`);
    }
  }
  assert.deepEqual(fejl, []);
  // Kalibrering: soegningen daekker de otte installationsfiler, og hver side har sine tre #step-ankre at ramme.
  assert.equal(scannet.map((f) => f.replaceAll('\\', '/')).filter((f) => /install-(claude-code|cursor|vscode|zcode)\/index\.html$|browsermcp-docs-install-(claude-code|cursor|vscode|zcode)\.md$/.test(f)).length, 8);
  for (const p of SIDER) assert.equal([...siden(p).matchAll(/<h3 id="step-[123]-[^"]+">/g)].length, 3, `install-${p}: tre step-ankre`);
});
