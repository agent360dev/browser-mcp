/**
 * Plugin-pinnen maa aldrig vaere foran npm (Opus-review F4 af 1.36-integrationen, 8/12-2026).
 *
 * MAALT: markedspladserne (.claude-plugin/marketplace.json:10, .cursor-plugin/marketplace.json) peger paa plugin-mappen paa MAIN.
 * Udgivelsesscriptet haevede pinnen (`npx -y @agent360/browser-mcp@X.Y.Z` i .mcp.json og mcp.json, plus de tre manifesters version)
 * allerede i `--prepare`, og `--ship` kraever at kandidaten er merget til main foer butikken - mens `npm publish` er det SIDSTE
 * trin. `claude plugin install` paa main gav derfor en server-version, npm svarede «findes ikke» paa, i dagevis mens Google
 * gennemgik udvidelsen. Husets regel er butikken foer npm, saa main maa aldrig love en npm-version der ikke er udgivet.
 *
 * Rettelsen: trin 1 roerer ikke plugin-mappen; `--plugin-pin` haever de fem filer EFTER npm publish, paa en gren, som en commit
 * der gaar gennem en PR - og kun naar `npm view @agent360/browser-mcp@X.Y.Z version` svarer med netop versionen.
 * Proeverne koerer det AEGTE script i et lille repo med en attrap for npm (samme stil som butik-foerst.test.mjs).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, copyFileSync, chmodSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const POSIX_SKRIPT = process.platform === 'win32' && 'runbrowsermcpupdate.sh koerer kun paa macOS/Linux';
const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const PLUGIN = 'plugins/agent360-browser-mcp';
const FILER = ['.claude-plugin/plugin.json', '.cursor-plugin/plugin.json', 'plugin.json', '.mcp.json', 'mcp.json'].map((f) => `${PLUGIN}/${f}`);
const laes = (rel) => readFileSync(join(rod, rel), 'utf8');
const script = () => laes('runbrowsermcpupdate.sh');
const GAMMEL = JSON.parse(laes(`${PLUGIN}/plugin.json`)).version;   // det plugin-mappen peger paa i dag
const NY = '98.76.54';                                              // en version langt foran alt andet

// «npm view @agent360/browser-mcp@X version» svarer kun for versionerne i NPM_HAR (kommasepareret); ellers 404 som npm.
const NPM_ATTRAP = `#!/bin/bash
echo "$*" >> "$(dirname "$0")/kaldt"
for v in \${NPM_HAR//,/ }; do
  if [[ "$*" == "view @agent360/browser-mcp@$v version" ]]; then echo "$v"; exit 0; fi
done
echo "npm error code E404" >&2
exit 1
`;

/** Et lille repo med det rigtige script og de rigtige plugin-filer, paa grenen `gren`, ét commit. */
function opsaet(gren = 'pin-test') {
  const d = mkdtempSync(join(tmpdir(), 'plugin-pin-'));
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  const git = (...a) => execFileSync('git', a, { cwd: d, env, encoding: 'utf8' });
  mkdirSync(join(d, 'scripts'));
  copyFileSync(join(rod, 'runbrowsermcpupdate.sh'), join(d, 'runbrowsermcpupdate.sh'));
  copyFileSync(join(rod, 'scripts/flow-daekning.sh'), join(d, 'scripts/flow-daekning.sh'));
  for (const f of FILER) { mkdirSync(join(d, dirname(f)), { recursive: true }); copyFileSync(join(rod, f), join(d, f)); }
  git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-q', '-m', 'kandidat');
  if (gren !== 'main') git('checkout', '-q', '-b', gren);
  const shim = d + '-shim';
  mkdirSync(shim);
  writeFileSync(join(shim, 'npm'), NPM_ATTRAP); chmodSync(join(shim, 'npm'), 0o755);
  const koer = (args, { npmHar = '' } = {}) => {
    const r = spawnSync('bash', [join(d, 'runbrowsermcpupdate.sh'), ...args], {
      cwd: d, encoding: 'utf8', env: { ...env, PATH: `${shim}:${process.env.PATH}`, NPM_HAR: npmHar },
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

test('--plugin-pin: npm har versionen -> de fem filer haeves, i én commit, og intet andet roeres', { skip: POSIX_SKRIPT }, () => {
  const r = opsaet();
  try {
    const foer = filerFoer();
    const u = r.koer([NY, '--plugin-pin'], { npmHar: NY });
    assert.equal(u.kode, 0, `--plugin-pin fejlede selv om npm har ${NY}:\n${u.ud}`);
    for (const f of FILER) {
      // Praecis versionen og pinnen skifter; hver anden byte, layoutet inkluderet, staar.
      assert.equal(r.fil(f), foer[f].split(GAMMEL).join(NY), `${f} efter --plugin-pin`);
      assert.ok(!r.fil(f).includes(GAMMEL), `${f} naevner stadig ${GAMMEL}`);
    }
    assert.equal(r.git('rev-list', '--count', 'HEAD').trim(), '2', 'forventede praecis én ny commit');
    const vist = r.git('show', '--name-only', '--format=%s', 'HEAD').trim().split('\n');
    assert.equal(vist[0], `release: plugin-pin v${NY} (efter npm publish)`);
    assert.deepEqual(vist.slice(1).sort(), [...FILER].sort(), 'commit\'en skal indeholde de fem plugin-filer og intet andet');
    assert.equal(r.git('status', '--porcelain').trim(), '', 'traeet er ikke rent efter commit\'en');
    // En genkoersel er harmloes: pinnen staar der allerede, og der kommer ingen ny commit.
    const igen = r.koer([NY, '--plugin-pin'], { npmHar: NY });
    assert.equal(igen.kode, 0, igen.ud);
    assert.equal(r.git('rev-list', '--count', 'HEAD').trim(), '2', 'en genkoersel committede igen');
  } finally { r.oprydning(); }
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
  // Trin 1's liste over de filer der bumpes maa ikke rumme nogen af de fem.
  const liste = kode.match(/^JSON_FILES="([^"]+)"/m);
  assert.ok(liste, 'JSON_FILES blev ikke fundet');
  for (const f of FILER) assert.ok(!liste[1].split(/\s+/).includes(f), `${f} staar i JSON_FILES - trin 1 (--prepare) ville haeve pinnen foer npm`);
});

// ── Delta-review 8/12 (D4): hovedet maa ikke love «dry-run», naar to tilstande skriver ─────────────────────────────────────────────
test('hovedet i scriptet naevner, at --prepare og --plugin-pin skriver og committer uden --ship, lige efter «SAFE BY DEFAULT»', () => {
  const hoved = script().split('\n').slice(0, 60).join('\n');
  const m = hoved.match(/^# SAFE BY DEFAULT: runs as a DRY-RUN unless you pass --ship\.\n# EXCEPTION: ([^\n]*)$/m);
  assert.ok(m, 'der staar ingen EXCEPTION-linje lige efter «SAFE BY DEFAULT»');
  assert.ok(m[1].includes('--plugin-pin') && m[1].includes('--prepare') && /without --ship/.test(m[1]), `undtagelsen er ikke fuld: ${m[1]}`);
});
