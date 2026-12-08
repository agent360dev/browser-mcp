/**
 * npm foer butikken - KUN 1.35.0, denne ene gang (raekke 44, Gustavs valg; DESIGN-PARRING-188 §6).
 *
 * 1.35-serveren virker med butikkens 1.34-udvidelse, mens en 1.35-udvidelse intet kan med en aeldre server. Derfor gaar serveren
 * paa npm foer Chrome Web Store har 1.35-udvidelsen. Trin 3b (butikken foerst) standser ellers GitHub, npm og registret, til
 * butikken udleverer versionen; undtagelsen lader det gaa videre, KUN naar alt dette holder:
 *   1. flaget gaelder den bogstavelige version 1.35.0 (alt andet standser);
 *   2a. butikken udleverer maalbart 1.33.x eller 1.34.x lige nu (hent-udgivet.py, byte for byte mod maerket for netop den version;
 *       1.34 blev sprunget over i butikken 8/12, saa den udleverer 1.33.0);
 *   2b. workflowets anden flow-spaerre koerte DEN NYE server groent mod netop den butiksudvidelse, paa netop denne commit;
 *   4. den anden spaerre er koblet paa og paakraevet: workflowet naar ikke npm i npm-foerst uden den;
 *   5. koerslen indsender aldrig til butikken (--skip-cws); indsendelsen er et menneskes tryk i konsollen.
 * Ellers standser trin 3b PRAECIS som foer, og GitHub, npm og registret roeres ikke.
 *
 * ⛔ FJERNES I 1.36 sammen med koden (se # <<NPM-FOERST-VAGT i .internal/runbrowsermcpupdate.sh).
 * Proeverne laeser blokkene ud af scriptet og arbejdsgangene og koerer dem med attrapper, saa de foelger koden.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, existsSync, chmodSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const POSIX = process.platform === 'win32' && 'runbrowsermcpupdate.sh og arbejdsgangenes bash koerer kun paa macOS/Linux';
const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const laes = (f) => readFileSync(join(rod, f), 'utf8');
const script = () => laes('.internal/runbrowsermcpupdate.sh');
const mellem = (tekst, fra, til) => {
  const a = tekst.indexOf(fra), b = tekst.indexOf(til, a);
  assert.ok(a > -1 && b > a, `fandt ikke ${fra} ... ${til}`);
  return tekst.slice(a, b);
};
const bash = (kode, env, args = []) => {
  const r = spawnSync('bash', ['-c', kode, '_', ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env } });
  return { kode: r.status, ud: r.stdout + r.stderr };
};

// ── betingelse 1 (og 5): flagene ────────────────────────────────────────────────────────────────────────────────────

/** Scriptets AEGTE argumentlaesning til og med vagten, med `die` som attrap. */
const vagt = (args) => bash(`set -euo pipefail
die() { echo "DIE: $*"; exit 7; }
${mellem(script(), '\nNEW_VERSION=""', '# NPM-FOERST-VAGT>>')}
echo "PASSERET npm=$NPM_FOERST butik=$BUTIK_HAR ship=$SHIP cws=$SKIP_CWS"`, {}, args);

const GODE = ['1.35.0', '--ship', '--skip-cws', '--npm-foerst=1.35.0', '--butik-har=1.34.0'];

test('betingelse 1: flaget med en anden version end den bogstavelige 1.35.0 standser foer alt andet', { skip: POSIX }, () => {
  for (const args of [
    ['1.36.0', '--ship', '--skip-cws', '--npm-foerst=1.35.0', '--butik-har=1.34.0'],
    ['1.35.0', '--ship', '--skip-cws', '--npm-foerst=1.36.0', '--butik-har=1.34.0'],
    ['1.35.1', '--ship', '--skip-cws', '--npm-foerst=1.35.1', '--butik-har=1.34.0'],
    ['1.34.9', '--ship', '--skip-cws', '--npm-foerst=1.34.9', '--butik-har=1.34.0'],
    ['1.35.0', '--ship', '--skip-cws', '--npm-foerst=v1.35.0', '--butik-har=1.34.0'],
    ['1.35.0', '--ship', '--skip-cws', '--npm-foerst=1.35', '--butik-har=1.34.0'],
    ['1.35.0', '--ship', '--skip-cws', '--butik-har=1.34.0'],
  ]) {
    const r = vagt(args);
    assert.equal(r.kode, 7, `${args.join(' ')} slap igennem:\n${r.ud}`);
    assert.match(r.ud, /DIE: --npm-foerst er en undtagelse for 1\.35\.0 alene/, args.join(' '));
  }
  // --butik-har skal vaere en 1.33.x eller 1.34.x
  for (const har of ['1.32.9', '1.35.0', '1.34', '1.33', '1.34.0x', 'x1.34.0', 'x1.33.0', '']) {
    const r = vagt(['1.35.0', '--ship', '--skip-cws', '--npm-foerst=1.35.0', `--butik-har=${har}`]);
    assert.equal(r.kode, 7, `--butik-har=${har} slap igennem:\n${r.ud}`);
    assert.match(r.ud, /DIE: --npm-foerst kraever --butik-har=<1\.33\.x eller 1\.34\.x>/);
  }
  // et loest tal efter flaget er ikke en vaerdi: det ville blive laest som versionen
  const loest = vagt(['1.35.0', '--ship', '--skip-cws', '--npm-foerst', '1.35.0']);
  assert.equal(loest.kode, 7, loest.ud);
  // kalibrering: de rigtige flag og ingen flag passerer
  assert.match(vagt(GODE).ud, /PASSERET npm=1\.35\.0 butik=1\.34\.0 ship=1 cws=1/);
  assert.match(vagt(['1.35.0', '--ship', '--skip-cws', '--npm-foerst=1.35.0', '--butik-har=1.34.17']).ud, /PASSERET/);
  // 8/12: butikken udleverer 1.33.0, fordi 1.34 blev sprunget over
  assert.match(vagt(['1.35.0', '--ship', '--skip-cws', '--npm-foerst=1.35.0', '--butik-har=1.33.0']).ud, /PASSERET npm=1\.35\.0 butik=1\.33\.0 ship=1 cws=1/);
  assert.match(vagt(['1.36.0', '--ship']).ud, /PASSERET npm= butik= ship=1 cws=0/);
});

test('betingelse 1+5: undtagelsen kraever en rigtig udgivelse, der IKKE indsender til butikken', { skip: POSIX }, () => {
  const udenShip = vagt(GODE.filter((a) => a !== '--ship'));
  assert.equal(udenShip.kode, 7, udenShip.ud);
  assert.match(udenShip.ud, /DIE: --npm-foerst bruges kun med --ship/);
  const prepare = vagt([...GODE.filter((a) => a !== '--ship'), '--prepare']);
  assert.equal(prepare.kode, 7, prepare.ud);
  const udenSkipCws = vagt(GODE.filter((a) => a !== '--skip-cws'));
  assert.equal(udenSkipCws.kode, 7, udenSkipCws.ud);
  assert.match(udenSkipCws.ud, /DIE: --npm-foerst indsender aldrig til butikken: koer med --skip-cws/);
  // --genoptag saetter selv SKIP_CWS=1 og maa gerne bruges (den kraever butikkens eget ja i sin egen vagt)
  assert.match(vagt([...GODE.filter((a) => a !== '--skip-cws'), '--genoptag']).ud, /PASSERET .* cws=1/);
});

// ── trin 3b med attrap for scripts/hent-udgivet.py ───────────────────────────────────────────────────────────────────

const blok3b = () => {
  const m = script().match(/# <<BUTIK-FOERST\n([\s\S]*?)# BUTIK-FOERST>>/);
  assert.ok(m, 'trin 3b (# <<BUTIK-FOERST ... # BUTIK-FOERST>>) blev ikke fundet');
  return m[1];
};

// Butikken udleverer BUTIK_SERVERER ('crash' = kunne ikke laeses). --udvidelse X lykkes kun for netop den version.
const ATTRAP = `import sys, os
open(os.path.join(os.path.dirname(__file__), 'kaldt'), 'a').write(' '.join(sys.argv[1:]) + '\\n')
v = sys.argv[sys.argv.index('--udvidelse') + 1]
s = os.environ.get('BUTIK_SERVERER', '')
if s == 'crash': raise RuntimeError('IKKE MAALT: butikken kunne ikke laeses (curl exit 28: timeout; urllib: TimeoutError)')
if v == s: print('UDGIVET_UDVIDELSE=/tmp/x'); sys.exit(0)
print(f'butikken udleverer {s or "intet"}, ikke {v}', file=sys.stderr); sys.exit(1)
`;

let repo;
const repoMedHead = () => {
  if (repo) return repo;
  const d = mkdtempSync(join(tmpdir(), 'npm-foerst-'));
  mkdirSync(join(d, 'scripts'));
  writeFileSync(join(d, 'scripts/hent-udgivet.py'), ATTRAP);
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  execFileSync('git', ['init', '-q'], { cwd: d, env });
  execFileSync('git', ['commit', '-q', '--allow-empty', '-m', 'kandidat'], { cwd: d, env });
  repo = { d, head: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: d, encoding: 'utf8' }).trim() };
  return repo;
};

/** Alt i orden: butikken udleverer 1.34.0, og den anden spaerre koerte groent mod netop den paa HEAD. */
const ALT_I_ORDEN = () => ({ NEW_VERSION: '1.35.0', NPM_FOERST: '1.35.0', BUTIK_HAR: '1.34.0', BUTIK_SERVERER: '1.34.0',
  SPAERRE_BUTIK_RESULTAT: 'success', SPAERRE_BUTIK_UDVIDELSE: '1.34.0', SPAERRE_BUTIK_SHA: repoMedHead().head, GITHUB_ACTIONS: '' });

const koer3b = (aendr = {}) => {
  const { d } = repoMedHead();
  const v = { ...ALT_I_ORDEN(), ...aendr };
  for (const f of ['scripts/kaldt', 'output']) rmSync(join(d, f), { force: true });
  const hoved = `set -euo pipefail
step() { :; }; warn() { echo "WARN: $*"; }; ok() { echo "OK: $*"; }; die() { echo "DIE: $*"; exit 1; }
Y=""; Z=""; B=""; REPO_ROOT="${d}"; NEW_VERSION="${v.NEW_VERSION}"; NPM_FOERST="${v.NPM_FOERST}"; BUTIK_HAR="${v.BUTIK_HAR}"
SHIP=1; SKIP_CWS=1; SKIP_GITHUB=0; SKIP_NPM=0; SKIP_REGISTRY=0; SKIP_LOCAL=0; CWS_DRAFT=0
export GITHUB_OUTPUT="${d}/output"
`;
  const env = { BUTIK_SERVERER: v.BUTIK_SERVERER, GITHUB_ACTIONS: v.GITHUB_ACTIONS };
  for (const k of ['SPAERRE_BUTIK_RESULTAT', 'SPAERRE_BUTIK_UDVIDELSE', 'SPAERRE_BUTIK_SHA']) if (v[k] !== undefined) env[k] = v[k];
  const r = bash(hoved + blok3b() + '\necho "SLUT venter=$VENTER_PAA_BUTIK github=$SKIP_GITHUB npm=$SKIP_NPM registry=$SKIP_REGISTRY ok=$BUTIK_OK npmfoerst=${NPM_FOERST_OK:-0}"\n', env);
  const fil = (n) => (existsSync(join(d, n)) ? readFileSync(join(d, n), 'utf8') : '');
  return { ...r, output: fil('output'), kaldt: fil('scripts/kaldt') };
};

/** En standsning er praecis som foer: roedt, intet efter trin 3b, ingen vej til GitHub/npm/registret. */
const standset = (r, hvorfor) => {
  assert.equal(r.kode, 1, `${hvorfor}: koerslen fortsatte\n${r.ud}`);
  assert.match(r.ud, /DIE: butikken udleverer ikke v1\.35\.0 offentligt endnu \(.*\), og npm-foerst-undtagelsen holder ikke: .*Intet er udgivet i dette trin\./, hvorfor + '\n' + r.ud);
  assert.doesNotMatch(r.ud, /SLUT|NPM FOERST/, hvorfor);
  assert.equal(r.output, '', `${hvorfor}: venter_paa_butik/udfaldet blev skrevet`);
};

test('kalibrering: med butikkens 1.34.x maalt NU og en groen spaerre mod den paa samme commit gaar koerslen videre til GitHub, npm og registret', { skip: POSIX }, () => {
  for (const GITHUB_ACTIONS of ['', 'true']) {
    const r = koer3b({ GITHUB_ACTIONS });
    assert.equal(r.kode, 0, r.ud);
    assert.match(r.ud, /SLUT venter=0 github=0 npm=0 registry=0 ok=0 npmfoerst=1/, r.ud);
    assert.match(r.ud, /WARN: NPM FOERST \(1\.35-undtagelsen, raekke 44\): butikken udleverer 1\.34\.0 byte for byte.*v1\.35\.0 er IKKE indsendt/);
    assert.equal(r.output, 'venter_paa_butik=nej\n');
    assert.match(r.kaldt, /^--udvidelse 1\.35\.0 --ud \S+\n--udvidelse 1\.34\.0 --ud \S+\n$/, 'butikken skal maales for 1.35.0 og derefter for netop --butik-har');
    if (GITHUB_ACTIONS) assert.match(r.ud, /^::warning::NPM FOERST: v1\.35\.0 gaar paa GitHub og npm, mens butikken udleverer 1\.34\.0/m);
  }
  // 8/12: 1.34 blev sprunget over, saa butikken udleverer 1.33.0. Med den maalt NU og spaerren groen mod netop den gaar det ogsaa
  const tre3 = koer3b({ BUTIK_HAR: '1.33.0', BUTIK_SERVERER: '1.33.0', SPAERRE_BUTIK_UDVIDELSE: '1.33.0' });
  assert.equal(tre3.kode, 0, tre3.ud);
  assert.match(tre3.ud, /SLUT venter=0 github=0 npm=0 registry=0 ok=0 npmfoerst=1/, tre3.ud);
  assert.match(tre3.ud, /butikken udleverer 1\.33\.0 byte for byte/);
  assert.match(tre3.kaldt, /^--udvidelse 1\.35\.0 --ud \S+\n--udvidelse 1\.33\.0 --ud \S+\n$/);
  // udleverer butikken allerede 1.35.0, er undtagelsen ikke i brug: den almindelige vej
  const allerede = koer3b({ BUTIK_SERVERER: '1.35.0' });
  assert.match(allerede.ud, /OK: butikken udleverer v1\.35\.0, byte for byte/);
  assert.match(allerede.ud, /SLUT venter=0 .* ok=1 npmfoerst=0/);
});

test('betingelse 1 (trin 3b): undtagelsen gaelder kun 1.35.0, ogsaa naar alt andet passer', { skip: POSIX }, () => {
  for (const [NEW_VERSION, NPM_FOERST] of [['1.36.0', '1.36.0'], ['1.35.0', '1.36.0'], ['1.36.0', '1.35.0'], ['1.35.1', '1.35.1']]) {
    const r = koer3b({ NEW_VERSION, NPM_FOERST, BUTIK_SERVERER: '1.34.0' });
    assert.equal(r.kode, 1, `${NEW_VERSION}/${NPM_FOERST}: ${r.ud}`);
    assert.match(r.ud, /npm-foerst-undtagelsen holder ikke: undtagelsen gaelder kun 1\.35\.0/, r.ud);
    assert.doesNotMatch(r.ud, /SLUT/);
  }
});

test('betingelse 2a: butikken udleverer noget andet end 1.34.x, eller kan ikke maales - stop som foer', { skip: POSIX }, () => {
  for (const [BUTIK_SERVERER, grund] of [['1.33.0', /butikken udleverer ikke maalbart 1\.34\.0 lige nu: butikken udleverer 1\.33\.0, ikke 1\.34\.0/],
    ['1.34.1', /butikken udleverer ikke maalbart 1\.34\.0 lige nu: butikken udleverer 1\.34\.1, ikke 1\.34\.0/],
    ['crash', /butikken udleverer ikke maalbart 1\.34\.0 lige nu: .*IKKE MAALT/],
    ['', /butikken udleverer ikke maalbart 1\.34\.0 lige nu/]]) {
    const r = koer3b({ BUTIK_SERVERER });
    standset(r, `butikken: ${BUTIK_SERVERER || 'tom'}`);
    assert.match(r.ud, grund, r.ud);
  }
  // --butik-har, der ikke er en 1.33.x eller 1.34.x, standser - ogsaa naar butikken og spaerren ellers «passer» med den
  for (const har of ['1.32.0', '1.36.0', '1.34', '1.33']) {
    const r = koer3b({ BUTIK_HAR: har, BUTIK_SERVERER: har, SPAERRE_BUTIK_UDVIDELSE: har });
    standset(r, `--butik-har=${har}`);
    assert.match(r.ud, new RegExp(`--butik-har=${har.replace(/\./g, '\\.')} er ikke en 1\\.33\\.x eller 1\\.34\\.x`));
  }
});

test('betingelse 2b: ingen groen spaerre med den nye server mod netop butikkens udvidelse paa netop denne commit - stop som foer', { skip: POSIX }, () => {
  // en lokal koersel har ingen SPAERRE_BUTIK_*; workflowet sender et andet resultat, naar spaerren ikke bestod
  for (const resultat of [undefined, '', 'skipped', 'failure', 'cancelled', 'Success', 'success ']) {
    const r = koer3b({ SPAERRE_BUTIK_RESULTAT: resultat });
    standset(r, `resultat ${JSON.stringify(resultat)}`);
    assert.match(r.ud, /ingen groen flow-spaerre med den nye server mod butikkens 1\.34\.0/);
  }
  // spaerren skal have maalt NETOP den butiksversion, der gaas uden om
  for (const maalt of [undefined, '', '1.34.1', '1.35.0']) {
    const r = koer3b({ SPAERRE_BUTIK_UDVIDELSE: maalt });
    standset(r, `maalt ${JSON.stringify(maalt)}`);
    assert.match(r.ud, /flow-spaerren beviste butiksudvidelsen/);
  }
  // og paa NETOP den commit, der udgives
  for (const sha of [undefined, '', '0'.repeat(40), repoMedHead().head.slice(0, 7)]) {
    const r = koer3b({ SPAERRE_BUTIK_SHA: sha });
    standset(r, `sha ${JSON.stringify(sha)}`);
    assert.match(r.ud, /flow-spaerren mod butikken koerte paa .*, ikke paa den commit der udgives/);
  }
});

test('betingelse 2: trin 3b gaar kun uden om butikken ét sted, og kun efter alle seks kontroller', () => {
  const b = blok3b().replace(/^\s*#.*$/gm, '');
  const gren = mellem(b, 'elif [[ -n "${NPM_FOERST:-}" ]]; then', '\n    else\n');
  assert.equal((b.match(/NPM_FOERST_OK=1/g) || []).length, 1, 'NPM_FOERST_OK=1 maa kun saettes ét sted');
  const raekke = ['"$NPM_FOERST" != "1.35.0"', '=~ ^1\\.3[34]\\.[0-9]+$', '"${SPAERRE_BUTIK_RESULTAT:-}" != "success"',
    '"${SPAERRE_BUTIK_UDVIDELSE:-}" != "$BUTIK_HAR"', '"${SPAERRE_BUTIK_SHA:-}" != "$NPM_FOERST_HEAD"',
    'scripts/hent-udgivet.py" --udvidelse "$BUTIK_HAR"', '|| die ', 'NPM_FOERST_OK=1'];
  let forrige = -1;
  for (const t of raekke) { const i = gren.indexOf(t, forrige + 1); assert.ok(i > forrige, `mangler eller staar i forkert raekkefoelge: ${t}`); forrige = i; }
  // grenen ligger EFTER «indsendt, venter paa Google» (SKIP_CWS=0) - en koersel, der indsender, kan aldrig naa den
  assert.ok(b.indexOf('elif [[ "$SKIP_CWS" == 0 ]]; then') < b.indexOf('elif [[ -n "${NPM_FOERST:-}" ]]; then'));
});

test('slutlinjen siger, at butikken mangler et menneskes indsendelse - ikke «sprunget over»', { skip: POSIX }, () => {
  const s = script();
  const slut = s.slice(s.indexOf('# ── done'));
  const d = mkdtempSync(join(tmpdir(), 'npm-foerst-slut-'));
  writeFileSync(join(d, 'slut.sh'), `ok() { echo "OK: $*"; }; warn() { echo "WARN: $*"; }; Y=""; Z=""; B=""; C=""; G=""; R=""
NEW_VERSION=1.35.0; REGISTRY_EGET_JOB=1; SKIP_CWS=1; SKIP_GITHUB=0; CWS_DRAFT=0; BUTIK_OK=0; VENTER_PAA_BUTIK=0; MAERKE_SKUBBET=1; SHIP=1
NPM_FOERST_OK=1; BUTIK_HAR=1.34.0\n` + slut);
  const ud = spawnSync('bash', [join(d, 'slut.sh')], { encoding: 'utf8' }).stdout;
  assert.match(ud, /CWS: udleverer stadig 1\.34\.0; v1\.35\.0 er IKKE indsendt \(npm foerst\)/);
  assert.doesNotMatch(ud, /CWS: sprunget over|udleverer v1\.35\.0 offentligt/);
  rmSync(d, { recursive: true, force: true });
});

// ── betingelse 4: den anden spaerre er koblet paa og paakraevet ──────────────────────────────────────────────────────

const wf = () => laes('.github/workflows/udgivelse.yml');
const sp = () => laes('.github/workflows/spaerre.yml');
/** Ét job, fra «  navn:» til naeste job paa samme niveau; kommentarlinjer fjernet. */
const job = (navn) => {
  const m = wf().match(new RegExp(`^  ${navn}:\\n[\\s\\S]*?(?=^  [a-z][a-z0-9_-]*:\\n|(?![\\s\\S]))`, 'm'));
  assert.ok(m, `jobbet «${navn}» findes ikke i udgivelse.yml`);
  return m[0].split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
};
/** Shell-teksten i et trins `run: |` (indrykket 10), uden indrykningen. */
const runAf = (trin) => {
  const i = trin.indexOf('run: |\n');
  assert.ok(i > -1, 'trinnet har ingen run-blok');
  const linjer = [];
  for (const l of trin.slice(i + 7).split('\n')) { if (l.trim() && !l.startsWith('          ')) break; linjer.push(l.slice(10)); }
  return linjer.join('\n');
};

test('betingelse 4: felterne findes, er tomme som standard, og et ugyldigt felt standser alt i jobbet «npm-foerst», foer spaerrerne starter', { skip: POSIX }, () => {
  assert.match(wf(), /\n      npm_foerst_version:\n        description: '[^']+'\n        required: false\n        default: ''\n/);
  assert.match(wf(), /\n      butikkens_version:\n        description: '[^']+'\n        required: false\n        default: ''\n/);
  const j = job('npm-foerst');
  assert.match(j, /permissions: \{\}/, 'vagtjobbet skal ingen rettigheder have');
  assert.doesNotMatch(j, /secrets\.|environment:|uses:/);
  for (const env of ['VERSION: ${{ inputs.version }}', 'SHIP: ${{ inputs.ship }}', 'NPM_FOERST: ${{ inputs.npm_foerst_version }}', 'BUTIKKENS: ${{ inputs.butikkens_version }}']) assert.ok(j.includes(env), env);
  const kode = runAf(j);
  const k = (VERSION, SHIP, NPM_FOERST, BUTIKKENS) => bash(kode, { VERSION, SHIP, NPM_FOERST, BUTIKKENS }).kode;
  assert.equal(k('1.36.0', 'true', '', ''), 0, 'en almindelig udgivelse skal passere');
  assert.equal(k('1.35.0', 'false', '', ''), 0, 'en almindelig proevekoersel skal passere');
  assert.equal(k('1.35.0', 'true', '1.35.0', '1.34.0'), 0, 'npm foerst med gyldige felter skal passere');
  assert.equal(k('1.35.0', 'true', '1.35.0', '1.33.0'), 0, 'npm foerst mod butikkens 1.33.0 (1.34 sprunget over) skal passere');
  for (const [v, s, n, b] of [['1.35.1', 'true', '1.35.0', '1.34.0'], ['1.36.0', 'true', '1.36.0', '1.34.0'], ['1.35.0', 'true', '1.35', '1.34.0'],
    ['1.35.0', 'true', '1.35.0', '1.32.0'], ['1.35.0', 'true', '1.35.0', '1.33'], ['1.35.0', 'true', '1.35.0', ''], ['1.35.0', 'true', '', '1.34.0'], ['1.35.0', 'false', '1.35.0', '1.34.0'],
    ['1.35.0', 'true', '1.35.0', '1.34.0; true']]) {
    assert.equal(k(v, s, n, b), 1, `version=${v} ship=${s} npm_foerst=${n} butikkens=${b} slap igennem`);
  }
  // begge spaerrer venter paa vagten
  for (const navn of ['spaerre', 'spaerre-butik']) assert.match(job(navn), /\n    needs: npm-foerst\n/, `${navn} venter ikke paa vagtjobbet`);
});

test('betingelse 4: «spaerre-butik» koerer spaerre.yml mod butikkens version paa samme ref, og «udgiv» kan ikke starte i npm foerst uden den', () => {
  const b = job('spaerre-butik');
  assert.match(b, /\n    if: \$\{\{ inputs\.npm_foerst_version != '' \}\}\n/);
  assert.match(b, /\n    uses: \.\/\.github\/workflows\/spaerre\.yml\n/);
  assert.match(b, /\n      udvidelse_fra_butik: \$\{\{ inputs\.butikkens_version \}\}/, 'den anden spaerre faar ikke butikkens version');
  const ref = (j) => (j.match(/\n      ref: (.*)\n/) || [])[1];
  assert.ok(ref(b) && ref(b) === ref(job('spaerre')), `den anden spaerre tester ikke samme ref som spaerren: ${ref(b)} / ${ref(job('spaerre'))}`);
  const u = job('udgiv');
  assert.match(u, /\n    needs: \[spaerre, kandidat, spaerre-butik\]\n/);
  assert.match(u, /\n    if: \$\{\{ !cancelled\(\) && needs\.spaerre\.result == 'success' && needs\.kandidat\.result == 'success' && \(inputs\.npm_foerst_version == '' \|\| needs\.spaerre-butik\.result == 'success'\) \}\}\n/,
    'udgiv kan starte i npm foerst uden en groen anden spaerre (eller uden spaerren/kandidaten)');
  // resultatet, commit'en og den maalte version sendes til scriptet - de tre ting trin 3b kraever
  for (const env of ["SPAERRE_BUTIK_RESULTAT: ${{ needs.spaerre-butik.result }}", 'SPAERRE_BUTIK_SHA: ${{ needs.spaerre-butik.outputs.sha }}',
    'SPAERRE_BUTIK_UDVIDELSE: ${{ needs.spaerre-butik.outputs.maalt_butiksudvidelse }}', 'NPM_FOERST: ${{ inputs.npm_foerst_version }}',
    'BUTIKKENS_VERSION: ${{ inputs.butikkens_version }}']) assert.ok(u.includes(env), `udgiv sender ikke ${env}`);
  // det kolde tjek og registret udebliver ikke i en almindelig udgivelse, hvor «spaerre-butik» er sprunget over
  assert.match(job('efter'), /\n    if: \$\{\{ !cancelled\(\) && needs\.udgiv\.result == 'success' && inputs\.ship && needs\.udgiv\.outputs\.venter_paa_butik != 'ja' \}\}\n/);
  assert.match(job('registry'), /if: \$\{\{ !cancelled\(\) && needs\.udgiv\.result == 'success'/);
});

// 8/12 (panelet, kandidat-10, B1): begge spaerrer koerer i samme koersel, og et artefaktnavn findes kun én gang pr. koersel.
// Med samme navn fejler den sidste upload («an artifact with this name already exists»), dens job bliver roedt, og «udgiv»
// starter aldrig. Proeven regner navnet ud for de to kald, som udgivelse.yml laver, og for PR'en og den daglige koersel.
test('betingelse 4: de to spaerrer i samme koersel gemmer loggen under hvert sit navn', () => {
  const t = sp();
  const navne = [...t.matchAll(/uses: actions\/upload-artifact@[^\n]*\n        with:\n(?:          #[^\n]*\n)*          name: ([^\n]+)\n/g)].map((m) => m[1]);
  assert.equal(navne.length, 1, `spaerre.yml skal gemme loggen ét sted, fandt ${navne.length}`);
  const udtryk = navne[0];
  // GitHubs udtryk for netop denne form: «a != '' && 'x' || ''» giver 'x', naar a er sat, ellers ''.
  const m = udtryk.match(/^spaerre-log\$\{\{ inputs\.udvidelse_fra_butik != '' && '([a-z-]+)' \|\| '' \}\}$/);
  assert.ok(m, `artefaktnavnet afhaenger ikke af udvidelse_fra_butik: ${udtryk}`);
  const navn = (butik) => `spaerre-log${butik !== '' ? m[1] : ''}`;
  const butik = (job('spaerre-butik').match(/\n      udvidelse_fra_butik: (.*)\n/) || [])[1];
  assert.ok(butik, '«spaerre-butik» sender ikke udvidelse_fra_butik');
  assert.doesNotMatch(job('spaerre'), /udvidelse_fra_butik/, '«spaerre» skal teste repoets udvidelse');
  assert.notEqual(navn('1.34.0'), navn(''), 'de to kald i samme koersel faar samme artefaktnavn');
  assert.equal(navn(''), 'spaerre-log', 'PR-spaerren og den daglige koersel skal beholde det gamle navn');
});

test('betingelse 4+5: «udgiv» sender --skip-cws og de to flag i npm foerst, og intet nyt i en almindelig udgivelse', { skip: POSIX }, () => {
  const m = wf().match(/- name: udgivelses-scriptet\n[\s\S]*?\n        run: \|\n([\s\S]*?)\n\n/);
  assert.ok(m, 'udgivelses-trinnets run-blok blev ikke fundet');
  const krop = m[1].split('\n').map((l) => l.replace(/^ {10}/, '')).join('\n').replace(/\.\/\.internal\/runbrowsermcpupdate\.sh "\$VERSION" "\$\{flag\[@\]\}"/, 'echo "FLAG ${flag[*]}"');
  // Uden udskiftningen ville bash koere det rigtige script med --ship fra repo-mappen (8/12: #150 flyttede det til .internal/).
  assert.match(krop, /echo "FLAG/, 'kaldet af scriptet blev ikke fundet');
  const flag = (env) => (bash(krop, { VERSION: '1.35.0', GENOPTAG: 'false', BUTIK_KLAR: 'false', ...env }).ud.match(/^FLAG (.*)$/m) || [])[1] || '';
  assert.match(flag({ SHIP: 'true', NPM_FOERST: '1.35.0', BUTIKKENS_VERSION: '1.34.0' }), /^--ship .* --skip-cws --npm-foerst=1\.35\.0 --butik-har=1\.34\.0$/);
  // ogsaa uden ship sendes de, saa scriptet selv afviser dem (vagtjobbet har allerede standset koerslen)
  assert.match(flag({ SHIP: 'false', NPM_FOERST: '1.35.0', BUTIKKENS_VERSION: '1.34.0' }), /--npm-foerst=1\.35\.0 --butik-har=1\.34\.0$/);
  for (const ship of ['true', 'false']) assert.doesNotMatch(flag({ SHIP: ship }), /--npm-foerst|--butik-har/, 'en almindelig udgivelse faar npm-foerst-flagene');
  assert.doesNotMatch(flag({ SHIP: 'true' }), /--skip-cws/, 'en almindelig udgivelse indsender stadig');
});

test('betingelse 4: spaerre.yml tager butikkens version via workflow_call, henter den, og melder den KUN efter en groen maaling af netop den', { skip: POSIX }, () => {
  const t = sp();
  const kald = mellem(t, '  workflow_call:', '  pull_request:');
  assert.match(kald, /\n      udvidelse_fra_butik:\n        description: '[^']+'\n        type: string\n        default: ''\n/);
  assert.match(kald, /\n      maalt_butiksudvidelse:\n        description: '[^']+'\n        value: \$\{\{ jobs\.spaerre\.outputs\.maalt_butiksudvidelse \}\}/);
  const jobs = t.slice(t.indexOf('\njobs:'));
  assert.match(jobs, /\n      maalt_butiksudvidelse: \$\{\{ steps\.flow\.outputs\.maalt_butiksudvidelse \}\}\n/);
  const hent = mellem(jobs, 'id: hent', '      - name: spaerren, isoleret');
  assert.match(hent, /\n        if: \$\{\{ inputs\.udvidelse_fra_butik != '' \|\| inputs\.server_fra_npm != '' \}\}\n/, 'hent-trinnet koerer ikke, naar udgivelsen kalder med butikkens version');
  assert.match(hent, /UDVIDELSE: \$\{\{ inputs\.udvidelse_fra_butik \}\}/);
  const trin = mellem(jobs, '      - name: spaerren, isoleret', '      - name: aerligheds-maalingen');
  assert.match(trin, /\n        id: flow\n/);
  assert.match(trin, /\n          BESTILT_UDVIDELSE: \$\{\{ inputs\.udvidelse_fra_butik \}\}\n/);

  // trinnets egen shell, med en attrap for node (flowet) og den aegte flow-daekning.sh
  const d = mkdtempSync(join(tmpdir(), 'npm-foerst-spaerre-'));
  try {
    mkdirSync(join(d, 'scripts')); mkdirSync(join(d, 'bin'));
    copyFileSync(join(rod, 'scripts/flow-daekning.sh'), join(d, 'scripts/flow-daekning.sh'));
    writeFileSync(join(d, 'bin/node'), `#!/bin/sh
echo koert >> "${d}/node-kaldt"
echo "MAALT-UDVIDELSE: \${STUB_MAALT-\${BMCP_UDVIDELSE_KILDE:-repoets}}"
echo "DAEKNING: 46/46 · 0 SPRUNGET · 0 FEJL"
exit \${STUB_KODE:-0}
`);
    chmodSync(join(d, 'bin/node'), 0o755);
    const kode = runAf(trin);
    const k = (env) => {
      for (const f of ['output', 'node-kaldt']) rmSync(join(d, f), { force: true });
      const r = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', kode], { cwd: d, encoding: 'utf8',
        env: { PATH: `${join(d, 'bin')}:${process.env.PATH}`, HOME: process.env.HOME, GITHUB_OUTPUT: join(d, 'output'), ...env } });
      const fil = (n) => (existsSync(join(d, n)) ? readFileSync(join(d, n), 'utf8') : '');
      return { kode: r.status, ud: r.stdout + r.stderr, output: fil('output'), node: fil('node-kaldt') };
    };
    const groen = k({ BESTILT_UDVIDELSE: '1.34.0', UDGIVET_UDVIDELSE: '/runner/udgivet/udvidelse-abc' });
    assert.equal(groen.kode, 0, groen.ud);
    assert.equal(groen.output, 'maalt_butiksudvidelse=1.34.0\n', 'en groen maaling af butikkens udvidelse meldes ikke');
    const ikkeHentet = k({ BESTILT_UDVIDELSE: '1.34.0', UDGIVET_UDVIDELSE: '' });
    assert.notEqual(ikkeHentet.kode, 0, 'en bestilt butiksudvidelse, som ikke blev hentet, blev til en maaling af repoets');
    assert.equal(ikkeHentet.node, '', 'flowet koerte, selv om butikkens udvidelse ikke blev hentet');
    assert.equal(ikkeHentet.output, '');
    const andenMaalt = k({ BESTILT_UDVIDELSE: '1.34.0', UDGIVET_UDVIDELSE: '/runner/udgivet/udvidelse-abc', STUB_MAALT: 'repoets' });
    assert.notEqual(andenMaalt.kode, 0, andenMaalt.ud);
    assert.equal(andenMaalt.output, '', 'en maaling af en anden udvidelse blev meldt som butikkens');
    const roed = k({ BESTILT_UDVIDELSE: '1.34.0', UDGIVET_UDVIDELSE: '/runner/udgivet/udvidelse-abc', STUB_KODE: '1' });
    assert.notEqual(roed.kode, 0, roed.ud);
    assert.equal(roed.output, '', 'et roedt flow blev meldt som en maaling af butikkens udvidelse');
    const almindelig = k({});
    assert.equal(almindelig.kode, 0, almindelig.ud);
    assert.equal(almindelig.output, '', 'en almindelig spaerre (PR/udgivelse) melder en butiksversion');
  } finally { rmSync(d, { recursive: true, force: true }); }
});

after(() => { if (repo) rmSync(repo.d, { recursive: true, force: true }); });
