/**
 * En roed spaerre paa main skal naa et menneske mellem udgivelserne.
 * Rettighederne skal blive i besked-jobbet: spaerre.yml genbruges af udgivelse.yml.
 * Som husets andre workflow-proever laeses indrykkede YAML-blokke uden nye afhaengigheder.
 * Besked-trinnets egen shell koeres med en lokal attrap; ingen GitHub-kald.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const yaml = readFileSync(join(rod, '.github/workflows/spaerre-daglig.yml'), 'utf8');
const udenKommentarer = (tekst) => tekst.replace(/^ *#.*\n/gm, '');
const POSIX = process.platform === 'win32' && 'besked-trinnets bash koerer paa Linux (Actions)';

function blok(tekst, navn, indryk = 0) {
  const linjer = udenKommentarer(tekst).split('\n');
  const start = linjer.findIndex((linje) => linje === `${' '.repeat(indryk)}${navn}:`);
  assert.ok(start >= 0, `YAML-blokken ${navn} mangler paa niveau ${indryk}`);
  let slut = start + 1;
  while (slut < linjer.length && (!linjer[slut].trim() || /^ */.exec(linjer[slut])[0].length > indryk)) slut++;
  return linjer.slice(start, slut).join('\n');
}

test('spaerre-daglig: daglig schedule og haandkoersel, uden sammenfald med butik-npm/flader-ens', () => {
  const on = blok(yaml, 'on');
  const schedule = blok(on, 'schedule', 2);
  const cron = [...schedule.matchAll(/^    - cron: ['"](\d+) (\d+) \* \* \*['"]/gm)];
  assert.equal(cron.length, 1, 'der skal vaere praecis en daglig koersel');
  const [, minut, time] = cron[0].map(Number);
  assert.ok(minut >= 0 && minut < 60 && time >= 0 && time < 24, 'ugyldigt klokkeslaet');
  assert.ok(!(time === 6 && [30, 45].includes(minut)), 'sammenfald med butik-npm eller flader-ens');
  assert.match(on, /^  workflow_dispatch:/m);
  assert.doesNotMatch(yaml, /[æøå]/i, 'YAML skal foelge husets danske stil uden ae/oe/aa-tegn');
});

test('spaerre-daglig: genbruger spaerre.yml uden inputs eller ekstra rettigheder', () => {
  const job = blok(blok(yaml, 'jobs'), 'spaerre', 2);
  assert.match(job, /^    uses: \.\/\.github\/workflows\/spaerre\.yml$/m);
  assert.doesNotMatch(job, /^    (?:with|secrets|permissions|steps|if):/m);
});

test('spaerre-daglig: besked venter paa spaerren og koerer ogsaa efter fejl', () => {
  const besked = blok(blok(yaml, 'jobs'), 'besked', 2);
  assert.match(besked, /^    needs: \[spaerre\]$/m);
  assert.match(besked, /^    if: \$\{\{ !cancelled\(\) \}\}$/m,
    'uden !cancelled() springer GitHub besked-jobbet over efter en roed spaerre');
  assert.doesNotMatch(besked, /continue-on-error:/);
});

test('spaerre-daglig: kun besked-jobbet faar issues: write', () => {
  assert.equal(blok(yaml, 'permissions').trim(), 'permissions:\n  contents: read');
  const besked = blok(blok(yaml, 'jobs'), 'besked', 2);
  assert.equal(blok(besked, 'permissions', 4).trim(), 'permissions:\n      contents: read\n      issues: write');
  const spaerre = udenKommentarer(readFileSync(join(rod, '.github/workflows/spaerre.yml'), 'utf8'));
  assert.doesNotMatch(spaerre, /\bissues:\s*write\b/, 'spaerre.yml maa ikke kraeve issues: write af udgivelse.yml');
});

test('spaerre-daglig: checkout, kun GitHub-token i besked-trinnet, og ingen samtidige issue-oprettelser', () => {
  const besked = blok(blok(yaml, 'jobs'), 'besked', 2);
  assert.match(besked, /^      - uses: actions\/checkout@[0-9a-f]{40}\b/m);
  assert.match(besked, /^          persist-credentials: false$/m);
  assert.match(besked, /^        env:\n          GH_TOKEN: \$\{\{ github\.token \}\}$/m);
  assert.doesNotMatch(udenKommentarer(yaml), /\bsecrets\b/);
  const concurrency = blok(yaml, 'concurrency');
  assert.match(concurrency, /^  group: vagt-spaerre-daglig$/m);
  assert.match(concurrency, /^  cancel-in-progress: false$/m);
});

function koerBesked(resultat, exitkode = 0) {
  const besked = blok(blok(yaml, 'jobs'), 'besked', 2);
  assert.match(besked, /^        shell: bash$/m);
  const run = besked.match(/^        run: \|\n((?:          .*(?:\n|$))+)/m);
  assert.ok(run, 'besked-trinnets shell mangler');
  // Kun de to kendte Actions-udtryk udvides her. Resten er workflowets egen shell.
  const shell = run[1].replace(/^          /gm, '')
    .replace(/\$\{\{ needs\.spaerre\.result == 'success' && 'ok' \|\| 'roed' \}\}/g, resultat === 'success' ? 'ok' : 'roed')
    .replace(/\$\{\{ needs\.spaerre\.result \}\}/g, resultat);
  assert.doesNotMatch(shell, /\$\{\{/, 'nyt Actions-udtryk skal daekkes af proeven');
  const d = mkdtempSync(join(tmpdir(), 'spaerre-daglig-'));
  try {
    mkdirSync(join(d, 'scripts'));
    writeFileSync(join(d, 'scripts/vagt-besked.sh'), `set -euo pipefail
printf '%s\\n' "$@" > "$KALD"
cat "$3" > "$FUND"
exit "\${BESKED_KODE:-0}"
`);
    const r = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', shell], {
      cwd: d, encoding: 'utf8', timeout: 10000,
      env: { ...process.env, RUNNER_TEMP: d, KALD: join(d, 'kald.txt'), FUND: join(d, 'laest-fund.txt'),
        BESKED_KODE: String(exitkode), GITHUB_SERVER_URL: 'https://github.example',
        GITHUB_REPOSITORY: 'ejer/repo', GITHUB_RUN_ID: '123' },
    });
    assert.equal(r.status, exitkode, r.stdout + r.stderr);
    const kald = readFileSync(join(d, 'kald.txt'), 'utf8').trim().split('\n');
    assert.deepEqual(kald, ['spaerre', resultat === 'success' ? 'ok' : 'roed', join(d, 'fund.txt')]);
    const fund = readFileSync(join(d, 'laest-fund.txt'), 'utf8');
    assert.equal(fund, `spaerre: ${resultat}\n`, 'beskeden skal laese praecis et fund: resultatet');
    // Et koerselslink eller -nummer i fundet giver et nyt aftryk hver dag og dermed en ny mail, mens main er roed.
    assert.doesNotMatch(fund, /123|runs\/|https?:/, 'fundet maa ikke baere noget, der skifter fra koersel til koersel');
  } finally { rmSync(d, { recursive: true, force: true }); }
}

for (const resultat of ['success', 'failure', 'skipped', 'cancelled']) {
  test(`spaerre-daglig: ${resultat} giver ${resultat === 'success' ? 'ok' : 'roed'} og et fund`, { skip: POSIX }, () => {
    koerBesked(resultat);
  });
}

test('spaerre-daglig: en fejlet besked goer trinnet roedt', { skip: POSIX }, () => {
  koerBesked('failure', 7);
});
