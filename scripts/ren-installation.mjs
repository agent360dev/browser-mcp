#!/usr/bin/env node
/**
 * Clean installation, the way a new user goes: the package -> the extension -> they pair by themselves -> the first call.
 *
 * Runs on GitHub's three machines from .github/workflows/ren-installation.yml (macos-latest, ubuntu-latest, windows-latest).
 * One line per step; the exit code is non-zero at the first step that fails.
 *
 *   1  the tarball from `npm pack` of THIS commit exists and carries the version in mcp-server/package.json
 *   2  the Google Chrome the runner already has installed is found (scripts/ren-installation-lib.mjs)
 *   3  that Chrome starts with a fresh profile, in the folder Chrome has under a fresh home
 *   4  the checkout's extension/ is loaded (Extensions.loadUnpacked) from ~/.browser-mcp/extension in that home, and is among the browser's service workers (asked by name, never by URL)
 *   5  the server starts from the tarball with `npx --yes --package <tarball> browser-mcp` and answers initialize with that same version
 *   6  the first browser call answers with the tab list, and nobody pastes a code: from 1.37 the extension and the server pair by
 *      themselves. A call that still answers `pairing-needed` when the deadline (120 s) is up is a failure
 *   7  the extension's own popup says "Connected" and lists exactly one paired server (it is a pairing, not an open door)
 *   8  `browser_list_tabs` answers again, without an error and without a code
 *   9  `browser_fill` in a tab in the background: the text is in that tab's field, and the field in the visible tab is still empty. An
 *      extension that finds that the tab gets no keys refuses with `tab-gets-no-keys` (from 1.38), and that is a failure here
 *
 * What is reused instead of rebuilt:
 *   - test/flow/parring-chrome.mjs: the CDP session, parrerSelv (opens the real popup with chrome.action.openPopup and reads what it
 *     shows; scripts/kandidat-live/live.mjs asks the same) and the JSON-RPC skeleton over the server's stdio.
 *   - scripts/flow-isoleret.mjs: the way Chrome is started (flags, own profile directory, finding the extension's service worker
 *     by asking it for its name), and its answer to a flaky first connection: start over with a fresh browser, at most three times.
 *
 * What is deliberately different from flow-isoleret.mjs:
 *   - It tests the server a user gets: `npm pack` of this commit, started with npx from the tarball. Not npm's latest, not
 *     mcp-server/index.js from the checkout.
 *   - It uses the Google Chrome that is installed. It downloads no browser. The header of flow-isoleret.mjs documents that
 *     Google-branded Chrome has dropped `--load-extension` and that only Chrome for Testing kept it, so the extension is loaded
 *     with the DevTools command Extensions.loadUnpacked over Chrome's debugging pipe instead (scripts/ren-installation-lib.mjs).
 *     If step 4 fails on a machine, the log says what Chrome answered and lists what the browser did start.
 *   - The extension and the profile lie where a user has them (installPaths in scripts/ren-installation-lib.mjs). The server pairs by
 *     itself only with the store's extension or the copy in ~/.browser-mcp/extension, and on Windows it looks for the profile only in the
 *     browsers' own folders (mcp-server/lokal-hemmelighed.js). From any other folder it asks for a code, and rightly so.
 *   - It does not move the extension's port range: the server and the extension use their defaults, like a user's install.
 *     That is why it refuses to run anywhere but on a GitHub runner: on a person's own Mac the person's own Chrome extension
 *     scans the same ports.
 *
 * Usage (in CI only):  node scripts/ren-installation.mjs --tarball <path to agent360-browser-mcp-<version>.tgz>
 */
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, cpSync, existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { findChrome, installPaths, chromeArgs, loadUnpacked, npxArgs, redact, dataOf, answerOk, firstAnswer } from './ren-installation-lib.mjs';
import { CdpSession, lavChromeSele, lavRaaKald, parrerSelv, ikkeParret } from '../test/flow/parring-chrome.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const TOTAL = 9;
const ATTEMPTS = 3;
const WIN = process.platform === 'win32';
const SERVER_NAME = 'agent360-browser';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

class StepFailure extends Error {
  /** `retry`: the documented flaky stages (browser start, extension load, first connection) are retried with a fresh browser. */
  constructor(step, name, message, { retry = false } = {}) {
    super(message);
    this.step = step;
    this.stepName = name;
    this.retry = retry;
  }
}
const ok = (step, name, detail) => console.log(`[${step}/${TOTAL}] ${name}: ok - ${detail}`);

// ── processes ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Stops a process we started, and its children. Windows: taskkill /T. Elsewhere the process was started as its own group. */
function stopProcess(proc) {
  if (!proc || proc.pid === undefined || proc.exitCode !== null || proc.signalCode) return;
  if (WIN) {
    spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
    return;
  }
  try { process.kill(-proc.pid, 'SIGKILL'); } catch { try { proc.kill('SIGKILL'); } catch { /* already gone */ } }
}

/** Chrome's crash handlers live in groups of their own: whatever has our unique profile directory in its command line goes too. */
function stopByProfile(dir) {
  if (WIN) return;
  const literal = dir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  spawnSync('pkill', ['-KILL', '-f', `(^|[=[:space:]])${literal}/`], { stdio: 'ignore' });
}

/** Everything one attempt started. Torn down on failure, on success and on a signal. */
function newSession() {
  return { dir: mkdtempSync(join(tmpdir(), 'bmcp-ren-')), chrome: null, server: null };
}
function teardown(session) {
  if (!session) return;
  stopProcess(session.server?.proc);
  stopProcess(session.chrome?.proc);
  stopByProfile(session.dir);
  // Only the directory this script made itself, and only after checking its own prefix (never tmpdir() itself).
  try {
    if (basename(session.dir).startsWith('bmcp-ren-') && dirname(session.dir) === tmpdir()) {
      rmSync(session.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    }
  } catch { /* the runner is thrown away anyway */ }
}

// ── step 3 and 4: the browser ─────────────────────────────────────────────────────────────────────────────────────────────────

async function startChrome(session, ctx) {
  const dir = session.dir;
  const { extensionDir, profileDir } = installPaths(process.platform, join(dir, 'hjem'));
  cpSync(join(ROOT, 'extension'), extensionDir, { recursive: true });
  // 0700, as Chrome makes it: the server refuses a profile folder that others can write to.
  mkdirSync(profileDir, { recursive: true, mode: 0o700 });
  // A fresh port per attempt: a browser from the previous attempt that has not died yet must not answer for the new one
  // (flow-isoleret.mjs, measured 23/9).
  const cdpPort = 19340 + Math.floor(Math.random() * 400);
  // Descriptors 3 and 4 are the debugging pipe that step 4 loads the extension over.
  const proc = spawn(ctx.chromePath, chromeArgs(profileDir, cdpPort),
    { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'], detached: !WIN, windowsHide: true });
  let tail = '';
  proc.stderr.on('data', (b) => { tail = (tail + b).slice(-3000); });
  let spawnError = null;
  proc.on('error', (e) => { spawnError = e; });
  session.chrome = { proc, cdpPort };
  for (const pipe of [proc.stdio[3], proc.stdio[4]]) pipe?.on('error', () => { /* Chrome is gone: the step that waits for an answer says so */ });

  let version = null;
  for (let i = 0; i < 60 && !version; i++) {
    await wait(500);
    if (spawnError) throw new StepFailure(3, 'chrome started', `Chrome could not be started: ${spawnError.message}`);
    if (proc.exitCode !== null) {
      throw new StepFailure(3, 'chrome started',
        `Chrome exited with code ${proc.exitCode} before its debugging port answered. Its last output: ${tail.trim().split('\n').slice(-6).join(' | ')}`, { retry: true });
    }
    try { version = (await (await fetch(`http://127.0.0.1:${cdpPort}/json/version`)).json()).Browser || null; } catch { /* not up yet */ }
  }
  if (!version) {
    throw new StepFailure(3, 'chrome started', `the debugging port ${cdpPort} did not answer within 30 s. Chrome's last output: ${tail.trim().split('\n').slice(-6).join(' | ')}`, { retry: true });
  }
  ok(3, 'chrome started', `${version} (headless, fresh profile)`);
  return { proc, cdpPort, version, extensionDir };
}

async function ourServiceWorker(cdpPort, WebSocket, extensionName) {
  const targets = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
  for (const t of targets.filter((x) => x.type === 'service_worker')) {
    let s = null;
    try {
      s = await CdpSession.aabn(WebSocket, t.webSocketDebuggerUrl, 2500);
      // Asked by name: a target is not ours because its URL looks like it (flow-isoleret.mjs, 19/9).
      if (await s.evaluer('chrome.runtime.getManifest().name', 2500) === extensionName) return { ...t, id: t.url.split('/')[2] };
    } catch { /* a target that does not answer is not ours */ } finally { if (s) s.luk(); }
  }
  return null;
}

async function listTargets(cdpPort) {
  try {
    const targets = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
    return targets.map((t) => `${t.type} ${String(t.url).slice(0, 70)}`).join('; ') || '(none)';
  } catch (e) { return `(could not list: ${e.message})`; }
}

async function loadExtension(chrome, ctx, WebSocket) {
  let id;
  try {
    id = await loadUnpacked(chrome.proc.stdio[3], chrome.proc.stdio[4], chrome.extensionDir);
  } catch (e) {
    throw new StepFailure(4, 'extension loaded', e.message, { retry: true });
  }
  let sw = null;
  for (const deadline = Date.now() + 60000; !sw && Date.now() < deadline;) {
    await wait(500);
    try { sw = await ourServiceWorker(chrome.cdpPort, WebSocket, ctx.extensionName); } catch { /* try again */ }
  }
  if (!sw) {
    throw new StepFailure(4, 'extension loaded',
      `Chrome loaded the extension as ${id}, but "${ctx.extensionName}" is not among the browser's service workers after 60 s. ` +
      `Targets the browser did start: ${await listTargets(chrome.cdpPort)}`, { retry: true });
  }
  if (sw.id !== id) throw new StepFailure(4, 'extension loaded', `Chrome loaded the extension as ${id}, but the service worker found has id ${sw.id}`);
  ok(4, 'extension loaded', `the checkout's extension/ from ~/.browser-mcp/extension via Extensions.loadUnpacked, service worker of "${ctx.extensionName}" found (id ${sw.id})`);
  return sw;
}

// ── step 5: the server, from the tarball ──────────────────────────────────────────────────────────────────────────────────────

function startServer(session, ctx) {
  const home = join(session.dir, 'hjem');
  mkdirSync(home, { recursive: true });
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  // The browsers' folders are looked up under this home too, not under the runner's own.
  delete env.XDG_CONFIG_HOME;
  if (WIN) env.LOCALAPPDATA = installPaths(process.platform, home).localAppData;
  // Defaults only, like a user's install: no pinned extension id, no moved ports, no leftover token.
  for (const k of Object.keys(env)) if (k.startsWith('BROWSER_MCP_')) delete env[k];
  // npx is a .cmd file on Windows, and Node starts those only through a shell.
  const proc = spawn('npx', npxArgs(ctx.tarball, WIN),
    { env, stdio: ['pipe', 'pipe', 'pipe'], shell: WIN, detached: !WIN, windowsHide: true });
  let log = '';
  proc.stderr.on('data', (b) => { log = (log + b).slice(-6000); });
  proc.stdin.on('error', () => { /* the server is gone: the step that waits for an answer says so */ });
  const server = { proc, get log() { return log; } };
  session.server = server;
  return server;
}

function initialize(server, ms) {
  return new Promise((resolveInit, reject) => {
    let buf = '';
    const timer = setTimeout(() => finish(new Error(`no answer to initialize within ${ms / 1000} s`)), ms);
    const onData = (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        let m = null;
        try { m = JSON.parse(line); } catch { /* not a protocol line */ }
        if (m && m.id === 1) return finish(null, m);
      }
    };
    const onExit = (code) => finish(new Error(`the server exited with code ${code} before it answered initialize`));
    const onError = (e) => finish(new Error(`the server could not be started: ${e.message}`));
    function finish(err, msg) {
      clearTimeout(timer);
      server.proc.stdout.off('data', onData);
      server.proc.off('exit', onExit);
      server.proc.off('error', onError);
      err ? reject(err) : resolveInit(msg);
    }
    server.proc.stdout.on('data', onData);
    server.proc.on('exit', onExit);
    server.proc.on('error', onError);
    server.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'ren-installation', version: '1' } } })}\n`);
  });
}

async function startServerFromTarball(session, ctx) {
  const server = startServer(session, ctx);
  let answer;
  try {
    // npx installs the tarball and its dependencies from the registry first: that is part of what a new user waits for.
    answer = await initialize(server, 180000);
  } catch (e) {
    throw new StepFailure(5, 'server from the tarball', `${e.message}. The server's last output: ${redact(server.log).trim().split('\n').slice(-8).join(' | ')}`);
  }
  const info = answer.result?.serverInfo;
  if (info?.name !== SERVER_NAME || info?.version !== ctx.version) {
    throw new StepFailure(5, 'server from the tarball',
      `initialize answered ${JSON.stringify(info)}, expected ${SERVER_NAME} ${ctx.version} (the version of this commit). It is not the server of the tarball.`);
  }
  server.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
  ok(5, 'server from the tarball', `npx --yes --package ${basename(ctx.tarball)} browser-mcp answers initialize as ${info.name} ${info.version}`);
  return server;
}

// ── step 6 to 8: the first call and the pairing ───────────────────────────────────────────────────────────────────────────────────

const shortAnswer = (r) => redact(String(r.tekst).replace(/\s+/g, ' ')).slice(0, 300);

async function firstCall(server) {
  const call = lavRaaKald(server.proc);
  const { answer, codes } = await firstAnswer(call, ikkeParret);
  if (ikkeParret(answer)) {
    throw new StepFailure(6, 'first call',
      `the server still asks for a pairing code after 120 s (${codes} answers with pairing-needed). From 1.37 the extension and the server have to pair by themselves. ` +
      `The last answer was: ${shortAnswer(answer)}`);
  }
  if (!answerOk(answer)) {
    throw new StepFailure(6, 'first call',
      `no answer with a tab list within 120 s; the last answer was: ${shortAnswer(answer)}. The server's last output: ${redact(server.log).trim().split('\n').slice(-6).join(' | ')}`, { retry: true });
  }
  const d = dataOf(answer);
  ok(6, 'first call', `browser_list_tabs answered with ${d.tabs.length} tabs (session "${d.session}"), and nobody pasted a code` +
    (codes ? ` (pairing-needed came ${codes} times before that)` : ''));
  return { call };
}

/** The call may not succeed because the door is open: the popup has to list the one server it paired with, connected. */
async function pairedByItself(call, sele) {
  const own = await parrerSelv({ raaKald: call, sele }).catch((e) => { throw new StepFailure(7, 'paired by itself', redact(e.message)); });
  if (own?.syn.antalFjern !== 1 || !/^Connected/.test(own.syn.label)) {
    throw new StepFailure(7, 'paired by itself',
      `the extension popup does not show exactly one paired and connected server: ${own ? redact(JSON.stringify(own.syn)).slice(0, 300) : 'no paired server, or a call that asked for a code'}`);
  }
  ok(7, 'paired by itself', 'the extension popup says "Connected" and lists one paired server with a Remove button');
}

async function secondCall(call) {
  let last = null;
  for (const deadline = Date.now() + 40000; Date.now() < deadline;) {
    last = await call('browser_list_tabs', {}, 40000).catch((e) => ({ data: null, tekst: e.message, isError: true }));
    if (answerOk(last)) {
      const d = dataOf(last);
      ok(8, 'second call', `browser_list_tabs answered without an error (${d.tabs.length} tabs, session "${d.session}") and without a code`);
      return;
    }
    if (ikkeParret(last)) {
      throw new StepFailure(8, 'second call', 'after the pairing the server asked for a code: the key was not recognized.');
    }
    await wait(1000);
  }
  throw new StepFailure(8, 'second call', `browser_list_tabs did not answer without an error within 40 s; the last answer was: ${shortAnswer(last)}`);
}

// ── step 9: text in a background tab ──────────────────────────────────────────────────────────────────────────────────────────────

const TEXT = 'typed in the background';

/** What a page itself says, over a DevTools connection of our own: never what the server answered. */
async function readPage(sele, WebSocket, url) {
  let s = null;
  try {
    const target = (await sele.maal()).find((t) => t.type === 'page' && t.url === url);
    if (!target) return { value: null, visibility: 'no such tab' };
    s = await CdpSession.aabn(WebSocket, target.webSocketDebuggerUrl);
    return await s.evaluer(`(() => { const f = document.getElementById('field');
      return { value: f && f.value, visibility: document.visibilityState, focus: document.hasFocus(), inField: Boolean(f) && document.activeElement === f }; })()`);
  } catch (e) { return { value: null, visibility: `could not be read: ${e.message}` }; } finally { s?.luk(); }
}

async function fillInBackground(call, sele, cdpPort, WebSocket) {
  const fail = (message) => new StepFailure(9, 'fill in the background', message);
  // The visible page has the cursor in its field: keys that go to the wrong tab end up there, where they can be read.
  const pages = createServer((req, res) => res.writeHead(200, { 'content-type': 'text/html' })
    .end(`<!doctype html><title>${req.url}</title><input id="field"${req.url === '/front' ? ' autofocus' : ''}>`));
  // Port 0: the system picks a free one from its own high range, far from 9876-9895.
  await new Promise((r, reject) => pages.once('error', reject).listen(0, '127.0.0.1', r));
  const [front, back] = ['front', 'back'].map((name) => `http://127.0.0.1:${pages.address().port}/${name}`);
  const read = async () => ({ front: await readPage(sele, WebSocket, front), back: await readPage(sele, WebSocket, back) });
  const apart = (p) => p.front.visibility === 'visible' && p.back.visibility === 'hidden';

  await fetch(`http://127.0.0.1:${cdpPort}/json/new?${front}`, { method: 'PUT' });
  const opened = await call('browser_navigate', { url: back, new_tab: true }).catch((e) => ({ tekst: e.message }));
  let before = await read();
  for (const deadline = Date.now() + 10000; !(apart(before) && before.front.inField) && Date.now() < deadline;) {
    await wait(100);
    before = await read();
  }
  if (!apart(before) || !before.front.inField || before.front.value !== '' || before.back.value !== '') {
    throw fail(`the two pages are not ready, one visible with the cursor in its empty field and one in the background: ${JSON.stringify(before)}. browser_navigate answered: ${shortAnswer(opened)}`);
  }

  // Called once: a refusal is the answer this step is here to find.
  const answer = await call('browser_fill', { selector: '#field', value: TEXT }).catch((e) => ({ data: null, tekst: e.message, isError: true }));
  const after = await read();
  const d = dataOf(answer);
  if (answer.isError || !d || d.ok === false || d.error || after.back.value !== TEXT || after.front.value !== '' || !apart(after)) {
    throw fail(`browser_fill answered: ${shortAnswer(answer)}. The field in the background tab (${after.back.visibility}) holds ${JSON.stringify(after.back.value)}, expected ${JSON.stringify(TEXT)}; ` +
      `the field in the visible tab (${after.front.visibility}) holds ${JSON.stringify(after.front.value)}, expected ""`);
  }
  ok(9, 'fill in the background', `the text is in the background tab's field and the visible tab's field is empty (method "${d.method}"; the background page had ${before.back.focus ? '' : 'no '}focus before the call)`);
  pages.close();
}

// ── the run ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Steps 3 to 6: one attempt with a fresh browser profile and a fresh server. */
async function bringUp(session, ctx, WebSocket) {
  const chrome = await startChrome(session, ctx);
  const sw = await loadExtension(chrome, ctx, WebSocket);
  const server = await startServerFromTarball(session, ctx);
  const { call } = await firstCall(server);
  return { chrome, sw, server, call };
}

function readArgs(argv) {
  const i = argv.indexOf('--tarball');
  return { tarball: i > -1 ? argv[i + 1] : null };
}

async function main() {
  // The server and the extension keep their default port range (9876-9895), exactly as a user's install does. On a person's own
  // machine that is the range the person's own extension scans, so this only runs where the machine is thrown away afterwards.
  if (process.env.GITHUB_ACTIONS !== 'true') {
    console.error('This script only runs on a GitHub Actions runner (GITHUB_ACTIONS=true): it starts Chrome and a server on the default ports. It is not started anywhere else.');
    process.exit(2);
  }
  const { tarball: tarballArg } = readArgs(process.argv.slice(2));
  const step1 = (message) => new StepFailure(1, 'tarball', message);
  if (!tarballArg) throw step1('usage: node scripts/ren-installation.mjs --tarball <path to the .tgz from npm pack>');
  const tarball = resolve(tarballArg);
  if (!existsSync(tarball) || !statSync(tarball).isFile()) throw step1(`the tarball ${tarball} does not exist. The workflow packs it with npm pack in mcp-server/ first.`);
  const version = JSON.parse(readFileSync(join(ROOT, 'mcp-server', 'package.json'), 'utf8')).version;
  if (basename(tarball) !== `agent360-browser-mcp-${version}.tgz`) {
    throw step1(`${basename(tarball)} is not agent360-browser-mcp-${version}.tgz, the package of this commit's mcp-server/package.json`);
  }
  ok(1, 'tarball', `${basename(tarball)}, ${statSync(tarball).size} bytes, packed from this commit`);

  let chromePath;
  try { chromePath = findChrome(process.platform); } catch (e) { throw new StepFailure(2, 'chrome installed', e.message); }
  ok(2, 'chrome installed', `${chromePath} (no browser is downloaded)`);

  const WebSocket = createRequire(join(ROOT, 'mcp-server', 'index.js'))('ws');
  const extensionName = JSON.parse(readFileSync(join(ROOT, 'extension', 'manifest.json'), 'utf8')).name;
  const ctx = { tarball, version, chromePath, extensionName };

  let session = null;
  let up = null;
  const cleanup = () => { teardown(session); session = null; };
  process.on('exit', cleanup);
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => { cleanup(); process.exit(1); });

  for (let attempt = 1; attempt <= ATTEMPTS && !up; attempt++) {
    session = newSession();
    try {
      up = await bringUp(session, ctx, WebSocket);
    } catch (e) {
      cleanup();
      if (!(e instanceof StepFailure && e.retry && attempt < ATTEMPTS)) throw e;
      console.log(`   attempt ${attempt} of ${ATTEMPTS} stopped at step ${e.step} (${e.stepName}): ${redact(e.message).slice(0, 400)}`);
      console.log(`   starting over with a fresh browser and a fresh profile (attempt ${attempt + 1} of ${ATTEMPTS})`);
    }
  }

  const sele = lavChromeSele({ cdpPort: up.chrome.cdpPort, udvidelsesId: up.sw.id, WebSocket });
  await pairedByItself(up.call, sele);
  await secondCall(up.call);
  await fillInBackground(up.call, sele, up.chrome.cdpPort, WebSocket);
  console.log(`OK clean installation on ${process.platform}: the package of this commit (${version}) from the tarball -> extension in ${up.chrome.version} -> paired by itself, no code -> first call -> text in a background tab`);
  cleanup();
  process.exit(0);
}

main().catch((e) => {
  if (e instanceof StepFailure) console.error(`[${e.step}/${TOTAL}] ${e.stepName}: FAILED - ${redact(e.message)}`);
  else console.error(`FAILED - ${redact(e.stack || e.message)}`);
  process.exit(1);
});
