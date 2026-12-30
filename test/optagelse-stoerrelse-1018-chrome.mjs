// 10.18 i aegte Chrome: /srv/ps/bin/rum node scripts/flow-isoleret.mjs --koer test/optagelse-stoerrelse-1018-chrome.mjs
// Billeder pr. sekund ved max_width 1280 og 1920 paa samme side (tre runder, med /proc/loadavg), og niveau og maal i filerne fra ffprobe.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { startMcpServer, lavChromeSele } from './flow/parring-chrome.mjs';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const web = createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html' });
  r.end('<title>maal</title><body style="margin:0;overflow:hidden;font:16px sans-serif"><canvas id=c width=600 height=300></canvas>' + '<p>The quick brown fox jumps over the lazy dog. </p>'.repeat(60) +
    "<script>setInterval(()=>{const x=c.getContext('2d');x.fillStyle='hsl('+Date.now()/10%360+',90%,50%)';x.fillRect(0,0,600,300)},100)</script>"); });
await new Promise((r) => web.listen(0, '127.0.0.1', r));
const cwd = mkdtempSync(join(tmpdir(), 'str-1018-'));
const srv = startMcpServer({ index: join(root, 'mcp-server/index.js'), cwd, env: process.env });
void lavChromeSele; void createRequire;
const kald = async (n, a = {}) => { const r = await srv.kald(n, a, 45000); assert(!r.isError && !r.data?.error, `${n}: ${r.tekst}`); return r.data; };
const rec = (action, a = {}) => kald('browser_recording', { action, ...a });
const optag = async (navn, max_width, ms) => {
  const last = readFileSync('/proc/loadavg', 'utf8').trim();
  const start = await rec('start', { path: navn + '.mp4', max_width });
  await wait(ms);
  const stop = await rec('stop');
  const p = JSON.parse(spawnSync('ffprobe', ['-v', 'error', '-count_frames', '-show_entries', 'stream=profile,level,width,height,nb_read_frames', '-of', 'json', join(cwd, navn + '.mp4')], { encoding: 'utf8' }).stdout).streams[0];
  assert.deepEqual([p.width, p.height], [start.width, start.height], 'filen har en anden stoerrelse end svaret');
  assert.deepEqual([stop.width, stop.height], [start.width, start.height]);
  assert(Math.ceil(p.width / 16) * Math.ceil(p.height / 16) <= (p.level <= 40 ? 8192 : 22080), `niveau ${p.level} er for lavt til ${p.width}x${p.height}`);
  console.log('MAALT', JSON.stringify({ navn, max_width, optaget: `${p.width}x${p.height}`, profil: p.profile, niveau: p.level / 10, fps: +(stop.frames / stop.elapsed_s).toFixed(2),
    billeder: stop.frames, oversprunget: stop.skipped_frames, sekunder: stop.elapsed_s, bytes: stop.bytes, loadavg: last }));
  return { start, stop, p };
};
let kode = 0;
try {
  void srv.kald('browser_list_tabs', {}, 60000).catch(() => {});
  for (let n = 0; n < 120 && !/extension connected/i.test(srv.log); n++) await wait(250);
  await kald('browser_list_tabs');
  await kald('browser_navigate', { url: `http://127.0.0.1:${web.address().port}/`, new_tab: true });
  const maal = (width, height) => kald('browser_emulate', { width, height, mobile: false, device_scale_factor: 1 });
  await maal(1920, 1080);
  for (let i = 1; i <= 3; i++) for (const b of i % 2 ? [1280, 1920] : [1920, 1280]) {
    const r = await optag(`runde${i}-${b}`, b, 8000);
    assert.equal(r.start.width, b);
  }
  await maal(1920, 1920);
  assert.deepEqual((await optag('kvadrat', 1920, 3500)).p.level, 50);
  await maal(1080, 1920);
  assert.deepEqual((await optag('hoej', 1920, 3500)).p.height, 1920);
  await maal(1000, 700);
  assert.deepEqual((await optag('lille', 1920, 2500)).p.width, 1000);
  console.log('PASS: 10.18 in real Chrome');
} catch (e) { kode = 1; console.error(e.stack); }
await srv.stop(); web.closeAllConnections(); web.close();
process.exit(kode);
