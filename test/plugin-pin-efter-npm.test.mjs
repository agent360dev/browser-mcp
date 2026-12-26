/**
 * Plugin-pinnen maa aldrig vaere foran npm (Opus-review F4 af 1.36-integrationen, 8/12-2026).
 *
 * MAALT: markedspladserne (.claude-plugin/marketplace.json:10, .cursor-plugin/marketplace.json) peger paa plugin-mappen paa MAIN.
 * Udgivelsesscriptet haevede pinnen (`npx -y @agent360/browser-mcp@X.Y.Z` i .mcp.json og mcp.json, plus de tre manifesters version)
 * allerede i `--prepare`, og `--ship` kraever at kandidaten er merget til main foer butikken - mens `npm publish` er det SIDSTE
 * trin. `claude plugin install` paa main gav derfor en server-version, npm svarede «findes ikke» paa, i dagevis mens Google
 * gennemgik udvidelsen. Husets regel er butikken foer npm, saa main maa aldrig love en npm-version der ikke er udgivet.
 *
 * Rettelsen: trin 1 roerer ikke plugin-mappen; `--plugin-pin` haever de seks filer EFTER npm publish, paa en gren, som en commit
 * der gaar gennem en PR - og kun naar `npm view @agent360/browser-mcp@X.Y.Z version` svarer med netop versionen.
 * 1.38: den sjette er skills/get-started/SKILL.md, som beder agenten koere installationen med samme faste version. Scriptet haevede fem og glemte den.
 * Proeverne koerer det AEGTE script i et lille repo med en attrap for npm (samme stil som butik-foerst.test.mjs).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, copyFileSync, chmodSync, rmSync, existsSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const POSIX_SKRIPT = process.platform === 'win32' && 'runbrowsermcpupdate.sh koerer kun paa macOS/Linux';
const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const PLUGIN = 'plugins/agent360-browser-mcp';
const FILER = ['.claude-plugin/plugin.json', '.cursor-plugin/plugin.json', 'plugin.json', '.mcp.json', 'mcp.json', 'skills/get-started/SKILL.md'].map((f) => `${PLUGIN}/${f}`);
const laes = (rel) => readFileSync(join(rod, rel), 'utf8');
const script = () => laes('.internal/runbrowsermcpupdate.sh');
const GAMMEL = JSON.parse(laes(`${PLUGIN}/plugin.json`)).version;   // det plugin-mappen peger paa i dag
const NY = '98.76.54';                                              // en version langt foran alt andet
// Den pin, plugin-mappen peger paa i dag (laest af .mcp.json, som pre-flight-vagten goer).
const PIN_I_MAPPEN = JSON.parse(laes(`${PLUGIN}/.mcp.json`)).mcpServers['browser-mcp'].args.find((a) => a.startsWith('@agent360/browser-mcp@')).split('@').pop();

const SKILL = `${PLUGIN}/skills/get-started/SKILL.md`;
// Den version, hver af de tre filer beder npx hente. SKILL.md naevner ogsaa andre versioner i sin tekst; kun installationslinjen er en laas.
const LAASE = {
  [`${PLUGIN}/.mcp.json`]: (t) => JSON.parse(t).mcpServers['browser-mcp'].args.filter((a) => a.startsWith('@agent360/browser-mcp@')).map((a) => a.split('@').pop()),
  [SKILL]: (t) => [...t.matchAll(/npx -y @agent360\/browser-mcp@(\S+) install --skip-extension/g)].map((m) => m[1]),
};
LAASE[`${PLUGIN}/mcp.json`] = LAASE[`${PLUGIN}/.mcp.json`];
const ensLaas = (hent) => {
  const staar = Object.fromEntries(Object.entries(LAASE).map(([f, find]) => [f, find(hent(f))]));
  for (const [f, v] of Object.entries(staar)) assert.equal(v.length, 1, `${f} har ${v.length} laase: ${v}`);
  assert.equal(new Set(Object.values(staar).flat()).size, 1, `filerne beder npx om hver sin version: ${JSON.stringify(staar)}`);
  return Object.values(staar)[0][0];
};
// Filen, som den skal se ud paa version v: i SKILL.md skifter kun installationslinjen, i de andre hver naevnelse.
const paa = (f, tekst, v) => (f === SKILL ? tekst.replace(/(npx -y @agent360\/browser-mcp@)\S+(?= install)/, `$1${v}`) : tekst.split(GAMMEL).join(v));

// «npm view @agent360/browser-mcp@X version» svarer kun for versionerne i NPM_HAR (kommasepareret); ellers 404 som npm.
const NPM_ATTRAP = `#!/bin/bash
echo "$*" >> "$(dirname "$0")/kaldt"
for v in \${NPM_HAR//,/ }; do
  if [[ "$*" == "view @agent360/browser-mcp@$v version" ]]; then echo "$v"; exit 0; fi
done
echo "npm error code E404" >&2
exit 1
`;

// «npm view @agent360/browser-mcp@X version» svarer ALTID med NPM_SVAR (tomt eller en anden version) og exit 0 - et register, der svarer
// uden at kende versionen. Opslaget uden version (npm-latest) svarer 404 som i den anden attrap.
const NPM_ATTRAP_SVAR = `#!/bin/bash
echo "$*" >> "$(dirname "$0")/kaldt"
if [[ "$*" == "view @agent360/browser-mcp version" ]]; then echo "npm error code E404" >&2; exit 1; fi
printf '%s' "\${NPM_SVAR-}"
exit 0
`;
// «npm view» fejler med noget ANDET end E404 (her E401 fra en gammel noegle) og skriver en advarsel FOER fejlen, som npm goer det. Exit 1.
const NPM_ATTRAP_FEJL = `#!/bin/bash
echo "$*" >> "$(dirname "$0")/kaldt"
echo "npm warn config production Use --omit=dev instead." >&2
echo "npm error code E401" >&2
echo "npm error Unable to authenticate, your authentication token seems to be invalid." >&2
exit 1
`;

// «npm view» svarer NPM_SVAR og exit 0, men skriver advarsel og opdateringsnotits paa stderr, som npm goer: et ja maa ikke blive til et nej af det.
const NPM_ATTRAP_ADVARSEL = `#!/bin/bash
echo "$*" >> "$(dirname "$0")/kaldt"
echo "npm warn config production Use --omit=dev instead." >&2
echo "npm notice New major version of npm available!" >&2
printf '%s\\n' "\${NPM_SVAR-}"
exit 0
`;
// Som NPM_ATTRAP, men den laeser stdin til ende foer den svarer (en npm-version eller indpakning, der laeser stdin). Review N2 8/12.
const NPM_ATTRAP_STDIN = NPM_ATTRAP.replace('echo "$*" >> "$(dirname "$0")/kaldt"\n', 'echo "$*" >> "$(dirname "$0")/kaldt"\ncat >/dev/null\n');
// Alt gaar til den rigtige node, undtagen `node --test` (scriptets test-gate): den stopper, saa en pre-flight-proeve ikke koerer hele udgivelsen.
const NODE_ATTRAP = `#!/bin/bash
if [[ "\${1:-}" == "--test" ]]; then echo "ATTRAP: test-gaten stopper her" >&2; exit 1; fi
exec "$EGEN_NODE" "$@"
`;

/**
 * Et lille repo med det rigtige script og de rigtige plugin-filer, paa grenen `gren`, ét commit.
 * Valgfrit (kun pre-flight-proeverne nederst): `udgivelse` laegger de to versionsfiler til, som pre-flight laeser, og en attrap for `node --test`,
 * saa scriptet stopper ved test-gaten i stedet for at koere videre; `plugin: false` udelader plugin-mappen; `pinMcp` giver mcp.json en anden pin
 * end .mcp.json; `mcpJson` erstatter hele .mcp.json (en tekst, ogsaa ugyldig JSON); `attrap` er npm-attrappen.
 */
function opsaet(gren = 'pin-test', { udgivelse = false, plugin = true, pinMcp = null, mcpJson = null, attrap = NPM_ATTRAP } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'plugin-pin-'));
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  const git = (...a) => execFileSync('git', a, { cwd: d, env, encoding: 'utf8' });
  mkdirSync(join(d, 'scripts')); mkdirSync(join(d, '.internal'));
  copyFileSync(join(rod, '.internal/runbrowsermcpupdate.sh'), join(d, '.internal/runbrowsermcpupdate.sh'));
  copyFileSync(join(rod, 'scripts/flow-daekning.sh'), join(d, 'scripts/flow-daekning.sh'));
  if (plugin) for (const f of FILER) { mkdirSync(join(d, dirname(f)), { recursive: true }); copyFileSync(join(rod, f), join(d, f)); }
  if (plugin && pinMcp) writeFileSync(join(d, PLUGIN, 'mcp.json'), laes(`${PLUGIN}/mcp.json`).split(PIN_I_MAPPEN).join(pinMcp));
  if (plugin && mcpJson !== null) writeFileSync(join(d, PLUGIN, '.mcp.json'), mcpJson);
  if (udgivelse) {
    mkdirSync(join(d, 'extension')); mkdirSync(join(d, 'mcp-server'));
    writeFileSync(join(d, 'extension/manifest.json'), '{ "version": "1.0.0" }\n');
    writeFileSync(join(d, 'mcp-server/package.json'), '{ "version": "1.0.0" }\n');
  }
  git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-q', '-m', 'kandidat');
  if (gren !== 'main') git('checkout', '-q', '-b', gren);
  const shim = d + '-shim';
  mkdirSync(shim);
  writeFileSync(join(shim, 'npm'), attrap); chmodSync(join(shim, 'npm'), 0o755);
  if (udgivelse) { writeFileSync(join(shim, 'node'), NODE_ATTRAP); chmodSync(join(shim, 'node'), 0o755); }
  const koer = (args, { npmHar = '', npmSvar = '' } = {}) => {
    const r = spawnSync('bash', [join(d, '.internal/runbrowsermcpupdate.sh'), ...args], {
      cwd: d, encoding: 'utf8', env: { ...env, PATH: `${shim}:${process.env.PATH}`, NPM_HAR: npmHar, NPM_SVAR: npmSvar, EGEN_NODE: process.execPath },
    });
    return { kode: r.status, ud: r.stdout + r.stderr };
  };
  const fil = (rel) => readFileSync(join(d, rel), 'utf8');
  const npmKaldt = () => (existsSync(join(shim, 'kaldt')) ? readFileSync(join(shim, 'kaldt'), 'utf8') : '');
  const oprydning = () => { rmSync(d, { recursive: true, force: true }); rmSync(shim, { recursive: true, force: true }); };
  return { d, git, koer, fil, npmKaldt, oprydning };
}

const uaendret = (r, foer) => { for (const f of FILER) assert.equal(r.fil(f), foer[f], `${f} blev aendret`); };
const filerFoer = () => Object.fromEntries(FILER.map((f) => [f, laes(f)]));

test('--plugin-pin: npm har ikke versionen -> intet aendres, intet committes, og npm er blevet spurgt', { skip: POSIX_SKRIPT }, () => {
  const r = opsaet();
  try {
    const foer = filerFoer();
    const u = r.koer([NY, '--plugin-pin'], { npmHar: '' });
    assert.notEqual(u.kode, 0, `pinnen blev haevet selv om npm ikke har ${NY}:\n${u.ud}`);
    assert.match(u.ud, new RegExp(`npm har ikke @agent360/browser-mcp@${NY.replaceAll('.', '\\.')}`), u.ud);
    assert.match(r.npmKaldt(), new RegExp(`^view @agent360/browser-mcp@${NY.replaceAll('.', '\\.')} version$`, 'm'), 'scriptet spurgte ikke npm om netop den version');
    uaendret(r, foer);
    assert.equal(r.git('rev-list', '--count', 'HEAD').trim(), '1', 'der kom en commit, selv om npm ikke har versionen');
    assert.equal(r.git('status', '--porcelain').trim(), '', 'traeet blev beskidt');
  } finally { r.oprydning(); }
});

test('--plugin-pin: npm har versionen -> de seks filer haeves, i én commit, og intet andet roeres', { skip: POSIX_SKRIPT }, () => {
  const r = opsaet();
  try {
    const foer = filerFoer();
    const u = r.koer([NY, '--plugin-pin'], { npmHar: NY });
    assert.equal(u.kode, 0, `--plugin-pin fejlede selv om npm har ${NY}:\n${u.ud}`);
    for (const f of FILER) {
      // Praecis versionen og pinnen skifter; hver anden byte, layoutet inkluderet, staar.
      assert.equal(r.fil(f), paa(f, foer[f], NY), `${f} efter --plugin-pin`);
      if (f !== SKILL) assert.ok(!r.fil(f).includes(GAMMEL), `${f} naevner stadig ${GAMMEL}`);
    }
    assert.equal(ensLaas(r.fil), NY);
    assert.equal(r.git('rev-list', '--count', 'HEAD').trim(), '2', 'forventede praecis én ny commit');
    const vist = r.git('show', '--name-only', '--format=%s', 'HEAD').trim().split('\n');
    assert.equal(vist[0], `release: plugin-pin v${NY} (after npm publish)`);
    // git show --format=%s saetter en tom linje mellem emnet og filerne (maalt 8/12, delta136b: proeven var roed paa den).
    assert.deepEqual(vist.slice(1).filter(Boolean).sort(), [...FILER].sort(), 'commit\'en skal indeholde de seks plugin-filer og intet andet');
    assert.equal(r.git('status', '--porcelain').trim(), '', 'traeet er ikke rent efter commit\'en');
    // En genkoersel er harmloes: pinnen staar der allerede, og der kommer ingen ny commit.
    const igen = r.koer([NY, '--plugin-pin'], { npmHar: NY });
    assert.equal(igen.kode, 0, igen.ud);
    assert.equal(r.git('rev-list', '--count', 'HEAD').trim(), '2', 'en genkoersel committede igen');
  } finally { r.oprydning(); }
});

test('laasen: installationslinjen i SKILL.md naevner samme version som .mcp.json og mcp.json, og en, der er haevet alene, bliver set', () => {
  assert.equal(ensLaas(laes), PIN_I_MAPPEN);
  for (const alene of Object.keys(LAASE)) {
    assert.throws(() => ensLaas((f) => (f === alene ? laes(f).split(`browser-mcp@${PIN_I_MAPPEN}`).join(`browser-mcp@${NY}`) : laes(f))), /hver sin version/, `${alene} haevet alene`);
  }
});

test('--plugin-pin: kan én af de seks filer ikke skrives, eller fejler commit\'en, er ingen af dem haevet', { skip: POSIX_SKRIPT || (process.getuid?.() === 0 && 'root skriver ogsaa i en skrivebeskyttet fil') }, () => {
  const fejl = [...FILER.map((f) => [f, (r) => chmodSync(join(r.d, f), 0o444)]),
    ['commit', (r) => { mkdirSync(join(r.d, '.git/hooks'), { recursive: true }); writeFileSync(join(r.d, '.git/hooks/pre-commit'), '#!/bin/bash\nexit 1\n'); chmodSync(join(r.d, '.git/hooks/pre-commit'), 0o755); }]];
  for (const [hvad, oedelaeg] of fejl) {
    const r = opsaet();
    try {
      const foer = filerFoer();
      oedelaeg(r);
      const u = r.koer([NY, '--plugin-pin'], { npmHar: NY });
      assert.notEqual(u.kode, 0, `${hvad}: scriptet sagde ja:\n${u.ud}`);
      uaendret(r, foer);
      assert.equal(r.git('status', '--porcelain').trim(), '', `${hvad}: traeet er beskidt`);
      assert.equal(r.git('rev-list', '--count', 'HEAD').trim(), '1', `${hvad}: der kom en commit`);
    } finally { r.oprydning(); }
  }
});

test('--plugin-pin: SKILL.md uden installationslinjen, eller paa en nyere version, stopper det hele', { skip: POSIX_SKRIPT }, () => {
  for (const [tekst, moenster] of [[laes(SKILL).replace(/npx -y @agent360\/browser-mcp@\S+ install/, 'npx install'), /har 0 linjer/], [paa(SKILL, laes(SKILL), '99.0.0'), /staar allerede paa 99\.0\.0/]]) {
    const r = opsaet();
    try {
      writeFileSync(join(r.d, SKILL), tekst); r.git('commit', '-qam', 'skill');
      const foer = { ...filerFoer(), [SKILL]: tekst };
      const u = r.koer([NY, '--plugin-pin'], { npmHar: NY });
      assert.notEqual(u.kode, 0, u.ud);
      assert.match(u.ud, moenster, u.ud);
      uaendret(r, foer);
      assert.equal(r.git('rev-list', '--count', 'HEAD').trim(), '2', 'der kom en commit');
    } finally { r.oprydning(); }
  }
});

test('--plugin-pin: nægter paa main, med beskidt traee, sammen med --ship, og naar det ville saenke pinnen', { skip: POSIX_SKRIPT }, () => {
  // npm har versionen i alle fire - det er vagten, der skal stoppe, ikke npm.
  const nej = (opsaetning, args, npmHar, moenster, foerKoersel = () => {}) => {
    const r = opsaet(opsaetning);
    try {
      foerKoersel(r);
      const foer = Object.fromEntries(FILER.map((f) => [f, r.fil(f)]));
      const talFoer = r.git('rev-list', '--count', 'HEAD').trim();
      const u = r.koer(args, { npmHar });
      assert.notEqual(u.kode, 0, `${moenster} blev ikke naegtet:\n${u.ud}`);
      assert.match(u.ud, moenster, u.ud);
      uaendret(r, foer);
      assert.equal(r.git('rev-list', '--count', 'HEAD').trim(), talFoer, `${moenster}: der kom en commit`);
    } finally { r.oprydning(); }
  };
  nej('main', [NY, '--plugin-pin'], NY, /ikke paa main/);
  nej('pin-test', [NY, '--plugin-pin'], NY, /ikke rent/, (r) => writeFileSync(join(r.d, 'stray.txt'), 'x'));
  nej('pin-test', [NY, '--plugin-pin', '--ship'], NY, /staar alene/);
  nej('pin-test', ['0.0.1', '--plugin-pin'], '0.0.1', /nyere end 0\.0\.1/);
});

test('trin 1 og resten af scriptet skriver ikke i plugin-mappen - kun --plugin-pin goer, og den spoerger npm foer den skriver', () => {
  const kode = script().split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  const m = script().match(/^# <<PLUGIN-PIN\n([\s\S]*?)^# PLUGIN-PIN>>$/m);
  assert.ok(m, 'blokken # <<PLUGIN-PIN ... # PLUGIN-PIN>> blev ikke fundet');
  const udenBlok = kode.replace(m[1].split('\n').filter((l) => !/^\s*#/.test(l)).join('\n'), '');
  assert.ok(!udenBlok.includes(PLUGIN), `scriptet naevner ${PLUGIN} uden for --plugin-pin-blokken - en pin kan igen blive haevet foer npm har versionen`);
  const blok = m[1];
  assert.ok(blok.includes('npm view') && blok.indexOf('npm view') < blok.indexOf('node -e'), '--plugin-pin skriver, foer den har spurgt npm');
  assert.ok(blok.indexOf('npm view') < blok.indexOf('git add'), '--plugin-pin committer, foer den har spurgt npm');
  // Trin 1's liste over de filer der bumpes maa ikke rumme nogen af de seks.
  const liste = kode.match(/^JSON_FILES="([^"]+)"/m);
  assert.ok(liste, 'JSON_FILES blev ikke fundet');
  for (const f of FILER) assert.ok(!liste[1].split(/\s+/).includes(f), `${f} staar i JSON_FILES - trin 1 (--prepare) ville haeve pinnen foer npm`);
  // Samlet review N5 (8/12): trin 1 haever ingen `mcpServers`-pins mere. Faar en fil i listen en noejagtig pin, bliver den staaende paa
  // den gamle version, uden at nogen ser det - derfor maa ingen fil i listen have en.
  for (const f of liste[1].split(/\s+/)) {
    const j = JSON.parse(laes(f));
    const pins = Object.values(j.mcpServers || {}).flatMap((s) => (s && s.args) || [])
      .filter((a) => typeof a === 'string' && /^@agent360\/browser-mcp@\d+\.\d+\.\d+$/.test(a));
    assert.deepEqual(pins, [], `${f} (i JSON_FILES) har en noejagtig pin, som trin 1 ikke haever`);
  }
});

// ── Delta-review 8/12 (D3): pinnen i plugin-mappen skal vaere paa npm, foer en kandidat forberedes eller udgives ───────────────────
//
// MAALT 8/12 02.12: `npm view @agent360/browser-mcp dist-tags` gav latest = 1.33.0, og @1.35.0 gav E404, mens plugin-mappen pinner 1.35.0.
// --plugin-pin haever kun pinnen EFTER npm, men den pin, der foelger kandidaten ind paa main ved PR-merget, tjekkede intet - saa CHANGELOG's
// «the marketplace never names a server that npm cannot serve» holdt ikke for foerste gang mappen lander paa main. Vagten
// `plugin_pin_er_paa_npm` spoerger npm om hver pin i .mcp.json og mcp.json og stopper (via gate()) i --prepare og --ship, hvis svaret ikke er
// netop pinnen. Her koeres det AEGTE script i et lille repo med attrapper for npm og `node --test`: scriptet maa stoppe ved vagten, FOER
// test-gaten, og gaa forbi den, naar npm har pinnen.
const ZIP_MANGLER = spawnSync('zip', ['-v']).error ? 'zip findes ikke paa maskinen (scriptets pre-flight kraever den)' : false;
const MAA_KOERE = POSIX_SKRIPT || ZIP_MANGLER;
const VAGT_DOEDE = (pin, fil) => new RegExp(`plugin-mappens pin @agent360/browser-mcp@${pin.replaceAll('.', '\\.')} \\(${fil.replaceAll('.', '\\.')}\\) er ikke paa npm`);
const STOPPET_VED_TESTGATEN = /ATTRAP: test-gaten stopper her/;

/** Koerer scriptet (--prepare paa en gren eller --ship paa main) og kraever, at intet blev aendret eller committet, uanset udfaldet. */
function koerPreflight(args, gren, opsaetning, kor) {
  const r = opsaet(gren, { udgivelse: true, ...opsaetning });
  try {
    const foer = Object.fromEntries(FILER.filter((f) => existsSync(join(r.d, f))).map((f) => [f, r.fil(f)]));
    const u = r.koer([NY, ...args], kor);
    for (const f of Object.keys(foer)) assert.equal(r.fil(f), foer[f], `${f} blev aendret af pre-flight`);
    assert.equal(r.git('rev-list', '--count', 'HEAD').trim(), '1', 'pre-flight committede');
    assert.equal(r.git('status', '--porcelain').trim(), '', 'pre-flight efterlod et beskidt traee');
    return { ...u, npmKaldt: r.npmKaldt() };
  } finally { r.oprydning(); }
}

/** Linjerne i npm-attrappens kald-log, der spoerger om en PIN (pre-flight spoerger ogsaa om npm-latest uden @, og det er ikke vagten). */
const pinKald = (u) => u.npmKaldt.split('\n').filter((l) => l.includes('@agent360/browser-mcp@'));   // pre-flight spoerger ogsaa om npm-latest (uden @)

const findIPath = (navn) => process.env.PATH.split(':').map((m) => join(m, navn)).find((f) => existsSync(f)) ?? navn;
const BASH = findIPath('bash');

/**
 * Koerer den AEGTE funktion plugin_pin_er_paa_npm og den AEGTE gate()-linje fra scriptet (say/ok/warn/die er stubbet) i et lille repo.
 * `ship` 1 = gate() goer det til en DIE, 0 = en proevekoersel, der kun advarer. `env` lægges oven paa miljoeet. `utenNpm`: PATH er en mappe med kun
 * node, mktemp, cat og rm (symlinks), saa `npm` ikke findes - ikke en attrap, der svarer, men en kommando der mangler.
 * Efter vagten udskrives «EFTER-VAGTEN», og «GLOB-SLUKKET» hvis shellen stadig har globbing slaaet fra.
 */
function koerVagt({ ship, npmHar = '', npmSvar = '', opsaetning = {}, env = {}, utenNpm = false }) {
  const s = script();
  const funktion = s.match(/^plugin_pin_er_paa_npm\(\) \{\n[\s\S]*?\n\}\n/m)?.[0];
  const gateLinje = s.match(/^gate\(\) \{.*\}$/m)?.[0];
  assert.ok(funktion, 'fandt ikke plugin_pin_er_paa_npm i scriptet');
  assert.ok(gateLinje && gateLinje.includes('die "$1"') && gateLinje.includes('dry-run: continuing'), `scriptets gate() ser anderledes ud: ${gateLinje}`);
  const r = opsaet('pin-test', opsaetning);
  try {
    const sh = `set -euo pipefail\nY=""; Z=""; SHIP=${ship}\nsay() { echo "SAY: $*"; }; ok() { echo "OK: $*"; }; warn() { echo "WARN: $*"; }; die() { echo "DIE: $*" >&2; exit 1; }\n` +
      `${gateLinje}\n${funktion}\nplugin_pin_er_paa_npm\necho "EFTER-VAGTEN"\ncase $- in *f*) echo "GLOB-SLUKKET";; esac\n`;
    writeFileSync(join(r.d, 'vagt.sh'), sh);
    let path = `${r.d}-shim:${process.env.PATH}`;
    if (utenNpm) {
      const bin = `${r.d}-bin`;
      mkdirSync(bin);
      for (const vaerktoej of ['mktemp', 'cat', 'rm']) symlinkSync(findIPath(vaerktoej), join(bin, vaerktoej));
      symlinkSync(process.execPath, join(bin, 'node'));
      path = bin;
      assert.ok(!existsSync(join(bin, 'npm')), 'proeven har lagt en npm i PATH');
    }
    const p = spawnSync(BASH, [join(r.d, 'vagt.sh')], {
      cwd: r.d, encoding: 'utf8', env: { ...process.env, PATH: path, NPM_HAR: npmHar, NPM_SVAR: npmSvar, ...env },
    });
    return { kode: p.status, ud: p.stdout + p.stderr, npmKaldt: r.npmKaldt() };
  } finally { r.oprydning(); rmSync(`${r.d}-bin`, { recursive: true, force: true }); }
}

for (const [flag, gren] of [['--prepare', 'pin-test'], ['--ship', 'main']]) {
  test(`${flag}: npm har IKKE pinnen i plugin-mappen -> scriptet stopper ved vagten, foer test-gaten, og npm blev spurgt om netop pinnen`, { skip: MAA_KOERE }, () => {
    const u = koerPreflight([flag], gren, {}, { npmHar: '' });
    assert.notEqual(u.kode, 0, `${flag} gik videre, selv om npm ikke har ${PIN_I_MAPPEN}:\n${u.ud}`);
    assert.match(u.ud, VAGT_DOEDE(PIN_I_MAPPEN, `${PLUGIN}/.mcp.json`), u.ud);
    assert.match(u.ud, /svar: «intet»/, u.ud);
    assert.doesNotMatch(u.ud, STOPPET_VED_TESTGATEN, `${flag} naaede test-gaten, saa vagten stoppede ikke foer den:\n${u.ud}`);
    assert.match(u.npmKaldt, new RegExp(`^view @agent360/browser-mcp@${PIN_I_MAPPEN.replaceAll('.', '\\.')} version$`, 'm'), 'vagten spurgte ikke npm om netop pinnen');
  });

  test(`${flag}: npm HAR pinnen -> vagten lader scriptet gaa videre (til test-gaten) og siger, hvad den tjekkede`, { skip: MAA_KOERE }, () => {
    const u = koerPreflight([flag], gren, {}, { npmHar: PIN_I_MAPPEN });
    assert.match(u.ud, new RegExp(`plugin-mappens pin er paa npm: ${PIN_I_MAPPEN.replaceAll('.', '\\.')}`), u.ud);
    assert.doesNotMatch(u.ud, /er ikke paa npm/, u.ud);
    assert.match(u.ud, STOPPET_VED_TESTGATEN, `${flag} kom ikke forbi vagten:\n${u.ud}`);
  });
}

test('vagten stopper ogsaa naar npm svarer tomt eller med en ANDEN version (et svar der ikke er netop pinnen)', { skip: MAA_KOERE }, () => {
  const tomt = koerPreflight(['--prepare'], 'pin-test', { attrap: NPM_ATTRAP_SVAR }, { npmSvar: '' });
  assert.notEqual(tomt.kode, 0, tomt.ud);
  assert.match(tomt.ud, VAGT_DOEDE(PIN_I_MAPPEN, `${PLUGIN}/.mcp.json`), tomt.ud);
  assert.match(tomt.ud, /svar: «intet»/, tomt.ud);
  assert.doesNotMatch(tomt.ud, STOPPET_VED_TESTGATEN, tomt.ud);
  const anden = koerPreflight(['--ship'], 'main', { attrap: NPM_ATTRAP_SVAR }, { npmSvar: '1.33.0' });
  assert.notEqual(anden.kode, 0, anden.ud);
  assert.match(anden.ud, VAGT_DOEDE(PIN_I_MAPPEN, `${PLUGIN}/.mcp.json`), anden.ud);
  assert.match(anden.ud, /svar: «1\.33\.0»/, anden.ud);
  assert.doesNotMatch(anden.ud, STOPPET_VED_TESTGATEN, anden.ud);
});

test('vagten tjekker hver pin: staar mcp.json paa en anden version end .mcp.json, skal npm have den ogsaa', { skip: MAA_KOERE }, () => {
  const ANDEN_PIN = '1.34.7';
  const nej = koerPreflight(['--prepare'], 'pin-test', { pinMcp: ANDEN_PIN }, { npmHar: PIN_I_MAPPEN });   // npm har kun den ene
  assert.notEqual(nej.kode, 0, nej.ud);
  assert.match(nej.ud, VAGT_DOEDE(ANDEN_PIN, `${PLUGIN}/mcp.json`), nej.ud);
  assert.doesNotMatch(nej.ud, STOPPET_VED_TESTGATEN, nej.ud);
  assert.match(nej.npmKaldt, new RegExp(`^view @agent360/browser-mcp@${PIN_I_MAPPEN.replaceAll('.', '\\.')} version$`, 'm'));
  assert.match(nej.npmKaldt, new RegExp(`^view @agent360/browser-mcp@${ANDEN_PIN.replaceAll('.', '\\.')} version$`, 'm'));
  const ja = koerPreflight(['--prepare'], 'pin-test', { pinMcp: ANDEN_PIN }, { npmHar: `${PIN_I_MAPPEN},${ANDEN_PIN}` });
  assert.match(ja.ud, STOPPET_VED_TESTGATEN, ja.ud);
});

test('en commit uden plugin-mappe har ingen pin at tjekke: vagten siger det og stopper ikke', { skip: MAA_KOERE }, () => {
  const u = koerPreflight(['--prepare'], 'pin-test', { plugin: false }, { npmHar: '' });
  assert.match(u.ud, /ingen plugin-mappe i denne commit/, u.ud);
  assert.match(u.ud, STOPPET_VED_TESTGATEN, u.ud);
  assert.doesNotMatch(u.npmKaldt, /@agent360\/browser-mcp@\d/, 'vagten spurgte npm om en pin, der ikke findes');
});

test('vagten i en proevekoersel (uden --ship/--prepare) advarer kun, mens ship og prepare stopper - samme gate() som resten af pre-flight', { skip: MAA_KOERE }, () => {
  const proeve = koerVagt({ ship: 0 });
  assert.equal(proeve.kode, 0, proeve.ud);
  assert.match(proeve.ud, /WARN: plugin-mappens pin @agent360\/browser-mcp@[\d.]+ .* er ikke paa npm .*\(dry-run: continuing\)/, proeve.ud);
  assert.match(proeve.ud, /EFTER-VAGTEN/, proeve.ud);
  const ship = koerVagt({ ship: 1 });
  assert.notEqual(ship.kode, 0, ship.ud);
  assert.match(ship.ud, /DIE: plugin-mappens pin @agent360\/browser-mcp@[\d.]+ .* er ikke paa npm/, ship.ud);
  assert.doesNotMatch(ship.ud, /EFTER-VAGTEN/, ship.ud);
});

// ── Opus-review 8/12 (R2): vagten skelner aegte E404 fra alle andre npm-fejl - begge stopper, men med den rigtige aarsag ────────────
// MAALT: `npm view @agent360/browser-mcp@0.0.0-findes-ikke version` skriver «npm error code E404» paa stderr og exit 1. Foer R2 blev ENHVER
// npm-fejl (npm mangler, intet net, E401 fra en gammel noegle i ~/.npmrc) til «er ikke paa npm ... Udgiv foerst versionen» - en forkert aarsag.
for (const [flag, gren] of [['--prepare', 'pin-test'], ['--ship', 'main']]) {
  test(`R2 ${flag}: aegte E404 -> «er ikke paa npm (svar: «intet»)» og stop - ikke «kunne ikke spoerge npm»`, { skip: MAA_KOERE }, () => {
    const u = koerPreflight([flag], gren, {}, { npmHar: '' });
    assert.notEqual(u.kode, 0, u.ud);
    assert.match(u.ud, VAGT_DOEDE(PIN_I_MAPPEN, `${PLUGIN}/.mcp.json`), u.ud);
    assert.match(u.ud, /svar: «intet»/, u.ud);
    assert.doesNotMatch(u.ud, /kunne ikke spoerge npm/, `en aegte E404 blev meldt som en npm-fejl:\n${u.ud}`);
    assert.doesNotMatch(u.ud, STOPPET_VED_TESTGATEN, u.ud);
  });

  test(`R2 ${flag}: npm fejler med E401 (ikke E404) -> stop med «kunne ikke spoerge npm» og npm's foerste FEJLlinje - aldrig «er ikke paa npm»`, { skip: MAA_KOERE }, () => {
    const u = koerPreflight([flag], gren, { attrap: NPM_ATTRAP_FEJL }, {});
    assert.notEqual(u.kode, 0, `${flag} gik videre, selv om npm ikke kunne svare:\n${u.ud}`);
    assert.match(u.ud, new RegExp(`kunne ikke spoerge npm om plugin-mappens pin @agent360/browser-mcp@${PIN_I_MAPPEN.replaceAll('.', '\\.')} \\(${PLUGIN}/\\.mcp\\.json\\): npm error code E401 \\(exit 1\\)`), u.ud);
    assert.doesNotMatch(u.ud, /er ikke paa npm/, `en npm-fejl blev meldt som at versionen mangler:\n${u.ud}`);
    assert.doesNotMatch(u.ud, /npm warn config/, `advarslen blev vist i stedet for fejllinjen:\n${u.ud}`);
    assert.doesNotMatch(u.ud, STOPPET_VED_TESTGATEN, u.ud);
  });
}

test('R2: npm skriver advarsler og opdateringsnotits paa stderr, men svarer pinnen og exit 0 -> vagten siger ja (stderr maa ikke blandes ind i svaret)', { skip: MAA_KOERE }, () => {
  const u = koerPreflight(['--prepare'], 'pin-test', { attrap: NPM_ATTRAP_ADVARSEL }, { npmSvar: PIN_I_MAPPEN });
  assert.match(u.ud, new RegExp(`plugin-mappens pin er paa npm: ${PIN_I_MAPPEN.replaceAll('.', '\\.')}`), u.ud);
  assert.doesNotMatch(u.ud, /er ikke paa npm|kunne ikke spoerge npm/, u.ud);
  assert.match(u.ud, STOPPET_VED_TESTGATEN, u.ud);
});

test('R2: kan vagten ikke faa en midlertidig fil (TMPDIR findes ikke), stopper den stadig ved en npm-fejl og lader et ja staa', { skip: MAA_KOERE }, () => {
  const udenTmp = { TMPDIR: join(tmpdir(), 'findes-ikke-plugin-pin') };
  const nej = koerVagt({ ship: 1, npmHar: '', env: udenTmp });
  assert.notEqual(nej.kode, 0, nej.ud);
  assert.match(nej.ud, /DIE: kunne ikke spoerge npm om plugin-mappens pin .*npm gav ingen fejltekst \(exit 1\)/, nej.ud);
  assert.doesNotMatch(nej.ud, /EFTER-VAGTEN/, nej.ud);
  const ja = koerVagt({ ship: 1, npmHar: PIN_I_MAPPEN, env: udenTmp });
  assert.equal(ja.kode, 0, ja.ud);
  assert.match(ja.ud, /EFTER-VAGTEN/, ja.ud);
});

// ── Opus-review 8/12 (R3): pins laeses linje for linje med globbing slukket - en pin som «*» bliver aldrig til filnavne ────────────
// MAALT: `for pin in $pins` uden anfoerselstegn globbede pinnen «*» til «plugins», og npm blev spurgt om `@...@plugins`.
test('R3: en pin som «*» spoerges npm om som «*» (ikke som filnavnene i mappen), og vagten stopper med netop den pin i beskeden', { skip: MAA_KOERE }, () => {
  const mcpJson = laes(`${PLUGIN}/.mcp.json`).split(PIN_I_MAPPEN).join('*');
  assert.ok(mcpJson.includes('@agent360/browser-mcp@*'), 'proeven fik ikke lagt «*» ind som pin');
  for (const [flag, gren] of [['--prepare', 'pin-test'], ['--ship', 'main']]) {
    const u = koerPreflight([flag], gren, { mcpJson }, { npmHar: '' });
    assert.notEqual(u.kode, 0, `${flag} gik videre med pinnen «*»:\n${u.ud}`);
    assert.match(u.ud, /plugin-mappens pin @agent360\/browser-mcp@\* \(plugins\/agent360-browser-mcp\/\.mcp\.json\) er ikke paa npm/, u.ud);
    assert.deepEqual(pinKald(u), ['view @agent360/browser-mcp@* version'], `npm blev spurgt om andet end «*» (pinnen er blevet globbet til filnavne?):\n${u.npmKaldt}`);
    assert.doesNotMatch(u.ud, STOPPET_VED_TESTGATEN, u.ud);
  }
});

test('R3: globbing er slaaet til igen, naar vagten er forbi - ved et ja, et stop i en proevekoersel og en pin med «*»', { skip: MAA_KOERE }, () => {
  const ja = koerVagt({ ship: 0, npmHar: PIN_I_MAPPEN });
  assert.match(ja.ud, /EFTER-VAGTEN/, ja.ud);
  assert.doesNotMatch(ja.ud, /GLOB-SLUKKET/, `vagten (ja) efterlod globbing slukket:\n${ja.ud}`);
  const mcpJson = laes(`${PLUGIN}/.mcp.json`).split(PIN_I_MAPPEN).join('*');
  const nej = koerVagt({ ship: 0, npmHar: '', opsaetning: { mcpJson } });
  assert.match(nej.ud, /WARN: plugin-mappens pin @agent360\/browser-mcp@\* .* er ikke paa npm .*\(dry-run: continuing\)/, nej.ud);
  assert.match(nej.ud, /EFTER-VAGTEN/, nej.ud);
  assert.doesNotMatch(nej.ud, /GLOB-SLUKKET/, `vagten (stop i proevekoersel) efterlod globbing slukket:\n${nej.ud}`);
});

// ── Opus-review 8/12 (N2): npm faar ikke loekkens liste som stdin ───────────────────────────────────────────────────────────────
// MAALT af reviewet med en attrap: uden </dev/null slugte en npm, der laeser stdin, de resterende pins i filen, og vagten sagde ja.
test('N2: to pins i .mcp.json og en npm, der laeser stdin -> npm spoerges om begge, og vagten stopper paa den, npm ikke har', { skip: MAA_KOERE }, () => {
  const ANDEN = '1.34.7';
  const mcpJson = JSON.stringify({ mcpServers: {
    'browser-mcp': { command: 'npx', args: ['-y', `@agent360/browser-mcp@${PIN_I_MAPPEN}`] },
    'browser-mcp-2': { command: 'npx', args: ['-y', `@agent360/browser-mcp@${ANDEN}`] },
  } }, null, 2) + '\n';
  assert.ok(NPM_ATTRAP_STDIN.includes('cat >/dev/null'), 'attrappen laeser ikke stdin');
  const u = koerVagt({ ship: 1, npmHar: PIN_I_MAPPEN, opsaetning: { mcpJson, attrap: NPM_ATTRAP_STDIN } });
  assert.notEqual(u.kode, 0, `vagten sagde ja, skoent npm ikke har ${ANDEN}:\n${u.ud}`);
  assert.match(u.ud, new RegExp(`DIE: plugin-mappens pin @agent360/browser-mcp@${ANDEN.replaceAll('.', '\\.')} \\(plugins/agent360-browser-mcp/\\.mcp\\.json\\) er ikke paa npm`), u.ud);
  assert.deepEqual(pinKald(u), [`view @agent360/browser-mcp@${PIN_I_MAPPEN} version`, `view @agent360/browser-mcp@${ANDEN} version`], u.npmKaldt);
});

// ── Opus-review 8/12 (R4): de tre gate-veje, der ikke er R2's npm-fejl, KOERES - ikke kun talt i strukturproeven ──────────────────
// Ugyldig JSON i .mcp.json, ingen pin i filen og «npm findes ikke» stopper hver for sig i --prepare og --ship, foer test-gaten, med sin egen aarsag.
for (const [flag, gren] of [['--prepare', 'pin-test'], ['--ship', 'main']]) {
  test(`R4 ${flag}: ugyldig JSON i .mcp.json -> stop «kunne ikke laese pinnen», npm blev ikke spurgt om nogen pin`, { skip: MAA_KOERE }, () => {
    const u = koerPreflight([flag], gren, { mcpJson: '{' }, { npmHar: PIN_I_MAPPEN });
    assert.notEqual(u.kode, 0, `${flag} gik videre med en .mcp.json, der ikke er JSON:\n${u.ud}`);
    assert.match(u.ud, /kunne ikke laese pinnen i plugins\/agent360-browser-mcp\/\.mcp\.json \(skal vaere gyldig JSON\)/, u.ud);
    assert.doesNotMatch(u.ud, STOPPET_VED_TESTGATEN, u.ud);
    assert.deepEqual(pinKald(u), [], 'vagten spurgte npm om en pin i en fil, den ikke kunne laese');
  });

  test(`R4 ${flag}: gyldig JSON uden pinnet @agent360/browser-mcp@X.Y.Z -> stop «har ingen pinnet», npm blev ikke spurgt om nogen pin`, { skip: MAA_KOERE }, () => {
    const mcpJson = JSON.stringify({ mcpServers: { 'browser-mcp': { command: 'npx', args: ['-y', '@agent360/browser-mcp'] } } }, null, 2) + '\n';
    const u = koerPreflight([flag], gren, { mcpJson }, { npmHar: PIN_I_MAPPEN });
    assert.notEqual(u.kode, 0, `${flag} gik videre med en .mcp.json uden pin:\n${u.ud}`);
    assert.match(u.ud, /plugins\/agent360-browser-mcp\/\.mcp\.json har ingen pinnet @agent360\/browser-mcp@X\.Y\.Z/, u.ud);
    assert.doesNotMatch(u.ud, STOPPET_VED_TESTGATEN, u.ud);
    assert.deepEqual(pinKald(u), [], 'vagten spurgte npm om en pin, der ikke findes i filen');
  });
}

test('R4: npm findes ikke paa PATH -> DIE i --ship/--prepare med «npm findes ikke paa PATH» (ikke «er ikke paa npm»), og kun en advarsel i en proevekoersel', { skip: MAA_KOERE }, () => {
  const ship = koerVagt({ ship: 1, utenNpm: true });
  assert.notEqual(ship.kode, 0, ship.ud);
  assert.match(ship.ud, /DIE: kunne ikke spoerge npm om plugin-mappens pin: npm findes ikke paa PATH/, ship.ud);
  assert.doesNotMatch(ship.ud, /er ikke paa npm|EFTER-VAGTEN/, ship.ud);
  const proeve = koerVagt({ ship: 0, utenNpm: true });
  assert.equal(proeve.kode, 0, proeve.ud);
  assert.match(proeve.ud, /WARN: kunne ikke spoerge npm om plugin-mappens pin: npm findes ikke paa PATH\..*\(dry-run: continuing\)/, proeve.ud);
  assert.match(proeve.ud, /EFTER-VAGTEN/, proeve.ud);
  assert.doesNotMatch(proeve.ud, /GLOB-SLUKKET/, proeve.ud);
});

test('strukturen: vagten bor i PLUGIN-PIN-blokken, kaldes ÉN gang i pre-flight lige efter gate() og foer test-gaten, spoerger npm foer den siger ja, og bruger gate()', () => {
  const s = script();
  const blok = s.match(/^# <<PLUGIN-PIN\n([\s\S]*?)^# PLUGIN-PIN>>$/m)?.[1];
  assert.ok(blok, 'blokken # <<PLUGIN-PIN ... # PLUGIN-PIN>> blev ikke fundet');
  const start = blok.indexOf('plugin_pin_er_paa_npm() {');
  assert.ok(start > blok.indexOf('if [[ "$PLUGIN_PIN" == 1 ]]; then plugin_pin; exit 0; fi'), 'vagten staar ikke efter --plugin-pin\'s egen afslutning (saa den kunne forskyde dens egen npm-rækkefoelge)');
  const funktion = blok.slice(start, blok.indexOf('\n}\n', start) + 3);
  // spoerger npm (begge filer), foer den siger ja - og stopper via gate(), aldrig kun en advarsel
  assert.ok(funktion.includes('.mcp.json') && funktion.includes('mcp.json'), 'vagten tjekker ikke begge npx-filer');
  assert.ok(funktion.indexOf('npm view "@agent360/browser-mcp@${pin}" version') > 0, 'vagten spoerger ikke npm om netop pinnen');
  assert.ok(funktion.indexOf('npm view') < funktion.indexOf('ok "plugin-mappens pin er paa npm'), 'vagten siger ja, foer den har spurgt npm');
  assert.ok(/\[\[ "\$svar" == "\$pin" \]\] \|\|/.test(funktion), 'svaret skal vaere NETOP pinnen (ikke bare ikke-tomt)');
  assert.ok((funktion.match(/\bgate "/g) || []).length >= 4, 'vagten stopper ikke via gate() paa alle fire fejlveje (npm mangler, ulaeselig fil, ingen pin, npm-fejl eller pin ikke paa npm)');
  // R2: npm's stderr maa ikke smides vaek, og en npm-fejl maa ikke skjules med `|| true`
  const npmKald = funktion.split('\n').find((l) => l.includes('npm view "@agent360/browser-mcp@${pin}" version'));
  assert.ok(npmKald && !/\|\| true/.test(npmKald), `npm-kaldet skjuler fejl: ${npmKald}`);
  // R3: pins laeses med `while IFS= read -r pin` (aldrig `for pin in $pins`), og globbing slukkes kun om den loekke og slaas til igen foer gate()
  assert.ok(!/for pin in \$pins/.test(funktion), 'pins laeses med word-splitting (en pin som «*» bliver globbet)');
  const loekke = funktion.indexOf('while IFS= read -r pin; do');
  assert.ok(loekke > 0, 'pins laeses ikke med `while IFS= read -r pin`');
  assert.ok(funktion.indexOf('set -f') > 0 && funktion.indexOf('set -f') < loekke, 'globbing slukkes ikke foer pin-loekken');
  assert.ok(funktion.indexOf('set +f') > funktion.indexOf('done <<<"$pins"') && funktion.indexOf('set +f') < funktion.indexOf('gate "$stop"'), 'globbing slaas ikke til igen efter loekken og foer gate()');
  assert.ok(!/\bdie "|\bwarn "/.test(funktion), 'vagten omgaar gate() med en egen die/warn');
  // kaldet: præcis ét, øverst paa linjen (ikke under en betingelse), efter gate()-definitionen og foer test-gaten
  const kald = [...s.matchAll(/^plugin_pin_er_paa_npm$/gm)];
  assert.equal(kald.length, 1, 'vagten skal kaldes praecis én gang');
  const gateDef = s.search(/^gate\(\) \{/m);
  const testGate = s.indexOf('# ── test-gate');
  assert.ok(gateDef > 0 && testGate > gateDef, 'fandt ikke gate() og test-gaten');
  assert.ok(kald[0].index > gateDef && kald[0].index < testGate, 'vagten kaldes ikke mellem gate() og test-gaten');
  // intet SHIP/PREPARE-forbehold paa linjen foer: vagten gaelder baade --prepare og --ship (gate() afgoer, om den stopper eller advarer)
  const foer = s.slice(gateDef, kald[0].index).split('\n').filter((l) => l.trim() && !/^\s*#/.test(l));
  assert.deepEqual(foer.length, 1, `der staar andet end gate() mellem definitionen og kaldet: ${foer.join(' | ')}`);
});

// ── Delta-review 8/12 (D4): hovedet maa ikke love «dry-run», naar to tilstande skriver ─────────────────────────────────────────────
test('hovedet i scriptet naevner, at --prepare og --plugin-pin skriver og committer uden --ship, lige efter «SAFE BY DEFAULT»', () => {
  const hoved = script().split('\n').slice(0, 60).join('\n');
  const m = hoved.match(/^# SAFE BY DEFAULT: runs as a DRY-RUN unless you pass --ship\.\n# EXCEPTION: ([^\n]*)$/m);
  assert.ok(m, 'der staar ingen EXCEPTION-linje lige efter «SAFE BY DEFAULT»');
  assert.ok(m[1].includes('--plugin-pin') && m[1].includes('--prepare') && /without --ship/.test(m[1]), `undtagelsen er ikke fuld: ${m[1]}`);
});
