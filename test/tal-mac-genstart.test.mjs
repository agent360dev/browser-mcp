import './kopier-1014.mjs';
/**
 * tal.yml skal blive groen, selv naar GitHub ikke udleverer en macOS-maskine.
 *
 * MAALT 22/12 (del 0.12): to af de seks paakraevede tjek paa main koerer paa GitHubs macOS-maskiner,
 * «andre-platforme (macos-latest)» og «spaerre». I 7 dage (15-21/12) blev 12 macOS-jobs annulleret, og alle 12
 * havde annotationen «not acquired by Runner of type hosted ... capacity constraints» efter 15 min i koe.
 * Tal-jobbet startede kun andre-platforme igen een gang (21/12: annulleret to gange, run 50806939293, PR #184 staar aaben)
 * og startede aldrig spaerre igen (en annulleret spaerre blev behandlet som en roed). Alle foelgende koerer ret
 * sekvenser med op til to annulleringer i traek (17/12 spaerre, 21/12 andre-platforme), og tredje forsoeg lykkedes.
 *
 * Her koeres trinnets EGEN shell («commit, regen-diff, PR og flet») med attrapper for git, gh, python3 og sleep.
 * Intet net, ingen GitHub-kald. Kun transporten er falsk; tjek-listen, genstarterne og dommen er trinnets egne.
 */
import { test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { paaSammeDag } from './hjaelp/samme-dag.mjs';

// The step names its branch after the day, and so does the stand-in for gh.
const test = (navn, valg, fn) => nodeTest(navn, valg, paaSammeDag(fn));

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const yaml = readFileSync(join(rod, '.github/workflows/tal.yml'), 'utf8');
const POSIX = process.platform === 'win32' && 'trinnets bash koerer paa Linux (Actions); attrapperne er shell-scripts';

const MAC = 'andre-platforme (macos-latest)';
const SPAERRE = 'spaerre';
const KRAV = ['static (20)', 'static (22)', 'static (24)', MAC, 'gate', SPAERRE];
const SHA = '0123456789abcdef0123456789abcdef01234567';

function koerselsblok(tekst, trin) {
  const linjer = tekst.split('\n');
  const start = linjer.findIndex((l) => l === `      - name: ${trin}`);
  assert.ok(start >= 0, `trinnet «${trin}» findes ikke i tal.yml`);
  const run = linjer.findIndex((l, i) => i > start && l === '        run: |');
  assert.ok(run > start && run - start <= 6, `trinnet «${trin}» har ingen run: |`);
  const ud = [];
  for (let i = run + 1; i < linjer.length; i++) {
    const l = linjer[i];
    if (l.trim() && !l.startsWith('          ')) break;
    ud.push(l.startsWith('          ') ? l.slice(10) : '');
  }
  return ud.join('\n');
}

const script = koerselsblok(yaml, 'commit, regen-diff, PR og flet').replaceAll('${{ github.run_id }}', '4242');
assert.doesNotMatch(script, /\$\{\{/, 'trinnet bruger et GitHub-udtryk, som proeven ikke kender');

// gh: svarer kun paa de kald trinnet laver. Tjek-listen kommer i trinnets eget format (id, navn, status, konklusion
// adskilt af tabulator), saa trinnets awk/sort/case er det, der dømmer. Et tjek, der startes igen, faar et nyt, hoejere id.
const GH = `
const fs = require('fs');
const cp = require('child_process');
const dir = process.env.ATTRAP_DIR;
const t = JSON.parse(fs.readFileSync(dir + '/tilstand.json', 'utf8'));
const args = process.argv.slice(2);
const tekst = args.join(' ');
fs.appendFileSync(dir + '/kald.log', tekst + '\\n');
const gem = () => fs.writeFileSync(dir + '/tilstand.json', JSON.stringify(t));
let m;
if (args[0] === 'api' && /\\/commits\\/[^ /]+\\/check-runs/.test(tekst)) {
  t.poll += 1;
  const checks = t.koersler.filter((k) => k.synlig <= t.poll).map(k => ({ id: k.id, name: k.navn, status: k.status, conclusion: k.konklusion }));
  if (t.skippedAt && t.poll >= t.skippedAt) checks.push({ id: 99999, name: 'spaerre', status: 'completed', conclusion: 'skipped' });
  gem();
  const r = cp.spawnSync('jq', ['-r', args[args.indexOf('--jq') + 1]], { input: JSON.stringify({ check_runs: checks }), encoding: 'utf8' });
  process.stdout.write(r.stdout); process.stderr.write(r.stderr); process.exit(r.status);
} else if (args[0] === 'api' && (m = /repos\\/[^ ]+\\/check-runs\\/(\\d+)$/.exec(tekst.replace(/ --jq .*/, '')))) {
  const k = t.koersler.find(x => x.id === Number(m[1]));
  if (!k) process.exit(1);
  process.stdout.write((t.jobUrl || 'https://github.com/agent360dev/browser-mcp/actions/runs/' + k.runId + '/job/' + k.jobId) + '\\n');
} else if (args[0] === 'api' && (m = /repos\\/[^ ]+\\/actions\\/runs\\/(\\d+)$/.exec(tekst.replace(/ --jq .*/, '')))) {
  const payload = {
    head_sha: '${SHA}', head_branch: 'tal/' + new Date().toISOString().slice(0, 10) + '-4242',
    head_repository: { full_name: 'agent360dev/browser-mcp' }, event: 'pull_request',
    pull_requests: [{ number: 999, base: { ref: 'main' } }],
    status: t.poll <= t.runsBusyUntil ? 'in_progress' : 'completed', ...t.runChanges,
  };
  const r = cp.spawnSync('jq', ['-r', args[args.indexOf('--jq') + 1]], { input: JSON.stringify(payload), encoding: 'utf8' });
  process.stdout.write(r.stdout); process.stderr.write(r.stderr); process.exit(r.status);
} else if (args[0] === 'api' && (m = /-X POST repos\\/[^ ]+\\/actions\\/jobs\\/(\\d+)\\/rerun$/.exec(tekst))) {
  if (t.rerunAfvises || t.poll <= t.runsBusyUntil) process.exit(1);
  const k = t.koersler.find((x) => x.jobId === Number(m[1]));
  if (!k) process.exit(1);
  const raekke = t.udfald[k.navn];
  t.koersler.push({
    id: t.naesteId++, jobId: t.naesteId + 10000, runId: k.runId, navn: k.navn, status: 'completed', forsoeg: k.forsoeg + 1,
    konklusion: raekke[Math.min(k.forsoeg + 1, raekke.length - 1)], synlig: t.poll + 1 + t.forsinkelse,
  });
  gem();
} else if (args[0] === 'pr' && args[1] === 'create') {
  process.stdout.write('https://github.com/agent360dev/browser-mcp/pull/999\\n');
}
`;

/**
 * udfald: tjekkets navn -> raekke af udfald. Foerste er den foerste koersel, resten er hver sin genstart.
 * Ikke nævnte tjek er groenne. forsinkelse: antal tjek-polls, foer et genstartet tjek dukker op (det gamle annullerede
 * tjek er det nyeste, til det nye kommer).
 */
function koer(udfald = {}, { forsinkelse = 0, rerunAfvises = false, runsBusyUntil = 0, runChanges = {}, jobUrl = null, skippedAt = 0, missingSpaerre = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'tal-mac-'));
  try {
    const udf = Object.fromEntries(KRAV.map((n) => [n, udfald[n] || ['success']]));
    const koersler = KRAV.filter(n => !missingSpaerre || n !== SPAERRE).map((navn, i) => ({
      id: 1000 + i, jobId: 11000 + i, runId: 9000 + i, navn, status: 'completed', forsoeg: 0, konklusion: udf[navn][0], synlig: 0,
    }));
    writeFileSync(join(dir, 'tilstand.json'), JSON.stringify({ poll: 0, naesteId: 2000, runsBusyUntil, runChanges, jobUrl, skippedAt, forsinkelse, rerunAfvises, udfald: udf, koersler }));
    writeFileSync(join(dir, 'gh.cjs'), GH);
    writeFileSync(join(dir, 'kald.log'), '');
    const bin = join(dir, 'bin');
    const stub = (navn, tekst) => { const f = join(bin, navn); writeFileSync(f, `#!/bin/sh\n${tekst}\n`); chmodSync(f, 0o755); };
    mkdirSync(bin, { recursive: true });
    stub('gh', `exec "${process.execPath}" "${join(dir, 'gh.cjs')}" "$@"`);
    stub('git', `case "$1" in rev-parse) echo ${SHA} ;; esac\nexit 0`);
    stub('python3', 'exit 0');
    stub('sleep', 'exit 0');
    const r = spawnSync('bash', ['-e', '-c', script], {
      cwd: dir,
      encoding: 'utf8',
      timeout: 600000,
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, ATTRAP_DIR: dir, GH_TOKEN: 'attrap', REPO: 'agent360dev/browser-mcp' },
    });
    const kald = readFileSync(join(dir, 'kald.log'), 'utf8').split('\n').filter(Boolean);
    const tilstand = JSON.parse(readFileSync(join(dir, 'tilstand.json'), 'utf8'));
    const navnFor = (id) => tilstand.koersler.find((k) => k.jobId === id)?.navn;
    const genstarter = kald.map((l) => /-X POST repos\/\S+\/actions\/jobs\/(\d+)\/rerun$/.exec(l)).filter(Boolean).map((m) => navnFor(Number(m[1])));
    const flettet = kald.filter((l) => l.startsWith('pr merge'));
    return { status: r.status, ut: `${r.stdout}${r.stderr}`, genstarter, flettet, polls: tilstand.poll };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const antal = (liste, navn) => liste.filter((n) => n === navn).length;

test('tal: alle seks groenne giver ingen genstart, og PR\'en flettes paa den testede commit', { skip: POSIX }, () => {
  const r = koer();
  assert.equal(r.status, 0, r.ut);
  assert.match(r.ut, /alle 6 tjek groenne/);
  assert.deepEqual(r.genstarter, []);
  assert.equal(r.flettet.length, 1, 'PR\'en skal flettes praecis een gang');
  assert.match(r.flettet[0], new RegExp(`--match-head-commit ${SHA}$`), 'fletningen skal vaere bundet til den testede commit');
});

// MAALT 21/12 (run 50806939293): to annulleringer i traek, og jobbet gav op efter den ene genstart.
test('tal: macOS-tjekket annulleret to gange i traek startes igen, til GitHub udleverer en maskine', { skip: POSIX }, () => {
  const r = koer({ [MAC]: ['cancelled', 'cancelled', 'success'] });
  assert.equal(r.status, 0, r.ut);
  assert.match(r.ut, /alle 6 tjek groenne/);
  assert.equal(antal(r.genstarter, MAC), 2, 'to annulleringer = to genstarter');
  assert.equal(r.flettet.length, 1);
});

// MAALT 15/12, 17/12: spaerre koerer ogsaa paa macOS og blev annulleret lige saa tit; en annulleret spaerre blev behandlet som en roed.
test('tal: spaerre er ogsaa et macOS-job og startes igen, naar det annulleres', { skip: POSIX }, () => {
  const r = koer({ [SPAERRE]: ['cancelled', 'success'] });
  assert.equal(r.status, 0, r.ut);
  assert.deepEqual(r.genstarter, [SPAERRE]);
  assert.equal(r.flettet.length, 1);
});

test('tal: begge macOS-tjek annulleret samtidig startes begge igen', { skip: POSIX }, () => {
  const r = koer({ [MAC]: ['cancelled', 'success'], [SPAERRE]: ['cancelled', 'cancelled', 'success'] });
  assert.equal(r.status, 0, r.ut);
  assert.equal(antal(r.genstarter, MAC), 1);
  assert.equal(antal(r.genstarter, SPAERRE), 2);
});

test('tal: annulleres macOS-tjekket efter sidste genstart, bliver jobbet roedt og PR\'en staar aaben', { skip: POSIX }, () => {
  const r = koer({ [MAC]: ['cancelled'] });
  assert.equal(r.status, 1, r.ut);
  assert.match(r.ut, /::error::andre-platforme \(macos-latest\) blev annulleret igen efter \d+ genstarter/);
  assert.match(r.ut, /staar aaben/);
  assert.equal(r.flettet.length, 0, 'intet maa flettes, naar et paakraevet tjek ikke er groent');
  const meldt = Number(/efter (\d+) genstarter/.exec(r.ut)?.[1]);
  assert.equal(antal(r.genstarter, MAC), meldt, 'fejlteksten skal navngive det antal genstarter, der faktisk blev lavet');
  assert.ok(meldt >= 3, `kun ${meldt} genstarter: to annulleringer i traek er maalt, saa mindst tre skal proeves`);
});

// Ventetiden skal naa at daekke alle forsoeg: hvert annulleret forsoeg staar 15 min i koe foer GitHub annullerer det.
test('tal: loekkens ventetid og jobbets tidsfrist daekker alle genstarter', { skip: POSIX }, () => {
  const genstarter = antal(koer({ [MAC]: ['cancelled'] }).genstarter, MAC);
  const loekke = /for i in \$\(seq 1 (\d+)\); do\n\s+sleep (\d+)\n/.exec(script);
  assert.ok(loekke, 'ventelokken (seq 1 N, sleep S) findes ikke');
  const vindue = (Number(loekke[1]) * Number(loekke[2])) / 60;
  const behov = (genstarter + 1) * 15 + 10;
  assert.ok(vindue >= behov, `ventetiden er ${vindue} min, men ${genstarter + 1} forsoeg x 15 min i koe + 10 min koersel = ${behov} min`);
  const frist = Number(/^ {4}timeout-minutes: (\d+)$/m.exec(yaml)?.[1]);
  assert.ok(frist >= vindue + 10, `jobbets timeout-minutes (${frist}) skal vaere over ventetiden (${vindue} min)`);
  assert.match(script, new RegExp(`paa ${vindue} min`), 'fejlteksten skal navngive den rigtige ventetid');
});

test('tal: et nyt tjek, der kommer sent, faar ikke det annullerede tjek til at blive startet igen og igen', { skip: POSIX }, () => {
  const r = koer({ [MAC]: ['cancelled', 'success'] }, { forsinkelse: 3 });
  assert.equal(r.status, 0, r.ut);
  assert.equal(antal(r.genstarter, MAC), 1, 'samme annullerede tjek maa kun startes igen een gang');
  assert.ok(r.polls >= 4, 'proeven skal have ventet paa det sene tjek');
});

// Prøverne maa ikke svækkes for andre: kun annullerede macOS-tjek startes igen.
test('tal: et roedt macOS-tjek (ikke annulleret) startes aldrig igen', { skip: POSIX }, () => {
  for (const navn of [MAC, SPAERRE]) {
    const r = koer({ [navn]: ['failure', 'success'] });
    assert.equal(r.status, 1, `${navn}: ${r.ut}`);
    assert.deepEqual(r.genstarter, [], `${navn}: en rigtig fejl maa aldrig skjules af en genstart`);
    assert.equal(r.flettet.length, 0);
  }
});

test('tal: et roedt eller annulleret Linux-tjek startes aldrig igen', { skip: POSIX }, () => {
  for (const navn of ['static (20)', 'static (22)', 'static (24)', 'gate']) {
    for (const udfald of ['failure', 'cancelled']) {
      const r = koer({ [navn]: [udfald, 'success'] });
      assert.equal(r.status, 1, `${navn} ${udfald}: ${r.ut}`);
      assert.deepEqual(r.genstarter, [], `${navn} ${udfald}: kun macOS-maskinmangel er en grund til at starte igen`);
      assert.equal(r.flettet.length, 0);
    }
  }
});

test('tal: afviser GitHub genstarten, bliver jobbet roedt og intet flettes', { skip: POSIX }, () => {
  const r = koer({ [MAC]: ['cancelled', 'success'] }, { rerunAfvises: true });
  assert.equal(r.status, 1, r.ut);
  assert.match(r.ut, /kunne ikke startes igen/);
  assert.equal(r.polls, 1, 'a rejected restart must stop the job at once, not after 90 minutes');
  assert.deepEqual(r.genstarter, [MAC], 'a rejected restart is not retried');
  assert.equal(r.flettet.length, 0);
});


test('F2/S2: a cancelled Mac job waits until the enclosing workflow run completes', { skip: POSIX }, () => {
  const r = koer({ [MAC]: ['cancelled', 'success'] }, { runsBusyUntil: 3 });
  assert.equal(r.status, 0, r.ut);
  assert.ok(r.polls >= 5, 'must wait for the other jobs and then observe the rerun');
  assert.deepEqual(r.genstarter, [MAC]);
  assert.equal(r.flettet.length, 1);
});

test('F2/S2: a workflow which never completes is not rerun and never merged', { skip: POSIX }, () => {
  const r = koer({ [MAC]: ['cancelled', 'success'] }, { runsBusyUntil: 999 });
  assert.equal(r.status, 1, r.ut);
  assert.deepEqual(r.genstarter, []);
  assert.equal(r.flettet.length, 0);
  assert.match(r.ut, /ikke faerdige paa 90 min/);
});


test('F2/S2: a job from another repo, branch, commit or PR is never restarted', { skip: POSIX }, () => {
  for (const runChanges of [
    { head_sha: 'other' }, { head_branch: 'other' }, { head_repository: null },
    { head_repository: { full_name: 'fork/browser-mcp' } }, { event: 'pull_request_target' },
    { pull_requests: [] }, { pull_requests: [{ number: 998, base: { ref: 'main' } }] },
    { pull_requests: [{ number: 999, base: { ref: 'release' } }] },
  ]) {
    const r = koer({ [MAC]: ['cancelled', 'success'] }, { runChanges });
    assert.equal(r.status, 1, r.ut);
    assert.deepEqual(r.genstarter, []);
    assert.equal(r.polls, 1, 'an unsafe job must stop at once');
    assert.equal(r.flettet.length, 0);
  }
  for (const jobUrl of ['https://github.com/fork/browser-mcp/actions/runs/9003/job/11003', 'https://evil.invalid/actions/runs/9003/job/11003', 'null']) {
    const r = koer({ [MAC]: ['cancelled', 'success'] }, { jobUrl });
    assert.equal(r.status, 1, r.ut);
    assert.deepEqual(r.genstarter, []);
    assert.equal(r.polls, 1, 'an unsafe job must stop at once');
    assert.equal(r.flettet.length, 0);
  }
});

for (const skippedAt of [1, 3]) {
  test(`F2/S6: skipped PR check arriving at poll ${skippedAt} cannot replace the dispatched Mac job`, { skip: POSIX }, () => {
    const r = koer({ [SPAERRE]: ['cancelled', 'success'] }, { skippedAt, runsBusyUntil: 3, forsinkelse: 2 });
    assert.equal(r.status, 0, r.ut);
    assert.deepEqual(r.genstarter, [SPAERRE]);
    assert.ok(r.polls >= 6);
    assert.equal(r.flettet.length, 1);
  });
}

test('F2/S6: a skipped PR placeholder without a dispatched check never permits a merge', { skip: POSIX }, () => {
  const r = koer({}, { skippedAt: 1, missingSpaerre: true });
  assert.equal(r.status, 1, r.ut);
  assert.deepEqual(r.flettet, []);
  assert.deepEqual(r.genstarter, []);
  assert.match(r.ut, /ikke faerdige paa 90 min/);
});
