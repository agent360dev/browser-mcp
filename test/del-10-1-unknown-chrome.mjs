import './del-10-1-mirrors.mjs';
/**
 * Del 10.1 in isolated Chrome: a dialog that opened while nothing listened (UNKNOWN) - every tool must answer within 3 s.
 * Only local HTTP and the isolated worker are used. RUNS=2 repeats the round.
 * Run: node scripts/flow-isoleret.mjs --koer test/del-10-1-unknown-chrome.mjs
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
  console.log('IKKE MAALT: node scripts/flow-isoleret.mjs --koer test/del-10-1-unknown-chrome.mjs');
  process.exit(2);
}
const vent = (ms) => new Promise((r) => setTimeout(r, ms));
const LOFT = 2000;   // the answer comes from the extension itself, so it never waits for the page

const SIDE = `<!doctype html><title>dialog 159</title><button id="go">Delete</button> <label for="felt">Name</label><input id="felt"> <p id="out">not asked</p>
<script>document.getElementById('go').addEventListener('click', () => setTimeout(() => {
  document.getElementById('out').textContent = 'answer: ' + confirm('Delete this item?');
}, 300));</script>`;
const web = createServer((req, res) => { if (req.url === '/auth') { res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="del-10-1"' }); res.end('login'); return; } res.writeHead(200, { 'content-type': 'text/html' }); res.end(SIDE); });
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
  await kald('browser_navigate', { url: BASE + '/anchor', new_tab: true });
  for (let run = 1; run <= Number(process.env.RUNS || 1); run++) {
    for (const [method, args] of [
      ['browser_execute_script', { code: 'document.title' }],
      ['browser_fill', { selector: 'text=Name', value: 'new' }],
      ['browser_switch_tab', {}],
      ['browser_click', { selector: '#go' }],
      ['browser_snapshot', {}],
      ['browser_get_page_content', {}],
      ['browser_screenshot', {}],
      ['browser_handle_dialog', { action: 'dismiss' }],
      ['browser_navigate', { url: BASE + '/next' }],
      ['browser_emulate', { width: 400, height: 700 }],
      ['browser_pdf', { path: 'x.pdf' }],
      ['browser_close_tab', {}],
    ]) {
      let id, known, silent;
      // Something else in the extension may attach again between the detach and the dialog; then the dialog is known, and the case is set up anew.
      for (let attempt = 0; attempt < 4 && !(known === false && silent === true); attempt++) {
        if (id) await worker(`chrome.tabs.remove(${id}).then(() => true, () => true)`);
        const nav = await kald('browser_navigate', { url: BASE + '/unknown', new_tab: true });
        id = nav.data?.tab_id;
        if (!id) throw new Error('unknown-dialog tab not created: ' + kort(nav));
        await kald('browser_switch_tab', { tab_id: id });   // Chrome opens no confirm in a background tab
        const scheduled = await kald('browser_execute_script', { code: '(() => { setTimeout(() => confirm("Unknown dialog"), 700); return true; })()' });
        if (scheduled.fejl) throw new Error('dialog scheduling failed: ' + kort(scheduled));
        await worker(`debuggerForceDetach(${id}); true`);
        await vent(1100);
        known = await worker(`Boolean(staaendeBoks(${id}))`);
        // The dialog must really stand: the page answers no script.
        silent = await worker(`Promise.race([chrome.scripting.executeScript({ target: { tabId: ${id} }, func: () => true, injectImmediately: true }).then(() => false, () => false), new Promise(r => setTimeout(() => r(true), 300))])`);
      }
      dom(`unknown precondition run ${run}: ${method}`, known === false && silent === true, `known=${known} silent=${silent}`);
      const start = Date.now();
      const r = await kald(method, method === 'browser_switch_tab' || method === 'browser_close_tab' ? { tab_id: id } : args);
      const elapsed = Date.now() - start;
      dom(`unknown run ${run}: ${method} under 3000 ms`, elapsed < 3000,
        `${elapsed} ms | ${kort(r)}`);
      if (method === 'browser_execute_script') {
        await vent(7000);
        const start2 = Date.now();
        const again = await kald(method, args);
        const ms2 = Date.now() - start2;
        dom(`unknown run ${run}: ${method} again, 9 s later, under 3000 ms and not sent`, ms2 < 3000 && again.data?.sent === false, `${ms2} ms | ${kort(again)}`);
      }
      // Closing a test confirm is safe; no user work is present. Never resend the measured operation.
      await worker(`chrome.tabs.remove(${id}).then(() => true, () => true)`);
    }
  }
  // Busy pages, no dialog: 2 s gets the real answer; 5 s gets "nothing was sent" and the next call succeeds. The page counts what reached it.
  const count = async (id) => worker(`chrome.scripting.executeScript({ target: { tabId: ${id} }, world: 'MAIN', func: () => [window.n || 0, document.getElementById('felt').value, window.clicks || 0].join() }).then(r => r[0].result)`);
  const RUN = ['browser_execute_script', { code: '(() => { window.n = (window.n || 0) + 1; return "ran " + window.n; })()' }];
  for (const [ms, [method, args], reached] of [[2000, RUN, '1,,0'], [5000, RUN, '1,,0'], [5000, ['browser_fill', { selector: '#felt', value: 'new' }], '0,new,0'], [5000, ['browser_click', { selector: '#go' }], '0,,1']]) {
    const nav = await kald('browser_navigate', { url: BASE + '/busy', new_tab: true });
    const id = nav.data?.tab_id;
    await kald('browser_switch_tab', { tab_id: id });
    await worker(`chrome.scripting.executeScript({ target: { tabId: ${id} }, world: 'MAIN', args: [${ms}], func: (ms) => { window.confirm = () => false; document.getElementById('go').addEventListener('click', () => { window.clicks = (window.clicks || 0) + 1; });
      setTimeout(() => { const end = Date.now() + ms; while (Date.now() < end); }, 150); } }).then(() => { debuggerForceDetach(${id}); return true; })`);
    await vent(200);
    const start = Date.now();
    const r = await kald(method, args);
    const elapsed = Date.now() - start;
    if (ms === 2000) {
      dom(`busy ${ms} ms: ${method} gives its real answer`, !r.fejl && /ran 1/.test(r.tekst) && elapsed > 1000, `${elapsed} ms | ${kort(r)}`);
    } else {
      dom(`busy ${ms} ms: ${method} says nothing was sent, under 3000 ms`, elapsed < 3000 && r.data?.error === 'tab-not-responding' && r.data.sent === false && /^Nothing was sent; the page has not answered since the extension attached/.test(r.data.note), `${elapsed} ms | ${kort(r)}`);
      await vent(Math.max(0, start + ms + 400 - Date.now()));
      const before = await count(id);
      dom(`busy ${ms} ms: ${method} never reached the page`, before === '0,,0', `run,field,clicks = ${before}`);
      const next = await kald(method, args);
      dom(`busy ${ms} ms: the next ${method} succeeds`, !next.fejl, kort(next));
    }
    const after = await count(id);
    dom(`busy ${ms} ms: ${method} reached the page exactly once`, after === reached, `run,field,clicks = ${after}`);
    await worker(`chrome.tabs.remove(${id}).then(() => true, () => true)`);
  }
  if (domme.some(d => !d)) kode = 1;
  console.log(`\nUNKNOWN-DIALOG: ${domme.filter(Boolean).length} OK · ${domme.filter(d => !d).length} FAIL`);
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
