import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { bind, fileParity, orchestrate, parse, VERIFIER } from './koer.mjs';
import { browserDebugger, loadUnpacked, retained, sourceId } from './live.mjs';
import * as live from './live.mjs';
import { observeReason, reasonBreakpoint } from './reload-reason.mjs';

function scratch(t) {
  const root = mkdtempSync(join(tmpdir(), 'k52-fixture-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function syntheticCandidate(root) {
  const repo = join(root, 'repo');
  mkdirSync(join(repo, 'extension'), { recursive: true });
  const git = (...args) => execFileSync('/usr/bin/git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q', '--template=');
  mkdirSync(join(repo, 'mcp-server/bin'), { recursive: true });
  mkdirSync(join(repo, 'mcp-server/extension'));
  const modules = join(root, 'moduler');
  mkdirSync(modules);
  const commit = version => {
    const manifest = JSON.stringify({ version });
    for (const dir of ['extension', 'mcp-server/extension']) {
      writeFileSync(join(repo, dir, 'manifest.json'), manifest);
      writeFileSync(join(repo, dir, 'fixture.txt'), 'syntetisk prøve\n');
    }
    writeFileSync(join(repo, 'mcp-server/package.json'), manifest);
    writeFileSync(join(repo, 'mcp-server/package-lock.json'), '{"packages":{}}');
    writeFileSync(join(repo, 'mcp-server/bin/cli.js'), 'throw Error("Fixture CLI må ikke startes");');
    writeFileSync(join(repo, 'mcp-server/index.js'), 'throw Error("Fixture-server må ikke startes");');
    git('add', 'extension', 'mcp-server');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-qm', version);
    return git('rev-parse', 'HEAD');
  };
  const baseSha = commit('1.35.0');
  const sourceSha = commit('1.36.0');
  writeFileSync(join(repo, 'mcp-server/index.js'), 'WORKTREE-ÆNDRING');
  const zip = join(root, 'fixture.zip');
  execFileSync('python3', ['-IB', VERIFIER, 'build', '--repo', repo, '--source-sha', sourceSha,
    '--version', '1.36.0', '--zip', zip]);
  return {
    scenario: 'frisk', repo, zip, 'source-sha': sourceSha, version: '1.36.0',
    sha256: createHash('sha256').update(readFileSync(zip)).digest('hex'),
    artifact: 'fixture-52', 'live-vindue': 'syntetisk', 'base-sha': baseSha,
    'node-modules': modules, 'base-node-modules': modules,
  };
}

test('standardkommandoen er eksplicit plan eller afvisning før live', () => {
  for (const scenario of ['frisk', 'reload', 'cli']) {
    assert.deepEqual(parse([scenario, '--plan']), { scenario, plan: true });
    assert.throws(() => parse([scenario]), { status: 2 });
    assert.throws(() => parse([scenario, '--live-vindue', 'syntetisk']), { status: 2 });
  }
});

test('alle scenarier overdrager samme reelt verificerede zip til adapteren og rydder kun egen mappe', async t => {
  const root = scratch(t);
  const ctx = syntheticCandidate(root);
  for (const scenario of ['frisk', 'reload', 'cli']) {
    const seen = [];
    const log = line => seen.push(JSON.parse(line));
    const result = await orchestrate({ ...ctx, scenario }, {
      root, fixture: true, log,
      browser: async input => {
        assert.equal(input.ctx.scenario, scenario);
        assert.equal(input.env.HOME, join(input.dir, 'home'));
        assert.equal(input.proof.extract, join(input.dir, 'extension'));
        assert(fileParity(input.proof.extract, join(ctx.repo, 'extension')));
        assert.equal(input.proof.sha256, ctx.sha256);
        assert.equal(input.candidate.version, '1.36.0');
        assert.equal(readFileSync(join(input.candidate.server, 'index.js'), 'utf8'),
          'throw Error("Fixture-server må ikke startes");');
        assert.equal(input.base?.version, scenario === 'frisk' ? undefined : '1.35.0');
        return { complete: true, detail: 'egen attrap' };
      },
    });
    assert.equal(result, true);
    assert.deepEqual(seen.map(entry => entry.step), ['start', 'zipbinding', 'resultat']);
    assert.equal(seen.at(-1).status, 'UMÅLT');
    assert.deepEqual(readdirSync(root).sort(), ['fixture.zip', 'moduler', 'repo']);
  }
});

test('forkert digest stopper real verifier før klargøring og browser', async t => {
  const root = scratch(t);
  const ctx = syntheticCandidate(root);
  const never = () => assert.fail('skal stoppe før klargøring/browser');
  await assert.rejects(orchestrate({ ...ctx, sha256: '0'.repeat(64) }, {
    root, fixture: true, log: () => {}, stage: never, browser: never,
  }), /Zipverifier/);
  assert.deepEqual(readdirSync(root).sort(), ['fixture.zip', 'moduler', 'repo']);
});

test('verifierens exitkode, adapterfejl og umålt udfald propagere, med oprydning', async t => {
  const root = scratch(t);
  const never = () => assert.fail('skal stoppe før klargøring/browser');
  const opts = { root, fixture: true, log: () => {}, stage: () => ({}) };
  await assert.rejects(orchestrate({ scenario: 'frisk' }, {
    ...opts, bindZip: () => { throw Object.assign(new Error('zipverifier'), { status: 7 }); }, browser: never,
  }), { status: 7 });
  const ctx = syntheticCandidate(root);
  await assert.rejects(orchestrate(ctx, {
    ...opts, browser: async () => { throw new Error('simuleret CDP-fejl'); },
  }), /simuleret CDP-fejl/);
  assert.equal(await orchestrate(ctx, {
    ...opts, browser: async () => ({ complete: false, detail: 'UMÅLT' }),
  }), false);
  assert.deepEqual(readdirSync(root).sort(), ['fixture.zip', 'moduler', 'repo']);
});

test('Chrome CI indlæser med CDP på engangsprofilens loopback-adresse og lukker forbindelsen', async () => {
  const local = 'ws://127.0.0.1:33333/devtools/browser/e-kandidat';
  assert.equal(browserDebugger(local, 33333), local);
  assert.throws(() => browserDebugger(local, 44444), /debuggeradresse/);
  assert.throws(() => browserDebugger('ws://example.invalid:33333/devtools/browser/e-kandidat', 33333), /debuggeradresse/);
  let closed = 0;
  let observed;
  const id = 'a'.repeat(32);
  const open = response => async () => ({
    send(method, params) { observed = [method, params]; return Promise.resolve(response); },
    luk() { closed += 1; },
  });
  assert.equal(await loadUnpacked(open({ id }), '/syntetisk/zip'), id);
  assert.deepEqual(observed, ['Extensions.loadUnpacked', { path: '/syntetisk/zip' }]);
  await assert.rejects(loadUnpacked(open({}), '/syntetisk/zip'), /gyldigt id/);
  assert.equal(closed, 2);
});

// Attrap af Chrome med vindue: chrome://extensions/ findes først efter PUT /json/new, og udviklertilstand starter slukket.
function fakeChrome({ devmodeSticks = true, putStatus = 200 } = {}) {
  const chrome = { open: false, devmode: false, calls: [] };
  const page = { type: 'page', url: 'chrome://extensions/' };
  chrome.request = async (url, options = {}) => {
    chrome.calls.push(`${options.method ?? 'GET'} ${new URL(url).pathname}${new URL(url).search}`);
    if (url.includes('/json/new?')) {
      chrome.open ||= options.method === 'PUT' && putStatus === 200;
      return { ok: putStatus === 200, status: putStatus, json: async () => page };
    }
    return { ok: true, status: 200, json: async () => (chrome.open ? [page] : [{ type: 'page', url: 'chrome://newtab/' }]) };
  };
  chrome.evalAt = async (target, expr) => {
    assert.deepEqual(target, page);
    const developerPrivate = {
      updateProfileConfiguration: async value => { if (devmodeSticks) chrome.devmode = value.inDeveloperMode; },
      getProfileConfiguration: async () => ({ inDeveloperMode: chrome.devmode }),
    };
    return new Function('chrome', `return ${expr}`)({ developerPrivate });
  };
  return chrome;
}

test('udvidelsessiden åbnes over debuggingporten, og udviklertilstand læses tilbage før indlæsning', async t => {
  const prepare = (chrome, signal = new AbortController().signal) => live.prepareExtensionsPage({
    proc: { exitCode: null, signalCode: null }, endpoint: 'http://127.0.0.1:33333',
    evalAt: chrome.evalAt, request: chrome.request, signal,
  });
  const good = fakeChrome();
  await prepare(good, AbortSignal.timeout(5000));
  assert.equal(good.calls[0], 'PUT /json/new?chrome://extensions/');
  assert.equal(good.devmode, true);
  // Slår indstillingen ikke igennem, må prøven ikke gå videre.
  await assert.rejects(prepare(fakeChrome({ devmodeSticks: false }), AbortSignal.timeout(1000)), { name: /Abort|Timeout/ });
  await assert.rejects(prepare(fakeChrome({ putStatus: 405 }), AbortSignal.timeout(1000)), /HTTP 405/);

  // prove() kan ikke køres offline, så koblingen holdes fast i kilden.
  const source = readFileSync(new URL('./live.mjs', import.meta.url), 'utf8');
  const prove = source.slice(source.indexOf('export async function prove('));
  const args = prove.slice(prove.indexOf('start(Chrome, ['), prove.indexOf("], {}, 'ignore')"));
  assert.match(args, /--user-data-dir/);
  assert.doesNotMatch(args, /chrome:\/\/|EXTENSIONS/);
  const prepared = prove.indexOf('await prepareExtensionsPage(');
  assert(prepared > 0 && prepared < prove.indexOf('await loadUnpacked('));
});

test('Chrome-id følger præcis kildesti og session følger både fane-id og URL', () => {
  const id = 'a'.repeat(32);
  assert.equal(sourceId([{ id, path: '/fixture/anden' }], '/fixture/extension'), null);
  assert.equal(sourceId([{ id, path: '/fixture/extension' }], '/fixture/extension'), id);
  assert.throws(() => sourceId([{ id, path: '/fixture/extension' }, { id, path: '/fixture/extension' }], '/fixture/extension'));
  assert.throws(() => sourceId([{ id: 'x'.repeat(32), path: '/fixture/extension' }], '/fixture/extension'));
  const tab = { id: 20, url: 'http://127.0.0.1:1234/primaer' };
  assert(retained([tab], tab));
  assert(!retained([{ ...tab, id: 21 }], tab));
  assert(!retained([{ ...tab, url: 'http://127.0.0.1:1234/anden' }], tab));
});

test('kandidatfilparitet afviser ændrede, manglende og ekstra filer', t => {
  const root = scratch(t);
  const ctx = syntheticCandidate(root);
  const scratchDir = join(root, 'bind');
  mkdirSync(scratchDir);
  const { extract } = bind(ctx, scratchDir, { PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin' });
  assert(fileParity(extract, join(ctx.repo, 'extension')));
  writeFileSync(join(extract, 'fixture.txt'), 'ændret');
  assert(!fileParity(extract, join(ctx.repo, 'extension')));
  rmSync(join(extract, 'fixture.txt'));
  assert(!fileParity(extract, join(ctx.repo, 'extension')));
  writeFileSync(join(extract, 'fixture.txt'), 'syntetisk prøve\n');
  writeFileSync(join(extract, 'ekstra'), '');
  assert(!fileParity(extract, join(ctx.repo, 'extension')));
});

test('Reload læser den faktiske callbackværdi og fortsætter den pauserede worker', async t => {
  const root = scratch(t);
  const id = 'a'.repeat(32);
  writeFileSync(join(root, 'background.js'), [
    'chrome.runtime.onInstalled.addListener(async (detaljer) => {',
    '  await rensHandlingslog();',
    "  if (detaljer?.reason === 'install') {",
    '  }',
    '});',
  ].join('\n'));
  const manifest = { background: { service_worker: 'background.js' } };
  const source = readFileSync(join(root, 'background.js'), 'utf8');
  const point = reasonBreakpoint(root, manifest, id);
  assert.equal(point.lineNumber, 2);
  assert.equal(point.url, `chrome-extension://${id}/background.js`);
  for (const [reason, sourceMatches] of [['update', true], ['install', true], [null, true], ['update', false]]) {
    const socket = new EventEmitter();
    const commands = [];
    const publish = body => socket.emit('message', JSON.stringify(body));
    socket.close = () => socket.emit('close');
    socket.send = bytes => {
      const command = JSON.parse(bytes);
      commands.push(command);
      queueMicrotask(() => {
        let result = {};
        if (command.method === 'Debugger.setBreakpointByUrl') result = { breakpointId: 'reg' };
        if (command.method === 'Debugger.getScriptSource') result = { scriptSource: sourceMatches ? source : 'forkert kilde' };
        if (command.method === 'Debugger.evaluateOnCallFrame') result = { result: { value: reason } };
        publish({ id: command.id, result });
      });
    };
    const controller = new AbortController();
    const observer = await observeReason(socket, point, controller.signal);
    publish({ method: 'Target.attachedToTarget', params: {
      sessionId: 'anden', targetInfo: { url: 'chrome-extension://anden/background.js', type: 'service_worker' },
      waitingForDebugger: true,
    }});
    publish({ method: 'Target.attachedToTarget', params: {
      sessionId: 'kandidat', targetInfo: { url: point.url, type: 'service_worker' }, waitingForDebugger: true,
    }});
    await new Promise(resolve => setImmediate(resolve));
    publish({ method: 'Debugger.paused', sessionId: 'kandidat',
      params: { hitBreakpoints: ['reg'], callFrames: [{ callFrameId: 'kald', location: { scriptId: 'script' } }] },
    });
    await new Promise(resolve => setImmediate(resolve));
    assert(commands.some(c => c.method === 'Runtime.runIfWaitingForDebugger' && c.sessionId === 'kandidat'));
    assert(commands.some(c => c.method === 'Target.detachFromTarget' && c.params.sessionId === 'anden'));
    assert.equal(commands.some(c => c.method === 'Debugger.evaluateOnCallFrame' && c.params.expression === 'detaljer.reason'), sourceMatches);
    assert(commands.some(c => c.method === 'Debugger.resume' && c.sessionId === 'kandidat'));
    observer.close();
    assert.equal(await observer.result, sourceMatches ? reason : null);
  }
  writeFileSync(join(root, 'background.js'), 'syntetisk anden handler');
  assert.equal(reasonBreakpoint(root, manifest, id), null);
});

test('planprøven binder faktiske producentforsøg, trin og artefakter i en delvis genkørsel', t => {
  const root = scratch(t);
  const evidence = fileURLToPath(new URL('./evidence.rb', import.meta.url));
  const workflow = readFileSync(new URL('../../.github/workflows/udgivelse.yml', import.meta.url), 'utf8');
  const source = 'b'.repeat(40);
  const control = 'a'.repeat(40);
  const run = '2-3';
  const version = '1.36.0';
  const zip = 'syntetisk';
  const digest = createHash('sha256').update(zip).digest('hex');
  const zipName = `indsendelse-${source}-2`;
  const proof = { artifact: '10', source_sha: source, sha256: digest, version, file_parity: 'verified', bytes: zip.length };
  const write = (name, value) => writeFileSync(join(root, name), JSON.stringify(value));
  const steps = names => names.map((name, i) => ({
    name, number: i + 1, status: 'completed', conclusion: 'success',
    started_at: '2026-12-15T12:00:00Z', completed_at: '2026-12-15T12:01:00Z',
  }));
  const job = (name, run_attempt, names) => ({
    name, run_id: 2, run_attempt, head_sha: control, status: 'completed', conclusion: 'success', steps: steps(names),
  });
  const candidate = job('kandidat', 1, ['hele testsuiten (exitkoden er jobbets resultat)']);
  const pack = job('zip-kontrol', 2, ['Byg og verificer indsendelseszip (kun filparitet)', 'Gem den verificerede zip til kandidatprøven']);
  const live = job('kandidat-live', 3, ['Mål kandidatens velkomst, parring, Reload og CLI i installeret Chrome',
    'Gem kandidatens browserobservationer']);
  for (const producer of [candidate, pack, live]) write(`jobs-${producer.run_attempt}.json`, { jobs: [producer] });
  const metadata = (id, name) => ({
    id, name, expired: false, workflow_run: { id: 2, head_sha: control }, created_at: '2026-12-15T12:00:30Z',
  });
  write('indsendelse-artifact.json', metadata(10, zipName));
  const liveMetadata = metadata(11, `kandidat-live-${run}`);
  write('live-artifact.json', liveMetadata);
  write('zip-bevis.json', { ...proof, artifact: zipName });
  writeFileSync(join(root, 'submission.zip'), zip);
  writeFileSync(join(root, 'zip-producent.txt'), `2-2\n1\n${control}\n`);
  writeFileSync(join(root, 'live-producent.txt'), `${run}\n2\n10\n${control}\n`);
  writeFileSync(join(root, 'workflow.yml'), workflow);
  const port = 9877;
  const pid = 1234;
  const tab = { id: 47, url: 'http://127.0.0.1/anden' };
  const session = { pid, port, tab, stored: true, visible: true, callable: true };
  const lost = { ...session, processAlive: true, firstCallOk: true, firstCallOutcome: 'ok',
    callable: false, stored: false, preserved: false, outcome: 'TAB OBSERVERET' };
  const rows = {
    frisk: {
      velkomst: { url: 'https://browsermcp.dev/welcome/', visible: true, title: 'Velkommen' },
      indlæst: { version },
    },
    reload: { 'reload-onInstalled': { status: 'MÅLT', reason: 'update' } },
    cli: {
      'CLI-disk': { before: '1.35.0', after: version, fileParity: true },
      'CLI-indlaest-efter': { status: 'MÅLT', version },
      'CLI-anden-session-foer': session, 'CLI-anden-session': lost,
    },
  };
  const byCode = { before: 'pairing-needed', popup: 'Paired.' };
  const bySelf = { before: 'self-paired', popup: 'Connected' };
  function log(scenario, mode = 'live', after = lost, paired = scenario === 'frisk' ? bySelf : byCode) {
    const row = (step, value) => JSON.stringify({ step, scenario, mode, ciRun: run, candidateSha256: digest, ...value });
    const data = [
      row('start', { source }), row('zipbinding', { proof }),
      row('indlæs', { build: 'Chrome/134.0.0.1', method: 'Extensions.loadUnpacked' }),
      row('parring', paired),
      row('foerste-kald', { ok: true, fixtureDocument: true }),
      row('server', { entry: 'index.js', version: scenario === 'cli' ? '1.35.0' : version, port, pid }),
      ...Object.entries(rows[scenario]).map(([step, value]) => row(step, step === 'CLI-anden-session' ? after : value)),
    ];
    if (scenario !== 'frisk') data.push(
      row('foerste-kald-efter', { ok: true, sessionRestored: scenario === 'reload' }),
      row('opgradering-efter', { version, profilePreserved: true, welcomeTabs: 0, otherSessionAndTabPreserved: false }),
      row('opgradering-velkomst', { status: 'MÅLT', welcomeTabs: 0 }),
    );
    if (scenario === 'cli') data.push(row('server', { entry: 'bin/cli.js', version, port: 9878 }));
    data.push(row('resultat', { status: 'BESTÅET' }));
    writeFileSync(join(root, `${scenario}.ndjson`), data.join('\n') + '\n');
  }
  for (const scenario of Object.keys(rows)) log(scenario);
  const verify = () => spawnSync('ruby', [evidence, root, source, digest, '10', run, version, control, '1', '2', '11'],
    { encoding: 'utf8' });
  const positive = verify();
  assert.equal(positive.status, 0, positive.stderr);
  function denied(message) {
    const result = verify();
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, message);
  }
  log('frisk', 'fixture');
  denied(/syntetiske data/);
  log('frisk', 'live', lost, byCode);   // a candidate that still asks for a code is not the release
  denied(/frisk: parring eller første kald er umålt/);
  log('frisk');
  log('reload', 'live', lost, bySelf);   // the 1.35.0 base cannot pair by itself: then something else was measured
  denied(/reload: parring eller første kald er umålt/);
  log('reload');
  writeFileSync(join(root, 'workflow.yml'), workflow.replace('run: bash kontrol/scripts/kandidat-live/ci.sh', 'run: echo notice'));
  denied(/obligatoriske browserdrivertrin/);
  writeFileSync(join(root, 'workflow.yml'), workflow.replace(
    'zip-kontrol, kandidat-live, livebevis-kontrol]', 'zip-kontrol, livebevis-kontrol]')
    .replace('needs: [kandidat, zip-kontrol, kandidat-live]', 'needs: [kandidat, zip-kontrol]'));
  denied(/mangler kandidat-live/);
  writeFileSync(join(root, 'workflow.yml'), workflow.replace("needs.kandidat-live.result == 'success' && ", ''));
  denied(/kræver ikke samme beståede livejob/);
  writeFileSync(join(root, 'workflow.yml'), workflow);
  write('jobs-3.json', { jobs: [{ ...live, run_attempt: 2 }] });
  denied(/bestået kandidat-live fra forsøg 3/);
  write('jobs-3.json', { jobs: [{ ...live, steps: live.steps.slice(1) }] });
  denied(/bestået trin Mål kandidatens/);
  write('jobs-3.json', { jobs: [live] });
  write('live-artifact.json', { ...liveMetadata, id: 12 });
  denied(/artefaktets id/);
  write('live-artifact.json', { ...liveMetadata, expired: true });
  denied(/artefaktets id/);
  write('live-artifact.json', { ...liveMetadata, created_at: '2026-12-15T11:59:59Z' });
  denied(/officielle uploadtrin/);
  write('live-artifact.json', liveMetadata);
  writeFileSync(join(root, 'live-producent.txt'), `${run}\n2\n99\n${control}\n`);
  denied(/producentmetadata/);
  writeFileSync(join(root, 'live-producent.txt'), `${run}\n2\n10\n${control}\n`);
  log('cli', 'live', { ...lost, callable: true });
  denied(/sessions udfald er umålt/);
  log('cli', 'live', { ...lost, firstCallOk: false, firstCallOutcome: 'timeout', callable: null });
  denied(/sessions udfald er umålt/);
});

test('CI runner forsøger alle scenarier og giver ingen releaseoutput når driveren stopper', t => {
  const root = scratch(t);
  const control = join(root, 'kontrol/scripts/kandidat-live');
  const bin = join(root, 'bin');
  mkdirSync(control, { recursive: true });
  mkdirSync(bin);
  for (const file of ['base-sha', 'ci.sh', 'evidence.rb']) {
    cpSync(new URL(file, import.meta.url), join(control, file));
  }
  writeFileSync(join(bin, 'node'), `#!/bin/bash
if [[ -n "\${GITHUB_TOKEN:-}" || -n "\${GITHUB_OUTPUT:-}" || "$HOME" != */kandidat-live-driver-home ]]; then exit 6; fi
printf '%s\n' "$2"
[[ "$2" != "reload" ]]
`, { mode: 0o700 });
  mkdirSync(join(root, 'indsendelse'));
  writeFileSync(join(root, 'indsendelse/producent.txt'), `2-1\n1\n${'a'.repeat(40)}\n`);
  const output = join(root, 'output');
  const result = spawnSync('/bin/bash', [join(control, 'ci.sh')], {
    cwd: root, encoding: 'utf8',
    env: { PATH: `${bin}:/usr/bin:/bin`, RUNNER_TEMP: root, GITHUB_RUN_ID: '2', GITHUB_RUN_ATTEMPT: '1',
      GITHUB_TOKEN: 'syntetisk-felt', ZIP_ARTIFACT_ID: '1', ZIP_ATTEMPT: '1', CONTROL_SHA: 'a'.repeat(40), VERSION: '1.36.0', GITHUB_OUTPUT: output,
      SOURCE_SHA: 'b'.repeat(40), ZIP_SHA256: 'c'.repeat(64) },
  });
  assert.equal(result.status, 1);
  assert.throws(() => readFileSync(output), { code: 'ENOENT' });
  assert.deepEqual(result.stdout.trim().split('\n'), ['frisk', 'reload', 'cli']);
});
