/**
 * Snubletraad: npm-foerst-undtagelsen (raekke 44) gaelder 1.35.0 alene og skal vaere VAEK i 1.36.
 *
 * Naar mcp-server/package.json siger 1.36.0 eller hoejere, er proeven roed, saa laenge et af maerkerne staar tilbage:
 *   - «NPM-FOERST» eller «npm_foerst_version» i en hvilken som helst fil uden for test/ (9/12: .internal/runbrowsermcpupdate.sh med
 *     flagene, vagten, grenen i trin 3b og slutlinjen, og .github/workflows/udgivelse.yml med felterne og jobbene npm-foerst/spaerre-butik)
 *   - «udvidelse_fra_butik» i spaerre.yml's workflow_call (workflow_dispatch beholder sit eget felt af samme navn)
 * Paa 1.34/1.35 er den groen, og den bliver groen igen, saa snart maerkerne er fjernet - den er ikke en vagt, der staar roed for evigt.
 * Proeven er en fil for sig, saa den kan koeres paa en midlertidig kopi med en anden version (mutationsbeviset).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, lstatSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const ROD = dirname(dirname(fileURLToPath(import.meta.url)));
const laes = (f, rod = ROD) => readFileSync(join(rod, f), 'utf8');
const MAERKER = ['NPM-FOERST', 'npm_foerst_version'];

/**
 * Hver COMMITTEDE fil i repoet (git ls-files), maerkerne kan staa i. Udeladt: proevemappen test/ (proeverne naevner maerkerne med vilje),
 * node_modules, .env-filer (laeses aldrig), links og binaere filer.
 * Findes fordi (panelets runde 2 paa kandidat-12, T6, 9/12-2026): snubletraaden laeste to faste stier. Blev scriptet flyttet bag en
 * tynd indpakning uden maerket, og yml-maerkerne fjernet, var den groen paa 1.36, mens NPM-FOERST stod 5 gange i det flyttede script.
 * Derfor skannes filerne, ikke en liste med navne. Kun de committede: en log eller cache i arbejdstraeet (spaerre.log, chrome/,
 * mutantkoerslernes logfiler) er ikke undtagelsen og maa ikke goere proeven roed. Samme maade som server-instructions.test.mjs.
 */
function tekstfiler(rod) {
  const ud = [];
  for (const f of execFileSync('git', ['ls-files', '-z'], { cwd: rod, encoding: 'utf8' }).split('\0')) {
    if (!f || f.startsWith('test/') || f.split('/').includes('node_modules') || /^\.env/.test(f.split('/').pop())) continue;
    if (/\.(png|jpe?g|gif|webp|ico|svgz|zip|crx|mcpb|tgz|pdf|mp4|webm|mov|woff2?|ttf|otf)$/i.test(f)) continue;
    let st;
    try { st = lstatSync(join(rod, f)); } catch { continue; } // slettet i arbejdstraeet: baerer intet
    if (st.isFile()) ud.push(f);
  }
  return ud;
}

/** De filer, der stadig baerer undtagelsen. */
function rester(rod = ROD) {
  const fund = [];
  for (const f of tekstfiler(rod).sort()) {
    const t = laes(f, rod);
    const her = MAERKER.filter((m) => t.includes(m));
    if (her.length) fund.push(`${f} (${her.join(', ')})`);
  }
  const sp = laes('.github/workflows/spaerre.yml', rod);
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

test('snubletraad (kalibrering): versionsgraensen ligger ved 1.36.0, og foer 1.36 finder den alle tre maerker', () => {
  for (const v of ['1.34.0', '1.35.0', '1.35.9', '0.99.0']) assert.equal(mindst136(v), false, v);
  for (const v of ['1.36.0', '1.36.1', '1.40.0', '2.0.0']) assert.equal(mindst136(v), true, v);
  // Foer 1.36 skal undtagelsen vaere der, ellers kan snubletraaden ikke vise, at den ser den. Fra 1.36 gaelder kun proeven ovenfor.
  if (mindst136(JSON.parse(laes('mcp-server/package.json')).version)) return;
  assert.ok(tekstfiler(ROD).length > 50, 'git ls-files fandt for faa filer - snubletraaden maaler intet');
  assert.deepEqual(rester(), [
    '.github/workflows/udgivelse.yml (NPM-FOERST, npm_foerst_version)',
    '.internal/runbrowsermcpupdate.sh (NPM-FOERST)',
    '.github/workflows/spaerre.yml (udvidelse_fra_butik i workflow_call)',
  ], 'snubletraaden ser ikke de maerker, der staar i 1.35 - den ville aldrig fyre');
});

test('snubletraad (kalibrering T6): et flyttet script bag en indpakning uden maerket bliver fundet; test/, node_modules, .env og ucommittede logs ikke', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'npm-foerst-t6-'));
  try {
    const skriv = (f, t) => { mkdirSync(dirname(join(tmp, f)), { recursive: true }); writeFileSync(join(tmp, f), t); };
    skriv('mcp-server/package.json', '{"version":"1.36.0"}');
    skriv('.github/workflows/spaerre.yml', 'on:\n  workflow_call:\n    inputs:\n      udvidelse:\n        type: string\n  workflow_dispatch:\n    inputs:\n      udvidelse_fra_butik:\n        type: string\njobs: {}\n');
    skriv('.github/workflows/udgivelse.yml', 'jobs: {}\n');
    skriv('.internal/runbrowsermcpupdate.sh', '#!/usr/bin/env bash\nexec "$(dirname "$0")/../scripts/udgiv.sh" "$@"\n');
    skriv('test/npm-foerst-135.test.mjs', '// NPM-FOERST npm_foerst_version\n');
    skriv('mcp-server/node_modules/x/index.js', '// NPM-FOERST\n');
    skriv('.env.lokal', 'NPM-FOERST=1\n');
    // Uden maskinens egen git-opsaetning, og med -f: en global ignore-liste (maalt 9/12: ~/.gitignore_global har node_modules/ og
    // .env*) holdt ellers de to filer ude af kopien, saa udeladelserne for node_modules og .env aldrig blev proevet (mutanterne overlevede).
    const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
    const git = (...a) => execFileSync('git', ['-c', 'init.defaultBranch=t6', ...a], { cwd: tmp, stdio: 'pipe', env }).toString();
    git('init', '-q'); git('add', '-A', '-f');
    assert.deepEqual(git('ls-files', '--', '.env.lokal', 'mcp-server/node_modules/x/index.js').trim().split('\n').sort(),
      ['.env.lokal', 'mcp-server/node_modules/x/index.js'], 'node_modules og .env kom ikke med i kopien - udeladelserne proeves ikke');
    skriv('spaerre.log', 'NPM-FOERST: trin 3b\n'); // ucommitteret log i arbejdstraeet
    assert.deepEqual(rester(tmp), [], 'den rene 1.36-kopi giver et fund - snubletraaden ville staa roed for evigt');
    skriv('scripts/udgiv.sh', '#!/usr/bin/env bash\n# <<NPM-FOERST-VAGT\n');
    git('add', 'scripts/udgiv.sh');
    assert.deepEqual(rester(tmp), ['scripts/udgiv.sh (NPM-FOERST)']);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
