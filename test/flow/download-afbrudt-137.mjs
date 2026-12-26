#!/usr/bin/env node
/**
 * 1.37 S1 in a real Chrome: a download whose connection ends in the middle. The server promises 10 MB and closes after 3 MB, in three
 * shapes (Content-Length, chunked, gzip), to a new path and, with overwrite: true, onto a whole file that is there.
 *   Content-Length   never ok; nothing at a new path; the old file is kept
 *   chunked, gzip    an existing file is never replaced; a new path is either not ok, or ok WITH length_checked: false (the line says which)
 * Run only in the isolated browser: node scripts/flow-isoleret.mjs --koer test/flow/download-afbrudt-137.mjs
 * Exit 0 = all green · 1 = at least one FAIL · 2 = not an isolated run · 3 = the probe itself threw · 8 = the server is not paired (#188).
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, existsSync, statSync, realpathSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { kraevParret, EXIT_IKKE_PARRET } from './parring-chrome.mjs';

const ROD = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
if (!process.env.BROWSER_MCP_EXTENSION_ID || !process.env.BROWSER_MCP_BASE_PORT) {
  console.log('IKKE MAALT: node scripts/flow-isoleret.mjs --koer test/flow/download-afbrudt-137.mjs');
  process.exit(2);
}
const vent = (ms) => new Promise((r) => setTimeout(r, ms));
const HEL = randomBytes(10 * 1024 * 1024);   // random, so gzip does not shrink it
const PAKKET = gzipSync(HEL);
const KLIP = 3 * 1024 * 1024;

// /<shape>/cut ends the connection after 3 MB; /<shape>/whole is the control.
const web = createServer((req, res) => {
  const [, form, hvor] = req.url.split('?')[0].split('/');
  if (!['len', 'chunked', 'gzip'].includes(form)) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<title>s1</title>s1'); }
  const krop = form === 'gzip' ? PAKKET : HEL;
  res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="s1.bin"', 'cache-control': 'no-store',
    ...(form === 'len' ? { 'content-length': krop.length } : {}), ...(form === 'gzip' ? { 'content-encoding': 'gzip' } : {}) });
  if (hvor !== 'cut') return res.end(krop);
  res.write(krop.subarray(0, KLIP), () => setTimeout(() => res.socket.end(), 200));
});
await new Promise((r) => web.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${web.address().port}`;

const mappe = realpathSync(mkdtempSync(join(tmpdir(), 'bmcp-s1-')));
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
const parts = () => readdirSync(mappe).filter((f) => f.endsWith('.part'));
let kode = 0;
try {
  rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'download-afbrudt-137', version: '0' } });
  srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  rpc('tools/call', { name: 'browser_list_tabs', arguments: {} }).catch(() => {});
  for (let i = 0; i < 80 && !/extension connected/i.test(log); i++) await vent(500);
  if (!/extension connected/i.test(log)) throw new Error('the extension did not connect in 40 s');
  kraevParret('download-afbrudt-137', await kald('browser_list_tabs', {}));
  const nav = await kald('browser_navigate', { url: BASE + '/' });
  if (nav.data?.tab_id != null) await kald('browser_switch_tab', { tab_id: nav.data.tab_id });
  await vent(300);

  for (const form of ['len', 'chunked', 'gzip']) {
    // Controls: the whole file comes through, and only the shapes without a usable length say length_checked false.
    const hel = `${form}-whole.bin`;
    const k = await kald('browser_download', { url: `${BASE}/${form}/whole`, path: hel });
    const uvist = form !== 'len';
    dom(`${form} whole file`, !k.fejl && existsSync(join(mappe, hel)) && readFileSync(join(mappe, hel)).equals(HEL) && (k.data?.length_checked === false) === uvist, kort(k));

    const ny = `${form}-cut.bin`;
    const r = await kald('browser_download', { url: `${BASE}/${form}/cut`, path: ny });
    const maal = existsSync(join(mappe, ny)) ? `${statSync(join(mappe, ny)).size} bytes on disk` : 'no file';
    const holder = r.fejl ? !existsSync(join(mappe, ny)) : form !== 'len' && r.data?.length_checked === false;
    dom(`${form} cut, new path`, holder, `${maal} | ${kort(r)}`);

    const gl = `${form}-old.bin`;
    writeFileSync(join(mappe, gl), 'OLD WHOLE FILE');
    const o = await kald('browser_download', { url: `${BASE}/${form}/cut`, path: gl, overwrite: true });
    const efter = readFileSync(join(mappe, gl));
    dom(`${form} cut, overwrite: true keeps the old file`, o.fejl && efter.toString() === 'OLD WHOLE FILE', `${efter.length} bytes at the path | ${kort(o)}`);
    dom(`${form} no .part left`, parts().length === 0, parts().join(', ') || 'none');
  }
  if (domme.some((d) => !d)) kode = 1;
  console.log(`\nS1-BROWSER: ${domme.filter(Boolean).length} OK · ${domme.filter((d) => !d).length} FAIL`);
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
