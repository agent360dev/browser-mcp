import './kopier-1014.mjs';
/**
 * Installationssiderne og deres faelles CSS skal bevare korrekte lister og et layout uden overlap.
 *
 * - «Unpacked install» har fire trin. Mac/Windows/Linux staar indrykket under trin 4 i kilden, men generatoren fladede
 *   listen ud, saa de tre stod paa siden som trin 5-7 (scripts/generate-docs.py: _liste bygger nu underlisten).
 * - En <hr> lige foer en <h2> gav to streger oven paa hinanden (h2 har sin egen kant): hr:has(+h2) skjules.
 * - Ved 641-704 px brod brandet «Browser MCP» over to linjer, fordi alle fem links blev vist: .logo bryder ikke, og
 *   de valgfrie links skjules under 44rem.
 * - En lang adresse uden mellemrum i en liste paa /compare/playwright-mcp/ gav vandret scroll paa telefonen: .content
 *   bryder ord, der ellers stikker ud.
 * Prøverne laeser de genererede sider, saa en fejl i generatoren fanges sammen med 0.14-proevens
 * «generator-deterministisk» (genereret = committet).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const SIDER = ['claude-code', 'cursor', 'vscode', 'zcode'];
const side = (p) => readFileSync(join(rod, 'docs/docs', `install-${p}`, 'index.html'), 'utf8');
const css = readFileSync(join(rod, 'docs/assets/docs.css'), 'utf8');
const OS = /^<li>\s*(?:<b>)?\s*(Mac|Windows|Linux):/;

// Listen, der starter ved foerste <ol> efter pos: hvert punkt paa listens eget niveau med sit indhold (underlister med).
function liste(html, pos) {
  const start = html.indexOf('<ol>', pos);
  assert.ok(start >= 0, 'ingen <ol> efter ankeret');
  const tok = /<(\/?)(ol|ul|li)\b[^>]*>/g;
  tok.lastIndex = start;
  let dybde = 0, punktStart = -1;
  const punkter = [];
  for (let m; (m = tok.exec(html));) {
    const [hele, slut, navn] = m;
    if (navn === 'li' && !slut && dybde === 1) punktStart = m.index;
    if (navn === 'li' && slut && dybde === 1) punkter.push(html.slice(punktStart, m.index + hele.length));
    if (navn !== 'li') dybde += slut ? -1 : 1;
    if (dybde === 0) break;
  }
  return punkter;
}

// Alle <li>, hvis naermeste liste er en <ol> (et nummereret trin), i en side.
function nummereredePunkter(html) {
  const tok = /<(\/?)(ol|ul|li)\b[^>]*>/g;
  const stak = [], ud = [];
  for (let m; (m = tok.exec(html));) {
    const [, slut, navn] = m;
    if (navn === 'li') { if (!slut && stak.at(-1) === 'ol') ud.push(html.slice(m.index, m.index + 60)); continue; }
    if (slut) stak.pop(); else stak.push(navn);
  }
  return ud;
}

const alleSider = (mappe) => readdirSync(mappe).flatMap((n) => {
  const f = join(mappe, n);
  return statSync(f).isDirectory() ? alleSider(f) : n.endsWith('.html') ? [f] : [];
});

for (const p of SIDER) {
  test(`install-${p}: «Unpacked install» har fire trin, og Mac/Windows/Linux staar under trin 4`, () => {
    const html = side(p);
    const anker = html.indexOf('id="unpacked-install-developer-mode"');
    assert.ok(anker >= 0, 'ankeret unpacked-install-developer-mode mangler');
    const trin = liste(html, anker);
    assert.equal(trin.length, 4, `forventede 4 trin, fandt ${trin.length}: ${trin.map((t) => t.slice(0, 50)).join(' | ')}`);
    assert.ok(trin[3].includes('~/.browser-mcp/extension/'), 'trin 4 er ikke «Navigate to ~/.browser-mcp/extension/»');
    const under = liste(trin[3].replace(/^<li>/, '').replace('<ul>', '<ol>'), 0);
    assert.deepEqual(under.map((u) => (u.match(OS) || [])[1]), ['Mac', 'Windows', 'Linux']);
  });
}

test('ingen side nummererer Mac/Windows/Linux som egne trin', () => {
  const filer = alleSider(join(rod, 'docs'));
  const fejl = [];
  for (const f of filer) {
    const html = readFileSync(f, 'utf8');
    for (const li of nummereredePunkter(html)) if (OS.test(li)) fejl.push(`${f.slice(rod.length)}: ${li}`);
    // Samme gennemloeb: stjernerne i `*.pem`, `*.key` blev laest som kursiv, og siden viste «.pem» uden stjerne.
    for (const m of html.matchAll(/<code translate="no">[^<]*<\/?[ib]>/g)) fejl.push(`${f.slice(rod.length)}: ${m[0]}`);
  }
  assert.deepEqual(fejl, []);
});

// 0.14-S1: kalibreringen skal vaere pr. side, ikke en sum. En sum paa 12 kan staa, mens en side har to «Mac:» og en anden
// ingen (mutant m4: underlisten paa install-cursor sat tilbage som egne punkter paa topniveau, saa «Mac:» staar to gange).
for (const p of SIDER) {
  test(`install-${p}: praecis eet «Mac:», eet «Windows:» og eet «Linux:»`, () => {
    const html = side(p);
    const tael = (os) => (html.match(new RegExp(`<li>\\s*(?:<b>)?\\s*${os}:`, 'g')) || []).length;
    assert.deepEqual({ Mac: tael('Mac'), Windows: tael('Windows'), Linux: tael('Linux') }, { Mac: 1, Windows: 1, Linux: 1 });
  });
}

// 0.14-S2: ingen side maa have et «Step N - Load the extension»-trin, naar butikken er trin 2 og «Developer mode» er et
// alternativ (mutant m6: «### Step 2 - Load the extension in Chrome (Developer mode)» sat tilbage i kilden til claude-code).
// Tags fjernes og blanktegn samles, saa synlig tekst sammenlignes ens paa alle sider.
for (const p of SIDER) {
  test(`install-${p}: intet trin hedder «Step N - Load the extension»`, () => {
    const tekst = side(p).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    const hits = tekst.match(/Step \d+ ?[-–] ?Load the extension/g) || [];
    assert.deepEqual(hits, []);
  });
}

// 0.14-S5: _liste i scripts/generate-docs.py bygger indrykkede lister med en stak af indrykninger. Modulet koerer hele
// generatoren ved import, saa prøven henter kildeteksten for _LI/_liste og koerer den alene (inline er en stub).
const generator = readFileSync(join(rod, 'scripts/generate-docs.py'), 'utf8');
const fra = generator.indexOf('_LI=re.compile(');
const til = generator.indexOf('def md_to_html(');
assert.ok(fra >= 0 && til > fra, 'fandt ikke _LI/_liste i generate-docs.py');
function genererListe(md) {
  const prog = [
    'import re,sys,json',
    'inline=lambda t:t',
    generator.slice(fra, til),
    'lines=sys.stdin.read().split("\\n")',
    'html,i=_liste(lines,0)',
    'print(json.dumps([html,i]))',
  ].join('\n');
  const r = spawnSync('python3', ['-I', '-c', prog], { input: md, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

test('_liste: et mellemniveau giver EN underliste, ikke to', () => {
  assert.deepEqual(genererListe('- a\n    - b\n  - c')[0], '<ul><li>a<ul><li>b</li><li>c</li></ul></li></ul>');
});

test('_liste: et foerste punkt, der er dybere end resten, hoerer til samme liste', () => {
  assert.deepEqual(genererListe('  - x\n- y\n- z')[0], '<ul><li>x</li><li>y</li><li>z</li></ul>');
  assert.deepEqual(genererListe('  1. x\n2. y')[0], '<ol><li>x</li><li>y</li></ol>');
});

test('_liste: tabulator tæller som fire mellemrum', () => {
  assert.deepEqual(genererListe('- a\n  - b\n\t- c')[0], '<ul><li>a<ul><li>b<ul><li>c</li></ul></li></ul></li></ul>');
  assert.deepEqual(genererListe('- a\n\t- b\n  - c')[0], '<ul><li>a<ul><li>b</li><li>c</li></ul></li></ul>');
});

test('_liste: de fire trin med Mac/Windows/Linux under et trin, og listen slutter ved foerste ikke-punkt', () => {
  const [html, i] = genererListe('1. a\n2. b\n   - Mac: m\n   - Windows: w\n3. c\n\ntekst');
  assert.equal(html, '<ol><li>a</li><li>b<ul><li>Mac: m</li><li>Windows: w</li></ul></li><li>c</li></ol>');
  assert.equal(i, 5);
});

test('CSS: ingen dobbelt streg, brandet bryder ikke, lange ord bryder', () => {
  assert.match(css, /hr:has\(\+h2\)\{display:none\}/, 'en <hr> foer en <h2> giver to streger');
  assert.match(css, /\.logo\{[^}]*white-space:nowrap[^}]*flex-shrink:0/, '.logo skal holde «Browser MCP» paa een linje');
  assert.match(css, /@media \(max-width:44rem\)\{\.tn a\.opt\{display:none\}\}/, 'de valgfrie links skal skjules under 44rem');
  assert.match(css, /\.content\{[^}]*overflow-wrap:break-word/, 'lange adresser i indholdet giver vandret scroll');
});

// 0.14-S8/S9: paa en smal skrivebordsrude (uden beroering) skjules butiksknappen ikke af telefonreglen, saa topbjaelken
// skulle bruge 376 px og stak ud ved 300-375 px. Den skjules nu ogsaa under 26rem. 36rem-reglen for .opt var overfloedig,
// fordi 44rem-reglen allerede skjuler de samme links.
test('CSS: butiksknappen i topbjaelken skjules under 26rem, ogsaa uden beroering', () => {
  assert.match(css, /@media \(max-width:26rem\)\{\.tn a\.navcta\{display:none\}\}/, 'a.navcta skal skjules under 26rem');
  assert.match(css, /@media \(hover:none\) and \(pointer:coarse\)\{\.tn a\.navcta,\.install2\{display:none\}\}/, 'telefonreglen skal bestaa');
});

test('CSS: .opt skjules af een regel (44rem), ikke to', () => {
  assert.equal((css.match(/\.tn a\.opt\{display:none\}/g) || []).length, 1, 'der skal vaere praecis een regel, der skjuler .opt');
  assert.doesNotMatch(css, /@media \(max-width:36rem\)\{\.tn a\.opt/, '36rem-reglen er overfloedig');
});

// 0.14-S12: GitHub-linket i topbjaelken skal have klassen opt paa ALLE sider med docs.css-topbjaelken, ellers staar det
// tilbage alene, naar de andre links skjules, og stikker ud ved 320 px (privacy.html og 404.html er haandskrevne).
test('GitHub-linket i topbjaelken har klassen opt paa alle sider', () => {
  let set = 0;
  const fejl = [];
  for (const f of alleSider(join(rod, 'docs'))) {
    const html = readFileSync(f, 'utf8');
    if (!html.includes('<nav class="tn"')) continue;
    for (const m of html.matchAll(/<a class="([^"]*\bstar\b[^"]*)"[^>]*>/g)) {
      set++;
      if (!m[1].split(/\s+/).includes('opt')) fejl.push(`${f.slice(rod.length)}: class="${m[1]}"`);
    }
  }
  assert.ok(set >= 40, `kun ${set} star-links fundet, kalibreringen er for lav`);
  assert.deepEqual(fejl, []);
});

// 0.14-S13: forsidens installationstrin laa i et gitterspor paa «1fr» (= minmax(auto,1fr)). Det laengste ord i
// kommandoen holdt sporet paa 335 px ved 320 px uden beroering. Sporet skal kunne blive smallere end indholdet.
test('forside: installationstrinnenes gitterspor kan krympe (minmax(0,1fr))', () => {
  const forside = readFileSync(join(rod, 'docs/index.html'), 'utf8');
  assert.match(forside, /\.steps>li\{[^}]*grid-template-columns:2\.4rem minmax\(0,1fr\)/);
});
