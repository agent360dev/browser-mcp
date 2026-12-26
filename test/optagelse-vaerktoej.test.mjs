/**
 * #133 browser_recording gennem den AEGTE server (mcp-server/index.js som MCP over stdio) og en falsk udvidelse over WebSocket.
 * Udvidelsen er en gammel, uparret en (tomt hjem: maskinen har aldrig parret), som melder recording: true i sin hilsen og selv
 * skubber `recording_data` med aegte fragmenter fra udvidelsens MP4-skriver. Proeven laeser filen med sin egen laeser.
 *
 * Det, der proeves her (resten er i optagelse-server.test.mjs og udvidelsens egne proever):
 *  - start aabner filen og sender start med optagelsens id; stop faar resten skubbet foer svaret; svaret er kun tal og stien (T24)
 *  - en udvidelse uden recording: true faar intet, og ingen fil oprettes
 *  - stiens regler (som browser_pdf) og tallene afgoeres, foer noget sendes
 *  - data fra en anden forbindelse med det rigtige id aendrer intet (T17 gennem broen)
 *  - et afslag fra udvidelsen efterlader ingen fil; en lukket sokkel slutter optagelsen (connection-closed)
 *  - «Stop all agents»: udvidelsen har afsluttet og skubbet resten; stop svarer med dens grund, selv om kommandoen afvises (B2, T4)
 *  - S17: kolon og enhedsnavne paa Windows (funktionen fra index.js med en falsk platform)
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, existsSync, mkdirSync, writeFileSync, symlinkSync, readdirSync, rmSync, realpathSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer, nytHjem } from './hjaelp/aegte-server.mjs';
import { mp4Skriver } from './hjaelp/optagelse-blokke.mjs';
import { tjekMp4 } from './hjaelp/mp4-laeser.mjs';
import { UDELUKKEDE } from '../mcp-server/batch.js';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';
import { runInContext } from 'node:vm';

const WebSocket = createRequire(new URL('../mcp-server/package.json', import.meta.url))('ws');
const vent = (ms) => new Promise((r) => setTimeout(r, ms));

const { mp4Hoved, mp4Fragment } = mp4Skriver();
const AVCC = Uint8Array.from([1, 0x42, 0xe0, 0x28, 0xff, 0xe1, 0, 4, 0x67, 0x42, 0xe0, 0x28, 1, 0, 2, 0x68, 0xce]);
function stykke(n) {
  const frag = mp4Fragment({ seq: n, baseTime: (n - 1) * 2000, samples: [
    { data: new Uint8Array(3000).fill(n), key: true, dur: 1000 }, { data: new Uint8Array(700).fill(n + 1), key: false, dur: 1000 }] });
  const b = n === 1 ? Buffer.concat([Buffer.from(mp4Hoved({ width: 640, height: 360, avcC: AVCC })), Buffer.from(frag)]) : Buffer.from(frag);
  return b.toString('base64');
}

/** En falsk udvidelse, der forbinder til serverens spaend og svarer paa kommandoer med `svar(metode, params, u)`. */
async function falskUdvidelse(base, { recording = true, svar = () => ({}) } = {}) {
  const u = { kommandoer: [], ws: null, seq: 0 };
  for (let forsoeg = 0; forsoeg < 400 && !u.ws; forsoeg++) {
    for (let p = base; p < base + 5 && !u.ws; p++) {
      const ws = new WebSocket(`ws://127.0.0.1:${p}`, { origin: 'chrome-extension://' + 'a'.repeat(32) });
      ws.on('error', () => {});
      const ok = await new Promise((r) => { ws.once('open', () => r(true)); ws.once('error', () => r(false)); ws.once('unexpected-response', () => r(false)); });
      if (!ok) continue;
      u.ws = ws;
      ws.send(JSON.stringify({ type: 'hello', extensionId: 'a'.repeat(32), version: '1.35.0', name: 'falsk', ...(recording ? { recording: true } : {}) }));
      ws.on('message', async (d) => {
        let m; try { m = JSON.parse(String(d)); } catch { return; }
        if (m.id === undefined || !m.method) return;
        u.kommandoer.push(m);
        const r = await svar(m.method, m.params || {}, u);
        if (r && r.__error) ws.send(JSON.stringify({ id: m.id, error: r.__error }));
        else ws.send(JSON.stringify({ id: m.id, result: r ?? {} }));
      });
    }
    if (!u.ws) await vent(50);
  }
  if (!u.ws) throw new Error('den falske udvidelse fandt ingen server');
  u.skub = (o) => u.ws.send(JSON.stringify({ type: 'recording_data', ...o }));
  u.optagelsesKald = () => u.kommandoer.filter((k) => k.method === 'recording');
  return u;
}

async function opsaet({ recording = true, svar } = {}) {
  const hjem = nytHjem();
  const arbejd = join(hjem, 'arbejde');
  const s = await startServer({ hjem, env: { BROWSER_MCP_TEST_RECORDING_DISK_FLOOR: '0' } });
  const { foerste } = await s.bind();
  const u = await falskUdvidelse(s.base, { recording, svar });
  await foerste;   // list_tabs gik igennem: forbindelsen er valgt
  return { s, u, arbejd };
}

// Standardudvidelsen: start svarer ok; stop skubber det sidste stykke og slutgrunden, FOER den svarer (som offscreen.js).
const standardSvar = (method, p, u) => {
  if (method !== 'recording') return {};
  if (p.action === 'start') { u.id = p.id; return { ok: true, tab_id: 7, width: 640, height: 360 }; }
  if (p.action === 'stop') {
    u.skub({ id: p.id, seq: ++u.seq, data: stykke(u.seq), stats: { frames: 2 * u.seq } });
    u.skub({ id: p.id, seq: ++u.seq, end: 'stop', stats: { frames: 2 * (u.seq - 1) } });
    return { ok: true };
  }
  return {};
};

function ingenBilleddata(svar) {
  assert.ok(svar.tekst.length < 4096, `svaret er ${svar.tekst.length} tegn`);
  assert.doesNotMatch(svar.tekst, /[A-Za-z0-9+/=]{201}/, 'svaret har en lang base64-streng');
}

test('start -> skub -> status -> stop: filen er gyldig med laengden i hovedet, og svarene er kun tal og stien', { timeout: 90000 }, async () => {
  const { s, u, arbejd } = await opsaet({ svar: standardSvar });
  try {
    const start = await s.kald('browser_recording', { action: 'start', path: 'video/k.mp4' });
    assert.equal(start.isError, false, start.tekst);
    assert.equal(start.json.ok, true);
    assert.match(start.json.id, /^rec-[0-9a-f]{12}$/);
    assert.equal(start.json.tab_id, 7);
    assert.deepEqual([start.json.max_fps, start.json.max_width, start.json.max_duration_s], [2, 1280, 600]);
    ingenBilleddata(start);
    const sendt = u.optagelsesKald()[0].params;
    assert.deepEqual(sendt, { action: 'start', id: start.json.id, max_fps: 2, max_width: 1280, max_duration_s: 600 });
    const fil = join(arbejd, 'video', 'k.mp4');
    assert.ok(existsSync(fil), 'filen blev ikke aabnet ved start');
    // Foer noget er skubbet, kender status fanen og billedets stoerrelse fra udvidelsens svar paa start.
    const tidlig = await s.kald('browser_recording', { action: 'status' });
    assert.deepEqual([tidlig.json.tab_id, tidlig.json.width, tidlig.json.height, tidlig.json.bytes], [7, 640, 360, 0], tidlig.tekst);
    u.skub({ id: u.id, seq: ++u.seq, data: stykke(u.seq), stats: { frames: 2 } });
    u.skub({ id: u.id, seq: ++u.seq, data: stykke(u.seq), stats: { frames: 4, paused_for_user_s: 0, skipped_frames: 3 } });
    let status = null;
    for (let i = 0; i < 200 && !status; i++) { const r = await s.kald('browser_recording', { action: 'status' }); if (r.json?.fragments === 2) status = r; else await vent(30); }
    assert.ok(status, 'status naaede aldrig 2 fragmenter');
    assert.equal(status.json.recording, true);
    assert.equal(status.json.frames, 4);
    assert.equal(status.json.skipped_frames, 3, 'status siger ikke, hvor mange billeder tempo-reglen sprang over');
    ingenBilleddata(status);
    const stop = await s.kald('browser_recording', { action: 'stop' });
    assert.equal(stop.isError, false, stop.tekst);
    assert.equal(stop.json.reason, 'stop');
    assert.equal(stop.json.saved, fil);
    assert.equal(stop.json.fragments, 3);
    assert.equal(stop.json.duration_s, 6);
    ingenBilleddata(stop);
    const info = tjekMp4(readFileSync(fil));
    assert.equal(info.fragmenter, 3);
    assert.equal(info.mehd, 6000);
    // stop igen: samme sammendrag, intet nyt sendt
    const antal = u.optagelsesKald().length;
    const igen = await s.kald('browser_recording', { action: 'stop' });
    assert.equal(igen.json.saved, fil);
    // #159: a repeated stop returns the entire final result without sending another command.
    assert.deepEqual([igen.isError, igen.json.ok, igen.json.recording, igen.json.reason], [false, true, false, 'stop'], igen.tekst);
    assert.deepEqual(igen.json, stop.json);
    assert.equal(u.optagelsesKald().length, antal, 'et andet stop blev sendt til udvidelsen');
  } finally { await s.stop(); }
});

test('en udvidelse uden recording: true faar intet, og ingen fil oprettes', { timeout: 90000 }, async () => {
  const { s, u, arbejd } = await opsaet({ recording: false, svar: standardSvar });
  try {
    const r = await s.kald('browser_recording', { action: 'start', path: 'gammel.mp4' });
    assert.equal(r.isError, true);
    assert.equal(r.json?.error, 'extension-too-old-for-recording', r.tekst);
    assert.equal(r.json.sent, false);
    assert.equal(u.optagelsesKald().length, 0, 'start blev sendt til en udvidelse, der ikke kan optage');
    assert.equal(existsSync(join(arbejd, 'gammel.mp4')), false, 'en fil blev efterladt');
  } finally { await s.stop(); }
});

test('stiens regler og tallene afgoeres, foer noget sendes; intet oprettes', { timeout: 120000 }, async () => {
  const { s, u, arbejd } = await opsaet({ svar: standardSvar });
  const ude = realpathSync.native(mkdtempSync(join(tmpdir(), 'bmcp-ude-')));
  after(() => rmSync(ude, { recursive: true, force: true }));
  try {
    writeFileSync(join(arbejd, 'findes.mp4'), 'gammel');
    mkdirSync(join(arbejd, 'mappe.mp4'));
    symlinkSync(ude, join(arbejd, 'ud'));
    // Svaret er JSON med beskrivelsens fejlkoder (e2e 2/12: en fil, der fandtes, gav ren tekst «Error: A file already exists»).
    const tilfaelde = [
      [{ action: 'start' }, 'invalid-argument', /path is required/],
      [{ action: 'start', path: 'x.mov' }, 'invalid-argument', /must end in \.mp4/],
      [{ action: 'start', path: '../x.mp4' }, 'invalid-argument', /inside the working directory/],
      [{ action: 'start', path: 'ud/x.mp4' }, 'invalid-argument', /inside the working directory/],
      [{ action: 'start', path: 'findes.mp4' }, 'file-exists', /already exists/],
      [{ action: 'start', path: 'mappe.mp4' }, 'invalid-argument', /is a folder/],
      [{ action: 'start', path: '~/x.mp4' }, 'invalid-argument', /not expanded/],
      [{ action: 'start', path: 'a\0b.mp4' }, 'invalid-argument', /NUL/],
      [{ action: 'start', path: `${'n'.repeat(300)}.mp4` }, 'invalid-argument', /longer than 255/],
      // Paa Mac/Linux er C:\x.mp4 en Windows-sti og faar sin egen besked; paa Windows er den en aegte sti uden for arbejdsmappen
      // (MAALT 9/12, PR #153). Afvist er den begge steder.
      [{ action: 'start', path: 'C:\\x.mp4' }, 'invalid-argument', process.platform === 'win32' ? /inside the working directory/ : /Windows path/],
      [{ action: 'start', path: 'findes.mp4/x.mp4' }, 'invalid-argument', /is a file, not a folder/],
      [{ action: 'start', path: 'ok.mp4', max_fps: 'hurtigt' }, 'invalid-argument', /max_fps must be a number/],
      [{ action: 'start', path: 'ok.mp4', max_duration_s: 0 }, 'invalid-argument', /max_duration_s must be a number/],
      [{ action: 'begin', path: 'ok.mp4' }, 'invalid-action', /action must be/],
    ];
    for (const [args, kode, moenster] of tilfaelde) {
      const r = await s.kald('browser_recording', args);
      assert.equal(r.isError, true, `${JSON.stringify(args)} blev ikke afvist`);
      assert.equal(r.json?.error, kode, `${JSON.stringify(args)}: ${r.tekst}`);
      assert.equal(r.json.ok, false);
      if (kode !== 'invalid-action') assert.equal(r.json.sent, false, `${JSON.stringify(args)}: sent`);
      assert.match(r.json.note, moenster, JSON.stringify(args));
    }
    assert.equal(u.optagelsesKald().length, 0, 'en afvist start naaede udvidelsen');
    assert.equal(readFileSync(join(arbejd, 'findes.mp4'), 'utf8'), 'gammel');
    assert.deepEqual(readdirSync(ude), []);
    assert.equal(existsSync(join(arbejd, 'ok.mp4')), false);
    assert.equal(existsSync(join(arbejd, 'x.mov')), false);
    // over loftet: kappes og siges
    const r = await s.kald('browser_recording', { action: 'start', path: 'kappet.mp4', max_fps: 5, max_width: 4000, max_duration_s: 99999 });
    assert.equal(r.isError, false, r.tekst);
    assert.deepEqual([r.json.max_fps, r.json.max_width, r.json.max_duration_s], [2, 1920, 3600]);
    assert.match(r.json.note, /max_fps is capped at 2/);
    assert.deepEqual(u.optagelsesKald()[0].params, { action: 'start', id: r.json.id, max_fps: 2, max_width: 1920, max_duration_s: 3600 });
    // en optagelse ad gangen
    const anden = await s.kald('browser_recording', { action: 'start', path: 'anden.mp4' });
    assert.equal(anden.json?.error, 'recording-running', anden.tekst);
    assert.equal(existsSync(join(arbejd, 'anden.mp4')), false);
    await s.kald('browser_recording', { action: 'stop' });
  } finally { await s.stop(); }
});

test('T17 gennem broen: en anden forbindelse med det rigtige id og seq aendrer intet', { timeout: 90000 }, async () => {
  const { s, u, arbejd } = await opsaet({ svar: standardSvar });
  try {
    const start = await s.kald('browser_recording', { action: 'start', path: 't17.mp4' });
    const fremmed = await falskUdvidelse(s.base, { svar: () => ({}) });
    fremmed.skub({ id: start.json.id, seq: 1, data: stykke(1) });
    await vent(400);
    let st = await s.kald('browser_recording', { action: 'status' });
    assert.equal(st.json.bytes, 0, 'data fra en anden forbindelse blev skrevet');
    u.skub({ id: u.id, seq: ++u.seq, data: stykke(u.seq) });
    for (let i = 0; i < 200 && st.json.bytes === 0; i++) { await vent(30); st = await s.kald('browser_recording', { action: 'status' }); }
    assert.ok(st.json.bytes > 0, 'den rigtige forbindelses data blev ikke skrevet');
    fremmed.ws.terminate();
    await s.kald('browser_recording', { action: 'stop' });
    assert.equal(tjekMp4(readFileSync(join(arbejd, 't17.mp4'))).fragmenter, 2);
  } finally { await s.stop(); }
});

test('et afslag fra udvidelsen gaar videre med sin fejlkode, og ingen fil efterlades', { timeout: 90000 }, async () => {
  let n = 0;
  const svar = (m, p) => {
    if (m !== 'recording' || p.action !== 'start') return {};
    n++;
    // Det andet afslag har en fejlkode, der ikke er en kode, og en note paa 5000 tegn: ingen af dem naar modellen raat (T24).
    return n === 1 ? { ok: false, error: 'page-not-recordable', note: 'This page cannot be recorded (chrome://).', image: 'A'.repeat(5000) }
      : { ok: false, error: '<b>Bad code</b> '.repeat(20), note: 'Long note. '.repeat(500) };
  };
  const { s, arbejd } = await opsaet({ svar });
  try {
    const r = await s.kald('browser_recording', { action: 'start', path: 'nej.mp4' });
    assert.equal(r.isError, true);
    assert.equal(r.json.error, 'page-not-recordable');
    ingenBilleddata(r);
    assert.equal(existsSync(join(arbejd, 'nej.mp4')), false);
    const r2 = await s.kald('browser_recording', { action: 'start', path: 'nej2.mp4' });
    assert.equal(r2.isError, true);
    assert.equal(r2.json.error, 'recording-failed', 'en fejlkode, der ikke er en kode, gik videre');
    assert.ok(r2.json.note.length <= 640, `noten er ${r2.json.note.length} tegn`);
    ingenBilleddata(r2);
    assert.equal(existsSync(join(arbejd, 'nej2.mp4')), false);
  } finally { await s.stop(); }
});

test('stop: svarer udvidelsen uden at skubbe sin slutgrund, lukker serveren selv filen med reason stop', { timeout: 30000 }, async () => {
  const svar = (m, p, u) => {
    if (m !== 'recording') return {};
    if (p.action === 'start') { u.id = p.id; return { ok: true, tab_id: 4, width: 640, height: 360 }; }
    return { ok: true };   // en udvidelse, der har mistet optagelsen (fx genstartet): intet skubbet
  };
  const { s, u, arbejd } = await opsaet({ svar });
  try {
    await s.kald('browser_recording', { action: 'start', path: 'reserve.mp4' });
    u.skub({ id: u.id, seq: ++u.seq, data: stykke(u.seq) });
    await vent(200);
    const stop = await s.kald('browser_recording', { action: 'stop' });
    assert.equal(stop.isError, false, stop.tekst);
    assert.equal(stop.json.reason, 'stop');
    assert.equal(stop.json.saved, join(arbejd, 'reserve.mp4'));
    assert.equal(tjekMp4(readFileSync(join(arbejd, 'reserve.mp4'))).fragmenter, 1);
  } finally { await s.stop(); }
});

test('soklen lukker midt i optagelsen: den slutter med connection-closed, og filen er gyldig', { timeout: 90000 }, async () => {
  const { s, u, arbejd } = await opsaet({ svar: standardSvar });
  try {
    await s.kald('browser_recording', { action: 'start', path: 'luk.mp4' });
    u.skub({ id: u.id, seq: ++u.seq, data: stykke(u.seq) });
    await vent(200);
    u.ws.terminate();
    let st = null;
    for (let i = 0; i < 200; i++) { st = await s.kald('browser_recording', { action: 'status' }); if (typeof st.json?.saved === 'string') break; await vent(30); }
    assert.equal(st.json.reason, 'connection-closed');
    assert.equal(st.json.saved, join(arbejd, 'luk.mp4'));
    assert.equal(tjekMp4(readFileSync(join(arbejd, 'luk.mp4'))).fragmenter, 1);
  } finally { await s.stop(); }
});

test('B2/T4: efter «Stop all agents» har udvidelsen afsluttet og skubbet resten; stop svarer med dens grund, selv om kommandoen afvises', { timeout: 90000 }, async () => {
  const svar = (m, p, u) => {
    if (m !== 'recording') return {};
    if (p.action === 'start') { u.id = p.id; return { ok: true, tab_id: 3, width: 640, height: 360 }; }
    return { __error: 'paused-by-user: The user stopped all agents.' };
  };
  const { s, u, arbejd } = await opsaet({ svar });
  try {
    await s.kald('browser_recording', { action: 'start', path: 'pause.mp4' });
    u.skub({ id: u.id, seq: ++u.seq, data: stykke(u.seq) });
    u.skub({ id: u.id, seq: ++u.seq, data: stykke(u.seq), end: 'stopped-by-user' });
    await vent(200);
    const stop = await s.kald('browser_recording', { action: 'stop' });
    assert.equal(stop.isError, false, stop.tekst);
    assert.equal(stop.json.reason, 'stopped-by-user');
    assert.equal(tjekMp4(readFileSync(join(arbejd, 'pause.mp4'))).fragmenter, 2);
  } finally { await s.stop(); }
});

test('F10: stop under «Stop all agents», foer offscreen har skubbet resten - stop venter paa resten og svarer stopped-by-user', { timeout: 90000 }, async () => {
  // Udvidelsen har allerede afsluttet (stopped-by-user), og offscreen toemmer koderen i op til 3 s. Stop afvises af pausen; foer lukkede
  // serveren saa filen med det samme, uden de sidste stykker, og grunden blev stop.
  const svar = (m, p, u) => {
    if (m !== 'recording') return {};
    if (p.action === 'start') { u.id = p.id; return { ok: true, tab_id: 3, width: 640, height: 360 }; }
    setTimeout(() => {
      u.skub({ id: u.id, seq: ++u.seq, data: stykke(u.seq) });
      u.skub({ id: u.id, seq: ++u.seq, end: 'stopped-by-user' });
    }, 300);
    return { ok: false, error: 'paused-by-user', sent: false, note: 'The user stopped all agents in the Browser MCP popup.' };
  };
  const { s, u, arbejd } = await opsaet({ svar });
  try {
    await s.kald('browser_recording', { action: 'start', path: 'hale.mp4' });
    u.skub({ id: u.id, seq: ++u.seq, data: stykke(u.seq) });
    await vent(200);
    const stop = await s.kald('browser_recording', { action: 'stop' });
    assert.equal(stop.isError, false, stop.tekst);
    assert.equal(stop.json.reason, 'stopped-by-user');
    assert.equal(stop.json.fragments, 2, 'de sidste stykker naaede ikke filen');
    assert.equal(tjekMp4(readFileSync(join(arbejd, 'hale.mp4'))).fragmenter, 2);
    const calls = u.optagelsesKald().length;
    const repeated = await s.kald('browser_recording', { action: 'stop' });
    assert.equal(repeated.isError, false, repeated.tekst);
    assert.deepEqual(repeated.json, stop.json, 'A recording ended by the user must keep its final result too');
    assert.equal(u.optagelsesKald().length, calls, 'Repeated stop sent another command after the user ended recording');
  } finally { await s.stop(); }
});

test('F8: beskrivelsen siger det maalte - minimeret giver billeder, 6-8 animationskald i sekundet, op til en fjerdedel paa en tung side', async () => {
  // M5 5/5 og M6 41/41 billeder med vinduet minimeret; 6,4 kald i sekundet med den skalerede fangst; k=3 paa den tunge side 25,9 %
  // mod 6,4 % uden optagelse (m3-tempo-202612021931). De gamle tal (8 i sekundet, 1,5-23 %) var fra en opsaetning, der ikke udgives.
  const { TOOLS } = await import('../mcp-server/tools.js');
  const d = TOOLS.find((t) => t.name === 'browser_recording').description;
  assert.doesNotMatch(d, /minimi[sz]ed/i, 'beskrivelsen siger stadig, at et minimeret vindue ikke giver billeder');
  assert.match(d, /about 6-8 times a second/);
  assert.doesNotMatch(d, /23 %/);
  assert.match(d, /up to about a quarter of its time on a heavy page/);
  assert.match(d, /cannot draw the tab \(for example under heavy load\)/);
  assert.match(d, /when the debugger is detached/, 'F3 goer den sand: reattach_debugger afslutter optagelsen');
});

test('#159: recording descriptions disclose the measured inactive-tab frame rate', async () => {
  const { TOOLS } = await import('../mcp-server/tools.js');
  const descriptions = [
    ['tool', TOOLS.find((t) => t.name === 'browser_recording').description],
    ...['README.md', 'mcp-server/README.md', 'content/browsermcp-docs-tools.md', 'docs/docs/tools/index.html', 'CHANGELOG.md']
      .map((file) => [file, readFileSync(new URL('../' + file, import.meta.url), 'utf8')
        .replace(/<[^>]+>/g, '').replace(/`/g, '').replace(/\s+/g, ' ')]),
  ];
  for (const [source, text] of descriptions) {
    assert.match(text, /not the active tab in its window records at (?:a much lower rate \(about|about) 0\.4 frames a second/, source);
    assert.match(text, /measured on Windows with Chrome 158/, source);
  }
});

test('#159: recording descriptions explain repeated stop and when not-recording applies', async () => {
  const { TOOLS } = await import('../mcp-server/tools.js');
  const description = TOOLS.find((t) => t.name === 'browser_recording').description;
  assert.match(description, /already ended .*same final result again/);
  assert.match(description, /not-recording is the answer only when this server has not started any recording/);
  for (const file of ['content/browsermcp-docs-tools.md', 'docs/docs/tools/index.html', 'CHANGELOG.md']) {
    const text = readFileSync(new URL('../' + file, import.meta.url), 'utf8')
      .replace(/<[^>]+>/g, '').replace(/`/g, '').replace(/\s+/g, ' ');
    assert.match(text, /already ended.*same final result again/, file);
    assert.match(text, /not-recording.*this server has not started any/, file);
  }
});

test('#159: network descriptions explain field-value redaction without promising value matching everywhere', async () => {
  const { TOOLS } = await import('../mcp-server/tools.js');
  const description = TOOLS.find((t) => t.name === 'browser_network').description;
  for (const source of ['extension/background.js', 'mcp-server/extension/background.js']) {
    const extension = indlaesUdvidelse({ kilde: source });
    const note = runInContext('NET_NOTE_RENSET', extension.ctx);
    for (const text of [description, note]) {
      assert.match(text, /a value given for a secret-named field/);
      assert.match(text, /\{"field":"password","value":\.\.\.\}/);
      assert.doesNotMatch(text, /a value that repeats a secret-named field/);
    }
    const redacted = extension.hent('netRensJson')({
      field: 'password', value: 'sample-phrase', elsewhere: 'sample-phrase',
    });
    assert.equal(redacted.value, 'REDACTED');
    assert.equal(redacted.elsewhere, 'sample-phrase', 'Redaction is based on field names and value shapes');
  }
});

test('optagelsen er ikke et trin i browser_batch (UDELUKKEDE)', () => {
  assert.match(UDELUKKEDE.browser_recording, /outlives the batch/);
});

test('S17: paa Windows afvises kolon efter drevbogstavet og enhedsnavne; andre steder er de almindelige navne', () => {
  const kilde = readFileSync(new URL('../mcp-server/index.js', import.meta.url), 'utf8');
  const a = kilde.indexOf('const WINDOWS_ENHEDER = ');
  const b = kilde.indexOf('\n}\n', kilde.indexOf('function windowsNavnFejl(')) + 3;
  assert.ok(a > 0 && b > a, 'windowsNavnFejl findes ikke i index.js');
  const fn = new Function('process', `${kilde.slice(a, b)}; return windowsNavnFejl;`)({ platform: 'darwin' });
  for (const sti of ['a.txt:x.mp4', 'C:\\Users\\a\\b.txt:s.mp4', 'CON.mp4', 'video\\nul.pdf', 'Com1.mp4', 'lpt9.x.pdf', 'aux .mp4']) {
    assert.ok(fn(sti, 'win32'), `${sti} blev ikke afvist paa Windows`);
    assert.equal(fn(sti, 'darwin'), null, `${sti} blev afvist uden for Windows`);
  }
  for (const sti of ['C:\\Users\\a\\video.mp4', 'video/run.mp4', 'console.mp4', 'con-x.mp4', 'D:rel.pdf']) assert.equal(fn(sti, 'win32'), null, `${sti} blev afvist`);
  assert.equal(fn('CON.mp4'), null, 'standarden er ikke serverens egen platform');
});
