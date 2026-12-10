// Husets andre domaener (Gustav 8/11-2026, SEO-planens punkt 2): links mellem domaenerne er tilladt, naar de hjaelper
// brugeren, men ikke som krydslinkning (fodlinks, sameAs, links paa alle sider). SEO maalte 23/11 to fulgte links til
// agent360.dk paa forsiden; 25/11 var der 8 fulgte links paa 3 sider og et sameAs til to af domaenerne. Proeven skanner
// HVER side i docs/ (ogsaa de haandskrevne), ikke en liste med navne, saa en ny side med et fulgt link bliver roed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const rod = fileURLToPath(new URL('..', import.meta.url)); // .pathname gav D:\\D:\\... paa Windows
const HUS = ['agent360.dk', 'jesperai.com', 'forbrugeragenten.dk', 'computermcp.dev'];
export const husets = (adr) => { try { const v = new URL(adr).hostname.toLowerCase(); return HUS.some((d) => v === d || v.endsWith('.' + d)); } catch { return false; } };
const sider = (mappe) => readdirSync(mappe, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? sider(join(mappe, e.name)) : e.name.endsWith('.html') ? [join(mappe, e.name)] : []);
const alle = sider(join(rod, 'docs'));

export function fulgteLinks(html) {
  const fund = [];
  for (const m of html.matchAll(/<a\s[^>]*>/gi)) {
    const href = (m[0].match(/\shref\s*=\s*["']([^"']*)["']/i) || [])[1];
    if (!href || !husets(href)) continue;
    const rel = ((m[0].match(/\srel\s*=\s*["']([^"']*)["']/i) || [])[1] || '').toLowerCase().split(/\s+/);
    if (!rel.includes('nofollow')) fund.push(m[0]);
  }
  return fund;
}

export function sameAsTilHuset(html) {
  const fund = [];
  for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    const besoeg = (x) => { if (Array.isArray(x)) x.forEach(besoeg); else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) { if (k === 'sameAs') [].concat(v).filter((u) => typeof u === 'string' && husets(u)).forEach((u) => fund.push(u)); else besoeg(v); } };
    besoeg(JSON.parse(m[1]));
  }
  return fund;
}

test('kalibrering: proeven ser et fulgt link til husets domaener, ogsaa med www og andre attributter, og lader andre vaere', () => {
  assert.deepEqual(fulgteLinks('<a href="https://agent360.dk">x</a>').length, 1);
  assert.deepEqual(fulgteLinks('<a class="k" href="https://www.jesperai.com/a" rel="noopener">x</a>').length, 1);
  assert.deepEqual(fulgteLinks('<a href="https://agent360.dk" rel="noopener nofollow">x</a>').length, 0);
  assert.deepEqual(fulgteLinks('<a href="https://notagent360.dk">x</a><a href="/docs/">x</a><a href="mailto:hello@agent360.dk">x</a>').length, 0);
  assert.deepEqual(sameAsTilHuset('<script type="application/ld+json">{"sameAs": ["https://github.com/Agent360dk", "https://computermcp.dev"]}</script>'), ['https://computermcp.dev']);
});

test('ingen side paa browsermcp.dev har et fulgt link til husets andre domaener', () => {
  assert.ok(alle.length >= 40, `fandt kun ${alle.length} sider i docs/; proeven maaler ikke det, den skal`);
  const fund = alle.flatMap((f) => fulgteLinks(readFileSync(f, 'utf8')).map((a) => `${relative(rod, f)}: ${a}`));
  assert.deepEqual(fund, [], 'fulgte links til husets domaener (tilfoej rel="nofollow"):\n' + fund.join('\n'));
});

test('strukturdataen kalder ikke husets andre domaener for sameAs', () => {
  const fund = alle.flatMap((f) => sameAsTilHuset(readFileSync(f, 'utf8')).map((u) => `${relative(rod, f)}: ${u}`));
  assert.deepEqual(fund, [], 'sameAs til husets domaener:\n' + fund.join('\n'));
});

test('generatoren saetter selv nofollow paa et link fra en kildefil til husets domaener', () => {
  const kilde = readFileSync(join(rod, 'scripts/generate-docs.py'), 'utf8');
  assert.match(kilde, /HUSETS_DOMAENER = \('agent360\.dk', 'jesperai\.com', 'forbrugeragenten\.dk', 'computermcp\.dev'\)/, 'generatoren og proeven skal kende de samme domaener');
  assert.match(kilde, /' rel="nofollow"' if _husets\(adr\) else ''/);
});
