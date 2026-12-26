// Run from the repository: node scripts/flow-isoleret.mjs --koer test/del-10-10-chrome.mjs <artifact-directory>
// Local fixtures only. Uses the real MCP server, extension, Chrome and encoder.
import assert from 'node:assert/strict';
import { assertExtensionMirrors } from './del-10-10-spejle.mjs';
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { startMcpServer, lavChromeSele } from './flow/parring-chrome.mjs';
import { tjekMp4 } from './hjaelp/mp4-laeser.mjs';
assertExtensionMirrors();
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(process.argv[2] || join(process.env.TMPDIR, 'del-10-10-results'));
assert(process.env.FLOW_CDP_PORT && process.env.BROWSER_MCP_EXTENSION_ID, 'Run with flow-isoleret.mjs');
mkdirSync(out, { recursive: true });
const wait = ms => new Promise(r => setTimeout(r, ms));
const web = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(`<!doctype html>${req.url.includes("no-meta") ? "" : '<meta name="viewport" content="width=device-width, initial-scale=1">'}<title>10.10 local fixture</title>
    <style>body{margin:0;height:2000px}canvas{width:300px;height:200px}</style><canvas width="300" height="200"></canvas>
    <script>setInterval(()=>{const c=document.querySelector('canvas').getContext('2d');const n=Date.now();
      c.fillStyle='hsl('+Math.floor(n/40)%360+',90%,45%)';c.fillRect(0,0,300,200);
      c.fillStyle='black';c.font='25px sans-serif';c.fillText(String(n),5,90)},100)</script>`);
});
await new Promise(r => web.listen(22095, '127.0.0.1', r));
const url = 'http://127.0.0.1:22095/';
const srv = startMcpServer({ index: join(root, 'mcp-server/index.js'), cwd: out, env: process.env });
const sele = lavChromeSele({ cdpPort: Number(process.env.FLOW_CDP_PORT), udvidelsesId: process.env.BROWSER_MCP_EXTENSION_ID,
  WebSocket: createRequire(join(root, 'mcp-server/index.js'))('ws') });
const sw = expression => sele.medTjenesten(s => s.evaluer(expression, 30000));
const page = (tab, expression) => sw(`chrome.debugger.sendCommand({tabId:${tab}},'Runtime.evaluate',
  {expression:${JSON.stringify(expression)},returnByValue:true}).then(r=>JSON.stringify(r.result.value))`).then(JSON.parse);
const call = async (name, args = {}) => {
  const r = await srv.kald(name, args, 45000);
  assert(!r.isError && r.data?.ok !== false && !r.data?.error, `${name}: ${r.tekst}`);
  return r;
};
const results = { date: new Date().toISOString(), screenshots: [], recordings: [] };
let exit = 0;
try {
  void srv.kald('browser_list_tabs', {}, 90000).catch(() => {});
  for (let n = 0; n < 180 && !/extension connected/i.test(srv.log); n++) await wait(500);
  assert.match(srv.log, /extension connected/i);
  await call('browser_list_tabs');
  const nav = await call('browser_navigate', { url, new_tab: true });
  const tab = nav.data.tab_id;
  assert(Number.isInteger(tab));
  await call('browser_switch_tab', { tab_id: tab });
  const cases = [
    ...[1, 2, 3].map(dpr => ({ width: 390, height: 844, mobile: true, device_scale_factor: dpr })),
    { width: 844, height: 390, mobile: true, device_scale_factor: 2 },
    { width: 768, height: 1024, mobile: false, device_scale_factor: 3 },
    ...[1, 2, 3].map(dpr => ({ noMeta: true, width: 390, height: 844, mobile: true, device_scale_factor: dpr })),
    { noMeta: true, width: 412, height: 915, mobile: true, device_scale_factor: 2.625 },
  ];
  for (const [i, { noMeta = false, ...args }] of cases.entries()) {
    await call('browser_navigate', { url: url + (noMeta ? 'no-meta' : '') });
    await call('browser_emulate', args);
    await wait(200);
    const actual = await page(tab, '({width:innerWidth,height:innerHeight,dpr:devicePixelRatio,visualScale:visualViewport.scale})');
    const name = `viewport-${i}.png`;
    const r = await call('browser_screenshot', { path: name, overwrite: true });
    const match = r.tekst.match(/Viewport: (\d+)×(\d+) CSS pixels, devicePixelRatio ([\d.]+), image (\d+)×(\d+) pixels/);
    assert(match, r.tekst);
    const [, w, h, dpr, iw, ih] = match.map(Number);
    const png = readFileSync(join(out, name));
    const layout = noMeta ? JSON.parse(await sw(`chrome.debugger.sendCommand({tabId:${tab}},'Page.getLayoutMetrics',{}).then(JSON.stringify)`)) : null;
    const measured = { noMeta, args, actual, layout, reported: { w, h, dpr, iw, ih }, png: [png.readUInt32BE(16), png.readUInt32BE(20)] };
    results.screenshots.push(measured);
    console.log('SCREENSHOT', JSON.stringify(measured));
    assert.equal(w, actual.width, 'CSS width must match the page, not device pixels');
    assert.equal(h, actual.height, 'CSS height must match the page, not device pixels');
    assert.equal(dpr, actual.dpr);
    assert.deepEqual(measured.png, [iw, ih]);
    assert.equal(iw, Math.round(args.width * dpr));
    assert.equal(ih, Math.round(args.height * dpr));
  }
  await call('browser_navigate', { url });
  await call('browser_emulate', { reset: true });
  const other = (await call('browser_navigate', { url: url + 'other', new_tab: true })).data.tab_id;
  await call('browser_switch_tab', { tab_id: tab });
  // Passive capture timings: call the original function with unchanged arguments and result.
  await sw(`globalThis.__d1010Original = optKald; globalThis.__d1010Times = [];
    optKald = async function(...args) { const start=Date.now(); try { return await __d1010Original(...args); }
      finally { __d1010Times.push({method:args[1],ms:Date.now()-start}); } }; true`);
  for (const mode of ['foreground', 'background', 'phone-background']) {
    await call('browser_switch_tab', { tab_id: tab });
    if (mode === 'phone-background') await call('browser_emulate', { preset: 'phone' });
    await sw('globalThis.__d1010Times = []; true');
    const name = `${mode}-${Date.now()}.mp4`;
    const start = (await call('browser_recording', { action: 'start', path: name, max_fps: 2, max_duration_s: 30 })).data;
    assert.equal(start.recording, true);
    // Change Chrome's visible tab without changing the recorder's fixed target.
    if (mode !== 'foreground') await sw(`chrome.tabs.update(${other},{active:true}).then(()=>true)`);
    const visibility = await page(tab, 'document.visibilityState');
    assert.equal(visibility, mode === 'foreground' ? 'visible' : 'hidden');
    await wait(12000);
    const status = (await call('browser_recording', { action: 'status' })).data;
    const stop = (await call('browser_recording', { action: 'stop' })).data;
    assert.equal(stop.recording, false);
    const timings = JSON.parse(await sw('JSON.stringify(__d1010Times)'));
    const mp4 = tjekMp4(readFileSync(join(out, name)));
    const probe = spawnSync('ffprobe', ['-v', 'error', '-count_frames', '-show_entries', 'stream=codec_name,width,height,nb_read_frames:format=duration', '-of', 'json', join(out, name)], { encoding: 'utf8' });
    assert.equal(probe.status, 0, probe.stderr);
    const decoded = spawnSync('ffmpeg', ['-v', 'error', '-i', join(out, name), '-map', '0:v:0', '-vsync', '0', '-f', 'framemd5', '-'], { encoding: 'utf8' });
    assert.equal(decoded.status, 0, decoded.stderr);
    const hashes = decoded.stdout.split('\n').filter(l => l && !l.startsWith('#')).map(l => l.split(',').at(-1).trim());
    const uniqueFrames = new Set(hashes).size;
    const result = { mode, visibility, name, start, status, stop, timings, mp4, probe: JSON.parse(probe.stdout), decodedFrames: hashes.length, uniqueFrames };
    results.recordings.push(result);
    console.log('RECORDING', JSON.stringify(result));
    assert(mp4.billeder >= 2 && hashes.length >= 2 && uniqueFrames >= 2, 'The recording must contain changing, decodable pictures');
    assert.equal(mp4.bredde, start.width);
    assert.equal(mp4.hoejde, start.height);
  }
  assertExtensionMirrors();
  console.log('PASS: screenshot dimensions and recording measurements completed');
} catch (e) {
  exit = 1;
  console.error(e.stack);
} finally {
  try { await srv.kald('browser_recording', { action: 'stop' }, 15000); } catch {}
  try { await sw('if(globalThis.__d1010Original) optKald=__d1010Original; true'); } catch {}
  writeFileSync(join(out, 'measurements.json'), JSON.stringify(results, null, 2) + '\n');
  await srv.stop();
  web.closeAllConnections();
  await new Promise(r => web.close(r));
}
process.exit(exit);
