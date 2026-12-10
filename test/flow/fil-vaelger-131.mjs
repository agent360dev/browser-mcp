#!/usr/bin/env node
/**
 * #131 i en aegte Chrome - rapportoerens egne fire skridt (arasmileska, 27/11-2026):
 *   en knap «Add photo», der laver sit filfelt ved klik (vejen med den indfangede filvaelger)
 *   1  browser_drop_file(selector: "text=Add photo")            -> foer: «Error: Uncaught» · nu: filen sidder i feltet
 *   2  browser_drop_file(selector: "button:text(Add photo)")    -> samme
 *   3  browser_drop_file(selector: "#no-such-element")          -> trigger-not-found (uaendret)
 *   4  browser_drop_file(selector: "#f_btn")                    -> virker (uaendret)
 * plus: en tekstvaelger, der ikke findes, og en ugyldig CSS-vaelger svarer med en fejlkode, og det midlertidige maerke er vaek.
 * Koeres kun i den isolerede browser: node scripts/flow-isoleret.mjs --koer test/flow/fil-vaelger-131.mjs
 * Exit 0 = alt groent · 1 = mindst én FEJL · 2 = ikke en isoleret koersel · 3 = proeven selv kastede · 8 = serveren er ikke parret (#188).
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { kraevParret, EXIT_IKKE_PARRET } from './parring-chrome.mjs';

const ROD = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
if (!process.env.BROWSER_MCP_EXTENSION_ID || !process.env.BROWSER_MCP_BASE_PORT) {
  console.log('IKKE MAALT: koer proeven i den isolerede browser (node scripts/flow-isoleret.mjs --koer test/flow/fil-vaelger-131.mjs).');
  process.exit(2);
}
const vent = (ms) => new Promise((r) => setTimeout(r, ms));
const SIDE = `<title>131</title><button id="f_btn">Add photo</button><p id="ud">intet</p>
<script>
  document.getElementById('f_btn').addEventListener('click', () => {
    const f = document.createElement('input'); f.type = 'file'; f.id = 'lavet';
    f.addEventListener('change', () => { document.getElementById('ud').textContent = 'fik:' + [...f.files].map((x) => x.name).join(','); });
    document.body.append(f); f.click();
  });
</script>`;
const web = createServer((_q, r) => { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); r.end(SIDE); });
await new Promise((r) => web.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${web.address().port}/`;

const mappe = realpathSync(mkdtempSync(join(tmpdir(), 'bmcp-131-')));
const fil = join(mappe, 'foto-131.txt');
writeFileSync(fil, 'proeve 131');
let log = '', buf = '', n = 0;
const venter = new Map();
const srv = spawn(process.execPath, [join(ROD, 'mcp-server', 'index.js')], { cwd: mappe, stdio: ['pipe', 'pipe', 'pipe'], env: process.env });
srv.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
  let m; try { m = JSON.parse(l); } catch { continue; } if (m.id != null && venter.has(m.id)) { venter.get(m.id)(m); venter.delete(m.id); } } });
srv.stderr.on('data', (d) => { log += String(d); });
const rpc = (method, params, ms = 60000) => new Promise((ok, fejl) => { const id = ++n; venter.set(id, ok);
  setTimeout(() => { if (venter.delete(id)) fejl(new Error(`${method}: timeout`)); }, ms);
  srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
/** Kaster aldrig: fejlsvaret er det, der maales. */
async function kald(navn, args = {}) {
  const r = await rpc('tools/call', { name: navn, arguments: args });
  const tekst = r.result?.content?.map((c) => c.text ?? '').join('\n') ?? '';
  let data = null; try { data = JSON.parse(tekst); } catch { /* tekstsvar */ }
  return { fejl: Boolean(r.result?.isError || data?.ok === false), tekst, data };
}
// drop_file klikker med musen, og Chrome leverer ikke mus til en fane, der ikke er den viste (maalt 30/11: alle tre
// klik svarede «CDP did not respond … the tab is probably in the background», ogsaa den rene CSS-vaelger). Som i
// run.mjs: hent fanen frem, og vent til den er tegnet.
const frem = async (nav) => {
  if (nav?.data?.tab_id != null) await kald('browser_switch_tab', { tab_id: nav.data.tab_id });
  await vent(300);
};
const domme = [];
const dom = (navn, ok, detalje) => { domme.push(ok); console.log(`  ${ok ? '✓' : '✗'} ${navn}${ok ? '' : ' - ' + detalje}`); };
const kort = (t) => String(t).replace(/\s+/g, ' ').slice(0, 220);
const sidenSiger = async () => (await kald('browser_execute_script', { code: 'document.getElementById("ud").textContent' })).data?.result;
const maerker = async () => (await kald('browser_execute_script', { code: 'document.querySelectorAll("[data-bmcp-fil-sel]").length' })).data?.result;
let kode = 0;
try {
  rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'fil-vaelger-131', version: '0' } });
  srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  rpc('tools/call', { name: 'browser_list_tabs', arguments: {} }).catch(() => {});   // serveren binder porten ved foerste kald
  for (let i = 0; i < 80 && !/extension connected/i.test(log); i++) await vent(500);
  if (!/extension connected/i.test(log)) throw new Error('udvidelsen forbandt ikke paa 40 s');
  // #188: serveren svarer pairing-needed, til udvidelsen er parret (flow-isoleret parrer den foer instrumentet). Uparret er ikke en maaling.
  kraevParret('fil-vaelger-131', await kald('browser_list_tabs', {}));

  for (const [nr, vaelger] of [[1, 'text=Add photo'], [2, 'button:text(Add photo)'], [4, '#f_btn']]) {
    await frem(await kald('browser_navigate', { url: BASE + '?' + nr }));
    const r = await kald('browser_drop_file', { selector: vaelger, file: fil });
    dom(`${nr} drop_file ${vaelger}: svarer ok, ikke «Uncaught»`, !r.fejl && !/Uncaught/.test(r.tekst), kort(r.tekst));
    const s = await sidenSiger();
    dom(`${nr} drop_file ${vaelger}: siden selv fik filen`, s === 'fik:foto-131.txt', `siden siger ${JSON.stringify(s)}`);
    dom(`${nr} drop_file ${vaelger}: det midlertidige maerke er fjernet`, (await maerker()) === 0, `maerker tilbage: ${await maerker()}`);
  }
  await frem(await kald('browser_navigate', { url: BASE + '?3' }));
  const ingen = await kald('browser_drop_file', { selector: '#no-such-element', file: fil });
  dom('3 drop_file #no-such-element: trigger-not-found', ingen.fejl && ingen.data?.error === 'trigger-not-found', kort(ingen.tekst));
  const tekstIngen = await kald('browser_drop_file', { selector: 'text=Findes ikke her', file: fil });
  dom('en tekstvaelger, der ikke findes: trigger-not-found med vaelgeren', tekstIngen.data?.error === 'trigger-not-found' && tekstIngen.data?.detail === 'text=Findes ikke her' && !/Uncaught/.test(tekstIngen.tekst), kort(tekstIngen.tekst));
  const ugyldig = await kald('browser_drop_file', { selector: 'a[', file: fil });
  dom('en ugyldig CSS-vaelger: invalid-selector', ugyldig.data?.error === 'invalid-selector' && !/Uncaught/.test(ugyldig.tekst), kort(ugyldig.tekst));
  const up = await kald('browser_upload_file', { selector: 'text=Findes ikke her', file: fil });
  dom('upload_file med en tekstvaelger, der ikke findes: en fejlkode, ikke «Uncaught»', up.fejl && !/Uncaught/.test(up.tekst) && /trigger-not-found/.test(up.tekst), kort(up.tekst));
  dom('siden fik ingen fil af de fire fejlkald', (await sidenSiger()) === 'intet', `siden siger ${JSON.stringify(await sidenSiger())}`);
  if (domme.some((d) => !d)) kode = 1;
  console.log(`\n131-BROWSEREN: ${domme.filter(Boolean).length} OK · ${domme.filter((d) => !d).length} FEJL`);
} catch (e) {
  console.log((e.ikkeParret ? '⛔ IKKE-PARRET: ' : '✗ proeven kastede: ') + e.message);
  console.log(log.split('\n').slice(-6).join('\n'));
  kode = e.ikkeParret ? EXIT_IKKE_PARRET : 3;
} finally {
  srv.kill('SIGTERM');
  web.close();
  setTimeout(() => { srv.kill('SIGKILL'); process.exit(kode); }, 900);
}
