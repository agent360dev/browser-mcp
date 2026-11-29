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
const script = () => readFileSync(join(rod, 'runbrowsermcpupdate.sh'), 'utf8');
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
    if (miljoe.GITHUB_ACTIONS) assert.match(r.ud, /^::warning::v1\.34\.0 venter paa Chrome Web Store/m, hvor);
    else assert.doesNotMatch(r.ud, /::warning::/, hvor);
  }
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
  for (const butik of ['crash', 'traceback']) {
    const gen = koer({ ship: 1, skipCws: 1, butik });
    assert.equal(gen.kode, 1, gen.ud);
    assert.match(gen.ud, /DIE: butikken udleverer ikke v1\.34\.0 offentligt endnu \(IKKE MAALT: /, gen.ud);
    const frisk = koer({ ship: 1, butik });
    assert.match(frisk.ud, /SLUT venter=1 github=1 npm=1 registry=1 lokal=1 ok=0/, frisk.ud);
    assert.match(frisk.ud, /venter.*|endnu: IKKE MAALT/, frisk.ud);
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
  const r = koer({ ship: 0, skipCws: 1, butik: 'nej' });
  assert.equal(r.kode, 0, r.ud);
  assert.match(r.ud, /WARN: butikken udleverer ikke v1\.34\.0 endnu: .*en rigtig koersel standser her/);
  assert.match(r.ud, /SLUT venter=0 github=0 npm=0 registry=0/);
});

test('butikken foerst: kun naar koerslen hverken udgiver paa GitHub, npm ELLER i registret, springes maalingen over', { skip: POSIX_SKRIPT }, () => {
  const alle = koer({ ship: 1, skipGithub: 1, skipNpm: 1, skipRegistry: 1, butik: 'nej' });
  assert.equal(alle.kode, 0, alle.ud);
  assert.match(alle.ud, /sprunget over/);
  assert.equal(alle.kaldt, '');
  // er bare ÉN af de tre med, gaelder kontrollen (review B, F4: registret alene var et hul)
  for (const [g, n, reg] of [[1, 1, 0], [1, 0, 1], [0, 1, 1]]) {
    const r = koer({ ship: 1, skipCws: 1, skipGithub: g, skipNpm: n, skipRegistry: reg, butik: 'nej' });
    assert.equal(r.kode, 1, `github=${g} npm=${n} registry=${reg}\n` + r.ud);
  }
});

test('butikken foerst: en kladde (--cws-draft) siges som kladde, ikke som indsendt til Google', { skip: POSIX_SKRIPT }, () => {
  const r = koer({ ship: 1, draft: 1, butik: 'nej' });
  assert.equal(r.kode, 0, r.ud);
  assert.match(r.ud, /WARN: v1\.34\.0 er lagt som KLADDE i Chrome Web Store \(--cws-draft\) og er IKKE sendt til gennemgang/);
  assert.doesNotMatch(r.ud, /INDSENDT/);
});

test('butikken foerst: trin 3b laeser kun de variabler, udfaldet maa afhaenge af', () => {
  const tilladt = new Set(['SKIP_GITHUB', 'SKIP_NPM', 'SKIP_REGISTRY', 'SKIP_CWS', 'SKIP_LOCAL', 'SHIP', 'CWS_DRAFT', 'REPO_ROOT', 'NEW_VERSION',
    'GITHUB_OUTPUT', 'GITHUB_ACTIONS', 'BUTIK_UD', 'BUTIK_SVAR', 'BUTIK_GRUND', 'BUTIK_OK', 'VENTER_PAA_BUTIK', 'MAERKE_SKUBBET', 'Y', 'Z']);
  const laest = new Set([...blok().replace(/^\s*#.*$/gm, '').matchAll(/\$\{?([A-Z_][A-Z0-9_]*)/g)].map((m) => m[1]));
  const ukendt = [...laest].filter((v) => !tilladt.has(v));
  assert.deepEqual(ukendt, [], 'trin 3b laeser variabler uden for listen (fx GENOPTAG eller UDGIVELSE_ISOLERET kunne slaa kontrollen fra): ' + ukendt.join(', '));
  // GITHUB_ACTIONS maa kun styre advarslen, ikke udfaldet
  for (const linje of blok().split('\n').filter((l) => l.includes('GITHUB_ACTIONS'))) assert.match(linje, /::warning::/, 'GITHUB_ACTIONS bruges til andet end advarslen: ' + linje.trim());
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

test('butikken foerst: arbejdsgangen koerer hverken det kolde tjek eller registret, mens pakken venter paa Google', () => {
  const wf = readFileSync(join(rod, '.github/workflows/udgivelse.yml'), 'utf8');
  assert.match(wf, /outputs:\n\s+venter_paa_butik: \$\{\{ steps\.skript\.outputs\.venter_paa_butik \}\}/);
  assert.match(wf, /- name: udgivelses-scriptet\n\s+id: skript\n/);
  const job = (navn) => { const m = wf.match(new RegExp('\\n  ' + navn + ':\\n([\\s\\S]*?)(?=\\n  [a-z-]+:\\n|$)')); assert.ok(m, 'jobbet ' + navn); return m[1]; };
  assert.match(job('efter'), /if: \$\{\{ inputs\.ship && needs\.udgiv\.outputs\.venter_paa_butik != 'ja' \}\}/);
  assert.match(job('registry'), /if: \$\{\{[^\n]*needs\.udgiv\.outputs\.venter_paa_butik != 'ja'[^\n]*\}\}/);
});
