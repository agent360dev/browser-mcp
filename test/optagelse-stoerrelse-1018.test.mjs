/**
 * 10.18 (#159): max_width op til 1920, standard 1280. Koderen (offscreen.js) i vm, service workeren i selen, serveren som proces.
 * H.264-niveauet (tabel A-1): et billede paa 4.0 maa have 8192 makroblokke, paa 5.0 22.080. Et niveau, der er for lille, maa ikke vaelges,
 * ogsaa naar Chrome siger ja til det.
 */
import './token-11-1-mirrors.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { koderKilde } from './hjaelp/optagelse-blokke.mjs';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';
import { startServer, nytHjem } from './hjaelp/aegte-server.mjs';
import { TOOLS } from '../mcp-server/tools.js';
const WebSocket = createRequire(new URL('../mcp-server/package.json', import.meta.url))('ws');
const ren = (x) => JSON.parse(JSON.stringify(x));
const PORT = 9101;
const L40 = 'avc1.42E028', L50 = 'avc1.4D4032';

function koder(kan = [L40, L50]) {
  const lyttere = [];
  const valgt = [];
  const spurgt = [];
  const ws = { readyState: 1, bufferedAmount: 0, send() {} };
  const id = 'a'.repeat(32);
  const ctx = vm.createContext({ console, performance: { now: () => 1 }, setInterval: () => 1, clearInterval() {}, setTimeout, clearTimeout, TextEncoder, URL, atob, btoa, Blob,
    WebSocket: { OPEN: 1 }, connections: new Map([[PORT, ws]]), genAf: new WeakMap([[ws, 'g']]), erBevist: () => true,
    OffscreenCanvas: class { getContext() { return { fillRect() {} }; } },
    VideoEncoder: class { static async isConfigSupported(c) { spurgt.push(c.codec); return { supported: kan.includes(c.codec) }; } configure(c) { valgt.push(ren(c)); this.state = 'configured'; } },
    chrome: { runtime: { id, getURL: (f) => `chrome-extension://${id}/${f}`, sendMessage: async () => {}, onMessage: { addListener: (f) => lyttere.push(f) } } } });
  vm.runInContext(koderKilde(), ctx);
  return { valgt, spurgt, start: (width, height) => new Promise((ok) => { for (const f of lyttere) f({ type: 'bmcp_rec_start', id: 'r', port: PORT, gen: 'g', width, height, fps: 2 },
    { id, url: `chrome-extension://${id}/background.js` }, (r) => ok(ren(r))); }) };
}

for (const [navn, w, h, codec] of [['bred', 1920, 1080, L40], ['bred, én raekke makroblokke over 4.0', 1920, 1090, L50], ['kvadratisk', 1920, 1920, L50],
  ['hoej', 1080, 1920, L40], ['hoej, over 4.0', 1100, 1920, L50], ['smal og hoej', 390, 1920, L40]]) {
  test(`niveauet passer til stoerrelsen: ${navn} ${w}x${h}`, async () => {
    const k = koder();
    const r = await k.start(w, h);
    assert.equal(r.ok, true, `${w}x${h} afvist: ${JSON.stringify(r)}`);
    assert.deepEqual([k.valgt[0].codec, k.valgt[0].width, k.valgt[0].height], [codec, w, h]);
  });
}
test('kan Chrome kun 4.0, afvises 1920x1920 med grund - og 4.0 proeves ikke, selv om Chrome siger ja', async () => {
  const k = koder([L40]);
  const r = await k.start(1920, 1920);
  assert.deepEqual([r.ok, r.error], [false, 'encoder-unsupported'], JSON.stringify(r));
  assert.match(r.note, /1920x1920 \(level 5\.0\)/);
  assert.match(r.note, /smaller max_width/);
  assert.match(r.note, /Nothing was recorded/);
  assert.deepEqual([k.spurgt, k.valgt], [[L50], []]);
});
test('graensen er 1920 i begge retninger', async () => {
  assert.equal((await koder().start(1920, 1920)).ok, true);
  assert.equal((await koder().start(1922, 1080)).error, 'invalid-argument');
  assert.equal((await koder().start(1080, 1922)).error, 'invalid-argument');
});

async function sw(bredde, hoejde, taethed, max_width) {
  const start = [];
  const clip = [];
  const u = indlaesUdvidelse({ svar: {
    'debugger.getTargets': () => [{ tabId: 5, attached: true }],
    'tabs.get': { id: 5, url: 'https://x.dk/', title: 'S', windowId: 1, active: true },
    'debugger.sendCommand': (m, metode, p) => {
      if (metode === 'Page.getLayoutMetrics') return { cssVisualViewport: { clientWidth: bredde, clientHeight: hoejde }, visualViewport: { clientWidth: bredde * taethed, clientHeight: hoejde * taethed } };
      if (metode === 'Page.captureScreenshot') { clip.push(ren(p.clip)); return { data: 'QUJD' }; }
      return {};
    },
    'runtime.sendMessage': (m) => { if (m?.type === 'bmcp_rec_start') start.push(ren(m)); return m?.type === 'bmcp_rec_tick' ? { kendt: true } : { ok: true }; },
  } });
  u.hent('sessions').set(PORT, { tabIds: new Set([5]), activeTabId: 5, groupId: 11, label: 'C', color: 'blue', gen: 'g', faneGen: new Map() });
  const r = await u.hent('dispatch')(PORT, 'recording', { action: 'start', id: 'rec-1', max_fps: 2, max_duration_s: 60, ...(max_width ? { max_width } : {}) }).then(ren);
  for (let i = 0; i < 200 && !clip.length; i++) await new Promise((ok) => setTimeout(ok, 10));
  await vm.runInContext("optagelseSlut('stop')", u.ctx);
  return { r, start: start[0], tegnet: clip[0] && [clip[0].width * clip[0].scale * taethed, clip[0].height * clip[0].scale * taethed].map(Math.round) };
}
for (const [navn, arg, maal] of [
  ['bred side', [2560, 1440, 1, 1920], [1920, 1080]], ['kvadratisk side', [2000, 2000, 1, 1920], [1920, 1920]], ['hoej side', [1080, 2400, 1, 1920], [864, 1920]],
  ['taethed 2', [1440, 900, 2, 1920], [1920, 1200]], ['en mindre side forstoerres ikke', [1500, 800, 1, 1920], [1500, 800]],
  ['over graensen', [4000, 4000, 1, 5000], [1920, 1920]]]) {
  test(`service workeren: ${navn} ${arg.join(' ')} -> ${maal.join('x')}, og svaret siger netop det`, async () => {
    const { r, start, tegnet } = await sw(...arg);
    assert.deepEqual([r.width, r.height], maal);
    assert.deepEqual([start.width, start.height], maal, 'koderen fik en anden stoerrelse end svaret');
    assert.ok(Math.abs(tegnet[0] - maal[0]) <= 1 && Math.abs(tegnet[1] - maal[1]) <= 1, `Chrome tegner ${tegnet}`);
  });
}
test('service workeren: uden max_width er det stadig 1280, og 1920 giver mere end standarden', async () => {
  assert.equal((await sw(2560, 1440, 1, undefined)).r.width, 1280);
  assert.equal((await sw(2560, 1440, 1, 1920)).r.width, 1920);
});

test('den aegte server: 1920 naar udvidelsen, standarden er 1280, 1921 kappes og siges; svaret og noten har den optagne stoerrelse', { timeout: 90000 }, async () => {
  const hjem = nytHjem();
  const s = await startServer({ hjem, env: { BROWSER_MCP_TEST_RECORDING_DISK_FLOOR: '0' } });
  const { foerste } = await s.bind();
  const kald = [];
  let ws = null;
  let afvis = false;
  for (let i = 0; i < 400 && !ws; i++) {
    for (let p = s.base; p < s.base + 5 && !ws; p++) {
      const w = new WebSocket(`ws://127.0.0.1:${p}`, { origin: 'chrome-extension://' + 'a'.repeat(32) });
      w.on('error', () => {});
      if (await new Promise((r) => { w.once('open', () => r(true)); w.once('error', () => r(false)); })) ws = w;
    }
    if (!ws) await new Promise((r) => setTimeout(r, 50));
  }
  ws.on('message', (d) => {
    const m = JSON.parse(String(d));
    if (m.id === undefined || !m.method) return;
    let result = { ok: true };
    if (m.method === 'recording' && m.params.action === 'start') {
      kald.push(m.params);
      result = afvis ? { ok: false, error: 'encoder-unsupported', note: 'This Chrome cannot encode H.264 video at 1920x1920 (level 5.0).' } : { ok: true, tab_id: 7, width: 1728, height: 1080 };
    }
    ws.send(JSON.stringify({ id: m.id, result }));
  });
  ws.send(JSON.stringify({ type: 'hello', extensionId: 'a'.repeat(32), version: '1.38.0', name: 'f', recording: true }));
  try {
    await foerste;
    for (const [arg, sendt, kappet] of [[{ max_width: 1920 }, 1920, false], [{}, 1280, false], [{ max_width: 1921 }, 1920, true]]) {
      const r = await s.kald('browser_recording', { action: 'start', path: `v${kald.length}.mp4`, ...arg });
      assert.equal(r.isError, false, r.tekst);
      assert.equal(kald.at(-1).max_width, sendt, JSON.stringify(arg));
      assert.deepEqual([r.json.width, r.json.height, r.json.max_width], [1728, 1080, sendt]);
      assert.match(r.json.note, /The video is 1728x1080 px/);
      assert.equal(/max_width is capped at 1920/.test(r.json.note), kappet);
      await s.kald('browser_recording', { action: 'stop' });
    }
    afvis = true;
    const r = await s.kald('browser_recording', { action: 'start', path: 'afvist.mp4', max_width: 1920 });
    assert.deepEqual([r.isError, r.json.error], [true, 'encoder-unsupported']);
    assert.match(r.json.note, /1920x1920 \(level 5\.0\)/);
    assert.equal(existsSync(join(hjem, 'arbejde/afvist.mp4')), false);
  } finally { ws.close(); await s.stop(); }
});

test('teksterne siger 1920 og standarden 1280, og lover intet tempo ved 1920', () => {
  assert.match(TOOLS.find((t) => t.name === 'browser_recording').inputSchema.properties.max_width.description, /160 to 1920 px \(default 1280\)/);
  for (const f of ['content/browsermcp-docs-tools.md', 'docs/docs/tools/index.html']) {
    const t = readFileSync(new URL('../' + f, import.meta.url), 'utf8').replace(/<[^>]+>/g, '').replace(/`/g, '');
    assert.match(t, /max_width \(width and height, default 1280, at most 1920/, f);
  }
});
