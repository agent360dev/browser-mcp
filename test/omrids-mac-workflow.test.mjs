/**
 * .github/workflows/omrids-mac.yml: the dispatch job that runs the #106 placement probe (test/flow/omrids-106-placering.mjs) on GitHub's
 * Mac, through the house's isolated Chrome for Testing (scripts/flow-isoleret.mjs --koer ...).
 *
 * Static layer, like the house's other workflow tests: the YAML is read as text (no parser, no new dependency). The two probe steps'
 * shell also runs for real here, with a fake `node` first on PATH, to prove that a red probe makes the step red whatever the pipe to
 * `tee` does. Nothing here starts a browser, and nothing here may: the probe itself is flow-isoleret.mjs's business, on GitHub's Mac.
 *
 * OMRIDS_MAC_WORKFLOW points the file at a mutant copy (mutation proof); unset, the repo's own workflow is read.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const rod = fileURLToPath(new URL('..', import.meta.url));
const WORKFLOW = process.env.OMRIDS_MAC_WORKFLOW || join(rod, '.github/workflows/omrids-mac.yml');
const PROBE = 'test/flow/omrids-106-placering.mjs';
const KALD = `node scripts/flow-isoleret.mjs --koer ${PROBE}`;
const POSIX = process.platform === 'win32' && 'the probe steps run bash, which Actions provides on the Mac runner';

function laes() {
  assert.ok(existsSync(WORKFLOW), `${WORKFLOW} is missing`);
  return readFileSync(WORKFLOW, 'utf8');
}
const udenKommentarer = (tekst) => tekst.replace(/^ *#.*\n/gm, '');

/** The block `navn:` at the given indent, with everything nested under it. */
function blok(tekst, navn, indryk = 0) {
  const linjer = udenKommentarer(tekst).split('\n');
  const start = linjer.findIndex((linje) => linje === `${' '.repeat(indryk)}${navn}:`);
  assert.ok(start >= 0, `the YAML block ${navn} is missing at indent ${indryk}`);
  let slut = start + 1;
  while (slut < linjer.length && (!linjer[slut].trim() || /^ */.exec(linjer[slut])[0].length > indryk)) slut++;
  return linjer.slice(start, slut).join('\n');
}

function jobs(tekst) {
  const alle = blok(tekst, 'jobs');
  const navne = [...alle.matchAll(/^ {2}([A-Za-z0-9_-]+):$/gm)].map((m) => m[1]);
  return { alle, navne };
}

/** Every step of the (only) job, as text. */
function trin(tekst) {
  const { alle, navne } = jobs(tekst);
  assert.equal(navne.length, 1, `exactly one job expected, found ${navne.join(', ') || 'none'}`);
  const linjer = blok(alle, navne[0], 2).split('\n');
  const start = linjer.findIndex((l) => l === '    steps:');
  assert.ok(start >= 0, 'the job has no steps');
  const ud = [];
  for (const l of linjer.slice(start + 1)) {
    if (l.startsWith('      - ')) ud.push(l);
    else if (ud.length) ud[ud.length - 1] += `\n${l}`;
  }
  return ud;
}
const medNavn = (steps, navn) => {
  const t = steps.find((s) => s.startsWith(`      - name: ${navn}`));
  assert.ok(t, `the step "${navn}" is missing`);
  return t;
};
const probeTrin = (steps) => steps.filter((s) => s.includes('flow-isoleret.mjs'));
const miljoeDsf = (s) => (s.match(/^ {10}BMCP_ISOLERET_DSF: '([0-9.]+)'$/m) || [])[1];
const runTekst = (s) => {
  const i = s.indexOf('        run: |\n');
  assert.ok(i >= 0, 'step without a run block');
  return s.slice(i + '        run: |\n'.length).split('\n').map((l) => l.replace(/^ {10}/, '')).join('\n');
};

test('omrids-mac.yml: dispatch is the only trigger', () => {
  const on = blok(laes(), 'on');
  const udloesere = [...on.matchAll(/^ {2}([A-Za-z_]+):/gm)].map((m) => m[1]);
  assert.deepEqual(udloesere, ['workflow_dispatch'], 'anything but workflow_dispatch would run a real browser on pushes, PRs or a clock');
  assert.doesNotMatch(udenKommentarer(laes()), /^ *(push|pull_request|pull_request_target|schedule|workflow_call|workflow_run):/m);
});

test('omrids-mac.yml: read-only token, no secrets, no write rights, no token left in .git', () => {
  const tekst = udenKommentarer(laes());
  assert.equal(blok(laes(), 'permissions').trim(), 'permissions:\n  contents: read');
  assert.doesNotMatch(tekst, /^ {4}permissions:/m, 'the job must not widen the workflow permissions');
  assert.doesNotMatch(tekst, /\bsecrets\b|\bid-token\b|:\s*write\b/);
  const steps = trin(laes());
  const checkout = steps.find((s) => /uses: actions\/checkout@/.test(s));
  assert.match(checkout, /^ {10}persist-credentials: false$/m);
});

test('omrids-mac.yml: one job on a Mac, with a time limit', () => {
  const { navne } = jobs(laes());
  assert.equal(navne.length, 1);
  const job = blok(jobs(laes()).alle, navne[0], 2);
  assert.match(job, /^ {4}runs-on: macos-(latest|\d+)$/m, 'the browser flows are measured green on the Mac runner, not on Linux');
  const tid = job.match(/^ {4}timeout-minutes: (\d+)$/m);
  assert.ok(tid && Number(tid[1]) > 0 && Number(tid[1]) <= 60, 'a hanging browser must not hold the job for the 6-hour default');
});

test('omrids-mac.yml: same Node and install as the other browser workflows, actions pinned by commit', () => {
  const steps = trin(laes());
  assert.match(steps.find((s) => /uses: actions\/setup-node@/.test(s)), /^ {10}node-version: '22'$/m);
  assert.ok(steps.some((s) => /^ {8}run: npm ci --prefix mcp-server --no-audit --no-fund$/m.test(s)), 'npm ci for mcp-server is missing');
  const uses = [...udenKommentarer(laes()).matchAll(/^ *(?:- )?uses: (\S+)/gm)].map((m) => m[1]);
  assert.ok(uses.length >= 4);
  for (const u of uses) assert.match(u, /^actions\/[a-z-]+@[0-9a-f]{40}$/, `${u} is not pinned to a commit`);
});

test('omrids-mac.yml: runs the placement probe through flow-isoleret, once per devicePixelRatio, never as node --test', () => {
  const steps = trin(laes());
  const probe = probeTrin(steps);
  assert.equal(probe.length, 2, 'one probe step per ratio');
  assert.deepEqual(probe.map(miljoeDsf), ['1', '2'], 'the probe is measured at ratio 1 (baseline) and 2 (a Retina Mac)');
  for (const s of probe) {
    assert.ok(runTekst(s).split('\n').some((l) => l.startsWith(`${KALD} 2>&1 | tee omrids-dsf`)), `the step does not run: ${KALD}`);
    assert.match(s, /^ {8}shell: bash$/m);
    assert.match(runTekst(s), /^\. scripts\/flow-daekning\.sh\nflow_nulstil_arv$/m, 'inherited BMCP_* switches must be reset first');
  }
  for (const fil of ['scripts/flow-isoleret.mjs', PROBE, 'scripts/flow-daekning.sh']) assert.ok(existsSync(join(rod, fil)), `${fil} does not exist`);
  const tekst = udenKommentarer(laes());
  assert.doesNotMatch(tekst, /node --test|npm (?:--prefix mcp-server )?test|test\/flow\/run\.mjs|--spaerre|--behold/);
});

test('omrids-mac.yml: the guard matches the verdict line the probe really prints', () => {
  const kilde = readFileSync(join(rod, PROBE), 'utf8');
  assert.ok(kilde.includes('OMRIDS-106-PLACERING: devicePixelRatio ${DSF} · ${resultater.length - rod_.length} af ${resultater.length} staar${rod_.length'),
    'the probe changed its verdict line: update the grep in omrids-mac.yml and the verdicts in this test');
  assert.ok(kilde.includes('if (rod_.length) kode = 1;'), 'the probe no longer exits 1 on a failed measurement');
  assert.ok(readFileSync(join(rod, 'scripts/flow-isoleret.mjs'), 'utf8').includes("console.log(`MAALT-UDVIDELSE: ${process.env.BMCP_UDVIDELSE_KILDE || 'repoets'}`)"),
    'flow-isoleret.mjs no longer says which extension it measured');
});

test('omrids-mac.yml: nothing can turn a red probe green', () => {
  const tekst = udenKommentarer(laes());
  assert.doesNotMatch(tekst, /\|\|\s*true\b|continue-on-error|set \+e|\bexit 0\b|\|\|\s*:\s*$/m);
  const steps = trin(laes());
  for (const s of steps.filter((t) => /\|\s*tee\b/.test(t))) {
    assert.match(s, /^ {8}shell: bash$/m, '`node | tee` needs pipefail, or tee\'s exit code becomes the step\'s');
  }
  const [etter, to] = probeTrin(steps);
  assert.doesNotMatch(etter, /^ {8}if:/m, 'the first probe always runs');
  assert.match(to, /^ {8}if: \$\{\{ !cancelled\(\) \}\}$/m, 'the second ratio must still run after a red first one, so one dispatch shows both');
});

test('omrids-mac.yml: the logs are uploaded as an artifact, also after a failure', () => {
  const steps = trin(laes());
  const upload = steps.find((s) => /uses: actions\/upload-artifact@/.test(s));
  assert.ok(upload, 'no artifact upload');
  assert.match(upload, /^ {8}if: always\(\)$/m);
  assert.match(upload, /^ {10}if-no-files-found: ignore$/m, 'a run that died before the first log must not fail on the upload');
  const sti = upload.match(/^ {10}path: (\S+)$/m);
  assert.ok(sti, 'one path glob expected');
  const glob = new RegExp(`^${sti[1].replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')}$`);
  for (const s of probeTrin(steps)) {
    const logfil = runTekst(s).match(/\| tee (\S+\.log)$/m)?.[1];
    assert.ok(logfil && glob.test(logfil), `the probe's log ${logfil} is not covered by the upload path ${sti[1]}`);
  }
});

test('omrids-mac.yml: Chrome for Testing is cached under the folder flow-isoleret downloads into, keyed by the stable version', () => {
  const iso = readFileSync(join(rod, 'scripts/flow-isoleret.mjs'), 'utf8');
  assert.ok(iso.includes("const rod = join(ROD, 'chrome');") && iso.includes("'@puppeteer/browsers', 'install', 'chrome@stable'"),
    'flow-isoleret.mjs no longer downloads Chrome for Testing into <repo>/chrome');
  const steps = trin(laes());
  const cft = medNavn(steps, 'current stable Chrome for Testing');
  const cache = medNavn(steps, 'cache Chrome for Testing');
  assert.match(cft, /^ {8}id: cft$/m);
  assert.match(cft, /https:\/\/googlechromelabs\.github\.io\/chrome-for-testing\/last-known-good-versions\.json/);
  assert.match(cft, /\.channels\.Stable\.version/);
  assert.match(cache, /^ {10}path: chrome$/m);
  const noegle = cache.match(/^ {10}key: (.*)$/m)?.[1] || '';
  assert.match(noegle, /\$\{\{ steps\.cft\.outputs\.version \}\}/, 'the key must carry the version');
  assert.doesNotMatch(noegle, /-stable\b/, 'a fixed key reuses one old Chrome for months');
  assert.match(cache, /^ {8}if: \$\{\{ steps\.cft\.outputs\.version != 'ukendt' \}\}$/m, 'with no version there must be no cache to go stale');
  const sted = (s) => steps.indexOf(s);
  assert.ok(sted(cft) < sted(cache) && sted(cache) < sted(probeTrin(steps)[0]), 'order: version, cache, probes');
});

// ── the probe steps' own shell, run for real with a fake node ─────────────────────────────────────────────────────────────────────────
function koerTrin(step, { exit = 0, maalt = 'repoets', verdict = null } = {}) {
  const dsf = miljoeDsf(step);
  const d = mkdtempSync(join(tmpdir(), 'omrids-mac-'));
  try {
    mkdirSync(join(d, 'scripts')); mkdirSync(join(d, 'shim'));
    writeFileSync(join(d, 'scripts/flow-daekning.sh'), readFileSync(join(rod, 'scripts/flow-daekning.sh'), 'utf8'));
    // A fake node: notes how it was called, then prints what flow-isoleret.mjs and the probe print, and exits with the chosen code.
    writeFileSync(join(d, 'shim/node'), `#!/bin/bash
echo "$BMCP_ISOLERET_DSF|$*" >> "${join(d, 'kald.txt')}"
echo "MAALT-UDVIDELSE: ${maalt}"
${verdict === null ? '' : `echo '${verdict.replace(/'/g, "'\\''")}'`}
exit ${exit}
`);
    chmodSync(join(d, 'shim/node'), 0o755);
    const r = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', runTekst(step)], {
      cwd: d, encoding: 'utf8', timeout: 20000,
      env: { PATH: `${join(d, 'shim')}:${process.env.PATH}`, BMCP_ISOLERET_DSF: dsf },
    });
    const kald = existsSync(join(d, 'kald.txt')) ? readFileSync(join(d, 'kald.txt'), 'utf8').trim().split('\n') : [];
    const log = existsSync(join(d, `omrids-dsf${dsf}.log`)) ? readFileSync(join(d, `omrids-dsf${dsf}.log`), 'utf8') : null;
    return { status: r.status, ud: r.stdout + r.stderr, kald, log, dsf };
  } finally { rmSync(d, { recursive: true, force: true }); }
}
const groen = (dsf) => `OMRIDS-106-PLACERING: devicePixelRatio ${dsf} · 14 af 14 staar`;

for (const nr of [0, 1]) {
  const ratio = ['1', '2'][nr];
  const probe = () => probeTrin(trin(laes()))[nr];

  test(`omrids-mac.yml: ratio ${ratio}, a green probe makes the step green and leaves its log`, { skip: POSIX }, () => {
    const s = probe();
    const r = koerTrin(s, { verdict: groen(ratio) });
    assert.equal(r.status, 0, r.ud);
    assert.deepEqual(r.kald, [`${ratio}|scripts/flow-isoleret.mjs --koer ${PROBE}`], 'the probe was not started as the plan says');
    assert.match(r.log, /^OMRIDS-106-PLACERING: devicePixelRatio \d · 14 af 14 staar$/m, 'the log file for the artifact is not written');
  });

  test(`omrids-mac.yml: ratio ${ratio}, a failing probe makes the step red, whatever its output looks like`, { skip: POSIX }, () => {
    const s = probe();
    const rod_ = koerTrin(s, { exit: 1, verdict: `${groen(ratio)} · FEJL: 1 placering` });
    assert.notEqual(rod_.status, 0, 'a probe with a failed measurement went green');
    // The pipe to tee must not hide the exit code: the verdict line looks green here, only the exit code is red.
    const pibe = koerTrin(s, { exit: 1, verdict: groen(ratio) });
    assert.notEqual(pibe.status, 0, 'a probe that exited 1 went green: tee swallowed the exit code');
    const kalib = koerTrin(s, { exit: 7, verdict: null });
    assert.notEqual(kalib.status, 0, 'a failed calibration (exit 7) went green');
  });

  test(`omrids-mac.yml: ratio ${ratio}, exit 0 is not enough: the log must carry the all-green verdict of the right ratio`, { skip: POSIX }, () => {
    const s = probe();
    assert.notEqual(koerTrin(s, { verdict: null }).status, 0, 'exit 0 without any verdict (the probe never ran) went green');
    assert.notEqual(koerTrin(s, { verdict: `${groen(ratio)} · FEJL: 2 rulning` }).status, 0, 'a verdict that names failures went green');
    assert.notEqual(koerTrin(s, { verdict: groen(ratio === '1' ? '2' : '1') }).status, 0, 'a verdict for the other ratio went green');
    assert.notEqual(koerTrin(s, { verdict: groen(ratio), maalt: '/et/andet/sted' }).status, 0, 'a measurement of another extension went green');
  });
}
