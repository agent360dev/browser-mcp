// The clean-installation job (.github/workflows/ren-installation.yml, scripts/ren-installation.mjs) can only run on GitHub's three
// machines. What can be proven here, without a browser, a program or the net, is that the job is built the way it must be:
// three systems, no secrets, no downloaded browser, the server started from the `npm pack` tarball of this commit, and a driver
// that insists on a first `browser_list_tabs` answer without a code (from 1.37 the two pair by themselves), on the pairing in the
// extension's popup and on a clean answer after it.
//
// Set REN_INSTALLATION_ROOT to a saved source tree (same layout) to show the tests red against the files as they were before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { PassThrough } from 'node:stream';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(process.env.REN_INSTALLATION_ROOT || dirname(dirname(fileURLToPath(import.meta.url))));
const read = (file) => readFileSync(join(root, file), 'utf8');
const WORKFLOW = '.github/workflows/ren-installation.yml';
const DRIVER = 'scripts/ren-installation.mjs';
const LIB = 'scripts/ren-installation-lib.mjs';

// Ruby's standard YAML parser avoids adding a test dependency to the repository (test/cws-laesetest.test.mjs does the same).
function parseWorkflow() {
  const parsed = spawnSync('ruby', ['-rjson', '-ryaml', '-e', 'puts JSON.generate(YAML.safe_load(STDIN.read))'],
    { input: read(WORKFLOW), encoding: 'utf8' });
  if (parsed.error) return null;   // no ruby on this machine: the text checks below still run
  assert.equal(parsed.status, 0, parsed.stderr);
  return JSON.parse(parsed.stdout);
}
const needsRuby = { skip: spawnSync('ruby', ['-e', '1']).error ? 'ruby is not installed' : false };

const importFromRoot = (file) => import(pathToFileURL(join(root, file)).href);

/** Everything the job can run, as one text: workflow, driver and lookup. */
const jobText = () => [WORKFLOW, DRIVER, LIB].map(read).join('\n');

// ── the workflow ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('runs on the three systems, each as its own job, and one failing system does not cancel the others', needsRuby, () => {
  const wf = parseWorkflow();
  const jobs = Object.values(wf.jobs);
  assert.equal(jobs.length, 1);
  const job = jobs[0];
  assert.deepEqual(job.strategy.matrix.os, ['macos-latest', 'ubuntu-latest', 'windows-latest']);
  assert.equal(job.strategy['fail-fast'], false);
  assert.equal(job['runs-on'], '${{ matrix.os }}');
  // The proof of the plan reads the job names for "mac", "ubuntu" and "windows": the name has to carry the system.
  assert.match(job.name, /\$\{\{ matrix\.os \}\}/);
  assert.equal(typeof job['timeout-minutes'], 'number');
  assert.ok(job['timeout-minutes'] > 0 && job['timeout-minutes'] <= 30, 'a hanging job must not keep a runner for the default six hours');
});

test('runs by hand, on a pull request and on a push to main that touches what it tests, and once a week', needsRuby, () => {
  const wf = parseWorkflow();
  const on = wf.on || wf.true;   // YAML 1.1 parsers read the unquoted GitHub key "on" as true
  assert.ok('workflow_dispatch' in on);
  assert.deepEqual(on.push.branches, ['main']);
  for (const path of ['mcp-server/**', 'extension/**', DRIVER, LIB, WORKFLOW]) {
    assert.ok(on.push.paths.includes(path), `${path} must start the job when it changes`);
  }
  assert.equal(on.schedule.length, 1);
  assert.match(on.schedule[0].cron, /^\d{1,2} \d{1,2} \* \* [0-6]$/, 'the schedule must be weekly: one fixed weekday');
  assert.deepEqual(on.pull_request, { paths: on.push.paths }, 'a pull request that touches what it tests starts the job too');
  assert.equal(on.pull_request_target, undefined);
});

test('reads the repository and nothing else: contents: read, no secrets, no environment, actions pinned to a commit', needsRuby, () => {
  const wf = parseWorkflow();
  assert.deepEqual(wf.permissions, { contents: 'read' });
  const text = read(WORKFLOW);
  assert.doesNotMatch(text, /secrets\./);
  assert.doesNotMatch(text, /^\s*environment:/m);
  const uses = [...text.matchAll(/^\s*-?\s*uses:\s*(\S+)/gm)].map((m) => m[1]);
  assert.ok(uses.length >= 2, 'checkout and setup-node');
  for (const u of uses) assert.match(u, /@[0-9a-f]{40}$/, `${u} is a movable tag, not a commit`);
});

test('the job downloads no browser and installs no program', () => {
  const text = jobText();
  const forbidden = [
    /setup-chrome/i, /chrome-for-testing/i, /googlechromelabs/i, /@puppeteer\/browsers/i, /puppeteer\s+browsers\s+install/i,
    /playwright\s+install/i, /browser-actions\//i, /\bapt(-get)?\s+install\b/i, /\bbrew\s+install\b/i, /\bchoco(latey)?\s+install\b/i, /\bwinget\b/i,
    /\bwget\b/, /\bcurl\b/,
  ];
  for (const pattern of forbidden) assert.doesNotMatch(text, pattern, `${pattern} is a download or an installation`);
});

test('packs this commit with npm pack and hands the tarball to the driver', () => {
  const text = read(WORKFLOW);
  const pack = text.match(/- name: pack[^\n]*\n(?:(?!      - ).*\n)+/);
  assert.ok(pack, 'a pack step is required');
  assert.match(pack[0], /working-directory: mcp-server/);
  assert.match(pack[0], /npm pack --pack-destination/);
  assert.match(pack[0], /tarball=.* >> "\$GITHUB_OUTPUT"/);
  assert.match(text, /node scripts\/ren-installation\.mjs --tarball "\$TARBALL"/);
  assert.match(text, /TARBALL: \$\{\{ steps\.pack\.outputs\.tarball \}\}/);
  // The driver may not be handed npm's latest: no `npm install @agent360/browser-mcp`, no `@latest`.
  assert.doesNotMatch(text, /@agent360\/browser-mcp(@|\s)/);
  assert.doesNotMatch(text, /@latest/);
});

// ── the driver ────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('the driver is valid JavaScript, and its imports exist in the files it takes them from', async () => {
  const check = spawnSync(process.execPath, ['--check', join(root, DRIVER)], { encoding: 'utf8' });   // parses, never runs
  assert.equal(check.status, 0, check.stderr);
  const source = read(DRIVER);
  for (const [, names, from] of source.matchAll(/import \{([^}]+)\} from '(\.[^']+)'/g)) {
    const mod = await importFromRoot(join('scripts', from));   // './x' and '../x' both resolve from scripts/
    for (const name of names.split(',').map((n) => n.trim()).filter(Boolean)) {
      assert.ok(name in mod, `${from} does not export ${name}`);
    }
  }
});

test('the driver starts the server only from the tarball, with npx, and Chrome only from the installed path', () => {
  const source = read(DRIVER);
  const started = [...source.matchAll(/\bspawn\(\s*([^,]+),/g)].map((m) => m[1].trim());
  assert.deepEqual(started.sort(), ["'npx'", 'ctx.chromePath'].sort(), 'the only programs the driver starts are npx and the installed Chrome');
  assert.match(source, /spawn\('npx', npxArgs\(ctx\.tarball, WIN\),/);
  // The server it talks to must be the one of this commit: initialize has to answer the version in mcp-server/package.json.
  assert.match(source, /readFileSync\(join\(ROOT, 'mcp-server', 'package\.json'\)/);
  assert.match(source, /info\?\.version !== ctx\.version/);
  assert.match(source, /agent360-browser-mcp-\$\{version\}\.tgz/);
  // The extension is the checkout's own, loaded over the debugging pipe: the installed Chrome ignores --load-extension.
  assert.match(source, /cpSync\(join\(ROOT, 'extension'\), extensionDir, /);
  assert.match(source, /spawn\(ctx\.chromePath, chromeArgs\(profileDir, cdpPort\),\s*\{ stdio: \['ignore', 'ignore', 'pipe', 'pipe', 'pipe'\]/);
  assert.match(source, /loadUnpacked\(chrome\.proc\.stdio\[3\], chrome\.proc\.stdio\[4\], chrome\.extensionDir\)/);
  assert.match(source, /const \{ extensionDir, profileDir \} = installPaths\(process\.platform, join\(dir, 'hjem'\)\);/);
  assert.match(source, /const home = join\(session\.dir, 'hjem'\);/, 'the server has the same home');
  assert.match(source, /findChrome\(process\.platform\)/);
});

test('the driver insists on a first call that works without a code, on a real pairing in the popup, and on a clean second call', () => {
  const source = read(DRIVER);
  const first = source.slice(source.indexOf('async function firstCall'), source.indexOf('async function pairedByItself'));
  assert.match(first, /await firstAnswer\(call, ikkeParret\)/, 'the deadline is the default one: 120 s');
  assert.match(first, /if \(ikkeParret\(answer\)\) \{\s*throw new StepFailure\(6,/);
  assert.match(first, /if \(!answerOk\(answer\)\) \{\s*throw new StepFailure\(6,/);
  assert.ok(first.lastIndexOf('throw new StepFailure(6,') < first.indexOf('ok(6,'));
  assert.doesNotMatch(source, /succeeded without pairing/, 'a first call that works is what the job asks for');
  // Nothing in the driver can paste a code: a pairing that needs one can never turn green here.
  assert.doesNotMatch(source, /parViaPopup|parSomBruger|insertText|indsaetKode/);
  const paired = source.slice(source.indexOf('async function pairedByItself'), source.indexOf('async function secondCall'));
  assert.match(paired, /await parrerSelv\(\{ raaKald: call, sele \}\)/);
  assert.match(paired, /own\?\.syn\.antalFjern !== 1 \|\| !\/\^Connected\/\.test\(own\.syn\.label\)/);
  const second = source.slice(source.indexOf('async function secondCall'), source.indexOf('// ── the run'));
  assert.match(second, /'browser_list_tabs'/);
  assert.match(second, /answerOk\(last\)/);
  assert.match(second, /ikkeParret\(last\)/);
  // The order of the steps: the first call, then the look in the popup, then the second call.
  const run = source.slice(source.indexOf('async function main'));
  const order = ['up = await bringUp', 'await pairedByItself(', 'await secondCall('].map((text) => run.indexOf(text));
  assert.ok(order[0] > 0 && order[0] < order[1] && order[1] < order[2]);
});

test('the driver fills a field in a background tab once, and reads both fields itself', () => {
  const source = read(DRIVER);
  const start = source.indexOf('async function readPage');
  assert.ok(start > 0, 'the step is missing');
  const step = source.slice(start, source.indexOf('// ── the run'));
  assert.match(step, /listen\(0, '127\.0\.0\.1'/);
  assert.match(step, /visibility: document\.visibilityState/);
  assert.match(step, /p\.front\.visibility === 'visible' && p\.back\.visibility === 'hidden'/);
  assert.match(step, /call\('browser_navigate', \{ url: back, new_tab: true \}\)/);
  // One call, outside any loop: a refusal can not be tried away. The state is read right before it and right after it.
  assert.equal(source.split("'browser_fill'").length, 2, 'browser_fill is called in one place');
  assert.match(step, /\n  const answer = await call\('browser_fill', [^\n]+\n  const after = await read\(\);\n/);
  assert.match(step, /if \(!apart\(before\) \|\| !before\.front\.inField \|\| before\.front\.value !== '' \|\| before\.back\.value !== ''\) \{\s*throw fail\(/);
  assert.match(step, /if \(answer\.isError \|\| !d \|\| d\.ok === false \|\| d\.error \|\| after\.back\.value !== TEXT \|\| after\.front\.value !== '' \|\| !apart\(after\)\) \{\s*throw fail\(/);
  assert.doesNotMatch(source, /browser_press_key|browser_switch_tab|bring_to_front/);
  const run = source.slice(source.indexOf('async function main'));
  assert.ok(run.indexOf('await secondCall(') < run.indexOf('await fillInBackground('));
  assert.ok(run.indexOf('await fillInBackground(') < run.indexOf('OK clean installation'), 'the last line comes after the step');
  assert.match(read(WORKFLOW), /browser_fill/);
  assert.match(read('CONTRIBUTING.md'), /browser_fill/);
});

test('the extension lies where the server pairs by itself, and the profile where Chrome has it', async () => {
  const { installPaths } = await importFromRoot(LIB);
  const { erTilladtUdvidelse, idForMappe } = await importFromRoot('mcp-server/lokal-hemmelighed.js');
  // The server joins paths the way its own machine does, so Windows' folder is held up against it on Windows, the others elsewhere.
  const machines = process.platform === 'win32' ? [['win32', 'C:\\h\\hjem', 'C:\\h\\ext']] : [['linux', '/h/hjem', '/h/ext'], ['darwin', '/h/hjem', '/h/ext']];
  for (const [platform, hjem, other] of machines) {
    const { extensionDir } = installPaths(platform, hjem);
    assert.equal(await erTilladtUdvidelse(idForMappe(extensionDir, platform), { hjem, platform }), true);
    assert.equal(await erTilladtUdvidelse(idForMappe(other, platform), { hjem, platform }), false, 'another folder needs a code');
  }
  assert.equal(installPaths('linux', '/h').profileDir, '/h/.config/google-chrome');
  assert.equal(installPaths('darwin', '/h').profileDir, '/h/Library/Application Support/Google/Chrome');
  assert.equal(installPaths('win32', 'C:\\h').profileDir, 'C:\\h\\AppData\\Local\\Google\\Chrome\\User Data');
  assert.equal(installPaths('win32', 'C:\\h').extensionDir, 'C:\\h\\.browser-mcp\\extension');
});

test('the first answer: works at once, works after a request for a code, and a call that keeps asking still asks when the time is up', async () => {
  const { firstAnswer, answerOk } = await importFromRoot(LIB);
  const { ikkeParret } = await importFromRoot('test/flow/parring-chrome.mjs');
  const good = { data: { tabs: [], session: 'Claude 1' }, tekst: '', isError: false };
  const code = { data: { ok: false, error: 'pairing-needed', code: 'ABCD-EFGH-JKMN' }, tekst: '', isError: true };
  const answers = (...list) => {
    const asked = [];
    const call = async (name) => {
      asked.push(name);
      const next = list.length > 1 ? list.shift() : list[0];
      if (next instanceof Error) throw next;
      return next;
    };
    return { call, asked };
  };
  const quick = { ms: 5000, pause: 1 };

  const atOnce = answers(good);
  assert.deepEqual(await firstAnswer(atOnce.call, ikkeParret, quick), { answer: good, codes: 0 });
  assert.deepEqual(atOnce.asked, ['browser_list_tabs'], 'one call is enough');

  const later = answers(new Error('timeout'), code, good);
  assert.deepEqual(await firstAnswer(later.call, ikkeParret, quick), { answer: good, codes: 1 });

  const never = await firstAnswer(answers(code).call, ikkeParret, { ms: 60, pause: 5 });
  assert.equal(ikkeParret(never.answer), true, 'the driver turns this red');
  assert.equal(answerOk(never.answer), false);
  assert.ok(never.codes > 0);

  const silent = await firstAnswer(answers(new Error('timeout')).call, ikkeParret, { ms: 60, pause: 5 });
  assert.equal(answerOk(silent.answer), false);
  assert.equal(ikkeParret(silent.answer), false);
  assert.match(read(LIB), /firstAnswer\(call, asksForCode, \{ ms = 120000, pause = 1500 \} = \{\}\)/, 'the deadline is 120 s');
});

test('the driver prints one line per step and exits non-zero at the first failure', () => {
  const source = read(DRIVER);
  for (let step = 1; step <= 9; step++) assert.match(source, new RegExp(`\\bok\\(${step}, '`), `step ${step} has no log line`);
  assert.match(source, /const TOTAL = 9;/);
  assert.match(source, /main\(\)\.catch\(\(e\) => \{[\s\S]*process\.exit\(1\);\s*\}\);/);
  assert.match(source, /FAILED - /);
});

test('Chrome is started with what Extensions.loadUnpacked needs, and without the flag it ignores', async () => {
  const { chromeArgs } = await importFromRoot(LIB);
  const args = chromeArgs('/p/profil', 19345);
  for (const flag of ['--headless=new', '--remote-debugging-pipe', '--enable-unsafe-extension-debugging',
    '--remote-debugging-port=19345', '--user-data-dir=/p/profil', '--use-mock-keychain']) assert.ok(args.includes(flag), `${flag} is missing`);
  assert.ok(!args.some((a) => a.startsWith('--load-extension')), 'Google-branded Chrome ignores --load-extension');
});

test('loadUnpacked speaks the pipe protocol: one zero-terminated command, and the id from the answer with the same number', async () => {
  const { loadUnpacked } = await importFromRoot(LIB);
  const pipes = () => {
    const toChrome = new PassThrough();
    const fromChrome = new PassThrough();
    return { toChrome, fromChrome, answer: (m) => fromChrome.write(`${JSON.stringify(m)}\0`) };
  };
  const p = pipes();
  const loading = loadUnpacked(p.toChrome, p.fromChrome, '/p/ext', 2000);
  const sent = p.toChrome.read().toString('utf8');
  assert.ok(sent.endsWith('\0'));
  assert.deepEqual(JSON.parse(sent.slice(0, -1)), { id: 1, method: 'Extensions.loadUnpacked', params: { path: '/p/ext' } });
  p.answer({ method: 'Target.targetCreated', params: { note: 'an event is not the answer' } });
  const answer = `${JSON.stringify({ id: 1, result: { id: 'abcd' } })}\0`;   // comes in two pieces
  p.fromChrome.write(answer.slice(0, 12));
  setImmediate(() => p.fromChrome.write(answer.slice(12)));
  assert.equal(await loading, 'abcd');
  assert.equal(p.toChrome.writableEnded, false, 'Chrome quits when the pipe closes');

  const refused = pipes();
  const r = loadUnpacked(refused.toChrome, refused.fromChrome, '/p/ext', 2000);
  refused.answer({ id: 1, error: { message: 'Method not available.' } });
  await assert.rejects(r, /refused Extensions\.loadUnpacked: Method not available\./);

  const closed = pipes();
  const c = loadUnpacked(closed.toChrome, closed.fromChrome, '/p/ext', 2000);
  closed.fromChrome.end();
  await assert.rejects(c, /closed the debugging pipe/);

  const silent = pipes();
  await assert.rejects(loadUnpacked(silent.toChrome, silent.fromChrome, '/p/ext', 50), /did not answer Extensions\.loadUnpacked within 0\.05 s/);
});

test('those npx arguments really start the bin of a packed tarball (a bare tarball path exits 126 on npm 10)', async () => {
  const { npxArgs } = await importFromRoot(LIB);
  const win = process.platform === 'win32';
  const dir = mkdtempSync(join(tmpdir(), 'bmcp-npx-'));
  try {
    mkdirSync(join(dir, 'pkg'));
    mkdirSync(join(dir, 'home'));
    writeFileSync(join(dir, 'pkg', 'package.json'), JSON.stringify({ name: 'bmcp-npx-fixture', version: '1.0.0', bin: { 'browser-mcp': './cli.js' } }));
    writeFileSync(join(dir, 'pkg', 'cli.js'), "#!/usr/bin/env node\nconsole.log('fixture-bin-ran');\n", { mode: 0o755 });
    // No dependencies, so nothing is fetched: --offline and an empty cache of its own.
    const env = { ...process.env, HOME: join(dir, 'home'), USERPROFILE: join(dir, 'home'),
      npm_config_cache: join(dir, 'cache'), npm_config_offline: 'true' };
    const run = (cmd, args) => spawnSync(cmd, args, { cwd: dir, env, encoding: 'utf8', shell: win, timeout: 90000 });
    const pack = run('npm', ['pack', './pkg']);
    assert.equal(pack.status, 0, pack.stderr);
    const started = run('npx', npxArgs(join(dir, 'bmcp-npx-fixture-1.0.0.tgz'), win));
    assert.equal(started.status, 0, `exit ${started.status}: ${started.stderr}`);
    assert.match(started.stdout, /fixture-bin-ran/);
    assert.equal(JSON.parse(read('mcp-server/package.json')).bin['browser-mcp'], './bin/cli.js', 'the real package has that bin name');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the driver refuses to run anywhere but on a GitHub runner, before it starts anything', () => {
  const source = read(DRIVER);
  const guard = source.indexOf("process.env.GITHUB_ACTIONS !== 'true'");
  assert.ok(guard > 0, 'the guard is missing');
  assert.match(source.slice(guard, guard + 400), /process\.exit\(2\)/);
  assert.ok(guard < source.indexOf('findChrome(process.platform)'));
  assert.ok(guard < source.indexOf('let session = null;'));
});

// ── the lookup and the answers ────────────────────────────────────────────────────────────────────────────────────────────────

test('finds Google Chrome where each system has it, and says where it looked when it is not there', async () => {
  const { findChrome, chromeCandidates } = await importFromRoot(LIB);
  const has = (...paths) => (p) => paths.includes(p);
  assert.equal(findChrome('darwin', {}, has('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  assert.equal(findChrome('linux', {}, has('/usr/bin/google-chrome')), '/usr/bin/google-chrome');
  assert.equal(findChrome('linux', {}, has('/opt/google/chrome/chrome')), '/opt/google/chrome/chrome');
  const win = { PROGRAMFILES: 'C:\\Program Files', 'PROGRAMFILES(X86)': 'C:\\Program Files (x86)', LOCALAPPDATA: 'C:\\Users\\runneradmin\\AppData\\Local' };
  assert.equal(findChrome('win32', win, has('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe')),
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe');
  assert.equal(findChrome('win32', win, has('C:\\Users\\runneradmin\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe')),
    'C:\\Users\\runneradmin\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe');
  for (const platform of ['darwin', 'linux', 'win32']) {
    assert.throws(() => findChrome(platform, win, () => false), (e) => {
      for (const candidate of chromeCandidates(platform, win)) assert.ok(e.message.includes(candidate), `the error must name ${candidate}`);
      assert.match(e.message, /downloads no browser/);
      return true;
    });
  }
  assert.throws(() => findChrome('freebsd', {}, () => true), /no known location/);
});

test('the lookup never offers Chrome for Testing, Chromium or a browser inside the repository', async () => {
  const { chromeCandidates } = await importFromRoot(LIB);
  const env = { PROGRAMFILES: 'C:\\Program Files', 'PROGRAMFILES(X86)': 'C:\\Program Files (x86)', LOCALAPPDATA: 'C:\\Users\\x\\AppData\\Local' };
  for (const platform of ['darwin', 'linux', 'win32']) {
    const all = chromeCandidates(platform, env);
    assert.ok(all.length > 0);
    for (const candidate of all) {
      assert.match(candidate, /Google/i, `${candidate} is not the Google-branded Chrome`);
      assert.doesNotMatch(candidate, /testing|chromium|[\\/]chrome[\\/]chrome-/i);
    }
  }
});

test('an answer counts only when the extension answered with its tab list and no error', async () => {
  const { answerOk, dataOf, redact, CODE_FORM } = await importFromRoot(LIB);
  const tabs = JSON.stringify({ tabs: [], session: 'Claude 1', color: 'blue' });
  assert.equal(answerOk({ data: { tabs: [], session: 'Claude 1' }, tekst: tabs, isError: false }), true);
  assert.equal(answerOk({ data: null, tekst: tabs, isError: false }), true, 'the JSON in the text is read when no parsed data came with it');
  // A warning block after the JSON must not hide the answer (test/flow/svar.mjs, measured 3/12).
  assert.equal(answerOk({ data: null, tekst: `${tabs}\n\u26A0\uFE0F A note about the connection`, isError: false }), true);
  assert.equal(answerOk({ data: { ok: false, error: 'pairing-needed', code: 'ABCD-EFGH-JKMN' }, tekst: '', isError: true }), false);
  assert.equal(answerOk({ data: { ok: false, error: 'no-extension' }, tekst: '', isError: false }), false);
  assert.equal(answerOk({ data: { tabs: [] }, tekst: '', isError: true }), false, 'an error flag is an error even with a tab list');
  assert.equal(answerOk({ data: { ok: true }, tekst: '', isError: false }), false, 'no tab list is no answer');
  assert.equal(answerOk({ data: null, tekst: 'Error: timeout', isError: false }), false);
  assert.equal(dataOf({ data: null, tekst: 'not json' }), null);
  assert.equal(redact('the code is ABCD-EFGH-JKMN, ok'), 'the code is XXXX-XXXX-XXXX, ok');
  assert.ok(CODE_FORM.test('ABCD-EFGH-JKMN'));
  assert.ok(!CODE_FORM.test('ABCD-EFGH-JKMI'), 'I is not in the code alphabet');
  assert.ok(!CODE_FORM.test('abcd-efgh-jkmn'));
});

// ── the documentation ─────────────────────────────────────────────────────────────────────────────────────────────────────────

test('CONTRIBUTING.md says in one line that CI runs the clean installation on the three systems', () => {
  const text = read('CONTRIBUTING.md');
  const line = text.split('\n').find((l) => l.includes('ren-installation.yml'));
  assert.ok(line, 'CONTRIBUTING.md has to name the job');
  assert.match(line, /macOS, Ubuntu and Windows/);
  assert.match(line, /npm pack/);
  assert.ok(existsSync(join(root, WORKFLOW)));
});
