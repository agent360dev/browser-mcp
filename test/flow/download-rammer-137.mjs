#!/usr/bin/env node
/**
 * 1.37 in a real Chrome, two rules the VM tests can only pretend:
 *   browser_download          an error in another frame does not end the call, a 404 of the download itself does, and a 206 is saved only when it is the whole file
 *   the split key             noegleriFelt from extension/background.js, run on a page Chrome has laid out: the whole key, or field-split, never a half
 * Run only in the isolated browser: node scripts/flow-isoleret.mjs --koer test/flow/download-rammer-137.mjs
 * Exit 0 = all green · 1 = at least one FAIL · 2 = not an isolated run · 3 = the probe itself threw · 8 = the server is not paired (#188).
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, readdirSync, existsSync, realpathSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { kraevParret, EXIT_IKKE_PARRET } from './parring-chrome.mjs';

const ROD = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
if (!process.env.BROWSER_MCP_EXTENSION_ID || !process.env.BROWSER_MCP_BASE_PORT) {
  console.log('IKKE MAALT: node scripts/flow-isoleret.mjs --koer test/flow/download-rammer-137.mjs');
  process.exit(2);
}
const vent = (ms) => new Promise((r) => setTimeout(r, ms));
const HEL = randomBytes(200 * 1024);

// The function as it stands in the extension: from its first line to the first line that is only «}».
const bg = readFileSync(join(ROD, 'extension', 'background.js'), 'utf8');
const felt = /^function noegleriFelt\([\s\S]*?^}$/m.exec(bg)?.[0];
if (!felt) throw new Error('noegleriFelt was not found in extension/background.js');
const FOR = 'sk_' + 'live_', BAG = '51H' + 'notarealkey'.repeat(2) + '77Yt';   // made up
const s = (id, t, stil = '') => `<span id="${id}"${stil ? ` style="${stil}"` : ''}>${t}</span>`;
// id of the element the agent names, the markup, and what must come back
const NOEGLER = [
  ['a1', `<p>${s('a0', FOR)}${s('a1', BAG)}</p>`, 'whole'],
  ['b0', `<p>${s('b0', FOR, 'color:red')}${s('b1', BAG)}</p>`, 'whole'],
  ['c1', `<div style="display:flex">${s('c0', FOR)}${s('c1', BAG)}</div>`, 'whole'],
  ['d1', `<p>${FOR}${s('d1', BAG)}</p>`, 'whole'],
  ['e1', `<p>Secret key: ${s('e0', FOR)}${s('e1', BAG)}</p>`, 'field-split'],
  ['f1', `<div style="display:flex">${s('f0', FOR)}${s('f1', BAG)}<button>Copy</button></div>`, 'field-split'],
  ['g1', `<div style="display:flex">${s('g1', FOR + BAG)}<button>Copy</button></div>`, 'whole'],
  ['h1', `<div style="display:flex;gap:12px">${s('h0', 'key_77')}${s('h1', FOR + BAG)}</div>`, 'whole'],
  ['i1', `<table><tr><td>key_77</td><td id="i1">${FOR + BAG}</td></tr></table>`, 'whole'],
  ['j1', `<div>${s('j0', 'key_77', 'display:block')}${s('j1', FOR + BAG, 'display:block')}</div>`, 'whole'],
];
const noegleside = `<!doctype html><title>keys</title>${NOEGLER.map((n) => n[1]).join('')}<pre id="out"></pre><script>${felt}
const HEL = ${JSON.stringify(FOR + BAG)}, ud = {};
for (const id of ${JSON.stringify(NOEGLER.map((n) => n[0]))}) {
  const f = noegleriFelt('find', '#' + id, id);
  const v = f.fejl ? f : noegleriFelt('laes', null, id, { ...f.fakta, origin: f.origin });
  ud[id] = v.fejl || (v.vaerdi === HEL ? 'whole' : 'NOT WHOLE, length ' + String(v.vaerdi).length);
}
document.getElementById('out').textContent = 'RESULT ' + JSON.stringify(ud) + ' END';</script>`;

const fil = (res, extra = {}, status = 200, krop = HEL) => { res.writeHead(status, { 'content-type': 'application/octet-stream',
  'content-disposition': 'attachment; filename="r.bin"', 'cache-control': 'no-store', 'content-length': krop.length, ...extra }); res.end(krop); };
const HALV = HEL.subarray(0, 1000);
const web = createServer((req, res) => {
  const vej = req.url.split('?')[0];
  if (vej === '/file') return fil(res);
  if (vej === '/slow-file') return void setTimeout(() => fil(res), 700);
  if (vej === '/206-half') return fil(res, { 'content-range': `bytes 0-999/${HEL.length}` }, 206, HALV);
  if (vej === '/206-bare') return fil(res, {}, 206, HALV);
  if (vej === '/206-whole') return fil(res, { 'content-range': `bytes 0-${HEL.length - 1}/${HEL.length}` }, 206);
  if (vej === '/404') { res.writeHead(404, { 'content-type': 'text/html' }); return res.end('<title>404</title>404'); }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  if (vej === '/keys') return res.end(noegleside);
  if (vej !== '/') return res.end('<title>empty</title>');
  // ad: an advert's frame fails first, then the file comes · frame-bad / frame-ok: the click sends the download into a hidden frame · own-bad: the link itself is a 404
  res.end(`<!doctype html><title>frames</title><iframe name="hid" style="display:none"></iframe><div id="ads"></div>
<button id="ad" onclick="const f=document.createElement('iframe');f.src='/404';ads.append(f);setTimeout(()=>{location.href='/slow-file'},300)">ad</button>
<a id="frame-bad" href="/404" target="hid">bad</a> <a id="frame-ok" href="/file" target="hid">ok</a> <a id="own-bad" href="/404">own</a>`);
});
await new Promise((r) => web.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${web.address().port}`;

const mappe = realpathSync(mkdtempSync(join(tmpdir(), 'bmcp-rammer-')));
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
  rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'download-rammer-137', version: '0' } });
  srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  rpc('tools/call', { name: 'browser_list_tabs', arguments: {} }).catch(() => {});
  for (let i = 0; i < 80 && !/extension connected/i.test(log); i++) await vent(500);
  if (!/extension connected/i.test(log)) throw new Error('the extension did not connect in 40 s');
  kraevParret('download-rammer-137', await kald('browser_list_tabs', {}));
  const nav = await kald('browser_navigate', { url: BASE + '/' });
  if (nav.data?.tab_id != null) await kald('browser_switch_tab', { tab_id: nav.data.tab_id });
  await vent(300);

  const gemt = (f) => existsSync(join(mappe, f)) && readFileSync(join(mappe, f)).equals(HEL);
  const intet = (f) => !existsSync(join(mappe, f)) && parts().length === 0;
  for (const [navn, args, ok] of [
    ['206, a part of the file: refused, nothing kept', { url: `${BASE}/206-half` }, (r, f) => r.data?.error === 'download-incomplete' && intet(f)],
    ['206 with no Content-Range: refused, nothing kept', { url: `${BASE}/206-bare` }, (r, f) => r.data?.error === 'download-incomplete' && intet(f)],
    ['206 that is the whole file: saved', { url: `${BASE}/206-whole` }, (r, f) => !r.fejl && gemt(f)],
    ['an advert\'s frame answers 404 first: the file is saved', { selector: '#ad' }, (r, f) => !r.fejl && gemt(f)],
    ['the download goes into a hidden frame: saved', { selector: '#frame-ok' }, (r, f) => !r.fejl && gemt(f)],
    ['the hidden frame answers 404: no-download that names the frame', { selector: '#frame-bad', timeout_ms: 4000 }, (r, f) => ['no-download', 'http-error'].includes(r.data?.error) && /404/.test(r.tekst) && intet(f)],
    ['the link itself answers 404: http-error', { selector: '#own-bad' }, (r, f) => r.data?.error === 'http-error' && intet(f)],
  ]) {
    await kald('browser_navigate', { url: BASE + '/' });
    const f = `${navn.replace(/[^a-z0-9]+/gi, '-').slice(0, 40)}.bin`;
    const t = Date.now();
    const r = await kald('browser_download', { path: f, ...args });
    dom(navn, ok(r, f), `${Date.now() - t} ms | ${kort(r)}`);
  }

  await kald('browser_navigate', { url: BASE + '/keys' });
  const side = (await kald('browser_get_page_content', {})).tekst.replace(/\\"/g, '"');
  const ud = JSON.parse(/RESULT (\{.*?\}) END/.exec(side)?.[1] ?? '{}');
  for (const [id, , skal] of NOEGLER) dom(`key ${id}: ${skal}`, ud[id] === skal, String(ud[id]));

  if (domme.some((d) => !d)) kode = 1;
  console.log(`\nRAMMER-137: ${domme.filter(Boolean).length} OK · ${domme.filter((d) => !d).length} FAIL`);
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
