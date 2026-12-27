import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, mkdirSync, readFileSync, renameSync } from 'node:fs';
import { createServer as createHttp } from 'node:http';
import { createServer as createTcp } from 'node:net';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as wait } from 'node:timers/promises';
import * as lib from '../ren-installation-lib.mjs';
import * as flow from '../../test/flow/parring-chrome.mjs';
import { observeReason, reasonBreakpoint } from './reload-reason.mjs';
import { observeWelcome } from './welcome.mjs';

// De frosne CDP-hjælpere forventer ws' eventgrænseflade. Node har WebSocket med EventTarget.
export function socketWithEvents(Base) {
  return class extends Base {
    on(name, listener) {
      this.addEventListener(name, event => {
        if (name === 'message') listener(event.data);
        else if (name === 'error') listener(event.error ?? new Error(event.message ?? 'CDP WebSocket-fejl'));
        else listener(event);
      });
    }
  };
}

const PRIMARY_PORT = 9876;
const OTHER_PORT = 9877;
const CLI_PORT = 9878;
const WELCOME = 'https://browsermcp.dev/welcome/';
const PROFILE = 'Kandidat-52';
const EXTENSIONS = 'chrome://extensions/';
const short = AbortSignal.timeout;
const json = file => JSON.parse(readFileSync(file, 'utf8'));

// Fristen for ét svar fra Chrome. På en langsom maskine kommer svar efter mere end de 2.500 ms, der gjaldt før.
const ANSWER = 10000;
const LAST_ANSWER = 2500;

// Et fejlet eller for sent svar prøves igen inden for trinnets egen grænse. Går fejlen ikke over, står den i beskeden.
// En fejl med `final` er et svar, der afgør sagen, og stopper straks. `left()` er fristen for det næste svar: højst
// ANSWER og højst resten af trinnet, dog mindst de 2.500 ms, et forsøg lige før grænsen altid har haft.
async function poll(proc, seconds, stage, read, signal) {
  const end = Date.now() + seconds * 1000;
  const left = () => Math.max(LAST_ANSWER, Math.min(ANSWER, end - Date.now()));
  let failure;
  while (Date.now() < end) {
    signal.throwIfAborted();
    if (proc.exitCode !== null || proc.signalCode) throw new Error(`${stage}: proces afsluttet`);
    try {
      const value = await read(left);
      if (value) return value;
      failure = undefined;
    } catch (error) {
      if (error.final) throw error;
      failure = error;
    }
    await wait(350, undefined, { signal });
  }
  throw new Error(`${stage}: timeout efter ${seconds}s${failure ? ` · ${failure.message}` : ''}`, { cause: failure });
}

// Læser én gang og tager svaret, som det er, også et tomt. Kun et svar, der fejler eller udebliver, prøves igen.
async function readOnce(proc, seconds, stage, read, signal) {
  const { value } = await poll(proc, seconds, stage, async left => ({ value: await read(left) }), signal);
  return value;
}

async function portsFree() {
  const sockets = [];
  try {
    for (let port = 9876; port <= 9895; port += 1) {
      const sock = createTcp();
      sockets.push(sock);
      sock.listen(port, '127.0.0.1');
      await once(sock, 'listening').catch(() => { throw new Error(`Browser MCP-port ${port} er optaget`); });
    }
  } finally {
    await Promise.all(sockets.map(sock => new Promise(resolve => sock.close(resolve))));
  }
}

// macOS svarer EPERM og ikke ESRCH, når alle gruppens processer er afsluttet, men endnu ikke hentet. Har Node hentet programmet, kan
// nummeret bruges igen, så derefter spørges der kun, om gruppen er væk (signal 0 stopper intet). Et afslag, der bliver ved, er ægte.
export async function stopOwned(proc, { kill = (pid, name) => process.kill(pid, name), seconds = 10 } = {}) {
  if (!proc.pid) return;
  const exit = proc.exitCode === null && !proc.signalCode ? once(proc, 'exit') : Promise.resolve();
  let name = 'SIGKILL';
  for (const end = Date.now() + seconds * 1000; ;) {
    try { kill(-proc.pid, name); break; }
    catch (error) {
      if (error.code === 'ESRCH') break;
      if (error.code !== 'EPERM' || Date.now() >= end) throw error;
    }
    await wait(50);
    await new Promise(setImmediate);   // en hel runde, så Node har hentet det, der er afsluttet, også når maskinen er travl
    if (proc.exitCode !== null || proc.signalCode) name = 0;
  }
  await exit;
}

export async function initialize(proc, version) {
  const reader = createInterface({ input: proc.stdout });
  let timer;
  try {
    const response = new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('Kandidatserver: initialize fik timeout')), 25000);
      reader.once('close', () => reject(new Error('Kandidatserver: afsluttet før initialize')));
      reader.on('line', line => {
        let msg;
        try { msg = JSON.parse(line); } catch { return; }
        if (msg.id === 1) resolve(msg.result?.serverInfo);
      });
    });
    proc.stdin.write(JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'kandidat-52', version: '1' } },
    }) + '\n');
    const info = await response;
    if (info?.name !== 'agent360-browser' || info.version !== version) {
      throw new Error(`Kandidatserver: initialize matchede ikke agent360-browser ${version}`);
    }
    proc.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  } finally {
    clearTimeout(timer);
    reader.close();
  }
}

export function browserDebugger(value, port) {
  const url = new URL(value);
  if (url.origin !== `ws://127.0.0.1:${port}` || !/^\/devtools\/browser\/[\w-]+$/.test(url.pathname) ||
      url.username || url.password || url.search || url.hash) {
    throw new Error('Chrome: ugyldig debuggeradresse fra engangsprofilen');
  }
  return url.href;
}

// Chrome med vindue afviser chrome://-adresser fra kommandolinjen, så siden åbnes over debuggingporten. Uden
// udviklertilstand slår Chrome en udpakket udvidelse fra efter Reload og beholder den gamle version i minutter.
export async function prepareExtensionsPage({ proc, endpoint, evalAt, signal, request = fetch }) {
  const opened = await request(`${endpoint}/json/new?${EXTENSIONS}`, { method: 'PUT', signal: short(15000) });
  if (!opened.ok) throw new Error(`Chrome: udvidelsessiden kunne ikke åbnes (HTTP ${opened.status})`);
  await poll(proc, 30, 'Chrome: udviklertilstand læst tilbage', async left => {
    const list = await (await request(`${endpoint}/json/list`, { signal: short(left()) })).json();
    const page = list.find(t => t.type === 'page' && t.url === EXTENSIONS);
    return Boolean(page) && await evalAt(page, `(async () => {
      await chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true });
      return (await chrome.developerPrivate.getProfileConfiguration()).inDeveloperMode;
    })()`, left) === true;
  }, signal);
}

export async function loadUnpacked(openSession, path) {
  const session = await openSession();
  try {
    const { id } = await session.send('Extensions.loadUnpacked', { path }, 15000);
    if (!/^[a-p]{32}$/.test(id ?? '')) throw new Error('Chrome: Extensions.loadUnpacked gav intet gyldigt id');
    return id;
  } finally { session.luk(); }
}

export function sourceId(items, ext) {
  const final = message => Object.assign(new Error(message), { final: true });
  if (!Array.isArray(items)) throw final('Chrome: udvidelsesregisteret gav intet gyldigt svar');
  const matches = items.filter(item => item.path === ext);
  if (!matches.length) return null;
  if (matches.length !== 1 || !/^[a-p]{32}$/.test(matches[0].id ?? '')) {
    throw final('Chrome: kildestien gav et tvetydigt eller ugyldigt udvidelses-id');
  }
  return matches[0].id;
}

export function retained(tabs, expected) {
  return Array.isArray(tabs) && tabs.some(tab => tab.id === expected.id && tab.url === expected.url);
}

export async function navigateSynthetic({ call }, page, dataOf, record) {
  const result = await call('browser_navigate', { url: page, new_tab: true }, 30000);
  const data = dataOf(result);
  if (result.isError || data?.ok !== true || data.url !== page || !Number.isInteger(data.tab_id)) {
    throw new Error('Syntetisk navigation: kandidatens svar bekræftede ikke den lokale side');
  }
  record('syntetisk-fane', { url: page, id: data.tab_id });
  return { id: data.tab_id, url: page };
}

async function listTabs({ proc, call }, lib) {
  if (proc.exitCode !== null || proc.signalCode) return { ok: false, outcome: 'proces-afsluttet' };
  try {
    const reply = await call('browser_list_tabs', {}, 25000);
    if (lib.answerOk(reply)) return { ok: true, outcome: 'ok', tabs: lib.dataOf(reply).tabs };
    const error = lib.dataOf(reply)?.error;
    return { ok: false, outcome: /^[a-z][a-z-]{1,60}$/.test(error ?? '') ? error : 'afvist' };
  } catch (error) {
    return { ok: false, outcome: /timeout/i.test(error.message) ? 'timeout' : 'kald-fejlede' };
  }
}

export async function measureCliFirstCalls(client, lib, waitForUpgrade, record) {
  // Binding the lazy port via the first call lets the product request its own reload.
  const startup = listTabs(client, lib).then(result => {
    record('CLI-kald-ved-start', { ok: result.ok, outcome: result.outcome });
    return result;
  });
  const worker = await Promise.resolve().then(waitForUpgrade).catch(() => null);
  const started = await startup;
  const first = worker ? await listTabs(client, lib) : started;
  return { worker, first };
}

export async function keepCliSession({ server, base, navigate, readStorage, targets, lib, record, chrome, signal }) {
  const client = await server(base, false, OTHER_PORT);
  const tab = await navigate(client, '/anden');
  const storedInPort = storage => storage?.sessions?.[client.port]?.tabIds?.includes(tab.id) ?? false;
  const before = await listTabs(client, lib);
  await poll(chrome, 10, 'CLI-basis: fanen i den særskilte sessions lager',
    async left => storedInPort(await readStorage(left)), signal);
  const visibleBefore = (await targets()).some(target => target.type === 'page' && target.url === tab.url);
  if (!before.ok || !retained(before.tabs, tab) || !visibleBefore) {
    throw new Error('CLI-basis: samme fane skal kunne ses i Chrome, lager og kald før opgraderingen');
  }
  const { proc, port } = client;
  const { pid } = proc;
  record('CLI-anden-session-foer', { pid, port, tab, stored: true, visible: true, callable: true });
  return { tab, async after(upgraded) {
    const first = await listTabs(client, lib);
    let storageError;
    const [storage, pages] = await Promise.all([
      readOnce(chrome, 10, 'CLI: sessionslageret efter opgraderingen', readStorage, signal)
        .catch(error => { storageError = error.message; return null; }),
      readOnce(chrome, 10, 'CLI: Chromes faner efter opgraderingen', targets, signal).catch(() => null),
    ]);
    const processAlive = proc.pid === pid && proc.exitCode === null && !proc.signalCode;
    const stored = storage?.sessions ? storedInPort(storage) : null;
    const visible = pages?.some(target => target.type === 'page' && target.url === tab.url) ?? null;
    const callable = first.ok && Array.isArray(first.tabs) ? retained(first.tabs, tab) : null;
    const measured = upgraded && processAlive && stored !== null && visible !== null &&
      callable !== null && stored === callable && (!callable || visible);
    const preserved = measured ? callable : null;
    record('CLI-anden-session', { pid, port, tab, processAlive, stored, visible, callable,
      firstCallOk: first.ok, firstCallOutcome: first.outcome, preserved,
      outcome: preserved === null ? 'UMÅLT' : preserved ? 'BEVARET' : 'TAB OBSERVERET' });
    return { preserved, storage, storageError };
  } };
}

export async function prove({ ctx, dir, env, proof, candidate, base, record, fileParity }) {
  if (process.platform !== 'darwin') throw new Error('Kandidatprøven kræver installeret Google Chrome på macOS');
  const Chrome = lib.findChrome(process.platform, env);
  const processes = execFileSync('/bin/ps', ['-axo', 'comm='], { env, encoding: 'utf8' });
  if (processes.split('\n').some(line => /(?:^|\/)Google Chrome(?: Helper(?: \([^)]+\))?)?$/.test(line.trim()))) {
    throw new Error('Browserisolering: en anden Google Chrome kører allerede');
  }
  await portsFree();

  const profile = join(dir, 'profile');
  mkdirSync(profile, { mode: 0o700 });
  const ext = ctx.scenario === 'frisk' ? proof.extract : ctx.scenario === 'cli'
    ? join(env.HOME, '.browser-mcp', 'extension') : join(dir, 'indlaest');
  if (base) {
    mkdirSync(dirname(ext), { recursive: true, mode: 0o700 });
    cpSync(base.extension, ext, { recursive: true });
  }
  const Socket = socketWithEvents(WebSocket);
  const children = new Set();
  const abort = new AbortController();
  const { signal } = abort;
  const interrupt = () => abort.abort(new Error('Prøve afbrudt'));
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  const local = createHttp((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><title>Kandidat 5.2</title><h1>Kandidat 5.2</h1>');
  });
  const start = (exe, args, extra, stdio) => {
    signal.throwIfAborted();
    const proc = spawn(exe, args, { env: { ...env, ...extra }, cwd: dir, detached: true, stdio });
    proc.on('error', interrupt);
    proc.stdin?.on('error', () => {});
    children.add(proc);
    return proc;
  };

  let reasonObserver, welcomeObserver;
  try {
    local.listen(0, '127.0.0.1');
    await once(local, 'listening');
    const url = `http://127.0.0.1:${local.address().port}`;
    const chrome = start(Chrome, [
      `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--use-mock-keychain',
      '--no-first-run', '--no-default-browser-check',
    ], {}, 'ignore');
    const cdpPort = await poll(chrome, 30, 'Chrome debuggingport', () => {
      try {
        const [port] = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n');
        return /^\d{1,5}$/.test(port) && Number(port) > 0 && Number(port) <= 65535 ? port : null;
      } catch { return null; }
    }, signal);
    const endpoint = `http://127.0.0.1:${cdpPort}`;
    // `left` er poll's frist for det næste svar. Uden for et poll-trin gælder ANSWER.
    const answer = () => ANSWER;
    const chromeJson = async (path, left = answer) => {
      const response = await fetch(`${endpoint}/json/${path}`, { signal: short(left()) });
      if (!response.ok) throw new Error(`Chrome debugging: HTTP ${response.status}`);
      return response.json();
    };
    const { Browser: build, webSocketDebuggerUrl } = await chromeJson('version');
    if (!/^Chrome\/\d+(?:\.\d+){3}$/.test(build ?? '')) throw new Error('Chrome: uventet browseridentitet');
    const wsUrl = browserDebugger(webSocketDebuggerUrl, cdpPort);
    const targets = left => chromeJson('list', left);
    const registryAt = async left => (await targets(left)).find(t => t.type === 'page' && t.url === EXTENSIONS);
    const evalAt = async (target, expr, left = answer, evalLeft = left) => {
      const session = await flow.CdpSession.aabn(Socket, target.webSocketDebuggerUrl, left());
      try { return await session.evaluer(expr, evalLeft()); }
      finally { session.luk(); }
    };
    await prepareExtensionsPage({ proc: chrome, endpoint, evalAt, signal });
    const automatic = Boolean(ctx['ci-run']);
    record('indlæs', { build, ext, version: base?.version ?? proof.version,
      method: automatic ? 'Extensions.loadUnpacked' : 'chrome://extensions/ · Indlæs udpakket' });
    const loadId = automatic && await loadUnpacked(
      () => flow.CdpSession.aabn(Socket, wsUrl, ANSWER), ext,
    );
    const registeredId = async left => {
      const registry = await registryAt(left);
      return registry && sourceId(await evalAt(registry, `(async () =>
        (await chrome.developerPrivate.getExtensionsInfo({})).map(({id, path}) => ({id, path}))
      )()`, left), ext);
    };
    const id = await poll(chrome, automatic ? 15 : 150, 'Chrome: registrering fra præcis kildesti', registeredId, signal);
    if (loadId && loadId !== id) throw new Error('Chrome: CDP-id og udvidelsesregister afviger');
    const manifestAt = () => json(join(ext, 'manifest.json'));
    const workerAt = async version => {
      const manifest = manifestAt();
      const workerUrl = `chrome-extension://${id}/${manifest.background?.service_worker}`;
      const worker = await poll(chrome, 100, `Chrome: indlæst version ${version}`, async left => {
        const target = (await targets(left)).find(t => t.type === 'service_worker' && t.url === workerUrl);
        if (!target) return false;
        const loaded = await evalAt(target, 'chrome.runtime.getManifest()', left);
        return loaded?.version === version && loaded.name === manifest.name && target;
      }, signal);
      if (await readOnce(chrome, 15, 'Chrome: kildesti efter indlæsning', registeredId, signal) !== id) throw new Error('Chrome: udvidelsens kildesti ændrede sig');
      return worker;
    };
    const selector = flow.lavChromeSele({ cdpPort, udvidelsesId: id, WebSocket: Socket });
    let worker = await workerAt(base?.version ?? proof.version);
    record('indlæst', { id, version: base?.version ?? proof.version });
    const welcome = async left => (await targets(left)).filter(t => t.type === 'page' && t.url === WELCOME);
    if (!base) {
      const title = await poll(chrome, 45, 'Velkomst: synlig side', async left => {
        const [page] = await welcome(left);
        if (!page) return null;
        return evalAt(page, `document.readyState === 'complete' && document.visibilityState === 'visible' &&
          location.href === ${JSON.stringify(WELCOME)} && !document.querySelector('#main-frame-error') &&
          document.body?.innerText.trim() && document.title`, left);
      }, signal);
      record('velkomst', { url: WELCOME, title, visible: true });
    } else {
      record('navngiv profil', { name: PROFILE, method: automatic ? 'popup' : 'Gem navnet i popup under This Chrome profile.' });
      if (automatic) {
        const popup = await selector.aabnPopup();
        try {
          await popup.evaluer(`(() => {
            document.getElementById('profileName').value = ${JSON.stringify(PROFILE)};
            document.getElementById('saveProfile').click();
          })()`);
          await poll(chrome, 10, 'Popup: navnet blev gemt', () => popup.evaluer(
            "document.getElementById('profileNote').textContent.startsWith('Saved. ')"
          ), signal);
        } finally {
          popup.luk();
          await selector.lukAllePopups();
        }
      }
      await poll(chrome, 90, 'Særskilt profilnavn', left => evalAt(worker,
        `chrome.storage.local.get('bmcpProfil').then(x => x.bmcpProfil === ${JSON.stringify(PROFILE)})`, left), signal);
      if ((await welcome()).length) throw new Error('Basis: velkomstfanen var allerede åben før opdateringen');
    }

    async function server(bundle, cli = false, port = PRIMARY_PORT) {
      const entry = cli ? 'bin/cli.js' : 'index.js';
      const proc = start(process.execPath, [join(bundle.server, entry)], {
        BROWSER_MCP_EXTENSION_ID: id, BROWSER_MCP_KEEP_TABS: '1',
        BROWSER_MCP_BASE_PORT: String(port), BROWSER_MCP_MAX_PORT: String(port),
        ...(base ? { BROWSER_MCP_PROFILE: PROFILE } : {}),
      }, ['pipe', 'pipe', 'pipe']);
      // Drain diagnostics. Record only the known CLI observations, since other lines may contain pairing data.
      const stderr = createInterface({ input: proc.stderr });
      stderr.on('line', line => {
        if (cli && line === `[MCP] Extension files copied: ${base.version} → ${bundle.version}`) {
          record('CLI-kopi', { before: base.version, after: bundle.version });
        }
      });
      await initialize(proc, bundle.version);
      record('server', { entry, version: bundle.version, port, pid: proc.pid });
      return { proc, port, call: flow.lavRaaKald(proc) };
    }

    async function pair({ call }) {
      // From 1.35.1 the extension and the server pair by themselves on the same computer. The candidate must do so in a fresh profile,
      // and so must the 1.35.1 base before the upgrade: no code is asked for, and the popup lists the server it paired with.
      const own = await flow.parrerSelv({ raaKald: call, sele: selector });
      if (own?.syn.antalFjern !== 1 || !/^Connected/.test(own.syn.label)) {
        throw new Error(`Parring: ${base ? 'basis' : 'kandidaten'} parrede ikke selv, eller popuppen viser ikke præcis én forbundet server`);
      }
      record('parring', { before: 'self-paired', popup: 'Connected' });
    }

    const initial = await server(base ?? candidate);
    await pair(initial);
    const navigate = (client, path) => navigateSynthetic(client, url + path, lib.dataOf, record);
    const primary = await navigate(initial, '/primaer');
    await poll(chrome, 10, 'Syntetisk side: faktisk dokument', async left => {
      const page = (await targets(left)).find(target => target.type === 'page' && target.url === primary.url);
      return page && await evalAt(page, "document.querySelector('h1')?.textContent === 'Kandidat 5.2'", left);
    }, signal);
    record('foerste-kald', { tool: 'browser_navigate', ok: true, fixtureDocument: true });
    if (!base) return { complete: true, detail: 'Velkomst, parring uden kode og første kald mod syntetisk side' };

    const readStorage = left => evalAt(worker, `chrome.storage.local.get(['bmcpProfil','sessions']).then(x => ({
      name: x.bmcpProfil, sessions: x.sessions ?? {}
    }))`, left);
    let other;
    if (ctx.scenario === 'cli') {
      other = await keepCliSession({ server, base, navigate, readStorage, targets, lib, record, chrome, signal });
    }
    record('opgradering-foer', { version: manifestAt().version, profile: PROFILE,
      sessions: [primary.id, ...(other ? [other.tab.id] : [])] });
    if (!other) {
      await stopOwned(initial.proc);
      children.delete(initial.proc);
      await portsFree();
    }

    const openDebugger = () => {
      return new Promise((resolve, reject) => {
        const pending = new Socket(wsUrl);
        const timer = setTimeout(() => {
          pending.close();
          reject(new Error('Chrome: timeout til browserens debugger'));
        }, ANSWER);
        pending.on('open', () => { clearTimeout(timer); resolve(pending); });
        pending.on('error', () => { clearTimeout(timer); reject(new Error('Chrome: browserens debugger utilgængelig')); });
      });
    };
    try {
      welcomeObserver = await observeWelcome(await openDebugger(), WELCOME, signal);
    } catch {
      // Continue independent observations if CDP discovery is unavailable.
    }
    if (ctx.scenario === 'reload') {
      try {
        const point = reasonBreakpoint(proof.extract, json(join(proof.extract, 'manifest.json')), id);
        if (!point) throw new Error('Chrome: kandidatens handler kunne ikke bindes');
        reasonObserver = await observeReason(await openDebugger(), point, signal);
      } catch (error) {
        record('reload-debugger', { status: 'UMÅLT', cause: error.message });
      }
      renameSync(ext, join(dir, 'tidligere-extension'));
      renameSync(proof.extract, ext);
      record('reload', { method: automatic ? 'chrome://extensions/ · reloadItem' : 'Tryk Reload i den samme prøveprofil.' });
      if (automatic) {
        const registry = await registryAt();
        if (!registry) throw new Error('Chrome: udvidelsessiden mangler før Reload');
        const ok = await evalAt(registry, `(async () => {
          const error = await chrome.developerPrivate.reload(${JSON.stringify(id)}, {
            failQuietly: true, populateErrorForUnpacked: true
          });
          return !error;
        })()`, answer, () => 15000);
        if (!ok) throw new Error('Chrome: Reload af den indlæste kandidat fejlede');
      }
      worker = await workerAt(proof.version);
    }
    let first, upgraded = true, upgradeError, storageError;
    if (other) {
      const next = await server(candidate, true, CLI_PORT);
      const diskVersion = manifestAt().version;
      const parity = fileParity(ext, proof.extract);
      record('CLI-disk', { before: base.version, after: diskVersion, fileParity: parity });
      const measured = await measureCliFirstCalls(next, lib, () => workerAt(proof.version).catch(error => {
        upgradeError = error.message;
        throw error;
      }), record);
      first = measured.first;
      upgraded = Boolean(measured.worker);
      if (upgraded) worker = measured.worker;
      record('CLI-indlaest-efter', { version: upgraded ? proof.version : null, status: upgraded ? 'MÅLT' : 'UMÅLT' });
    } else {
      first = await listTabs(await server(candidate), lib);
    }
    const primaryRestored = other ? null : first.ok && retained(first.tabs, primary);
    record('foerste-kald-efter', { tool: 'browser_list_tabs', ok: first.ok, outcome: first.outcome,
      sessionRestored: primaryRestored });

    const welcomeTabs = await welcomeObserver?.finish() ?? null;
    record('opgradering-velkomst', { welcomeTabs, status: welcomeTabs === null ? 'UMÅLT' : 'MÅLT' });
    const aftermath = other ? await other.after(upgraded) : null;
    const storage = other ? aftermath.storage
      : await readOnce(chrome, 10, 'Opgradering: udvidelsens lager', readStorage, signal)
        .catch(error => { storageError = error.message; return null; });
    storageError ??= aftermath?.storageError;
    const otherRestored = aftermath?.preserved ?? null;
    record('opgradering-efter', { version: upgraded ? proof.version : null, profilePreserved: storage ? storage.name === PROFILE : null,
      welcomeTabs, otherSessionAndTabPreserved: otherRestored });
    if (!upgraded || !storage || welcomeTabs === null || (other && otherRestored === null)) {
      return { complete: false, detail: ['En nødvendig opgraderingsobservation mangler.',
        upgradeError, storageError].filter(Boolean).join(' · ') };
    }
    if (!first.ok || primaryRestored === false || storage.name !== PROFILE || welcomeTabs || (otherRestored === false && proof.version !== '1.36.0') ||
        (other && (manifestAt().version !== proof.version || !fileParity(ext, proof.extract)))) {
      throw new Error('Opgraderingsmåling: kald, version, profil, velkomst eller session afviger.');
    }
    if (ctx.scenario === 'reload') {
      const reason = reasonObserver && await Promise.race([
        reasonObserver.result, wait(5_000, null, { signal, ref: false }),
      ]);
      record('reload-onInstalled', { reason, status: reason ? 'MÅLT' : 'UMÅLT',
        ...(reason ? {} : { cause: !reasonObserver ? 'debuggeren blev ikke koblet på'
          : reasonObserver.problems.join(' · ') || 'ingen fejl set i debuggeren' }) });
      if (!reason) return { complete: false, detail: 'Reload målte version og session. onInstalled blev ikke observeret.' };
      if (reason !== 'update') throw new Error(`Reload: onInstalled meldte reason=${reason}`);
      return { complete: true, detail: 'Reload målte reason=update, bevaret profil og session samt første kald' };
    }
    return { complete: true, detail: otherRestored
      ? 'CLI opdaterede filerne, første kald lykkedes og den øvrige session blev bevaret'
      : 'CLI opdaterede filerne og første kald lykkedes. Tab af den øvrige session blev observeret.' };
  } finally {
    process.removeListener('SIGINT', interrupt);
    process.removeListener('SIGTERM', interrupt);
    reasonObserver?.close();
    welcomeObserver?.close();
    local.close();
    local.closeAllConnections();
    await Promise.all([...children].map(proc => stopOwned(proc)));
  }
}
