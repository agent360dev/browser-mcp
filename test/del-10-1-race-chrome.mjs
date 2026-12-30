import './del-10-1-mirrors.mjs';
/**
 * Del 10.1 (round 6, the reader's run) in isolated Chrome: the page goes silent BETWEEN the question «do you answer?» and the next call to it (the lookup,
 * the reading or the drawing). browser_ask_user, browser_fill_secret and browser_secret_to_keychain must still answer within 3 s, truthfully; what
 * goes on late does nothing; and the raw text of an error of Chrome's never reaches the agent.
 * The keychain is the stand-in (test/hjaelp/noeglering-attrap-forlaesning.mjs); no card is ever approved here (no Fill, Save or Replace).
 * Run: node scripts/flow-isoleret.mjs --koer test/del-10-1-race-chrome.mjs
 */
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { kraevParret, EXIT_IKKE_PARRET } from './flow/parring-chrome.mjs';

const ROD = dirname(dirname(fileURLToPath(import.meta.url)));
if (!process.env.BROWSER_MCP_EXTENSION_ID || !process.env.BROWSER_MCP_BASE_PORT) {
  console.log('IKKE MAALT: node scripts/flow-isoleret.mjs --koer test/del-10-1-race-chrome.mjs');
  process.exit(2);
}
const vent = (ms) => new Promise((r) => setTimeout(r, ms));
const VALUE = 'made-up-MARKER-7731-abcd';
const ERROR_MARKER = 'made-up-ERROR-MARKER-93847';
// The page opens the box itself: a script of the agent would mark the document, and the secret tools would refuse for that reason instead.
const SIDE = (box) => `<!doctype html><title>cards</title><label for="felt">Name</label><input id="felt"> <p>Shown once: <span id="shown">${VALUE}</span></p>
<script>${box ? 'setTimeout(() => confirm("Unknown dialog"), 2500);' : ''}</script>`;
const web = createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(SIDE(req.url === '/box')); });
await new Promise((r) => web.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${web.address().port}`;

const mappe = realpathSync(mkdtempSync(join(tmpdir(), 'bmcp-race-')));
const STATE = join(mappe, 'fake-keychain.json'), LOG = join(mappe, 'fake-keychain.log');
let log = '', buf = '', n = 0;
const venter = new Map();
const srv = spawn(process.execPath, ['--import', pathToFileURL(join(ROD, 'test/hjaelp/noeglering-attrap-forlaesning.mjs')).href, join(ROD, 'mcp-server', 'index.js')], { cwd: mappe, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, SV_ATTRAP_STATE: STATE, SV_ATTRAP_LOG: LOG } });
srv.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
  let m; try { m = JSON.parse(l); } catch { continue; } if (m.id != null && venter.has(m.id)) { venter.get(m.id)(m); venter.delete(m.id); } } });
srv.stderr.on('data', (d) => { log += String(d); });
const rpc = (method, params, ms = 120000) => new Promise((ok, fejl) => { const id = ++n; venter.set(id, ok);
  setTimeout(() => { if (venter.delete(id)) fejl(new Error(`${method}: timeout`)); }, ms).unref();
  srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
async function kald(navn, args = {}) {
  const r = await rpc('tools/call', { name: navn, arguments: args });
  const tekst = r.result?.content?.map((c) => c.text ?? '').join('\n') ?? '';
  let data = null; try { data = JSON.parse(tekst); } catch { /* a text answer */ }
  return { fejl: Boolean(r.result?.isError || data?.ok === false), tekst, data };
}
const WebSocket = createRequire(join(ROD, 'mcp-server/index.js'))('ws');
async function worker(expression) {
  const targets = await (await fetch(`http://127.0.0.1:${process.env.FLOW_CDP_PORT}/json/list`)).json();
  const target = targets.find(t => t.type === 'service_worker' && t.url.includes(process.env.BROWSER_MCP_EXTENSION_ID));
  if (!target) throw new Error('own worker missing');
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    const timer = setTimeout(() => { ws.terminate(); reject(new Error('worker timeout')); }, 5000);
    ws.on('open', () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } })));
    ws.on('error', e => { clearTimeout(timer); reject(e); });
    ws.on('message', raw => { const m = JSON.parse(String(raw)); if (m.id !== 1) return;
      clearTimeout(timer); ws.close();
      if (m.error || m.result?.exceptionDetails) reject(new Error(JSON.stringify(m)));
      else resolve(m.result?.result?.value);
    });
  });
}
const domme = [];
const dom = (navn, ok, detalje) => { domme.push(ok); console.log(`  ${ok ? '✓' : '✗'} ${navn} | ${detalje}`); };
const kort = (r) => String(r.tekst).replace(/\s+/g, ' ').slice(0, 260);
let kode = 0;
try {
  rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'dialog-aaben-159', version: '0' } });
  srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  rpc('tools/call', { name: 'browser_list_tabs', arguments: {} }).catch(() => {});
  for (let i = 0; i < 80 && !/extension connected/i.test(log); i++) await vent(500);
  if (!/extension connected/i.test(log)) throw new Error('the extension did not connect in 40 s');
  kraevParret('dialog-aaben-159', await kald('browser_list_tabs', {}));
  await kald('browser_navigate', { url: BASE + '/anchor', new_tab: true });
  const ASK = ['browser_ask_user', { message: 'Which one?', fields: [{ name: 'x', label: 'X' }], timeout: 60000 }];
  const FILL = ['browser_fill_secret', { selector: '#felt', reason: 'Log in to the test page' }];
  const KEYCHAIN = ['browser_secret_to_keychain', { selector: '#shown', service: 'del-10-1', account: 'test' }];
  // ask_user has made the tab active and posted its notification by then, so it says so; the secret tools have shown nothing at all.
  const TRUE_NOTE = { browser_ask_user: /before the question was drawn.*The user has not seen the question in the page\./, browser_fill_secret: /Nothing was shown\. Nothing was filled\./, browser_secret_to_keychain: /Nothing was shown\. Nothing was saved\./ };
  const state = () => worker(`(async () => JSON.stringify({ asks: pendingAsks.size, secret: hemmelighed ? hemmelighed.tilstand : null, badge: await chrome.action.getBadgeText({}), notes: Object.keys(await chrome.notifications.getAll()).length }))()`).then(JSON.parse);
  const nothing = (s) => s.asks === 0 && s.secret === null && !['!', 'KEY'].includes(s.badge) && s.notes === 0;
  const close = (id) => worker(`chrome.tabs.remove(${id}).then(() => true, () => true)`);
  const open = async () => {
    const nav = await kald('browser_navigate', { url: BASE + '/free', new_tab: true });
    if (!nav.data?.tab_id) throw new Error('no tab: ' + kort(nav));
    await kald('browser_switch_tab', { tab_id: nav.data.tab_id });   // Chrome opens no confirm in a background tab
    await worker(`debuggerForceDetach(${nav.data.tab_id}); true`);
    return nav.data.tab_id;
  };
  const release = () => worker(`(() => { chrome.scripting.executeScript = globalThis.raceReal || chrome.scripting.executeScript; for (const a of [...pendingAsks.values()]) a.finish({ acknowledged: false, action: 'timeout', values: {} }); if (hemmelighed) afsluttHemmelig(hemmelighed, hemmeligSvarFraKode('secret-expired')); return true; })()`);
  // Scheduling only: the real call named by `after` has answered, but its result is handed on after a real timer of the page has opened a confirm, or
  // has made the page busy. The extension's own functions are not changed.
  const SILENCE = { dialog: "() => { setTimeout(() => confirm('Dialog after the question'), 0); }", busy: '() => { setTimeout(() => { const end = Date.now() + 4500; while (Date.now() < end); }, 0); }' };
  const arm = (id, after, kind) => worker(`(() => {
    globalThis.raceReal ||= chrome.scripting.executeScript.bind(chrome.scripting);
    globalThis.raceArmed = false; globalThis.raceScripts = [];
    chrome.scripting.executeScript = async (o) => {
      const name = (o.func?.name || 'other') + (/Felt$/.test(o.func?.name || '') ? ':' + o.args[0] : '');
      raceScripts.push(name);
      const result = await raceReal(o);
      if (name === '${after}' && !raceArmed) {
        raceArmed = true;
        await raceReal({ target: { tabId: ${id} }, func: ${SILENCE[kind]}, injectImmediately: true });
        await new Promise((r) => setTimeout(r, 200));
      }
      return result;
    };
    return true;
  })()`);
  const armed = () => worker('JSON.stringify([raceArmed, raceScripts])').then(JSON.parse);
  const honest = (method, r) => r.data?.error === 'tab-not-responding' && r.data.sent === false && TRUE_NOTE[method].test(r.data.note)
    && !/"(ok|filled|saved|acknowledged)": ?true/.test(r.tekst) && !r.tekst.includes(VALUE);
  const measure = async (method, args) => {
    const start = Date.now();
    const r = await Promise.race([kald(method, args), vent(4000).then(() => ({ tekst: 'NO ANSWER in 4 s', data: null }))]);
    return { r, ms: Date.now() - start };
  };

  // 1. A real dialog between the question and the next call.
  for (const [name, [method, args], after, next] of [
    ['the drawing', ASK, 'sideSvarer', 'renderAskPrompt'],
    ['the drawing, question of 1 s', [ASK[0], { ...ASK[1], timeout: 1000 }], 'sideSvarer', 'renderAskPrompt'],
    ['the lookup', FILL, 'sideSvarer', 'hemmeligtFelt:find'],
    ['the lookup', KEYCHAIN, 'sideSvarer', 'noegleriFelt:find'],
    ['the reading', KEYCHAIN, 'noegleriFelt:find', 'noegleriFelt:laes'],
  ]) {
    const id = await open();
    await arm(id, after, 'dialog');
    const { r, ms } = await measure(method, args);
    const [was, scripts] = await armed();
    await vent(100);   // the notification is removed right after the answer
    const s = await state();
    dom(`dialog before ${name}: ${method} had sent it`, was && scripts.includes(next), scripts.join());
    dom(`dialog before ${name}: ${method} answers under 3000 ms, and truthfully`, ms < 3000 && honest(method, r), `${ms} ms | ${kort(r)}`);
    dom(`dialog before ${name}: ${method} has cleaned up`, nothing(s), JSON.stringify(s));
    await close(id);
    await release();
  }

  // 2. A page that wakes again: what goes on late draws nothing, shows no card, and fills nothing, also when the person would tap Fill at once.
  for (const [method, args] of [ASK, FILL, KEYCHAIN]) {
    const id = await open();
    await arm(id, 'sideSvarer', 'busy');
    const start = Date.now();
    const { r, ms } = await measure(method, args);
    dom(`page wakes later: ${method} answers under 3000 ms, and truthfully`, ms < 3000 && honest(method, r), `${ms} ms | ${kort(r)}`);
    await vent(Math.max(0, start + 5600 - Date.now()));
    const card = await worker(`(async () => { HEMMELIG.spaerreMs = 0; const k = (await hemmeligPopup({ op: 'status' })).kort; if (k && ${method === 'browser_fill_secret'}) { await new Promise((r) => setTimeout(r, Math.max(0, k.spaerretIndtil - Date.now()) + 20)); await hemmeligPopup({ op: 'udfyld', id: k.id, vaerdi: 'made-up-late' }); } return Boolean(k); })()`);
    const page = await worker(`raceReal({ target: { tabId: ${id} }, func: () => [document.getElementById('felt').value, globalThis.__a360Asks ? globalThis.__a360Asks.size : 0].join() }).then((r) => r[0].result)`);
    const s = await state();
    dom(`page wakes later: ${method} does nothing more`, !card && page === ',0' && nothing(s), `card=${card} field,cards = ${page} ${JSON.stringify(s)}`);
    await close(id);
    await release();
  }

  // 3. The question to the page is refused with a text that holds a secret: a refusal is an answer, the card comes, and the text goes nowhere.
  for (const [method, args] of [[ASK[0], { ...ASK[1], timeout: 1000 }], FILL, KEYCHAIN]) {
    const id = await open();
    await worker(`(() => { globalThis.raceReal ||= chrome.scripting.executeScript.bind(chrome.scripting);
      chrome.scripting.executeScript = (o) => (o.func?.name === 'sideSvarer' ? Promise.reject(new Error('${ERROR_MARKER}')) : raceReal(o)); return true; })()`);
    const waiting = measure(method, args);
    await vent(600);
    const s = await state();
    if (method !== 'browser_ask_user') await release();   // nobody approves
    const { r } = await waiting;
    dom(`refused question: ${method} still shows its card`, method === 'browser_ask_user' ? s.asks === 1 : s.secret === 'klar', JSON.stringify(s));
    dom(`refused question: ${method} does not pass the text on`, Boolean(r.data) && !r.tekst.includes(ERROR_MARKER) && !log.includes(ERROR_MARKER), kort(r));
    await close(id);
    await release();
  }
  const lines = existsSync(LOG) ? readFileSync(LOG, 'utf8') : '';
  dom('the stand-in keychain was asked, and never told to write', /find-generic-password/.test(lines) && !/add-generic-password/.test(lines) && !existsSync(STATE), `${lines.split('\n').filter(Boolean).length} command(s)`);
  if (domme.some(d => !d)) kode = 1;
  console.log(`\nRACE: ${domme.filter(Boolean).length} OK · ${domme.filter(d => !d).length} FAIL`);
} catch (e) {
  console.log((e.ikkeParret ? '⛔ IKKE-PARRET: ' : '✗ the probe threw: ') + e.message);
  console.log(log.split('\n').slice(-6).join('\n'));
  kode = e.ikkeParret ? EXIT_IKKE_PARRET : 3;
} finally {
  srv.kill('SIGTERM');
  web.closeAllConnections?.();
  web.close();
  setTimeout(() => { srv.kill('SIGKILL'); process.exit(kode); }, 900);
}
