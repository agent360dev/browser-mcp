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
if s == 'crash': raise RuntimeError('netvaerket svarede ikke')
print('✗ butikken udleverer 1.33.0, forventede 1.34.0', file=sys.stderr); sys.exit(1)
`;
const koer = ({ ship, skipCws = 0, skipGithub = 0, skipNpm = 0, butik }) => {
  const d = mkdtempSync(join(tmpdir(), 'butik-foerst-'));
  mkdirSync(join(d, 'scripts'));
  writeFileSync(join(d, 'scripts/hent-udgivet.py'), ATTRAP);
  const hoved = `set -euo pipefail
step() { :; }; warn() { echo "WARN: $*"; }; ok() { echo "OK: $*"; }; die() { echo "DIE: $*"; exit 1; }
Y=""; Z=""; B=""; REPO_ROOT="${d}"; NEW_VERSION=1.34.0; SKIP_REGISTRY=0
SHIP=${ship}; SKIP_CWS=${skipCws}; SKIP_GITHUB=${skipGithub}; SKIP_NPM=${skipNpm}
export GITHUB_OUTPUT="${d}/output"
`;
  writeFileSync(join(d, 'koer.sh'), hoved + blok() + '\necho "SLUT venter=$VENTER_PAA_BUTIK github=$SKIP_GITHUB npm=$SKIP_NPM registry=$SKIP_REGISTRY"\n');
  const r = spawnSync('bash', [join(d, 'koer.sh')], { encoding: 'utf8', env: { ...process.env, BUTIK: butik } });
  const fil = (n) => (existsSync(join(d, n)) ? readFileSync(join(d, n), 'utf8') : '');
  return { kode: r.status, ud: r.stdout + r.stderr, output: fil('output'), kaldt: fil('scripts/kaldt') };
};

test('butikken foerst: en frisk indsendelse standser foer GitHub-udgivelsen, npm og registret - uden at fejle', { skip: POSIX_SKRIPT }, () => {
  const r = koer({ ship: 1, butik: 'nej' });
  assert.equal(r.kode, 0, r.ud);
  assert.match(r.ud, /SLUT venter=1 github=1 npm=1 registry=1/);
  assert.match(r.ud, /WARN: INDSENDT til Chrome Web Store, men butikken udleverer ikke v1\.34\.0 endnu: ✗ butikken udleverer 1\.33\.0/);
  assert.match(r.ud, /IKKE koert.*genoptag/);
  assert.equal(r.output, 'venter_paa_butik=ja\n');
  assert.equal(r.kaldt, '--udvidelse 1.34.0 --ud ' + r.kaldt.split(' ').pop(), 'maalingen skal spoerge efter netop den version, der udgives');
});

test('butikken foerst: en genoptagelse, foer butikken udleverer versionen, stopper roedt og udgiver intet', { skip: POSIX_SKRIPT }, () => {
  const r = koer({ ship: 1, skipCws: 1, butik: 'nej' });
  assert.equal(r.kode, 1, r.ud);
  assert.match(r.ud, /DIE: butikken udleverer ikke v1\.34\.0 offentligt endnu/);
  assert.doesNotMatch(r.ud, /SLUT/);
});

test('butikken foerst: et svar, der ikke kunne maales, er ikke «udleveret»', { skip: POSIX_SKRIPT }, () => {
  const gen = koer({ ship: 1, skipCws: 1, butik: 'crash' });
  assert.equal(gen.kode, 1, gen.ud);
  assert.match(gen.ud, /DIE: butikken udleverer ikke v1\.34\.0 offentligt endnu: .*netvaerket svarede ikke/);
  const frisk = koer({ ship: 1, butik: 'crash' });
  assert.match(frisk.ud, /SLUT venter=1 github=1 npm=1 registry=1/, frisk.ud);
});

test('butikken foerst: naar butikken udleverer versionen, fortsaetter koerslen til GitHub og npm', { skip: POSIX_SKRIPT }, () => {
  for (const skipCws of [0, 1]) {
    const r = koer({ ship: 1, skipCws, butik: 'ja' });
    assert.equal(r.kode, 0, r.ud);
    assert.match(r.ud, /OK: butikken udleverer v1\.34\.0, byte for byte lig maerket/);
    assert.match(r.ud, /SLUT venter=0 github=0 npm=0 registry=0/);
    assert.equal(r.output, 'venter_paa_butik=nej\n');
  }
});

test('butikken foerst: en proevekoersel advarer og fortsaetter (den udgiver intet)', { skip: POSIX_SKRIPT }, () => {
  const r = koer({ ship: 0, skipCws: 1, butik: 'nej' });
  assert.equal(r.kode, 0, r.ud);
  assert.match(r.ud, /WARN: butikken udleverer ikke v1\.34\.0 endnu: .*en rigtig koersel standser her/);
  assert.match(r.ud, /SLUT venter=0 github=0 npm=0 registry=0/);
});

test('butikken foerst: uden GitHub-udgivelse og npm i koerslen er der intet at holde tilbage, og butikken spoerges ikke', { skip: POSIX_SKRIPT }, () => {
  const r = koer({ ship: 1, skipGithub: 1, skipNpm: 1, butik: 'nej' });
  assert.equal(r.kode, 0, r.ud);
  assert.match(r.ud, /sprunget over/);
  assert.equal(r.kaldt, '');
  // men er bare ÉN af dem med, gaelder kontrollen
  assert.equal(koer({ ship: 1, skipCws: 1, skipGithub: 1, butik: 'nej' }).kode, 1);
  assert.equal(koer({ ship: 1, skipCws: 1, skipNpm: 1, butik: 'nej' }).kode, 1);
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
  assert.doesNotMatch(blok(), /SKIP_LOCAL|SKIP_FLOW|SKIP_TESTS|ALLOW_DIRTY/, 'trin 3b maa kun afhaenge af, om koerslen udgiver noget');
  assert.match(blok(), /scripts\/hent-udgivet\.py" --udvidelse "\$NEW_VERSION"/, 'maalingen er den, der sammenligner butikkens pakke med maerket byte for byte');
});

test('butikken foerst: slutlinjen siger «indsendt, venter paa Google» og ikke «udgivet», naar koerslen standsede i trin 3b', () => {
  const s = script();
  const m = s.match(/if \[\[ "\$SHIP" == 1 && "\$\{VENTER_PAA_BUTIK:-0\}" == 1 \]\]; then\n([\s\S]*?)\nelif \[\[ "\$SHIP" == 1 \]\]; then/);
  assert.ok(m, 'slutlinjens gren for VENTER_PAA_BUTIK blev ikke fundet foer «Released»-grenen');
  assert.match(m[1], /INDSENDT til Chrome Web Store og venter paa Google/);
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
