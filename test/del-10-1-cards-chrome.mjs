import './del-10-1-mirrors.mjs';
/**
 * Del 10.1 (NYT2) in isolated Chrome: browser_ask_user, browser_fill_secret and browser_secret_to_keychain behind a dialog that opened while nothing
 * listened (UNKNOWN) - each must answer within 3 s, truthfully, with nothing shown, filled or saved. A card that IS shown keeps its long deadline.
 * The keychain is the stand-in (test/hjaelp/noeglering-attrap-forlaesning.mjs); no card is ever approved here (no Fill, Save or Replace).
 * Run: node scripts/flow-isoleret.mjs --koer test/del-10-1-cards-chrome.mjs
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
  console.log('IKKE MAALT: node scripts/flow-isoleret.mjs --koer test/del-10-1-cards-chrome.mjs');
  process.exit(2);
}
const vent = (ms) => new Promise((r) => setTimeout(r, ms));
const VALUE = 'made-up-MARKER-7731-abcd';
// The page opens the box itself: a script of the agent would mark the document, and the secret tools would refuse for that reason instead.
const SIDE = (box) => `<!doctype html><title>cards</title><label for="felt">Name</label><input id="felt"> <p>Shown once: <span id="shown">${VALUE}</span></p>
<script>${box ? 'setTimeout(() => confirm("Unknown dialog"), 2500);' : ''}</script>`;
const web = createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(SIDE(req.url === '/box')); });
await new Promise((r) => web.listen(22006, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${web.address().port}`;

const mappe = realpathSync(mkdtempSync(join(tmpdir(), 'bmcp-cards-')));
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
  const CALLS = [
    ['browser_ask_user', { message: 'Which one?', fields: [{ name: 'x', label: 'X' }], timeout: 6000 }],
    ['browser_fill_secret', { selector: '#felt', reason: 'Log in to the test page' }],
    ['browser_secret_to_keychain', { selector: '#shown', service: 'del-10-1', account: 'test' }],
  ];
  const TRUE_NOTE = { browser_ask_user: /Nothing was shown to the user\./, browser_fill_secret: /Nothing was shown\. Nothing was filled\./, browser_secret_to_keychain: /Nothing was shown\. Nothing was saved\./ };
  // What the extension shows or holds right now. No card, no mark on the icon, no notification = nothing was shown.
  const shown = () => worker(`(async () => JSON.stringify({ asks: pendingAsks.size, secret: hemmelighed ? hemmelighed.tilstand : null, badge: await chrome.action.getBadgeText({}), notes: Object.keys(await chrome.notifications.getAll()).length }))()`).then(JSON.parse);
  const nothing = (s) => s.asks === 0 && s.secret === null && !['!', 'KEY'].includes(s.badge) && s.notes === 0;
  const page = (id) => worker(`chrome.scripting.executeScript({ target: { tabId: ${id} }, func: () => [document.getElementById('felt').value, globalThis.__a360Asks ? globalThis.__a360Asks.size : 0].join() }).then(r => r[0].result)`);
  const close = (id) => worker(`chrome.tabs.remove(${id}).then(() => true, () => true)`);
  const open = async (path) => {
    const nav = await kald('browser_navigate', { url: BASE + path, new_tab: true });
    if (!nav.data?.tab_id) throw new Error('no tab: ' + kort(nav));
    await kald('browser_switch_tab', { tab_id: nav.data.tab_id });   // Chrome opens no confirm in a background tab
    await worker(`debuggerForceDetach(${nav.data.tab_id}); true`);
    return nav.data.tab_id;
  };
  const busy = (id, ms) => worker(`chrome.scripting.executeScript({ target: { tabId: ${id} }, args: [${ms}], func: (ms) => { setTimeout(() => { const end = Date.now() + ms; while (Date.now() < end); }, 100); } }).then(() => true)`);
  const release = () => worker(`(() => { for (const a of [...pendingAsks.values()]) a.finish({ acknowledged: false, action: 'timeout', values: {} }); if (hemmelighed) afsluttHemmelig(hemmelighed, hemmeligSvarFraKode('secret-expired')); return true; })()`);
  const honest = (method, r) => r.data?.error === 'tab-not-responding' && r.data.sent === false && TRUE_NOTE[method].test(r.data.note)
    && !/"(ok|filled|saved|acknowledged)": true/.test(r.tekst) && !r.tekst.includes(VALUE);

  for (const [method, args] of CALLS) {
    // 1. The unknown box.
    let id, known, silent;
    for (let attempt = 0; attempt < 4 && !(known === false && silent === true); attempt++) {
      if (id) await close(id);
      id = await open('/box');
      await vent(3000);
      known = await worker(`Boolean(staaendeBoks(${id}))`);
      silent = await worker(`Promise.race([chrome.scripting.executeScript({ target: { tabId: ${id} }, func: () => true, injectImmediately: true }).then(() => false, () => false), new Promise(r => setTimeout(() => r(true), 300))])`);
    }
    dom(`unknown precondition: ${method}`, known === false && silent === true, `known=${known} silent=${silent}`);
    let start = Date.now();
    // Without the rule the call would hold on for minutes: the measuring stops after 6 s, and the tab is closed.
    let r = await Promise.race([kald(method, args), vent(6000).then(() => ({ tekst: 'NO ANSWER in 6 s', data: null }))]);
    let ms = Date.now() - start;
    let s = await shown();
    dom(`unknown box: ${method} under 3000 ms`, ms < 3000, `${ms} ms | ${kort(r)}`);
    dom(`unknown box: ${method} says the page does not answer, and nothing was shown, filled or saved`, honest(method, r), kort(r));
    dom(`unknown box: ${method} showed nothing`, nothing(s), JSON.stringify(s));
    await close(id);
    await release();

    // 2. A page that is only busy: the same answer, nothing reaches the page afterwards, and the next call shows its card.
    id = await open('/free');
    await busy(id, 4500);
    await vent(200);
    start = Date.now();
    r = await Promise.race([kald(method, args), vent(6000).then(() => ({ tekst: 'NO ANSWER in 6 s', data: null }))]);
    ms = Date.now() - start;
    dom(`busy page: ${method} under 3000 ms, and truthful`, ms < 3000 && honest(method, r), `${ms} ms | ${kort(r)}`);
    await vent(Math.max(0, start + 5200 - Date.now()));
    const p = await page(id);
    s = await shown();
    dom(`busy page: ${method} left nothing in the page or on the icon`, p === ',0' && nothing(s), `field,cards = ${p} ${JSON.stringify(s)}`);

    await release();

    // 3. The card that IS shown: it stays past 3 s, also when the page then goes silent, and ends by its own deadline or the person.
    let answer = null;
    start = Date.now();
    const waiting = kald(method, args).then((x) => { answer = x; ms = Date.now() - start; return x; });
    await vent(1000);
    s = await shown();
    dom(`shown card: ${method} shows it`, !answer && (method === 'browser_ask_user' ? s.asks === 1 && s.badge === '!' : s.secret === 'klar' && s.badge === 'KEY'), JSON.stringify(s) + (answer ? kort(answer) : ''));
    await busy(id, 2800);
    await vent(3400);
    s = await shown();
    dom(`shown card: ${method} still waits after 4.4 s, with 2.8 s of silence from the page`, !answer && (s.asks === 1 || s.secret === 'klar'), JSON.stringify(s) + (answer ? kort(answer) : ''));
    if (method !== 'browser_ask_user') await worker(`afsluttHemmelig(hemmelighed, hemmeligSvarFraKode('secret-expired'))`);   // nobody approves
    r = await Promise.race([waiting, vent(8000).then(() => ({ tekst: 'NO ANSWER', data: null }))]);
    dom(`shown card: ${method} ends by its own deadline`, method === 'browser_ask_user' ? r.data?.action === 'timeout' && ms >= 5900 : r.data?.error === 'secret-expired', `${ms} ms | ${kort(r)}`);
    await close(id);
  }
  const lines = existsSync(LOG) ? readFileSync(LOG, 'utf8') : '';
  dom('the stand-in keychain was asked, and never told to write', /find-generic-password/.test(lines) && !/add-generic-password/.test(lines) && !existsSync(STATE), `${lines.split('\n').filter(Boolean).length} command(s)`);
  if (domme.some(d => !d)) kode = 1;
  console.log(`\nCARDS: ${domme.filter(Boolean).length} OK · ${domme.filter(d => !d).length} FAIL`);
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
