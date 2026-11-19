/**
 * R2 (scripts-review F3, 19/11-2026): regel 10 - butikken foerst - i repoets EGEN udgivelsesvej.
 *
 * Reglen (Gustav 18/11): udvidelsen indsendes og GODKENDES, foer serveren gaar paa npm, og foer noget lover det nye;
 * udgivelsesscriptets npm-trin stopper, hvis butikken ikke udleverer samme version (maalt paa butikkens egen
 * opdateringsadresse, ikke paa konsollen). Den fandtes kun i 1.33-scriptet uden for repoet. `udgivelse.yml` ->
 * `runbrowsermcpupdate.sh --ship` indsendte til butikken (trin 3) og udgav GitHub, npm og registret i samme koersel: 1.31.
 *
 * Her: maalingen (scripts/butik-foerst.sh) mod en falsk curl (shell-funktion, intet net), trin 3b i udgivelsesscriptet,
 * genoptagelsen --npm-efter-butik, og at workflowet genoptager med den.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const POSIX = process.platform === 'win32' && 'udgivelsesscripts koerer kun paa macOS/Linux';
const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const BF = join(rod, 'scripts/butik-foerst.sh');
const script = () => readFileSync(join(rod, 'runbrowsermcpupdate.sh'), 'utf8');
const crx = (v) => `https://clients2.googleusercontent.com/crx/blobs/AVsOOGh/JDEHGALFFMFFHFHMMHAOKFBFNAFNMGCL_${v.replace(/\./g, '_')}.crx`;

/**
 * En falsk curl som shell-funktion (slaar PATH). `svar` er en liste: ét svar pr. kald, det sidste gentages.
 * Et svar er { kode, adresse } (skrives som curl -w '%{http_code} %{redirect_url}') eller { exit } (curl fejlede).
 */
function falskCurl(svar, d) {
  const filer = svar.map((s, i) => { const f = join(d, `svar${i}`); writeFileSync(f, s.exit ? `EXIT ${s.exit}` : `${s.kode} ${s.adresse ?? ''}`); return f; });
  return `curl() {
  local n; n=$(cat '${d}/n' 2>/dev/null || echo 0); n=$((n+1)); echo $n > '${d}/n'
  local i=$((n-1)); [ $i -gt ${svar.length - 1} ] && i=${svar.length - 1}
  local f='${d}'/svar$i
  local t; t=$(cat "$f")
  case "$t" in "EXIT "*) return "\${t#EXIT }" ;; esac
  printf '%s' "$t"
}`;
}
function maal(svar, kald) {
  const d = mkdtempSync(join(tmpdir(), 'butik-foerst-'));
  try {
    const r = spawnSync('bash', ['-c', `set -uo pipefail\n${falskCurl(svar, d)}\n. '${BF}'\n${kald}`], { encoding: 'utf8' });
    return { ...r, kald: Number(readFileSync(join(d, 'n'), 'utf8').trim() || 0) };
  } finally { rmSync(d, { recursive: true, force: true }); }
}
const foerst = (svar, v = '1.34.0') => maal(svar, `butik_foerst ${v}; echo "rc=$? svar=$BUTIK_SVAR"`);

test('butik-foerst: versionen laeses af crx-filnavnet som i vagten (butik-npm.py)', { skip: POSIX }, () => {
  const tabel = [
    [crx('1.33.0.0'), '1.33.0'],
    [crx('1.30.3.0'), '1.30.3'],
    [crx('1.33.0.5'), '1.33.0.5'],          // en fjerde del forsvinder ikke: 1.33.0.5 er ikke 1.33.0
    [crx('1.34.0'), '1.34.0'],
    [crx('1.34.0.0') + '?x=1#y', '1.34.0'], // forespoergsel/fragment (scripts-review F9)
    ['https://h/noget.zip', ''],
    ['https://h/X_1_34.crx', ''],
    ['', ''],
  ];
  for (const [adr, v] of tabel) {
    const r = spawnSync('bash', ['-c', `. '${BF}'; butik_version_fra_adresse "$1"; echo "rc=$?"`, '_', adr], { encoding: 'utf8' });
    const ud = r.stdout.trim().split('\n');
    assert.equal(ud.at(-1), v ? 'rc=0' : 'rc=1', `${adr}: ${r.stdout}`);
    if (v) assert.equal(ud[0], v, adr);
  }
});

test('butik-foerst: butikken udleverer praecis versionen -> 0 (og maalingen er en omdirigering paa den rigtige adresse)', { skip: POSIX }, () => {
  const r = foerst([{ kode: 302, adresse: crx('1.34.0.0') }]);
  assert.match(r.stdout, /rc=0 svar=1\.34\.0/, r.stdout + r.stderr);
  const kilde = readFileSync(BF, 'utf8');
  assert.ok(kilde.includes('https://clients2.google.com/service/update2/crx?response=redirect&prodversion=141.0&acceptformat=crx2,crx3&x=id%3D${BUTIK_UDVIDELSE_ID}%26uc'),
    'maalingen bruger ikke butikkens opdateringsadresse (som vagten)');
  assert.match(kilde, /BUTIK_UDVIDELSE_ID='jdehgalffmffhfhmmhaokfbfnafnmgcl'/);
  assert.doesNotMatch(kilde, /curl[^\n]*\s-L\b/, 'omdirigeringen maa ikke foelges - dens adresse ER maalingen');
});

test('butik-foerst: butikken udleverer en ANDEN version -> 1 med versionen (ogsaa en 4-delt ved siden af)', { skip: POSIX }, () => {
  assert.match(foerst([{ kode: 302, adresse: crx('1.33.0.0') }]).stdout, /rc=1 svar=1\.33\.0$/m);
  assert.match(foerst([{ kode: 301, adresse: crx('1.34.0.5') }]).stdout, /rc=1 svar=1\.34\.0\.5$/m, '1.34.0.5 blev godtaget som 1.34.0');
  assert.match(foerst([{ kode: 302, adresse: crx('1.35.0.0') }]).stdout, /rc=1 svar=1\.35\.0$/m, 'butikken foran er heller ikke «samme version»');
});

test('butik-foerst: et svar der ikke kom eller ikke kan laeses er ALDRIG et ja -> 2, efter tre forsoeg', { skip: POSIX }, () => {
  for (const [navn, s] of Object.entries({
    'curl fejlede (timeout)': { exit: 28 },
    'HTTP 200 (XML i stedet for omdirigering)': { kode: 200 },
    'HTTP 204': { kode: 204 },
    'HTTP 500': { kode: 500 },
    'omdirigering uden adresse': { kode: 302 },
    'omdirigering til noget andet end en crx': { kode: 302, adresse: 'https://accounts.google.com/ServiceLogin' },
    'store bogstaver .CRX': { kode: 302, adresse: crx('1.34.0.0').replace('.crx', '.CRX') },
    'intet svar overhovedet (000)': { kode: '000' },
  })) {
    const r = foerst([s]);
    assert.match(r.stdout, /rc=2 svar=$/m, `${navn}: ${r.stdout}`);
    assert.equal(r.kald, 3, `${navn}: ${r.kald} forsoeg, ikke 3`);
  }
});

test('butik-foerst: to forbigaaende fejl og saa et svar -> det maalte svar gaelder', { skip: POSIX }, () => {
  const r = foerst([{ exit: 7 }, { kode: 503 }, { kode: 302, adresse: crx('1.34.0.0') }]);
  assert.match(r.stdout, /rc=0 svar=1\.34\.0/, r.stdout);
  assert.equal(r.kald, 3);
});

// ── udgivelsesscriptet ──────────────────────────────────────────────────────────────────────────────────────────────

test('runbrowsermcpupdate.sh: trin 3b ligger efter butikken og FOER GitHub, npm og registret, og maalingen sources', { skip: POSIX }, () => {
  const s = script();
  const i = (t) => { const x = s.indexOf(t); assert.ok(x > -1, `${t} findes ikke`); return x; };
  const cws = i('step "3. Chrome Web Store'), b3 = i('step "3b. Butikken foerst'), gh = i('step "4. GitHub'),
    npm = i('step "5. npm publish'), reg = i('step "5b. MCP registry');
  assert.ok(cws < b3 && b3 < gh && gh < npm && npm < reg, 'trin 3b ligger ikke mellem butikken og GitHub/npm/registret');
  assert.match(s, /\n\. "\$\(dirname "\$0"\)\/scripts\/butik-foerst\.sh"\n/, 'scripts/butik-foerst.sh sources ikke');
});

function trin3b({ ship, svar = null, rc = 0, spring = {} }) {
  const s = script();
  const blok = s.slice(s.indexOf('step "3b. Butikken foerst'), s.indexOf('# ── 4. GitHub: release'));
  const r = spawnSync('bash', ['-c', `set -euo pipefail
step() { :; }; ok() { echo "OK: $*"; }; warn() { echo "WARN: $*"; }; die() { echo "DIE: $*"; exit 7; }
butik_foerst() { BUTIK_SVAR='${svar ?? ''}'; echo "MAALT $1" >&2; return ${rc}; }
SHIP=${ship ? 1 : 0}; NEW_VERSION=1.34.0; SKIP_GITHUB=${spring.github ? 1 : 0}; SKIP_NPM=${spring.npm ? 1 : 0}; SKIP_REGISTRY=${spring.registry ? 1 : 0}; REGISTRY_EGET_JOB=${spring.egetJob ? 1 : 0}
${blok}
echo SLUT`], { encoding: 'utf8' });
  return r;
}

test('trin 3b: --ship og butikken udleverer stadig den gamle version -> STOP med «indsendt, ikke godkendt endnu» og genoptagelsen', { skip: POSIX }, () => {
  const r = trin3b({ ship: true, svar: '1.33.0', rc: 1 });
  assert.equal(r.status, 7, `npm-vejen gik videre, selv om butikken udleverer 1.33.0: ${r.stdout}`);
  assert.match(r.stdout, /DIE: Chrome Web Store udleverer v1\.33\.0, ikke v1\.34\.0: indsendt, ikke godkendt endnu/);
  assert.match(r.stdout, /--npm-efter-butik/, 'beskeden siger ikke hvordan man genoptager');
  assert.match(r.stdout, /naar butikken udleverer v1\.34\.0/);
  assert.doesNotMatch(r.stdout, /SLUT/);
});

test('trin 3b: --ship og butikken kunne ikke maales -> STOP, aldrig «ok»', { skip: POSIX }, () => {
  const r = trin3b({ ship: true, rc: 2 });
  assert.equal(r.status, 7, r.stdout);
  assert.match(r.stdout, /DIE: .*kunne ikke maales.*ikke et ja/);
});

test('trin 3b: butikken udleverer versionen -> videre; proevekoersel advarer kun; intet at vogte -> ingen maaling', { skip: POSIX }, () => {
  const ja = trin3b({ ship: true, svar: '1.34.0', rc: 0 });
  assert.equal(ja.status, 0, ja.stdout); assert.match(ja.stdout, /OK: Chrome Web Store udleverer v1\.34\.0/); assert.match(ja.stdout, /SLUT/);
  const proeve = trin3b({ ship: false, svar: '1.33.0', rc: 1 });
  assert.equal(proeve.status, 0, `proevekoerslen (jobbet «kandidat») doede: ${proeve.stdout}`);
  assert.match(proeve.stdout, /WARN: proevekoersel: Chrome Web Store udleverer v1\.33\.0\. En rigtig udgivelse stopper her/);
  const prepare = trin3b({ ship: true, rc: 1, spring: { github: true, npm: true, registry: true } });
  assert.equal(prepare.status, 0, `--prepare (springer alt offentligt over) blev stoppet: ${prepare.stdout}`);
  assert.doesNotMatch(prepare.stderr, /MAALT/);
  // Kun registret tilbage (i dette script) vogtes ogsaa.
  const reg = trin3b({ ship: true, svar: '1.33.0', rc: 1, spring: { github: true, npm: true } });
  assert.equal(reg.status, 7, `registret alene slap uden om butikken: ${reg.stdout}`);
});

test('--npm-efter-butik: saetter genoptagelse og springer butikken over; kraever tag paa HEAD og at butikken UDLEVERER versionen', { skip: POSIX }, () => {
  const s = script();
  assert.match(s, /--npm-efter-butik\) NPM_EFTER_BUTIK=1; GENOPTAG=1; SKIP_CWS=1 ;;/, 'flaget findes ikke eller saetter ikke genoptagelsen');
  const fn = s.slice(s.indexOf('genoptag_tjek() {'), s.indexOf('\n}', s.indexOf('genoptag_tjek() {')) + 2);
  const fraBlok = s.indexOf('\nif [[ "$GENOPTAG" == 1 ]]; then', s.indexOf('cws_har_version() {')) + 1;
  const blok = s.slice(fraBlok, s.indexOf('\nfi\n', fraBlok) + 4);
  const d = mkdtempSync(join(tmpdir(), 'npm-efter-butik-'));
  const git = (...a) => execFileSync('git', a, { cwd: d, stdio: 'pipe', env: { ...process.env,
    GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
  try {
    git('init', '-q'); writeFileSync(join(d, 'a'), 'a'); git('add', 'a'); git('commit', '-q', '-m', 'a');
    const koer = ({ ship = 1, rc = 0, svar = '' }) => spawnSync('bash', ['-c', `set -euo pipefail
      ok(){ echo "OK:$*"; }; die(){ echo "DIE:$*"; exit 1; }
      cd '${d}'; SHIP=${ship}; GENOPTAG=1; NPM_EFTER_BUTIK=1; NEW_VERSION=1.34.0
      ${fn}
      cws_har_version(){ echo "KONSOLLEN-SPURGT"; return 0; }
      butik_foerst(){ BUTIK_SVAR='${svar}'; return ${rc}; }
      ${blok}`], { encoding: 'utf8' });
    assert.match(koer({}).stdout, /DIE:--genoptag kraever tagget/, 'uden tag gik genoptagelsen igennem');
    git('tag', '-a', 'v1.34.0', '-m', 'v');
    const gammel = koer({ rc: 1, svar: '1.33.0' }).stdout;
    assert.match(gammel, /DIE:--npm-efter-butik: Chrome Web Store udleverer stadig v1\.33\.0, ikke v1\.34\.0/, gammel);
    assert.match(koer({ rc: 2 }).stdout, /DIE:--npm-efter-butik: butikkens opdateringsadresse kunne ikke maales/);
    const ja = koer({ rc: 0, svar: '1.34.0' }).stdout;
    assert.match(ja, /OK:Chrome Web Store udleverer v1\.34\.0/);
    assert.doesNotMatch(ja + gammel, /KONSOLLEN-SPURGT/, 'genoptagelsen spurgte konsollen (PENDING_REVIEW taeller som ja dér) i stedet for opdateringsadressen');
    assert.match(koer({ ship: 0 }).stdout, /DIE:--genoptag bruges kun med --ship/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('workflow: genoptag i udgivelse.yml genoptager med --npm-efter-butik (butikkens udlevering, ikke konsollen)', () => {
  const wf = readFileSync(join(rod, '.github/workflows/udgivelse.yml'), 'utf8');
  const fra = wf.indexOf('if [[ "$GENOPTAG" == "true" ]]; then');
  const gren = wf.slice(fra, wf.indexOf('\n          else\n', fra));
  assert.ok(fra > -1 && gren.length > 40, 'genoptagelsesgrenen i udgivelse.yml blev ikke fundet');
  assert.match(gren, /flag\+=\(--npm-efter-butik\)/, 'workflowets genoptagelse bruger ikke --npm-efter-butik');
  assert.doesNotMatch(gren, /flag\+=\(--genoptag\)/);
});
