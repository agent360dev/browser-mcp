/**
 * Butikken foerst (regel 10): udgivelsesscriptet udgiver ikke paa GitHub eller npm, foer Chrome Web Store offentligt
 * udleverer netop den version.
 *
 * MAALT 27-28/11-2026: 1.33.0 kom paa npm 27/11 11.02, og butikken udleverede den foerst 28/11 06.15. Koerslen sendte
 * pakken til Google og fortsatte straks. Med 1.31 var afstanden 20 dage (npm 29/10, butikken 20/11).
 * Trin 3b laeses ud af scriptet og koeres her med en attrap for scripts/hent-udgivet.py, saa proeven foelger koden.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const POSIX_SKRIPT = process.platform === 'win32' && 'runbrowsermcpupdate.sh koerer kun paa macOS/Linux';
const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const script = () => readFileSync(join(rod, '.internal/runbrowsermcpupdate.sh'), 'utf8');
const blok = () => {
  const m = script().match(/# <<BUTIK-FOERST\n([\s\S]*?)# BUTIK-FOERST>>/);
  assert.ok(m, 'trin 3b (# <<BUTIK-FOERST ... # BUTIK-FOERST>>) blev ikke fundet');
  return m[1];
};

// attrap: «ja» = butikken udleverer versionen; «nej» = en anden version; «crash» = scriptet kunne ikke maale
const ATTRAP = `import sys, os
open(os.path.join(os.path.dirname(__file__), 'kaldt'), 'a').write(' '.join(sys.argv[1:]) + '\\n')
s = os.environ.get('BUTIK', 'nej')
if s == 'ja': print('UDGIVET_UDVIDELSE=/tmp/x'); sys.exit(0)
if s == 'crash': raise RuntimeError('IKKE MAALT: butikken kunne ikke laeses (curl exit 28: timeout; urllib: TimeoutError)')
if s == 'traceback': raise TimeoutError('The read operation timed out')
print('butikken udleverer 1.33.0, ikke 1.34.0', file=sys.stderr); sys.exit(1)
`;
// 30/11 (review B, F1): de variabler, en genoptagelse og arbejdsgangen saetter, maa ikke aendre udfaldet - de koeres med i alle forloeb.
const MILJOER = [{}, { GENOPTAG: 1 }, { UDGIVELSE_ISOLERET: 1, GITHUB_ACTIONS: 'true', REGISTRY_EGET_JOB: 1 }, { GENOPTAG: 1, UDGIVELSE_ISOLERET: 1, GITHUB_ACTIONS: 'true', REGISTRY_EGET_JOB: 1 }];
const koer = ({ ship, skipCws = 0, skipGithub = 0, skipNpm = 0, skipRegistry = 0, draft = 0, butik, miljoe = {} }) => {
  const d = mkdtempSync(join(tmpdir(), 'butik-foerst-'));
  mkdirSync(join(d, 'scripts'));
  writeFileSync(join(d, 'scripts/hent-udgivet.py'), ATTRAP);
  const hoved = `set -euo pipefail
step() { :; }; warn() { echo "WARN: $*"; }; ok() { echo "OK: $*"; }; die() { echo "DIE: $*"; exit 1; }
Y=""; Z=""; B=""; REPO_ROOT="${d}"; NEW_VERSION=1.34.0; SKIP_LOCAL=0
SHIP=${ship}; SKIP_CWS=${skipCws}; SKIP_GITHUB=${skipGithub}; SKIP_NPM=${skipNpm}; SKIP_REGISTRY=${skipRegistry}; CWS_DRAFT=${draft}
GENOPTAG=${miljoe.GENOPTAG ?? 0}; UDGIVELSE_ISOLERET="${miljoe.UDGIVELSE_ISOLERET ?? ''}"; REGISTRY_EGET_JOB=${miljoe.REGISTRY_EGET_JOB ?? 0}
export GITHUB_ACTIONS="${miljoe.GITHUB_ACTIONS ?? ''}"
export GITHUB_OUTPUT="${d}/output"
`;
  writeFileSync(join(d, 'koer.sh'), hoved + blok() + '\necho "SLUT venter=$VENTER_PAA_BUTIK github=$SKIP_GITHUB npm=$SKIP_NPM registry=$SKIP_REGISTRY lokal=$SKIP_LOCAL ok=$BUTIK_OK"\n');
  const r = spawnSync('bash', [join(d, 'koer.sh')], { encoding: 'utf8', env: { ...process.env, BUTIK: butik } });
  const fil = (n) => (existsSync(join(d, n)) ? readFileSync(join(d, n), 'utf8') : '');
  return { kode: r.status, ud: r.stdout + r.stderr, output: fil('output'), kaldt: fil('scripts/kaldt') };
};

test('butikken foerst: en frisk indsendelse standser foer GitHub-udgivelsen, npm, registret og den lokale udvidelse - uden at fejle', { skip: POSIX_SKRIPT }, () => {
  for (const miljoe of MILJOER) {
    const r = koer({ ship: 1, butik: 'nej', miljoe });
    const hvor = JSON.stringify(miljoe) + '\n' + r.ud;
    assert.equal(r.kode, 0, hvor);
    assert.match(r.ud, /SLUT venter=1 github=1 npm=1 registry=1 lokal=1 ok=0/, hvor);
    assert.match(r.ud, /WARN: INDSENDT til Chrome Web Store, men butikken udleverer ikke v1\.34\.0 endnu: butikken udleverer 1\.33\.0, ikke 1\.34\.0/, hvor);
    assert.match(r.ud, /IKKE koert.*genoptag/, hvor);
    assert.equal(r.output, 'venter_paa_butik=ja\n', hvor);
    assert.match(r.kaldt, /^--udvidelse 1\.34\.0 --ud \S+\n$/, 'maalingen skal spoerge efter netop den version, der udgives');
    assert.doesNotMatch(r.ud, /--skip-cws uden --skip-github/, 'maerket er skubbet, saa genoptag virker: ' + hvor);
    if (miljoe.GITHUB_ACTIONS) assert.match(r.ud, /^::warning::v1\.34\.0 venter paa Chrome Web Store/m, hvor);
    else assert.doesNotMatch(r.ud, /::warning::/, hvor);
  }
});

test('butikken foerst: uden skubbet maerke peger beskeden paa --skip-cws, ikke genoptag (genoptag kraever maerket)', { skip: POSIX_SKRIPT }, () => {
  const r = koer({ ship: 1, skipGithub: 1, butik: 'nej' });
  assert.equal(r.kode, 0, r.ud);
  assert.match(r.ud, /maerket blev ikke skubbet \(--skip-github\), saa koer foerst med --skip-cws uden --skip-github/, r.ud);
});

test('butikken foerst: konkurrent-vagten - netfejl stopper en ny udgivelse, men ikke en genoptagelse; roed stopper kun en ny', { skip: POSIX_SKRIPT }, () => {
  const s = script();
  const del = s.slice(s.indexOf('if VAGT_OUT="$(python3'), s.indexOf('# channel auth pre-flight'));
  const d = mkdtempSync(join(tmpdir(), 'konkurrent-'));
  mkdirSync(join(d, 'scripts'));
  writeFileSync(join(d, 'scripts/konkurrent-vagt.py'), "import os, sys\nm = os.environ['VAGT']\nif m == 'net': print('urlopen error timed out'); sys.exit(1)\nif m == 'roed': print('playwright-mcp: nyt vaerktoej'); sys.exit(1)\nprint('alt uaendret')\n");
  const k = (vagt, ship, genoptag) => {
    writeFileSync(join(d, 'k.sh'), `set -euo pipefail\nok() { echo "OK: $*"; }; warn() { echo "WARN: $*"; }; die() { echo "DIE: $*"; exit 1; }\ngate() { if [[ "$SHIP" == 1 ]]; then die "$1"; else warn "$1"; fi; }\nREPO_ROOT="${d}"; SHIP=${ship}; GENOPTAG=${genoptag}\n` + del + '\necho SLUT\n');
    const r = spawnSync('bash', [join(d, 'k.sh')], { encoding: 'utf8', env: { ...process.env, VAGT: vagt } });
    return { kode: r.status, ud: r.stdout + r.stderr };
  };
  assert.match(k('ren', 1, 0).ud, /OK: konkurrent-vagt ren[\s\S]*SLUT/);
  const netNy = k('net', 1, 0); assert.equal(netNy.kode, 1, netNy.ud); assert.match(netNy.ud, /DIE: konkurrent-vagten kunne ikke naa nettet.*En ny udgivelse kraever en dom/);
  const netGen = k('net', 1, 1); assert.equal(netGen.kode, 0, netGen.ud); assert.match(netGen.ud, /WARN: konkurrent-vagten kunne ikke naa nettet[\s\S]*SLUT/);
  const roedNy = k('roed', 1, 0); assert.equal(roedNy.kode, 1, roedNy.ud); assert.match(roedNy.ud, /DIE: konkurrent-vagt roed/);
  const roedGen = k('roed', 1, 1); assert.equal(roedGen.kode, 0, roedGen.ud); assert.match(roedGen.ud, /WARN: konkurrent-vagt roed ved genoptagelse[\s\S]*SLUT/);
  assert.equal(k('net', 0, 0).kode, 0, 'en proevekoersel advarer kun');
});

test('butikken foerst: en genoptagelse, foer butikken udleverer versionen, stopper roedt og udgiver intet - i alle miljoeer', { skip: POSIX_SKRIPT }, () => {
  for (const miljoe of MILJOER) {
    const r = koer({ ship: 1, skipCws: 1, butik: 'nej', miljoe });
    assert.equal(r.kode, 1, JSON.stringify(miljoe) + '\n' + r.ud);
    assert.match(r.ud, /DIE: butikken udleverer ikke v1\.34\.0 offentligt endnu \(butikken udleverer 1\.33\.0, ikke 1\.34\.0\)/);
    assert.doesNotMatch(r.ud, /SLUT/);
  }
});

test('butikken foerst: et svar, der ikke kunne maales, siges som «IKKE MAALT» og er aldrig «udleveret»', { skip: POSIX_SKRIPT }, () => {
  for (const butik of ['crash', 'traceback']) for (const miljoe of MILJOER) {
    const gen = koer({ ship: 1, skipCws: 1, butik, miljoe });
    assert.equal(gen.kode, 1, gen.ud);
    assert.match(gen.ud, /DIE: butikken udleverer ikke v1\.34\.0 offentligt endnu \(IKKE MAALT: /, gen.ud);
    const frisk = koer({ ship: 1, butik, miljoe });
    assert.match(frisk.ud, /SLUT venter=1 github=1 npm=1 registry=1 lokal=1 ok=0/, frisk.ud);
    assert.match(frisk.ud, /udleverer ikke v1\.34\.0 endnu: IKKE MAALT: /, frisk.ud);
  }
});

test('butikken foerst: naar butikken udleverer versionen, fortsaetter koerslen til GitHub og npm', { skip: POSIX_SKRIPT }, () => {
  for (const skipCws of [0, 1]) for (const miljoe of MILJOER) {
    const r = koer({ ship: 1, skipCws, butik: 'ja', miljoe });
    assert.equal(r.kode, 0, r.ud);
    assert.match(r.ud, /OK: butikken udleverer v1\.34\.0, byte for byte lig maerket/);
    assert.match(r.ud, /SLUT venter=0 github=0 npm=0 registry=0 lokal=0 ok=1/);
    assert.equal(r.output, 'venter_paa_butik=nej\n');
  }
});

test('butikken foerst: en proevekoersel advarer og fortsaetter (den udgiver intet)', { skip: POSIX_SKRIPT }, () => {
  for (const miljoe of MILJOER) {
    const r = koer({ ship: 0, skipCws: 1, butik: 'nej', miljoe });
    assert.equal(r.kode, 0, r.ud);
    assert.match(r.ud, /WARN: butikken udleverer ikke v1\.34\.0 endnu: .*en rigtig koersel standser her/);
    assert.match(r.ud, /SLUT venter=0 github=0 npm=0 registry=0/);
  }
});

test('butikken foerst: kun naar koerslen hverken udgiver paa GitHub, npm ELLER i registret, springes maalingen over', { skip: POSIX_SKRIPT }, () => {
  const alle = koer({ ship: 1, skipGithub: 1, skipNpm: 1, skipRegistry: 1, butik: 'nej' });
  assert.equal(alle.kode, 0, alle.ud);
  assert.match(alle.ud, /sprunget over/);
  assert.equal(alle.kaldt, '');
  // er bare ÉN af de tre med, gaelder kontrollen (review B, F4: registret alene var et hul)
  for (const [g, n, reg] of [[1, 1, 0], [1, 0, 1], [0, 1, 1]]) for (const miljoe of MILJOER) {
    const r = koer({ ship: 1, skipCws: 1, skipGithub: g, skipNpm: n, skipRegistry: reg, butik: 'nej', miljoe });
    assert.equal(r.kode, 1, `github=${g} npm=${n} registry=${reg}\n` + r.ud);
  }
});

test('butikken foerst: en kladde (--cws-draft) siges som kladde, ikke som indsendt til Google', { skip: POSIX_SKRIPT }, () => {
  for (const miljoe of MILJOER) {
  const r = koer({ ship: 1, draft: 1, butik: 'nej', miljoe });
  assert.equal(r.kode, 0, r.ud);
  assert.match(r.ud, /WARN: v1\.34\.0 er lagt som KLADDE i Chrome Web Store \(--cws-draft\) og er IKKE sendt til gennemgang/);
  assert.doesNotMatch(r.ud, /INDSENDT/);
  }
});

test('butikken foerst: trin 3b laeser kun de variabler, udfaldet maa afhaenge af', () => {
  const tilladt = new Set(['SKIP_GITHUB', 'SKIP_NPM', 'SKIP_REGISTRY', 'SKIP_CWS', 'SKIP_LOCAL', 'SHIP', 'CWS_DRAFT', 'REPO_ROOT', 'NEW_VERSION',
    'GITHUB_OUTPUT', 'GITHUB_ACTIONS', 'BUTIK_UD', 'BUTIK_SVAR', 'BUTIK_GRUND', 'BUTIK_OK', 'VENTER_PAA_BUTIK', 'MAERKE_SKUBBET', 'Y', 'Z',
    // 3/12 (1.35-undtagelsen, raekke 44 - fjernes i 1.36): npm foer butikken kun med flagene og den anden spaerres resultat, commit og
    // maalte version (test/npm-foerst-135.test.mjs). SPAERRE_BUTIK_* saettes kun af udgivelse.yml; mangler de, standser trin 3b.
    'NPM_FOERST', 'BUTIK_HAR', 'NPM_FOERST_GRUND', 'NPM_FOERST_HEAD', 'NPM_FOERST_SVAR', 'SPAERRE_BUTIK_RESULTAT', 'SPAERRE_BUTIK_UDVIDELSE', 'SPAERRE_BUTIK_SHA']);
  const laest = new Set([...blok().replace(/^\s*#.*$/gm, '').matchAll(/\$\{?!?([A-Za-z_][A-Za-z0-9_]*)/g)].map((m) => m[1]));   // ogsaa smaa bogstaver og ${!navn} (review B2)
  const ukendt = [...laest].filter((v) => !tilladt.has(v));
  assert.deepEqual(ukendt, [], 'trin 3b laeser variabler uden for listen (fx GENOPTAG eller UDGIVELSE_ISOLERET kunne slaa kontrollen fra): ' + ukendt.join(', '));
  // GITHUB_ACTIONS maa kun styre advarslen, ikke udfaldet
  for (const linje of blok().split('\n').filter((l) => l.includes('GITHUB_ACTIONS'))) assert.match(linje, /::warning::/, 'GITHUB_ACTIONS bruges til andet end advarslen: ' + linje.trim());
});

test('butikken foerst: trin 3b kalder ingen af scriptets egne funktioner (ud over step/warn/ok/die), og kun maalingen kan saette BUTIK_OK=1', () => {
  // review B2 (30/11): et fald tilbage til butikkens API (cws_har_version godtager PENDING_REVIEW) eller en funktion, der laeser
  // GENOPTAG, ville genaabne 1.31/1.33-fejlen; prøven koerer kun blokken, saa en funktion uden for den ville give exit 127 og et
  // «falsk» if - derfor et statisk forbud.
  const s = script();
  const funktioner = [...s.matchAll(/^([a-z_][a-z0-9_]*)\(\)\s*\{/gm)].map((m) => m[1]).filter((f) => !['step', 'warn', 'ok', 'die'].includes(f));
  assert.ok(funktioner.includes('cws_har_version') && funktioner.includes('gate'), 'fandt ikke scriptets funktioner: ' + funktioner.join(', '));
  const kode = blok().replace(/^\s*#.*$/gm, '').replace(/#[^\n"']*$/gm, '');
  const udenTekst = kode.replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/'[^']*'/g, "''");   // et ord i en besked er ikke et kald
  for (const f of funktioner) assert.doesNotMatch(udenTekst, new RegExp('(^|[^A-Za-z0-9_-])' + f + '([^A-Za-z0-9_-]|$)', 'm'), `trin 3b kalder ${f}`);
  assert.equal((kode.match(/BUTIK_OK=1/g) || []).length, 1, 'BUTIK_OK=1 maa kun saettes ét sted');
  assert.match(kode, /if BUTIK_SVAR="\$\(python3 "\$REPO_ROOT\/scripts\/hent-udgivet\.py" --udvidelse "\$NEW_VERSION" --ud "\$BUTIK_UD" 2>&1\)"; then\n\s+BUTIK_OK=1\n/, 'BUTIK_OK=1 skal staa lige efter en bestaaet maaling');
});

test('butikken foerst: GENOPTAG saettes kun af --genoptag, og UDGIVELSE_ISOLERET saettes aldrig af scriptet', () => {
  const s = script().replace(/^\s*#.*$/gm, '');
  const tildelinger = [...s.matchAll(/(?<![A-Za-z0-9_$])GENOPTAG=([^\s;]+)/g)].map((m) => m[0]);
  assert.deepEqual(tildelinger, ['GENOPTAG=0', 'GENOPTAG=1'], 'GENOPTAG maa kun faa sin startvaerdi og saettes af --genoptag: ' + tildelinger.join(', '));
  assert.match(s, /--genoptag\)\s+GENOPTAG=1; SKIP_CWS=1 ;;/);
  assert.doesNotMatch(s, /(^|[;&|]\s*|\bexport\s+|\bdeclare\s+(-\w+\s+)*|\blocal\s+)UDGIVELSE_ISOLERET=/m, 'scriptet maa ikke selv saette UDGIVELSE_ISOLERET');
  assert.doesNotMatch(readFileSync(join(rod, 'scripts/hent-udgivet.py'), 'utf8'), /os\.environ|getenv/, 'maalingen maa ikke afhaenge af miljoeet');
});

test('butikken foerst: slutlinjerne siger det, der skete - koert med hvert flag', { skip: POSIX_SKRIPT }, () => {
  const s = script();
  const slut = s.slice(s.indexOf('# ── done'));
  const d = mkdtempSync(join(tmpdir(), 'butik-slut-'));
  const koerSlut = (v) => {
    writeFileSync(join(d, 'slut.sh'), `ok() { echo "OK: $*"; }; warn() { echo "WARN: $*"; }; Y=""; Z=""; B=""; C=""; G=""; R=""\nNEW_VERSION=1.34.0; REGISTRY_EGET_JOB=0; SKIP_CWS=0; SKIP_GITHUB=0; CWS_DRAFT=0; BUTIK_OK=0; VENTER_PAA_BUTIK=0; MAERKE_SKUBBET=1; SHIP=1\n${Object.entries(v).map(([k, x]) => `${k}=${x}`).join('; ')}\n` + slut);
    return spawnSync('bash', [join(d, 'slut.sh')], { encoding: 'utf8' }).stdout;
  };
  const venter = koerSlut({ VENTER_PAA_BUTIK: 1 });
  assert.match(venter, /INDSENDT til Chrome Web Store og venter paa Google/); assert.match(venter, /maerket v1\.34\.0 er skubbet/); assert.match(venter, /koer igen med genoptag/);
  const kladde = koerSlut({ VENTER_PAA_BUTIK: 1, CWS_DRAFT: 1 });
  assert.match(kladde, /KLADDE/); assert.doesNotMatch(kladde, /INDSENDT/);
  const udenMaerke = koerSlut({ VENTER_PAA_BUTIK: 1, MAERKE_SKUBBET: 0, SKIP_GITHUB: 1 });
  assert.match(udenMaerke, /maerket er IKKE skubbet/); assert.match(udenMaerke, /--skip-cws uden --skip-github/); assert.doesNotMatch(udenMaerke, /koer igen med genoptag \(/);
  const udgivet = koerSlut({ BUTIK_OK: 1 });
  assert.match(udgivet, /CWS: udleverer v1\.34\.0 offentligt/); assert.match(udgivet, /GitHub: tag \+ release pushed/); assert.doesNotMatch(udgivet, /venter paa Google/);
  const udgivetKladde = koerSlut({ CWS_DRAFT: 1, SKIP_GITHUB: 1 });
  assert.match(udgivetKladde, /CWS: lagt som kladde/); assert.match(udgivetKladde, /GitHub: sprunget over/);
  const ikkeMaalt = koerSlut({});
  assert.doesNotMatch(ikkeMaalt, /udleverer v1\.34\.0 offentligt/, 'uden en bestaaet maaling maa slutlinjen ikke sige, at butikken udleverer versionen');
});

test('butikken foerst: konkurrent-vagten stopper ikke en genoptagelse, men stopper stadig en ny udgivelse', () => {
  const s = script();
  const m = s.match(/gate "konkurrent-vagt roed[^\n]*/g) || [];
  assert.equal(m.length, 1, 'konkurrent-vagtens gate findes præcis ét sted');
  const blokV = s.slice(s.indexOf('if VAGT_OUT="$(python3'), s.indexOf('# channel auth pre-flight'));
  assert.match(blokV, /if \[\[ "\$GENOPTAG" == 1 \]\]; then\n\s+#[^\n]*\n\s+#[^\n]*\n\s+warn "konkurrent-vagt roed ved genoptagelse[\s\S]*?else\n\s+gate "konkurrent-vagt roed/);
});

test('butikken foerst: trin 3b ligger efter butikstrinnet og foer GitHub-udgivelsen og npm, og intet flag springer det over', () => {
  const s = script();
  const i = (t) => { const n = s.indexOf(t); assert.ok(n > 0, 'mangler: ' + t); return n; };
  const b3 = i('step "3. Chrome Web Store publish"'), b3b = i('# <<BUTIK-FOERST'), slut = i('# BUTIK-FOERST>>');
  const g4 = i('step "4. GitHub: release"'), n5 = i('step "5. npm publish');
  assert.ok(b3 < b3b && slut < g4 && g4 < n5, 'raekkefoelgen skal vaere 3 butik -> 3b butikken foerst -> 4 GitHub -> 5 npm');
  // hver linje, der KOERER en udgivelse (run ...), ligger efter trin 3b - kommentarer og hjaelpetekst taeller ikke
  const koerer = [...s.matchAll(/^[^#\n]*\brun (?:gh release (?:create|upload)|bash -c "cd '\$REPO_ROOT\/mcp-server' && npm publish)/gm)].map((m) => m.index);
  assert.ok(koerer.length >= 3, 'fandt ikke udgivelseslinjerne (gh release create/upload, npm publish): ' + koerer.length);
  for (const k of koerer) assert.ok(k > slut, 'en udgivelseslinje ligger foer trin 3b: ' + s.slice(k, k + 80));
  assert.doesNotMatch(s, /--skip-butik|SKIP_BUTIK|--uden-butik/, 'der maa ikke vaere et flag, der springer butikken-foerst over');
  assert.doesNotMatch(blok(), /SKIP_FLOW|SKIP_TESTS|ALLOW_DIRTY|GENOPTAG|UDGIVELSE_ISOLERET|REGISTRY_EGET_JOB/, 'trin 3b maa kun afhaenge af, om koerslen udgiver noget');
  assert.match(blok(), /scripts\/hent-udgivet\.py" --udvidelse "\$NEW_VERSION"/, 'maalingen er den, der sammenligner butikkens pakke med maerket byte for byte');
});

test('butikken foerst: slutlinjen siger «indsendt, venter paa Google» og ikke «udgivet», naar koerslen standsede i trin 3b', () => {
  const s = script();
  const m = s.match(/if \[\[ "\$SHIP" == 1 && "\$\{VENTER_PAA_BUTIK:-0\}" == 1 \]\]; then\n([\s\S]*?)\nelif \[\[ "\$SHIP" == 1 \]\]; then/);
  assert.ok(m, 'slutlinjens gren for VENTER_PAA_BUTIK blev ikke fundet foer «Released»-grenen');
  assert.match(m[1], /INDSENDT til Chrome Web Store og venter paa Google/);
  assert.match(m[1], /KLADDE i Chrome Web Store/);
  assert.match(m[1], /\$MAERKE_SKUBBET" == 1 \]\] && echo "   • maerket v\$\{NEW_VERSION\} er skubbet" \|\| echo "   • maerket er IKKE skubbet/);
  assert.match(m[1], /IKKE koert/);
  assert.doesNotMatch(m[1], /Released|faerdigt for butik, GitHub og npm/);
});

test('butikken foerst: arbejdsgangens «butik_klar» springer kun indsendelsen over - trin 3b maaler stadig, og en proevekoersel er uaendret', { skip: POSIX_SKRIPT }, () => {
  const wf = readFileSync(join(rod, '.github/workflows/udgivelse.yml'), 'utf8');
  assert.match(wf, /\n      butik_klar:\n        description: '[^']+'\n        type: boolean\n        default: false\n/, 'inputtet butik_klar mangler eller er ikke et boolean med false som standard');
  const m = wf.match(/- name: udgivelses-scriptet\n[\s\S]*?\n        run: \|\n([\s\S]*?)\n\n/);
  assert.ok(m, 'udgivelses-trinnets run-blok blev ikke fundet');
  assert.match(m[0], /\n          BUTIK_KLAR: \$\{\{ inputs\.butik_klar \}\}\n/, 'inputtet skal foeres ind i trinnets miljoe');
  const krop = m[1].split('\n').map((l) => l.replace(/^ {10}/, '')).join('\n').replace(/\.\/\.internal\/runbrowsermcpupdate\.sh "\$VERSION" "\$\{flag\[@\]\}"/, 'echo "FLAG ${flag[*]}"');
  assert.match(krop, /echo "FLAG/, 'kaldet af scriptet blev ikke fundet');
  const flag = (ship, genoptag, klar) => {
    const r = spawnSync('bash', ['-c', krop], { encoding: 'utf8', env: { ...process.env, SHIP: ship, GENOPTAG: genoptag, BUTIK_KLAR: klar } });
    return (r.stdout.match(/^FLAG (.*)$/m) || [])[1] || r.stdout + r.stderr;
  };
  assert.match(flag('true', 'false', 'true'), /^--ship .* --skip-cws$/, 'butik_klar skal give --ship ... --skip-cws');
  assert.doesNotMatch(flag('true', 'false', 'false'), /--skip-cws/, 'uden butik_klar indsender en rigtig udgivelse');
  assert.doesNotMatch(flag('true', 'true', 'true'), /--skip-cws/, 'en genoptagelse springer selv butikken over (--genoptag)');
  assert.match(flag('true', 'true', 'true'), /--genoptag$/);
  assert.match(flag('false', 'false', 'true'), /^--skip-local .* --skip-cws$/, 'en proevekoersel er uaendret');
  // og scriptets trin 3b stopper en frisk koersel med --skip-cws, naar butikken ikke udleverer versionen (testet ovenfor: skipCws=1)
});

test('butikken foerst: arbejdsgangen koerer hverken det kolde tjek eller registret, mens pakken venter paa Google', () => {
  const wf = readFileSync(join(rod, '.github/workflows/udgivelse.yml'), 'utf8');
  assert.match(wf, /outputs:\n\s+venter_paa_butik: \$\{\{ steps\.skript\.outputs\.venter_paa_butik \}\}/);
  assert.match(wf, /- name: udgivelses-scriptet\n\s+id: skript\n/);
  const job = (navn) => { const m = wf.match(new RegExp('\\n  ' + navn + ':\\n([\\s\\S]*?)(?=\\n  [a-z-]+:\\n|$)')); assert.ok(m, 'jobbet ' + navn); return m[1]; };
  // 3/12: med !cancelled() og udgivs eget resultat, saa et oversprunget «spaerre-butik» (1.35-undtagelsen) ikke tager det kolde tjek med sig
  assert.match(job('efter'), /if: \$\{\{ !cancelled\(\) && needs\.udgiv\.result == 'success' && inputs\.ship && needs\.udgiv\.outputs\.venter_paa_butik != 'ja' \}\}/);
  assert.match(job('registry'), /if: \$\{\{[^\n]*needs\.udgiv\.outputs\.venter_paa_butik != 'ja'[^\n]*\}\}/);
});
