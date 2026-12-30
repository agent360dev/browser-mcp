#!/usr/bin/env node
/**
 * #159 in a real Chrome: a confirm() stands on the tab. Every tool that talks to the page must answer dialog-open at once, with nothing
 * sent, instead of hanging until its deadline; browser_handle_dialog without action leaves the confirm open; dismiss answers it, the page
 * gets false, and the same tools work again.
 * Run only in the isolated browser: node scripts/flow-isoleret.mjs --koer test/flow/dialog-aaben-159.mjs
 * Exit 0 = all green · 1 = at least one FAIL · 2 = not an isolated run · 3 = the probe itself threw · 8 = the server is not paired (#188).
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { kraevParret, EXIT_IKKE_PARRET } from './parring-chrome.mjs';

const ROD = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
if (!process.env.BROWSER_MCP_EXTENSION_ID || !process.env.BROWSER_MCP_BASE_PORT) {
  console.log('IKKE MAALT: node scripts/flow-isoleret.mjs --koer test/flow/dialog-aaben-159.mjs');
  process.exit(2);
}
const vent = (ms) => new Promise((r) => setTimeout(r, ms));
const LOFT = 2000;   // the answer comes from the extension itself, so it never waits for the page

const SIDE = `<!doctype html><title>dialog 159</title><button id="go">Delete</button> <input id="felt"> <p id="out">not asked</p>
<script>document.getElementById('go').addEventListener('click', () => setTimeout(() => {
  document.getElementById('out').textContent = 'answer: ' + confirm('Delete this item?');
}, 300));</script>`;
const web = createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(SIDE); });
await new Promise((r) => web.listen(0, '127.0.0.1', r));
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
    ['browser_screenshot', {}], ['browser_snapshot', {}], ['browser_get_page_content', {}], ['browser_click', { selector: '#go' }],
    ['browser_fill', { selector: '#felt', value: 'x' }], ['browser_ask_user', { message: 'Delete it?' }],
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
  const uden = await tid('browser_handle_dialog', {});
  dom('handle_dialog without action does not answer a confirm', uden.data?.error === 'action-required' && uden.ms < LOFT, `${uden.ms} ms | ${kort(uden)}`);
  const stadig = await tid('browser_snapshot', {});
  dom('the confirm is still open after it', stadig.data?.error === 'dialog-open', `${stadig.ms} ms | ${kort(stadig)}`);
  const nej = await tid('browser_handle_dialog', { action: 'dismiss' });
  dom('handle_dialog dismiss answers it', !nej.fejl, `${nej.ms} ms | ${kort(nej)}`);
  await vent(500);
  const efter = await tid('browser_get_page_content', {});
  dom('the page got false', !efter.fejl && /answer: false/.test(efter.tekst), `${efter.ms} ms | ${kort(efter)}`);
  for (const [navn, args] of KALD.filter(([n]) => !['browser_ask_user', 'browser_click', 'browser_get_page_content'].includes(n))) {
    const r = await tid(navn, args);
    dom(`after dismiss: ${navn} works again`, !r.fejl, `${r.ms} ms | ${kort(r).slice(0, 120)}`);
  }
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
