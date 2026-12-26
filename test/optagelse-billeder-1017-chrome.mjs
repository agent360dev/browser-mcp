// 10.17 i aegte Chrome: /srv/ps/bin/rum node scripts/flow-isoleret.mjs --koer test/optagelse-billeder-1017-chrome.mjs
// Den aegte server, udvidelsen og Chrome. Maaler, hvad browser_recording mode "frames" gemmer i hver tilstand, og at svaret siger det.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { startMcpServer, lavChromeSele } from './flow/parring-chrome.mjs';
import { jpegMaal } from '../mcp-server/optagelse.js';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const web = createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html' });
  r.end(`<title>${q.url}</title><canvas id=c width=300 height=200></canvas>` + (q.url.includes('still') ? '' :
    `<script>setInterval(()=>{const x=c.getContext('2d');x.fillStyle='hsl('+Date.now()/10%360+',90%,50%)';x.fillRect(0,0,300,200)},100)</script>`)); });
await new Promise((r) => web.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${web.address().port}/`;
const cwd = mkdtempSync(join(tmpdir(), 'bil-1017-'));
const srv = startMcpServer({ index: join(root, 'mcp-server/index.js'), cwd, env: process.env });
const sele = lavChromeSele({ cdpPort: Number(process.env.FLOW_CDP_PORT), udvidelsesId: process.env.BROWSER_MCP_EXTENSION_ID,
  WebSocket: createRequire(join(root, 'mcp-server/index.js'))('ws') });
const sw = (e) => sele.medTjenesten((s) => s.evaluer(e, 30000));
const kald = async (n, a = {}) => { const r = await srv.kald(n, a, 45000); assert(!r.isError && !r.data?.error, `${n}: ${r.tekst}`); return r.data; };
const rec = (action, a = {}) => kald('browser_recording', { action, ...a });
let kode = 0;
const dsf = Number(process.env.BMCP_ISOLERET_DSF || 1);   // skaermens egen taethed taeller med i billedet; den emulerede goer ikke (maalt)
try {
  void srv.kald('browser_list_tabs', {}, 60000).catch(() => {});
  for (let n = 0; n < 120 && !/extension connected/i.test(srv.log); n++) await wait(250);
  await kald('browser_list_tabs');
  const tab = (await kald('browser_navigate', { url, new_tab: true })).tab_id;
  const anden = (await kald('browser_navigate', { url: url + 'anden', new_tab: true })).tab_id;
  await kald('browser_switch_tab', { tab_id: tab });
  const start = await rec('start', { path: 'run', mode: 'frames' });
  console.log('START', JSON.stringify(start));
  assert.equal(start.waiting, undefined);
  let foer = 0;
  const led = async (navn, ms, goer) => {
    if (goer) await goer();
    foer = (await rec('status')).frames;
    await wait(ms);
    const s = await rec('status');
    const n = s.frames - foer;
    console.log('MAALT', navn, JSON.stringify({ billeder: n, pr_s: +(n / ms * 1000).toFixed(1), waiting: s.waiting ?? null, dropped: s.dropped_frames, str: `${s.width}x${s.height}`, skift: s.size_changes }));
    return { n, s };
  };
  let r = await led('aktiv fane', 3000);
  assert(r.n >= 3 && !r.s.waiting);
  r = await led('mens agenten tager et skaermbillede', 2500, () => kald('browser_screenshot'));
  assert(r.n >= 3 && !r.s.waiting);
  r = await led('emulate 390x844 mobil', 2500, () => kald('browser_emulate', { width: 390, height: 844, mobile: true, device_scale_factor: 2 }));
  assert(r.n >= 3 && r.s.width === 390 * dsf && r.s.height === 844 * dsf && r.s.size_changes >= 1);
  await kald('browser_emulate', { reset: true });
  r = await led('ikke den aktive fane', 3000, () => sw(`chrome.tabs.update(${anden},{active:true}).then(()=>1)`));
  assert(r.n <= 1 && r.s.waiting === 'tab-not-visible' && /not the active tab/.test(r.s.note), 'svaret siger ikke, at Chrome intet sender');
  r = await led('aktiv igen', 2500, () => sw(`chrome.tabs.update(${tab},{active:true}).then(()=>1)`));
  assert(r.n >= 3 && !r.s.waiting);
  await led('vinduet daekket af et andet', 3000, () => sw(`chrome.windows.getCurrent().then(w=>chrome.windows.create({url:'${url}daek',left:w.left,top:w.top,width:w.width,height:w.height,focused:true})).then(w=>w.id)`));
  r = await led('minimeret vindue', 3000, () => sw(`chrome.tabs.get(${tab}).then(t=>chrome.windows.update(t.windowId,{state:'minimized'})).then(()=>1)`));
  assert(r.n <= 1 && r.s.waiting === 'tab-not-visible');
  r = await led('stillestaaende side', 3000, async () => {
    await sw(`chrome.tabs.get(${tab}).then(t=>chrome.windows.update(t.windowId,{state:'normal',focused:true})).then(()=>1)`);
    await kald('browser_navigate', { url: url + 'still' }); await wait(700); });
  assert(r.n <= 1 && !r.s.waiting && /only when the page is drawn again/.test(r.s.note));
  const stop = await rec('stop');
  console.log('STOP', JSON.stringify(stop));
  const m = join(cwd, 'run');
  const l = readFileSync(join(m, 'frames.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(l.length, stop.frames);
  assert.deepEqual(readdirSync(m).filter((f) => f.endsWith('.jpg')).sort(), l.map((x) => x.file));
  l.forEach((x, i) => { assert.equal(x.seq, i + 1); assert(jpegMaal(readFileSync(join(m, x.file))), x.file); assert(i === 0 || x.timestamp >= l[i - 1].timestamp); });
  console.log('STOERRELSER', JSON.stringify([...new Set(l.map((x) => Object.values(jpegMaal(readFileSync(join(m, x.file)))).join('x')))]));
  // Usynlig allerede ved start: svaret paa start siger det.
  await sw(`chrome.tabs.update(${anden},{active:true}).then(()=>1)`);
  const s2 = await rec('start', { path: 'skjult', mode: 'frames' });
  console.log('START SKJULT', JSON.stringify(s2));
  assert.equal(s2.waiting, 'tab-not-visible');
  await kald('browser_close_tab', { tab_id: tab });
  await wait(500);
  assert.equal((await rec('status')).reason, 'tab-closed');
  console.log('PASS: 10.17 in real Chrome');
} catch (e) { kode = 1; console.error(e.stack); }
await srv.stop(); web.closeAllConnections(); web.close();
process.exit(kode);
