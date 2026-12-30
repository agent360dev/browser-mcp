import './del-10-1-mirrors.mjs';
/**
 * Del 10.1 in isolated Chrome: open dialogs, explicit choices, invalid actions,
 * HTTP Basic auth navigation, concurrent closes and session teardown.
 * Only local HTTP and the isolated worker are used. No credentials are entered.
 * Run: node scripts/flow-isoleret.mjs --koer test/del-10-1-dialog-chrome.mjs
 */
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { kraevParret, EXIT_IKKE_PARRET } from './flow/parring-chrome.mjs';

const ROD = dirname(dirname(fileURLToPath(import.meta.url)));
if (!process.env.BROWSER_MCP_EXTENSION_ID || !process.env.BROWSER_MCP_BASE_PORT) {
  console.log('IKKE MAALT: node scripts/flow-isoleret.mjs --koer test/flow/dialog-aaben-159.mjs');
  process.exit(2);
}
const vent = (ms) => new Promise((r) => setTimeout(r, ms));
const LOFT = 2000;   // the answer comes from the extension itself, so it never waits for the page

const SIDE = `<!doctype html><title>dialog 159</title><button id="go">Delete</button> <label for="felt">Name</label><input id="felt"> <p id="out">not asked</p>
<script>document.getElementById('go').addEventListener('click', () => setTimeout(() => {
  document.getElementById('out').textContent = 'answer: ' + confirm('Delete this item?');
}, 300));</script>`;
const authRequests = [];   // F7-LOG: when the page was asked for
const web = createServer((req, res) => { if (req.url === '/auth') { authRequests.push(Date.now()); res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="del-10-1"' }); res.end('login'); return; } res.writeHead(200, { 'content-type': 'text/html' }); res.end(SIDE); });
await new Promise((r) => web.listen(22005, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${web.address().port}`;

const mappe = realpathSync(mkdtempSync(join(tmpdir(), 'bmcp-159-')));
let log = '', buf = '', n = 0;
const venter = new Map();
const srv = spawn(process.execPath, [join(ROD, 'mcp-server', 'index.js')], { cwd: mappe, stdio: ['pipe', 'pipe', 'pipe'], env: process.env });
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
  const nav = await kald('browser_navigate', { url: BASE + '/' });
  if (nav.data?.tab_id != null) await kald('browser_switch_tab', { tab_id: nav.data.tab_id });
  await vent(300);

  const KALD = [
    ['browser_execute_script', { code: 'document.title' }], ['browser_screenshot', {}], ['browser_snapshot', {}], ['browser_get_page_content', {}], ['browser_click', { selector: '#go' }],
    ['browser_fill', { selector: '#felt', value: 'x' }], ['browser_fill', { selector: 'text=Name', value: 'x' }], ['browser_ask_user', { message: 'Delete it?' }],
  ];
  const tid = async (navn, args) => { const t = Date.now(); const r = await kald(navn, args); return { ...r, ms: Date.now() - t }; };

  // Control: without a dialog the same tools do their work (ask_user is left out, it waits for a person).
  for (const [navn, args] of KALD.filter(([n]) => !['browser_ask_user', 'browser_click'].includes(n))) {
    const r = await tid(navn, args);
    dom(`no dialog: ${navn} works`, !r.fejl, `${r.ms} ms | ${kort(r).slice(0, 120)}`);
  }
  const klik = await tid('browser_click', { selector: '#go' });
  dom('the click that opens the confirm', !klik.fejl, `${klik.ms} ms | ${kort(klik)}`);
  await vent(1200);

  for (const [navn, args] of KALD) {
    const r = await tid(navn, args);
    dom(`confirm open: ${navn} answers dialog-open under ${LOFT} ms`, r.data?.error === 'dialog-open' && r.data?.sent === false && /Delete this item/.test(r.tekst) && r.ms < LOFT, `${r.ms} ms | ${kort(r)}`);
  }
  const tabs = await kald('browser_list_tabs');
  const tabId = nav.data?.tab_id;
  if (tabId != null) {
    const sw = await tid('browser_switch_tab', { tab_id: tabId });
    dom('F1 switch_tab returns the open dialog promptly', sw.data?.dialog_open?.type === 'confirm' && sw.ms < LOFT, `${sw.ms} ms | ${kort(sw)}`);
  } else dom('F1 tab id available', false, kort(nav));
  const invalid = await tid('browser_handle_dialog', { action: 'maybe' });
  dom('F8 invalid action is rejected clearly', /invalid.action|must be.*accept|Invalid enum/i.test(invalid.tekst), kort(invalid));
  const uden = await tid('browser_handle_dialog', {});
  dom('F2 omitted action leaves confirm open', uden.data?.error === 'action-required' && uden.fejl && uden.ms < LOFT, `${uden.ms} ms | ${kort(uden)}`);
  // Clean up on the red baseline too, so remaining control cases are still measured.
  await tid('browser_handle_dialog', { action: 'dismiss' });
  await vent(500);
  const efter = await tid('browser_get_page_content', {});
  dom('the page got false', !efter.fejl && /answer: false/.test(efter.tekst), `${efter.ms} ms | ${kort(efter)}`);
  for (const [navn, args] of KALD.filter(([n]) => !['browser_ask_user', 'browser_click', 'browser_get_page_content'].includes(n))) {
    const r = await tid(navn, args);
    dom(`after dismiss: ${navn} works again`, !r.fejl, `${r.ms} ms | ${kort(r).slice(0, 120)}`);
  }
  // F7: an actual HTTP 401 opens the extension's login card; navigate away without entering any credentials.
  // F7 was red once in a full run (12.1) and never again alone. The probe only watches, in the worker of this test's own browser: the 401 as Chrome
  // reported it, navigate's owner (ejer.net), which early return basicUdfordret takes, and Fetch.authRequired. Printed when F7 fails.
  const F7_PROBE = `(() => {
    const t0 = Date.now(), log = globalThis.f7Log = []; const put = (o) => { if (log.length < 60) log.push({ ms: Date.now() - t0, ...o }); };
    const owner = (id) => { const e = dialogFaner.get(id)?.ejer; return e ? { net: e.net ?? null, basicUdloest: e.basicUdloest ?? null } : null; };
    chrome.debugger.onEvent.addListener((src, method, p) => {
      if (method === 'Network.responseReceived' && p.type === 'Document') put({ event: method, tab: src.tabId, url: p.response.url, status: p.response.status, basic: basicErBasic(p.response.headers), ejer: owner(src.tabId) });
      if (/^Fetch\\.(authRequired|requestPaused)$/.test(method)) put({ event: method, tab: src.tabId, url: p.request?.url });
      if (method === 'Page.frameNavigated' && !p.frame.parentId) put({ event: method, tab: src.tabId, url: p.frame.url });
    });
    const real = basicUdfordret;
    basicUdfordret = async (tabId, params) => {
      const e = dialogFaner.get(tabId)?.ejer;
      const early = !e ? 'no ejer' : !e.net ? 'ejer.net is off' : e.basicUdloest ? 'basicUdloest already' : hemmelighed !== null ? 'a card is open: ' + hemmelighed.art
        : Date.now() < hemmeligPauseTil ? 'pause for ' + (hemmeligPauseTil - Date.now()) + ' ms' : basicFaner.has(tabId) ? 'basicFaner has the tab' : null;
      put({ basicUdfordret: 'called', earlyReturn: early, ejer: owner(tabId) });
      try { return await real(tabId, params); } finally { put({ basicUdfordret: 'done', fetchOn: basicFaner.has(tabId), ejer: owner(tabId) }); }
    };
    return 'probe on';
  })()`;
  const probe = await worker(F7_PROBE).catch((e) => 'probe failed: ' + e.message);
  const authStart = Date.now();
  const authNav = kald('browser_navigate', { url: BASE + '/auth' });
  let card = null;
  for (let i = 0; i < 80 && !card; i++) {
    await vent(100);
    card = await worker("hemmelighed?.art === 'basic-auth' ? { tabId: hemmelighed.tabId, id: hemmelighed.id } : null");
  }
  dom('F7 real HTTP Basic challenge opened the card', Boolean(card), JSON.stringify(card));
  if (!card || process.env.BMCP_F7_LOG === '1') {
    const seen = await worker("({ log: globalThis.f7Log ?? 'the worker has restarted since the probe', hemmelighed: hemmelighed && hemmelighed.art, pauseMs: Math.max(0, hemmeligPauseTil - Date.now()), basicFaner: [...basicFaner.keys()] })").catch((e) => e.message);
    const answer = await Promise.race([authNav.then(kort), vent(3000).then(() => 'navigate has not answered yet')]);
    console.log('F7-LOG ' + JSON.stringify({ probe, authRequestsMs: authRequests.map((t) => t - authStart), seen, navigate: answer }));
  }
  if (card) {
    const start = Date.now();
    await worker(`chrome.tabs.update(${card.tabId}, { url: ${JSON.stringify(BASE + '/away')} }).then(() => true)`);
    let still = true;
    for (let i = 0; i < 25 && still; i++) { await vent(100); still = await worker("hemmelighed?.art === 'basic-auth'"); }
    dom('F7 leaving the page clears the card under 3s', !still && Date.now() - start < 3000, `${Date.now() - start} ms; card=${still}`);
    // The red baseline must also exit cleanly, with no pending login timer.
    if (still) await worker("afsluttHemmelig(hemmelighed, null); true");
  }
  await authNav;
  async function draft(partition = undefined) {
    const n = await kald('browser_navigate', { url: BASE + '/draft', new_tab: true, partition });
    const id = n.data?.tab_id;
    if (!id) throw new Error('draft tab was not created: ' + kort(n));
    await kald('browser_switch_tab', { tab_id: id, partition });
    await kald('browser_click', { selector: '#felt', partition }); // real user activation is required by beforeunload
    const r = await kald('browser_execute_script', { partition, code: '(() => { document.querySelector("#felt").value = "unsaved draft"; window.onbeforeunload = e => { e.preventDefault(); e.returnValue = ""; }; return true; })()' });
    if (r.fejl) throw new Error('could not install beforeunload: ' + kort(r));
    return id;
  }
  async function exists(id) { return worker(`chrome.tabs.get(${id}).then(() => true, () => false)`); }
  async function clearDraft(id) {
    if (!await exists(id)) return;
    await worker(`chrome.debugger.sendCommand({ tabId: ${id} }, 'Page.handleJavaScriptDialog', { accept: false }).catch(() => null)`);
    await vent(150);
    await worker(`chrome.scripting.executeScript({ target: { tabId: ${id} }, world: 'MAIN', func: () => { window.onbeforeunload = null; } }).then(() => true)`);
    await worker(`chrome.tabs.remove(${id}).then(() => true)`);
  }
  const concurrentTab = await draft();
  const closes = await Promise.all([kald('browser_close_tab', { tab_id: concurrentTab }), kald('browser_close_tab', { tab_id: concurrentTab })]);
  const survives = await exists(concurrentTab);
  dom('F4 concurrent closes preserve the draft and refuse the second close', survives && closes.some(r => r.data?.sent === false), JSON.stringify({ survives, results: closes.map(r => r.data) }));
  await clearDraft(concurrentTab);

  const releaseTab = await draft();
  const firstClose = await kald('browser_close_tab', { tab_id: releaseTab });
  dom('F3 first close is held by real beforeunload', firstClose.data?.error === 'tab-not-closed' && await exists(releaseTab), kort(firstClose));
  const port = await worker(`[...sessions].find(([, s]) => s.tabIds.has(${releaseTab}))?.[0]`);
  if (port == null) throw new Error('draft session missing');
  await worker(`releaseSession(${port}).then(() => true)`);
  const kept = await exists(releaseTab);
  dom('F3 session release preserves the unanswered draft', kept, `tab still exists: ${kept}`);
  await clearDraft(releaseTab);
  const made = await kald('browser_partition', { action: 'new', label: 'draft test' });
  const partition = made.data?.partition;
  if (!partition) throw new Error('partition not created: ' + kort(made));
  const partitionTab = await draft(partition);
  await kald('browser_close_tab', { tab_id: partitionTab, partition });
  const held = await tid('browser_partition', { action: 'close', partition });
  const stillUsable = await kald('browser_list_tabs', { partition });
  dom('F3 partition and port survive Leave site?', held.data?.ok === false && held.data?.port_released === false &&
    held.data?.tabs_closed === false && !stillUsable.fejl && await exists(partitionTab),
    JSON.stringify({ close: held.data, tabs: stillUsable.data, ms: held.ms }));
  await clearDraft(partitionTab);
  const released = await kald('browser_partition', { action: 'close', partition });
  dom('F3 partition closes after the draft is resolved', released.data?.tabs_closed === true && released.data?.port_released === true, kort(released));
  if (domme.some((d) => !d)) kode = 1;
  console.log(`\nDIALOG-159: ${domme.filter(Boolean).length} OK · ${domme.filter((d) => !d).length} FAIL`);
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
