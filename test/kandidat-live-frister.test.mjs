import './hjaelp/ens-extension.mjs';
// Live-prøven på en langsom maskine: et svar fra Chrome, der er sent eller fejler én gang, må ikke vælte forløbet, og et svar,
// der aldrig kommer, skal stadig stoppe det med den rigtige besked. prove() køres uændret mod en attrap af Chrome (HTTP og
// WebSocket på 127.0.0.1). Kun opslaget efter den installerede Chrome er byttet ud, i en midlertidig kopi. Ingen browser startes.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = fileURLToPath(new URL('..', import.meta.url));
const posix = process.platform === 'win32' ? { skip: 'driveren kræver POSIX' } : {};
// Driveren selv kræver indbygget WebSocket (Node 22) og afviser at køre ved siden af en åben Google Chrome.
const chromeOpen = process.platform === 'darwin' && /\/Google Chrome$/m.test(execFileSync('/bin/ps', ['-axo', 'comm='], { encoding: 'utf8' }));
const whole = posix.skip ? posix : !globalThis.WebSocket ? { skip: 'driveren kræver Node 22 (indbygget WebSocket)' }
  : chromeOpen ? { skip: 'Google Chrome er åben på maskinen' } : {};
const ID = 'a'.repeat(32);

// Hver nøgle i PLAN er en liste af udfald, ét pr. kald; det sidste gentages. 'liste' tæller først, når registeret har svaret.
const FAKE = ws => `#!${process.execPath}
const { WebSocketServer } = require(${JSON.stringify(ws)});
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const plan = JSON.parse(process.env.PLAN), seen = {};
const profile = process.argv.find(a => a.startsWith('--user-data-dir=')).slice(16);
let port, ext, registered = false, open = false;
const next = key => { const n = seen[key] = (seen[key] ?? 0) + 1; const l = plan[key] ?? ['ok']; return l[Math.min(n, l.length) - 1]; };
const target = (type, url, name) => ({ type, url, webSocketDebuggerUrl: 'ws://127.0.0.1:' + port + '/devtools/page/' + name });
const server = http.createServer((req, res) => {
  const send = body => res.end(JSON.stringify(body));
  if (req.url === '/json/version') return send({ Browser: 'Chrome/159.0.0.1', webSocketDebuggerUrl: 'ws://127.0.0.1:' + port + '/devtools/browser/attrap' });
  if (req.url.startsWith('/json/new')) { open = true; return send({}); }
  if (registered && next('liste') === 'fejl') { res.statusCode = 500; return send({}); }
  send([...(open ? [target('page', 'chrome://extensions/', 'ext')] : []), ...(ext ? [
    target('service_worker', 'chrome-extension://${ID}/background.js', 'worker'),
    target('page', 'https://browsermcp.dev/welcome/', 'velkomst')] : [])]);
});
new WebSocketServer({ server }).on('connection', socket => socket.on('message', data => {
  const { id, method, params } = JSON.parse(data);
  const reply = body => socket.send(JSON.stringify({ id, ...body }));
  if (method === 'Extensions.loadUnpacked') { ext = params.path; return reply({ result: { id: '${ID}' } }); }
  const value = v => reply({ result: { result: { value: v } } });
  const e = params.expression;
  if (e.includes('inDeveloperMode')) return value(true);
  const [key, answer] = e.includes('getExtensionsInfo') ? ['register', [{ id: '${ID}', path: ext }]]
    : e.includes('getManifest') ? ['worker', JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json')))] : ['side', 'Velkommen'];
  const outcome = next(key);
  if (outcome === 'aldrig') return;
  if (outcome === 'fejl') return reply({ error: { message: 'Target closed (attrap)' } });
  if (key === 'register') registered = true;
  if (outcome === 'dobbelt') return value([...answer, ...answer]);
  setTimeout(() => value(answer), outcome === 'sent' ? 3000 : 0);
}));
server.listen(0, '127.0.0.1', () => { port = server.address().port; fs.writeFileSync(path.join(profile, 'DevToolsActivePort'), port + '\\n/x'); });
`;

function prepare(root) {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  cpSync(join(repo, 'scripts'), join(root, 'scripts'), { recursive: true });
  cpSync(join(repo, 'test/flow'), join(root, 'test/flow'), { recursive: true });
  const chrome = join(root, 'attrap');
  writeFileSync(chrome, FAKE(createRequire(join(repo, 'mcp-server/package.json')).resolve('ws')));
  chmodSync(chrome, 0o755);
  writeFileSync(join(root, 'scripts/ren-installation-lib.mjs'), `export const findChrome = () => ${JSON.stringify(chrome)};\n`);
  const driver = import(pathToFileURL(join(root, 'scripts/kandidat-live/live.mjs')));
  Object.defineProperty(process, 'platform', { ...platform, value: 'darwin' });
  after(() => {
    Object.defineProperty(process, 'platform', platform);
    rmSync(root, { recursive: true, force: true });
  });
  return driver;
}

// Mangler Node 22, springes hver prøve over ved navn. Springes hele gruppen over, ser det ud, som om de otte prøver er fjernet.
describe('prove() mod en langsom Chrome', { concurrency: true, timeout: 45000 }, () => {
  const proev = (name, run) => test(name, whole, run);
  const root = whole.skip ? null : realpathSync(mkdtempSync(join(tmpdir(), 'kf-')));
  const driver = whole.skip ? null : prepare(root);

  let number = 0;
  async function run(plan) {
    const { prove } = await driver;
    const own = join(root, `k${number += 1}`);
    const extract = join(own, 'ext');
    mkdirSync(extract, { recursive: true });
    writeFileSync(join(extract, 'manifest.json'), JSON.stringify({ name: 'Attrap', version: '1.38.0', background: { service_worker: 'background.js' } }));
    for (let attempt = 0; ; attempt += 1) {
      const dir = join(own, `d${attempt}`);
      mkdirSync(dir);
      const steps = [];
      const began = Date.now();
      // Kandidatserveren findes ikke her: når forløbet frem til den, er alle browsertrin før den bestået.
      const error = await prove({ ctx: { scenario: 'frisk', 'ci-run': '1-1' }, dir, base: null,
        env: { HOME: dir, PATH: process.env.PATH, PLAN: JSON.stringify(plan) }, proof: { extract, version: '1.38.0' },
        candidate: { server: join(dir, 'mangler'), version: '1.38.0' }, record: step => steps.push(step), fileParity: () => true,
      }).then(() => null, e => e);
      // De faste porte 9876-9895 kan være i brug et øjeblik af en anden prøve.
      if (/er optaget/.test(error?.message) && attempt < 100) { await wait(300); continue; }
      return { error, steps, ms: Date.now() - began };
    }
  }
  const passes = async plan => {
    const { error, steps } = await run(plan);
    assert.match(error.message, /^Kandidatserver: /);
    assert.deepEqual(steps, ['indlæs', 'indlæst', 'velkomst']);
  };

  proev('registreringens første svar kommer efter 3 s', () => passes({ register: ['sent', 'ok'] }));
  proev('registreringens første svar fejler', () => passes({ register: ['fejl', 'ok'] }));
  proev('mållisten fejler én gang, mens den indlæste worker findes', () => passes({ liste: ['fejl', 'ok'] }));
  proev('kildestien kontrolleres efter indlæsning: første svar fejler', () => passes({ register: ['ok', 'fejl', 'ok'] }));
  proev('worker og velkomst svarer efter 3 s', () => passes({ worker: ['sent'], side: ['sent'] }));

  proev('registeret svarer aldrig: stopper inden for trinnet med trin og årsag', async () => {
    const { error, steps, ms } = await run({ register: ['aldrig'] });
    assert.match(error.message, /^Chrome: registrering fra præcis kildesti: timeout efter 15s · Runtime\.evaluate: ingen svar/);
    assert.deepEqual(steps, ['indlæs']);
    assert(ms < 25000, `stoppede først efter ${ms} ms`);
  });
  proev('registeret fejler hver gang: Chromes egen fejl står i beskeden', async () => {
    const { error } = await run({ register: ['fejl'] });
    assert.match(error.message, /registrering fra præcis kildesti: .*Target closed \(attrap\)/);
  });
  proev('to udvidelser fra samme kildesti er et svar og stopper straks', async () => {
    const { error, ms } = await run({ register: ['dobbelt', 'ok'] });
    assert.match(error.message, /tvetydigt/);
    assert(ms < 10000, `stoppede først efter ${ms} ms`);
  });
});

describe('driveren stopper kun sine egne programmer', { ...posix, timeout: 45000 }, () => {
  if (posix.skip) return;
  const stopOwned = async (...args) => (await import('../scripts/kandidat-live/live.mjs')).stopOwned(...args);

  test('et program, der lige er afsluttet og endnu ikke hentet, vælter ikke forløbet', async () => {
    const { stopOwned: stop } = await import('../scripts/kandidat-live/live.mjs');
    const proc = spawn(process.execPath, ['-e', ''], { detached: true, stdio: 'ignore' });
    // Alt her er synkront, så Node kan ikke hente processen imens: den står som afsluttet (Z), når signalet sendes.
    const state = () => execFileSync('/bin/ps', ['-o', 'stat=', '-p', String(proc.pid)], { encoding: 'utf8' });
    for (const end = Date.now() + 20000; !state().includes('Z');) assert(Date.now() < end, 'programmet sluttede ikke');
    assert.equal(proc.exitCode, null);
    const sent = [];
    await stop(proc, { kill: (pid, name) => { sent.push(name); process.kill(pid, name); } });
    assert.equal(sent.filter(name => name !== 0).length, 1, 'intet stopsignal, når programmet er hentet');
    assert.equal(proc.exitCode, 0);
    sent.length = 0;
    const refuse = (pid, name) => { sent.push(name); throw Object.assign(new Error('kill EPERM'), { code: 'EPERM' }); };
    await assert.rejects(stop(proc, { kill: refuse, seconds: 0.2 }), { code: 'EPERM' }, 'noget i gruppen, vi ikke må stoppe, skjules ikke');
    assert.equal(sent.filter(name => name !== 0).length, 1);
  });

  test('et ægte afslag stopper forløbet, og et program i gang bliver stoppet', async () => {
    const proc = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });
    let calls = 0;
    const refuse = code => () => { calls += 1; throw Object.assign(new Error(`kill ${code}`), { code }); };
    await assert.rejects(stopOwned(proc, { kill: refuse('EPERM'), seconds: 0.2 }), { code: 'EPERM' });
    calls = 0;
    await assert.rejects(stopOwned(proc, { kill: refuse('EINVAL') }), { code: 'EINVAL' });
    assert.equal(calls, 1, 'andre fejl prøves ikke igen');
    assert.equal(proc.signalCode, null);
    await stopOwned(proc);
    assert.equal(proc.signalCode, 'SIGKILL');
  });
});

describe('udvidelsens lager og onInstalled', { ...posix, concurrency: true, timeout: 45000 }, () => {
  if (posix.skip) return;
  const page = 'http://127.0.0.1:8000/anden';
  async function session(readStorage) {
    const { keepCliSession } = await import('../scripts/kandidat-live/live.mjs');
    const alive = { pid: 4711, exitCode: null, signalCode: null };
    return keepCliSession({
      server: async () => ({ proc: alive, port: 9877, call: async () => ({ data: { tabs: [{ id: 47, url: page }] } }) }),
      base: {}, navigate: async () => ({ id: 47, url: page }), readStorage, targets: async () => [{ type: 'page', url: page }],
      lib: { dataOf: r => r.data, answerOk: () => true }, record: () => {}, chrome: alive, signal: new AbortController().signal,
    });
  }
  const stored = { sessions: { 9877: { tabIds: [47] } } };

  test('lageret fejler én gang før og én gang efter opgraderingen', async () => {
    let n = 0;
    const kept = await session(async () => { if (++n % 2) throw new Error('Target closed (attrap)'); return stored; });
    assert.equal((await kept.after(true)).preserved, true);
  });
  test('lageret svarer aldrig efter opgraderingen: UMÅLT med årsag, ikke et gæt', async () => {
    let broken = false;
    const kept = await session(async () => { if (broken) throw new Error('Target closed (attrap)'); return stored; });
    broken = true;
    const result = await kept.after(true);
    assert.equal(result.preserved, null);
    assert.match(result.storageError, /timeout efter 10s · Target closed \(attrap\)/);
  });
  test('lageret fejler hver gang før opgraderingen: stopper med årsagen', () =>
    assert.rejects(session(async () => { throw new Error('Target closed (attrap)'); }), /særskilte sessions lager: .*Target closed/));

  const url = `chrome-extension://${ID}/background.js`;
  // `answers[metode/session]`: 'fejl', 'aldrig' eller en forsinkelse i ms.
  async function observe(answers) {
    const { observeReason } = await import('../scripts/kandidat-live/reload-reason.mjs');
    const { createHash } = await import('node:crypto');
    const socket = new EventEmitter();
    const publish = body => socket.emit('message', JSON.stringify(body));
    socket.close = () => socket.emit('close');
    socket.send = bytes => {
      const { id, method, params, sessionId } = JSON.parse(bytes);
      const answer = answers[`${method}/${sessionId ?? params.sessionId}`] ?? 0;
      if (answer === 'aldrig') return;
      if (answer === 'fejl') return void queueMicrotask(() => publish({ id, error: { message: 'No session with given id' } }));
      const result = { 'Debugger.setBreakpointByUrl': { breakpointId: 'b' }, 'Debugger.getScriptSource': { scriptSource: 'kilde' },
        'Debugger.evaluateOnCallFrame': { result: { value: 'update' } } }[method] ?? {};
      setTimeout(() => {
        publish({ id, result });
        if (method === 'Runtime.runIfWaitingForDebugger') publish({ method: 'Debugger.paused', sessionId,
          params: { hitBreakpoints: ['b'], callFrames: [{ callFrameId: 'k', location: { scriptId: 's' } }] } });
      }, answer);
    };
    const observer = await observeReason(socket, { lineNumber: 2, url, sha256: createHash('sha256').update('kilde').digest('hex') },
      new AbortController().signal);
    const attach = (sessionId, waitingForDebugger) => publish({ method: 'Target.attachedToTarget',
      params: { sessionId, waitingForDebugger, targetInfo: { type: 'service_worker', url } } });
    attach('gammel', false);
    await wait(50);
    attach('ny', true);
    const reason = await Promise.race([observer.result, wait(5000, 'intet')]);
    observer.close();
    return { reason, problems: observer.problems };
  }
  test('den gamle worker forsvinder under Reload: kandidatens reason måles stadig', async () => {
    assert.equal((await observe({ 'Target.detachFromTarget/gammel': 'fejl' })).reason, 'update');
  });
  test('debuggeren svarer efter 3 s: reason måles', async () => {
    assert.equal((await observe({ 'Debugger.enable/ny': 3000 })).reason, 'update');
  });
  test('reason kan ikke læses: intet svar opfindes, og kommandoen står i årsagen', async () => {
    const { reason, problems } = await observe({ 'Debugger.evaluateOnCallFrame/ny': 'fejl' });
    assert.equal(reason, 'intet');
    assert.match(problems[0], /^pauset worker: .*Debugger\.evaluateOnCallFrame/);
  });
});
