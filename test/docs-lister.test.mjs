/**
 * De fire installationssider og sidernes faelles CSS maa holde det, Gustavs review af 0.14 fandt (18/12-2026, ordret:
 * «review først, jeg kan se den der er lokalt har stadig ui problemer»).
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
  let osPunkter = 0;
  const fejl = [];
  for (const f of filer) {
    const html = readFileSync(f, 'utf8');
    osPunkter += (html.match(/<li>\s*(?:<b>)?\s*(?:Mac|Windows|Linux):/g) || []).length;
    for (const li of nummereredePunkter(html)) if (OS.test(li)) fejl.push(`${f.slice(rod.length)}: ${li}`);
  }
  // Kalibrering: proeven skal se de tolv OS-punkter (3 paa hver af de fire sider), ellers beviser et nul intet.
  assert.ok(osPunkter >= 12, `kun ${osPunkter} OS-punkter fundet i ${filer.length} sider`);
  assert.deepEqual(fejl, []);
});

test('CSS: ingen dobbelt streg, brandet bryder ikke, lange ord bryder', () => {
  assert.match(css, /hr:has\(\+h2\)\{display:none\}/, 'en <hr> foer en <h2> giver to streger');
  assert.match(css, /\.logo\{[^}]*white-space:nowrap[^}]*flex-shrink:0/, '.logo skal holde «Browser MCP» paa een linje');
  assert.match(css, /@media \(max-width:44rem\)\{\.tn a\.opt\{display:none\}\}/, 'de valgfrie links skal skjules under 44rem');
  assert.match(css, /\.content\{[^}]*overflow-wrap:break-word/, 'lange adresser i indholdet giver vandret scroll');
});
