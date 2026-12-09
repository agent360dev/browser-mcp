/**
 * Snubletraad: npm-foerst-undtagelsen (raekke 44) gaelder 1.35.0 alene og skal vaere VAEK i 1.36.
 *
 * Naar mcp-server/package.json siger 1.36.0 eller hoejere, er proeven roed, saa laenge et af maerkerne staar tilbage:
 *   - «NPM-FOERST» i .internal/runbrowsermcpupdate.sh (flagene, vagten, grenen i trin 3b, slutlinjen)
 *   - «npm_foerst_version» i .github/workflows/udgivelse.yml (felterne og jobbene npm-foerst/spaerre-butik)
 *   - «udvidelse_fra_butik» i spaerre.yml's workflow_call (workflow_dispatch beholder sit eget felt af samme navn)
 * Paa 1.34/1.35 er den groen, og den bliver groen igen, saa snart maerkerne er fjernet - den er ikke en vagt, der staar roed for evigt.
 * Proeven er en fil for sig, saa den kan koeres paa en midlertidig kopi med en anden version (mutationsbeviset).
 * 8/12: maerkerne er fjernet paa 1.36-grenen, foer versionen er loeftet. Kalibreringen viser det derfor paa en attrap, ikke paa repoet.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const laes = (f) => readFileSync(join(rod, f), 'utf8');

/** De filer, der stadig baerer undtagelsen. `laesFil` er repoets filer; kalibreringen giver en attrap. */
function rester(laesFil = laes) {
  const fund = [];
  if (laesFil('.internal/runbrowsermcpupdate.sh').includes('NPM-FOERST')) fund.push('.internal/runbrowsermcpupdate.sh (NPM-FOERST)');
  if (laesFil('.github/workflows/udgivelse.yml').includes('npm_foerst_version')) fund.push('.github/workflows/udgivelse.yml (npm_foerst_version)');
  const sp = laesFil('.github/workflows/spaerre.yml');
  const a = sp.indexOf('\n  workflow_call:');
  assert.ok(a > -1, 'spaerre.yml har intet workflow_call - snubletraaden kan ikke se, om undtagelsen er fjernet');
  const naeste = sp.slice(a + 1).search(/\n  [a-z_]+:|\n[a-z]/);
  const kald = naeste < 0 ? sp.slice(a) : sp.slice(a, a + 1 + naeste);
  if (kald.includes('udvidelse_fra_butik')) fund.push('.github/workflows/spaerre.yml (udvidelse_fra_butik i workflow_call)');
  return fund;
}

const mindst136 = (v) => {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(v);
  assert.ok(m, `mcp-server/package.json har ingen semver-version: «${v}»`);
  const [, maj, min] = m.map(Number);
  return maj > 1 || (maj === 1 && min >= 36);
};

test('snubletraad: npm-foerst-undtagelsen (raekke 44) er fjernet, naar versionen er 1.36.0 eller hoejere', () => {
  const version = JSON.parse(laes('mcp-server/package.json')).version;
  if (!mindst136(version)) return;
  const fund = rester();
  assert.deepEqual(fund, [], `version ${version}: 1.35-undtagelsen «npm foer butikken» skulle vaere fjernet i 1.36, men staar stadig i: `
    + `${fund.join(', ')}. Fjern ogsaa test/npm-foerst-135.test.mjs og 1.35-tilpasningerne i test/butik-foerst.test.mjs, `
    + 'test/hent-udgivet.test.mjs og test/udgivelse-isolation.test.mjs (se # <<NPM-FOERST-VAGT i .internal/runbrowsermcpupdate.sh).');
});

test('snubletraad (kalibrering): versionsgraensen ligger ved 1.36.0, og den finder alle tre maerker', () => {
  for (const v of ['1.34.0', '1.35.0', '1.35.9', '0.99.0']) assert.equal(mindst136(v), false, v);
  for (const v of ['1.36.0', '1.36.1', '1.40.0', '2.0.0']) assert.equal(mindst136(v), true, v);
  // 8/12: repoet har ikke laengere maerkerne (fjernet paa 1.36-grenen), saa en attrap viser, at snubletraaden ser hvert af dem,
  // og at workflow_dispatch' eget felt udvidelse_fra_butik ikke taeller med.
  const felt = "      udvidelse_fra_butik:\n        type: string\n        default: ''\n";
  const spaerre = (kald) => `on:\n  workflow_dispatch:\n    inputs:\n${felt}  workflow_call:\n    inputs:\n      ref:\n        type: string\n${kald}  pull_request:\n\njobs:\n`;
  const attrap = (filer) => (f) => filer[f];
  const med = rester(attrap({ '.internal/runbrowsermcpupdate.sh': '# <<NPM-FOERST-VAGT\n', '.github/workflows/udgivelse.yml': '      npm_foerst_version:\n',
    '.github/workflows/spaerre.yml': spaerre(felt) }));
  assert.equal(med.length, 3, 'snubletraaden ser ikke alle tre maerker - den ville aldrig fyre: ' + med.join(', '));
  const uden = rester(attrap({ '.internal/runbrowsermcpupdate.sh': '# <<PLUGIN-PIN\n', '.github/workflows/udgivelse.yml': '      butik_klar:\n',
    '.github/workflows/spaerre.yml': spaerre('') }));
  assert.deepEqual(uden, [], 'snubletraaden taeller workflow_dispatch\' felt med - den ville aldrig blive groen igen');
});
