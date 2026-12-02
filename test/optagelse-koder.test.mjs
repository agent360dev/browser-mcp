/**
 * #133 browser_recording: koderen i offscreen.js (blokken «koderen»). Billederne fra service workeren tegnes i en fast kasse, kodes og
 * skubbes som MP4-fragmenter paa den forbindelse, start kom fra. Reviewets B2, S1, S3, S4, S5, S10, S12, S13 og T5, T7, T12, T13, T18, T19, T22.
 *
 * Blokken skaeres ud af kilden og koeres i en VM med en falsk WebCodecs-koder (den koder intet, men svarer som Chromes: et stykke pr.
 * billede, decoderConfig med det foerste) og et ur, proeven selv flytter. Filen laeses af proevens egen laeser (hjaelp/mp4-laeser.mjs), og
 * skubbene sendes gennem serverens egen modtager (mcp-server/optagelse.js), saa de to halvdele proeves mod hinanden.
 * Den sidste proeve indlaeser hele offscreen.js (hjaelp/bro-i-vm.mjs): hilsenen og en forbindelse, der lukker.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { koderKilde } from './hjaelp/optagelse-blokke.mjs';
import { tjekMp4 } from './hjaelp/mp4-laeser.mjs';
import { lavOptagelser } from '../mcp-server/optagelse.js';
import { parretBro, lavBro, BAGGRUND as BRO_BAGGRUND, venteTil } from './hjaelp/bro-i-vm.mjs';

const UDV = 'b'.repeat(32);
const BAGGRUND = Object.freeze({ id: UDV, url: `chrome-extension://${UDV}/background.js` });
const POPUP = Object.freeze({ id: UDV, url: `chrome-extension://${UDV}/popup.html` });
const FANE = Object.freeze({ id: UDV, url: 'https://x.dk/', tab: { id: 5 } });
const ID = 'rec-0000000000b1';
const PORT = 19001;
const AVCC = Uint8Array.from([1, 0x42, 0xe0, 0x28, 0xff, 0xe1, 0, 4, 0x67, 0x42, 0xe0, 0x28, 1, 0, 2, 0x68, 0xce]);
const ANDEN_AVCC = Uint8Array.from([1, 0x42, 0xe0, 0x32, 0xff, 0xe1, 0, 4, 0x67, 0x42, 0xe0, 0x32, 1, 0, 2, 0x68, 0xce]);
const ren = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
const billedData = (w, h) => Buffer.from(`${w}x${h}`).toString('base64');

const mapper = [];
after(() => { for (const m of mapper) fs.rmSync(m, { recursive: true, force: true }); });

/** Koderen i en VM. Uret (performance.now) flyttes af proeven; intervallerne koeres af proeven (s.vagt()). */
function sele({ codecs = ['avc1.42E028', 'avc1.4D4032'], uden = false, foersteSomDelta = false } = {}) {
  const klokke = { nu: 50000, dato: Date.UTC(2026, 11, 2, 21, 0, 0) };
  const lyttere = [];
  const tilSW = [];
  const intervaller = new Map();
  let naesteId = 0;
  const koder = { alle: [], spurgt: [] };
  const tegnet = [];
  class FalskKoder {
    static async isConfigSupported(c) { koder.spurgt.push(c.codec); return { supported: codecs.includes(c.codec), config: c }; }
    constructor({ output, error }) {
      Object.assign(this, { output, fejl: error, state: 'unconfigured', encodeQueueSize: 0, kodet: [], holdt: [], holdUd: false, kast: false,
        beskrivelse: AVCC, beskrivelseSendt: false, flushKald: 0, n: 0 });
      koder.alle.push(this);
    }
    configure(c) { this.config = c; this.state = 'configured'; }
    encode(frame, o) {
      if (this.state !== 'configured' || this.kast) throw new Error('InvalidStateError: the encoder cannot encode');
      const e = { ts: frame.timestamp, key: Boolean(o?.keyFrame) && !(foersteSomDelta && this.n === 0), n: this.n++ };
      this.kodet.push(e);
      if (this.holdUd) { this.holdt.push(e); return; }
      queueMicrotask(() => this.ud(e));
    }
    ud(e) {
      if (this.state !== 'configured') return;
      const meta = this.beskrivelseSendt ? undefined : { decoderConfig: { codec: this.config.codec, description: this.beskrivelse.buffer.slice(0) } };
      this.beskrivelseSendt = true;
      this.output({ type: e.key ? 'key' : 'delta', timestamp: e.ts, byteLength: 40 + (e.n % 7), copyTo(d) { d.fill((e.n % 200) + 1); } }, meta);
    }
    async flush() { this.flushKald++; for (const e of this.holdt.splice(0)) this.ud(e); }
    close() { this.state = 'closed'; }
  }
  class Sokkel {
    constructor() { this.readyState = 1; this.bufferedAmount = 0; this.sendt = []; }
    send(d) { if (this.readyState !== 1) throw new Error('closed'); this.sendt.push(JSON.parse(d)); }
  }
  const bevist = new WeakSet();
  const ctx = {
    console: { log() {}, warn() {}, error() {} },
    performance: { now: () => klokke.nu },
    Date: { now: () => klokke.dato, UTC: Date.UTC },
    setInterval: (f) => { const id = ++naesteId; intervaller.set(id, f); return id; },
    clearInterval: (id) => { intervaller.delete(id); },
    setTimeout: (f, ms) => { const t = setTimeout(f, ms); t.unref?.(); return t; },
    clearTimeout,
    queueMicrotask,
    Promise, Uint8Array, ArrayBuffer, Array, Object, Number, String, Boolean, Math, JSON, Error, Map, Set, WeakMap, URL, TextEncoder, Blob, atob, btoa,
    WebSocket: { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 },
    connections: new Map(),
    genAf: new WeakMap(),
    erBevist: (ws) => bevist.has(ws),
    ...(uden ? {} : {
      VideoEncoder: FalskKoder,
      VideoFrame: class { constructor(kilde, init) { this.timestamp = init.timestamp; } close() {} },
      OffscreenCanvas: class {
        constructor(w, h) { this.width = w; this.height = h; }
        getContext() { return { fillStyle: '', fillRect: (...a) => tegnet.push(['fillRect', ...a]), drawImage: (b, ...a) => tegnet.push(['drawImage', b.width, b.height, ...a]) }; }
      },
      createImageBitmap: async (blob) => {
        const m = /^(\d+)x(\d+)$/.exec(await blob.text());
        if (!m) throw new Error('The source image could not be decoded.');
        return { width: Number(m[1]), height: Number(m[2]), close() {} };
      },
    }),
    chrome: { runtime: { id: UDV, getURL: (f) => `chrome-extension://${UDV}/${f}`,
      sendMessage: async (m) => { tilSW.push(ren(m)); return { ok: true }; }, onMessage: { addListener: (f) => lyttere.push(f) } } },
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(koderKilde(), ctx, { filename: 'offscreen.js (koderen)' });

  const s = {
    ctx, klokke, koder, tegnet, tilSW,
    get enc() { return koder.alle.at(-1); },
    /** En aaben, bevist forbindelse paa porten med generationen. */
    forbind(port = PORT, gen = 'g-1', { bevis = true } = {}) {
      const ws = new Sokkel();
      ctx.connections.set(port, ws);
      ctx.genAf.set(ws, gen);
      if (bevis) bevist.add(ws);
      s.ws = ws;
      return ws;
    },
    afbevis(ws) { bevist.delete(ws); },
    frem(ms) { klokke.nu += ms; },
    vagt() { for (const f of [...intervaller.values()]) f(); },
    /** En besked til lytterne. Giver svaret, eller undefined, hvis ingen lytter tog den. */
    besked(m, afsender = BAGGRUND) {
      return new Promise((ok) => {
        let tog = false;
        for (const f of lyttere) if (f(m, afsender, (r) => ok(ren(r))) === true) tog = true;
        if (!tog) setImmediate(() => ok(undefined));
      });
    },
    start: (p = {}, afsender) => s.besked({ type: 'bmcp_rec_start', id: ID, port: PORT, gen: 'g-1', width: 640, height: 400, fps: 2, ...p }, afsender),
    billede: (w = 1280, h = 800, id = ID) => s.besked({ type: 'bmcp_rec_frame', id, data: billedData(w, h) }),
    tik: (stats = {}, id = ID) => s.besked({ type: 'bmcp_rec_tick', id, stats }),
    slut: (reason = 'stop', stats = undefined) => s.besked({ type: 'bmcp_rec_end', id: ID, reason, stats }),
    skub: () => s.ws.sendt.filter((m) => m.type === 'recording_data'),
    /** Skubbenes data samlet til en fil. */
    fil: () => Buffer.concat(s.skub().filter((m) => m.data).map((m) => Buffer.from(m.data, 'base64'))),
    afsluttet: () => tilSW.filter((m) => m.type === 'bmcp_rec_ended'),
    live: (udtryk) => vm.runInContext(udtryk, ctx),
  };
  return s;
}

/** Et billede hvert `mellem` ms, `antal` gange, med et tik hvert sekund (som service workeren). */
async function optag(s, antal, mellem = 500, { tikStats = {} } = {}) {
  let sidenTik = 0;
  for (let i = 0; i < antal; i++) {
    const svar = await s.billede();
    assert.equal(svar?.ok, true, `billede ${i + 1}: ${JSON.stringify(svar)}`);
    for (let gaaet = 0; gaaet < mellem;) {
      const skridt = Math.min(mellem - gaaet, 1000 - sidenTik);
      s.frem(skridt);
      gaaet += skridt;
      sidenTik += skridt;
      if (sidenTik >= 1000) { sidenTik = 0; s.vagt(); await s.tik(tikStats); }
    }
  }
}

function serverMappe() {
  const m = fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(), 'bmcp-koder-')));
  mapper.push(m);
  return m;
}

test('start: H.264 niveau 4.0, ellers 5.0, ellers afvist uden en koder; 1 Mbit/s i den faste kasse', async () => {
  const a = sele();
  a.forbind();
  assert.deepEqual(await a.start(), { ok: true, codec: 'avc1.42E028' });
  assert.deepEqual([a.enc.config.codec, a.enc.config.width, a.enc.config.height, a.enc.config.bitrate], ['avc1.42E028', 640, 400, 1000000]);
  assert.deepEqual(ren(a.enc.config.avc), { format: 'avc' });

  const b = sele({ codecs: ['avc1.4D4032'] });
  b.forbind();
  assert.deepEqual(await b.start(), { ok: true, codec: 'avc1.4D4032' });
  assert.deepEqual(b.koder.spurgt, ['avc1.42E028', 'avc1.4D4032']);

  const c = sele({ codecs: [] });
  c.forbind();
  const r = await c.start();
  assert.equal(r.ok, false);
  assert.equal(r.error, 'encoder-unsupported');
  assert.match(r.note, /640x400/);
  assert.equal(c.koder.alle.length, 0, 'der blev lavet en koder, selv om start blev afvist');
  assert.deepEqual(await c.billede(), { kendt: false, grund: null });

  const d = sele({ uden: true });
  d.forbind();
  assert.equal((await d.start()).error, 'encoder-unsupported');
});

test('start: kun paa den beviste forbindelse med samme generation; én optagelse; kassen hoejst 1280 x 1280', async () => {
  const s = sele();
  s.forbind(PORT, 'g-1', { bevis: false });
  assert.equal((await s.start()).error, 'connection-closed', 'start paa en uproevet forbindelse');
  s.forbind(PORT, 'g-2');
  assert.equal((await s.start()).error, 'connection-closed', 'start fra en tidligere generation af forbindelsen');
  s.forbind(PORT, 'g-1');
  s.ws.readyState = 2;
  assert.equal((await s.start()).error, 'connection-closed', 'start paa en forbindelse, der lukker');
  s.forbind(PORT, 'g-1');
  assert.equal((await s.start({ width: 1282 })).error, 'invalid-argument');
  assert.equal((await s.start({ height: 8 })).error, 'invalid-argument');
  assert.equal((await s.start({ id: 7 })).error, 'invalid-argument');
  assert.equal(s.koder.alle.length, 0);
  assert.equal((await s.start()).ok, true);
  assert.equal((await s.start({ id: 'rec-andet' })).error, 'recording-running');
  // To start paa samme tid: kun den ene faar koderen.
  const t = sele();
  t.forbind();
  const [x, y] = await Promise.all([t.start(), t.start({ id: 'rec-andet' })]);
  assert.deepEqual([x.ok, y.error], [true, 'recording-running']);
  assert.equal(t.koder.alle.length, 1);
});

test('afsenderen: kun baggrunden. Popuppen og en fane faar intet svar og kan hverken starte, sende billeder eller stoppe', async () => {
  const s = sele();
  s.forbind();
  assert.equal(await s.start({}, POPUP), undefined);
  assert.equal(await s.start({}, FANE), undefined);
  assert.equal(s.koder.alle.length, 0);
  assert.equal((await s.start()).ok, true);
  assert.equal(await s.besked({ type: 'bmcp_rec_frame', id: ID, data: billedData(10, 10) }, FANE), undefined);
  assert.equal(await s.besked({ type: 'bmcp_rec_end', id: ID, reason: 'stop' }, POPUP), undefined);
  assert.equal(s.enc.kodet.length, 0);
  assert.equal(s.live('opt.slut'), false);
});

test('T12 + B2: en hel optagelse gennem serverens egen modtager - seq 1, 2, ...; foerste stykke er hoved + fragment; filen holder laeseren', async () => {
  const s = sele();
  s.forbind();
  await s.start();
  await optag(s, 18, 500, { tikStats: { tab_id: 5, capture_timeouts: 0, skipped_frames: 0 } });
  s.enc.holdUd = true;   // de sidste to billeder er stadig i koderen, naar stop kommer: de hentes (flush) og kommer med
  await optag(s, 2, 500, { tikStats: { tab_id: 5, capture_timeouts: 0, skipped_frames: 0 } });
  const svar = await s.slut('stop', { tab_id: 5, capture_timeouts: 1, skipped_frames: 2, paused_for_user_s: 0 });
  assert.deepEqual(svar, { ok: true });
  const skub = s.skub();
  assert.deepEqual(skub.map((m) => m.seq), skub.map((_, i) => i + 1), 'seq er ikke 1, 2, 3, ...');
  assert.equal(skub.at(-1).end, 'stop');
  assert.equal(s.afsluttet().length, 0, 'service workeren fik bmcp_rec_ended for en slut, den selv bad om');
  assert.equal(s.enc.flushKald, 1, 'koderens sidste billeder blev ikke hentet ved stop');
  assert.deepEqual([skub.at(-1).stats.frames, skub.at(-1).stats.capture_timeouts, skub.at(-1).stats.skipped_frames], [20, 1, 2]);
  // Serverens egen modtager tager hvert skub (bundet til denne forbindelse) og skriver filen.
  const m = serverMappe();
  const o = lavOptagelser({ fs: { ...fs, statfsSync: () => ({ bavail: 1e7, bsize: 4096 }) } });
  const conn = { navn: 'forbindelsen' };
  const reg = o.aabn({ sti: join(m, 'a.mp4'), rodReel: m });
  o.bind(reg.id, conn);
  for (const msg of skub) assert.equal(o.modtag(conn, { ...msg, id: reg.id }), true, `serveren tog ikke skub ${msg.seq}`);
  await reg.afsluttet;
  assert.equal(o.svar(reg).reason, 'stop');
  const info = tjekMp4(fs.readFileSync(join(m, 'a.mp4')));
  assert.deepEqual([info.bredde, info.hoejde], [640, 400]);
  assert.equal(info.billeder, 20);
  // To billeder i sekundet: et noeglebillede hvert 2. sekund = 4 billeder pr. fragment (S1); fragmentet er hoejst max(2 s, 4 billeder) (T13).
  assert.equal(info.noegler, 5);
  assert.deepEqual(info.fragmentVarigheder, [2000, 2000, 2000, 2000, 2000]);
  assert.deepEqual(tjekMp4(s.fil()).fragmentVarigheder, info.fragmentVarigheder);
});

test('S1/T13/T5: en langsom side - fragmentet lukkes efter 4 billeder; uden billeder i 2 s lukker et hjerteslag det; laengden foelger uret', async () => {
  const s = sele();
  s.forbind();
  await s.start();
  const t0 = s.klokke.nu;
  await optag(s, 9, 1500);   // et billede hvert 1,5 s (13,5 s)
  // Ingen billeder i 6,5 s (et daekket vindue): vagten koerer hvert sekund, tikkene kommer. Stop 1,5 s efter sidste hjerteslag.
  for (let i = 0; i < 6; i++) { s.frem(1000); s.vagt(); await s.tik({ waiting: 'covered' }); }
  s.frem(500);
  await s.slut('stop');
  const info = tjekMp4(s.fil());
  const ur = s.klokke.nu - t0;
  // 9 billeder: noegle ved 0, 6 og 12 s (4 billeder i hvert fragment); sidste billede ved 12 s. Vagten ser 2 s uden billeder ved 14,5 s:
  // hjerteslag ved 14,5, 16,5 og 18,5 s, hvert et noeglebillede, der lukker fragmentet. Stop ved 20 s: sidste billede vises 1,5 s.
  assert.deepEqual(info.fragmentVarigheder, [6000, 6000, 2500, 2000, 2000, 1500]);
  assert.equal(info.billeder, 12);
  assert.equal(s.skub().at(-1).stats.heartbeats, 3);
  assert.ok(Math.abs(info.varighedMs - ur) <= 2000, `filen er ${info.varighedMs} ms, uret ${ur} ms`);
  assert.ok(info.noegler <= Math.ceil(info.billeder / 2), `${info.noegler} af ${info.billeder} er noeglebilleder`);
});

test('S1: billeder, der kommer taettere end 500 ms (forsinket levering), giver ikke et noeglebillede foer der er gaaet 2 s', async () => {
  const s = sele();
  s.forbind();
  await s.start();
  await optag(s, 12, 300);
  await s.slut('stop');
  // Noegle ved 0 og ved 2,1 s (foerste billede efter 2 s; da har fragmentet 7 billeder).
  assert.deepEqual(tjekMp4(s.fil()).fragmentVarigheder, [2100, 1500]);
});

test('et fragment begynder altid med et noeglebillede, ogsaa hvis koderens foerste stykke ikke er et', async () => {
  const s = sele({ foersteSomDelta: true });
  s.forbind();
  await s.start();
  await optag(s, 6, 500);
  await s.slut('stop');
  // Det foerste stykke springes over, og det naeste billede bedes kodet som noeglebillede (ikke foerst efter 2 s).
  const info = tjekMp4(s.fil());   // laeseren afviser et fragment, der ikke starter med et noeglebillede
  assert.equal(info.billeder, 5);
  assert.equal(s.enc.kodet[1].key, true);
});

test('B2: der skubbes kun paa start-forbindelsen, mens den er bevist; en ny forbindelse paa porten faar intet, og optagelsen slutter', async () => {
  for (const hvad of ['ny forbindelse paa porten', 'beviset er vaek']) {
    const s = sele();
    const gammel = s.forbind();
    await s.start();
    await optag(s, 5, 500);
    const n = gammel.sendt.length;
    const ny = hvad === 'ny forbindelse paa porten' ? s.forbind(PORT, 'g-1') : null;
    if (!ny) s.afbevis(gammel);
    await optag(s, 4, 500);
    await venteTil(() => s.afsluttet().length === 1, 2000);
    assert.deepEqual(s.afsluttet(), [{ type: 'bmcp_rec_ended', id: ID, reason: 'connection-closed' }], hvad);
    assert.equal(gammel.sendt.length, n, `${hvad}: der blev skubbet paa den gamle forbindelse`);
    if (ny) assert.deepEqual(ny.sendt, [], `${hvad}: den nye forbindelse fik et skub`);
  }
});

test('S4: koderens koe over 2 - billedet droppes og taelles, intet kodes; ved 2 kodes det', async () => {
  const s = sele();
  s.forbind();
  await s.start();
  s.enc.holdUd = true;
  s.enc.encodeQueueSize = 3;
  assert.deepEqual(await s.billede(), { ok: true, dropped: true });
  assert.equal(s.enc.kodet.length, 0);
  s.enc.encodeQueueSize = 2;
  assert.deepEqual(await s.billede(), { ok: true });
  assert.equal(s.enc.kodet.length, 1);
  // Et billede, der ikke kan laeses, droppes ogsaa.
  assert.deepEqual(await s.besked({ type: 'bmcp_rec_frame', id: ID, data: Buffer.from('ikke et billede').toString('base64') }), { ok: true, dropped: true });
  s.frem(1000);
  await s.tik();
  assert.equal(s.skub().at(-1).stats.dropped_frames, 2);
  // Service workerens grund naar serveren uaendret.
  await s.slut('tab-closed');
  assert.equal(s.skub().at(-1).end, 'tab-closed');
});

test('S5: hvert billede passes ind i kassen med formen bevaret (ingen straekning), resten er sort', async () => {
  const s = sele();
  s.forbind();
  await s.start();   // kassen 640 x 400
  await s.billede(1280, 800);
  await s.billede(800, 1000);   // hoejere end kassen: 0,4 x -> 320 x 400, midt i
  await s.billede(2000, 400);   // bredere: 0,32 x -> 640 x 128, midt i
  const tegn = s.tegnet.filter((x) => x[0] === 'drawImage');
  assert.deepEqual(tegn, [['drawImage', 1280, 800, 0, 0, 640, 400], ['drawImage', 800, 1000, 160, 0, 320, 400], ['drawImage', 2000, 400, 0, 136, 640, 128]]);
  // Hvert billede tegnes paa en sort flade (et mindre billede efterlader ikke det forriges kanter).
  const foer = (i) => s.tegnet[s.tegnet.indexOf(tegn[i]) - 1];
  for (const i of [0, 1, 2]) assert.deepEqual(foer(i), ['fillRect', 0, 0, 640, 400]);
});

test('B2/T7: bufferedAmount over 8 MB - server-not-keeping-up; fragmentet, der ikke kom afsted, efterlader intet hul i filen', async () => {
  const s = sele();
  s.forbind();
  await s.start();
  await optag(s, 5, 500);   // foerste fragment (4 billeder) er skubbet ved 5. billede
  const foer = s.skub().filter((m) => m.data).length;
  assert.equal(foer, 1);
  s.ws.bufferedAmount = 8 * 1024 * 1024 + 1;
  await optag(s, 4, 500);   // naeste noeglebillede: fragmentet kan ikke skubbes
  await venteTil(() => s.afsluttet().length === 1, 2000);
  assert.deepEqual(s.afsluttet(), [{ type: 'bmcp_rec_ended', id: ID, reason: 'server-not-keeping-up' }]);
  const skub = s.skub();
  assert.equal(skub.at(-1).end, 'server-not-keeping-up');
  assert.deepEqual(skub.map((m) => m.seq), skub.map((_, i) => i + 1));
  // Filen holder det, der kom afsted foer (sekvens og tfdt hele); fragmentet, der ikke kunne skubbes, og billederne efter er ikke med.
  const info = tjekMp4(s.fil());
  assert.deepEqual([info.fragmenter, info.billeder], [1, 4]);
  assert.deepEqual(await s.billede(), { kendt: false, grund: 'server-not-keeping-up' });
  assert.equal(s.enc.flushKald, 0, 'koderen blev toemt mod en server, der ikke foelger med');
});

test('S3: koderens fejl - encoder-error ved sidste hele fragment, og service workeren faar det at vide', async () => {
  const s = sele();
  s.forbind();
  await s.start();
  await optag(s, 6, 500);
  s.enc.fejl(new Error('EncodingError'));
  await venteTil(() => s.afsluttet().length === 1, 2000);
  assert.deepEqual(s.afsluttet(), [{ type: 'bmcp_rec_ended', id: ID, reason: 'encoder-error' }]);
  assert.equal(s.skub().at(-1).end, 'encoder-error');
  assert.equal(s.enc.flushKald, 0);
  const info = tjekMp4(s.fil());
  assert.equal(info.billeder, 6);
  assert.deepEqual(await s.tik(), { kendt: false, grund: 'encoder-error' });
  // Kaster koderen, naar et billede kodes, slutter optagelsen paa samme maade.
  const t = sele();
  t.forbind();
  await t.start();
  await optag(t, 2, 500);
  t.enc.kast = true;
  assert.deepEqual(await t.billede(), { kendt: false, grund: 'encoder-error' });
  await venteTil(() => t.afsluttet().length === 1, 2000);
  assert.equal(t.skub().at(-1).end, 'encoder-error');
});

test('S13/T18: koderen skifter opsaetning (en ny avcC) - encoder-config-changed; filen slutter ved sidste hele fragment med det gamle hoved', async () => {
  const s = sele();
  s.forbind();
  await s.start();
  await optag(s, 10, 500);
  s.enc.beskrivelse = ANDEN_AVCC;
  s.enc.beskrivelseSendt = false;   // naeste stykke kommer med den nye opsaetning
  await s.billede();
  await venteTil(() => s.afsluttet().length === 1, 2000);
  assert.equal(s.afsluttet()[0].reason, 'encoder-config-changed');
  assert.equal(s.skub().at(-1).end, 'encoder-config-changed');
  const fil = s.fil();
  const info = tjekMp4(fil);
  assert.equal(info.billeder, 10, 'et billede med den nye opsaetning kom i filen');
  assert.ok(fil.includes(Buffer.from(AVCC)) && !fil.includes(Buffer.from(ANDEN_AVCC)));
});

test('S10/T22: tikket holder optagelsen i live og skubber tallene alene; 10 s uden tik - extension-background-restarted', async () => {
  const s = sele();
  s.forbind();
  await s.start();
  assert.deepEqual(await s.tik({ waiting: 'covered', seconds_without_frames: 3 }), { kendt: true });
  const alene = s.skub().at(-1);
  assert.equal(alene.data, undefined);
  assert.deepEqual([alene.seq, alene.stats.waiting, alene.stats.seconds_without_frames, alene.stats.frames], [1, 'covered', 3, 0]);
  for (let i = 0; i < 9; i++) { s.frem(1000); s.vagt(); }
  assert.equal(s.live('opt.slut'), false, 'sluttede inden 10 s uden tik');
  await s.tik();
  for (let i = 0; i < 10; i++) { s.frem(1000); s.vagt(); }
  assert.equal(s.live('opt.slut'), false, 'tikket nulstillede ikke vagten');
  s.frem(1000);
  s.vagt();
  await venteTil(() => s.afsluttet().length === 1, 2000);
  assert.deepEqual(s.afsluttet(), [{ type: 'bmcp_rec_ended', id: ID, reason: 'extension-background-restarted' }]);
  assert.equal(s.skub().at(-1).end, 'extension-background-restarted');
  assert.deepEqual(await s.tik({}, 'rec-ukendt'), { kendt: false, grund: null });
  assert.deepEqual(await s.besked({ type: 'bmcp_rec_end', id: 'rec-ukendt', reason: 'stop' }), { ok: false, kendt: false });
});

test('S12/T19: tiden er performance.now() - Date.now() stilles en time tilbage, og intet flytter sig; samme tidspunkt to gange er stadig stigende', async () => {
  const s = sele();
  s.forbind();
  await s.start();
  const t0 = s.klokke.nu;
  await optag(s, 4, 500);
  s.klokke.dato -= 3600 * 1000;
  await optag(s, 4, 500);
  await s.billede();
  await s.billede();   // samme performance.now() som det forrige
  const ts = s.enc.kodet.map((e) => e.ts);
  for (let i = 1; i < ts.length; i++) assert.ok(ts[i] > ts[i - 1], `tidspunkt ${i} (${ts[i]}) er ikke efter ${ts[i - 1]}`);
  s.frem(500);
  await s.slut('stop');
  const info = tjekMp4(s.fil());
  assert.ok(Math.abs(info.varighedMs - (s.klokke.nu - t0)) <= 10, `filen er ${info.varighedMs} ms, uret ${s.klokke.nu - t0} ms`);
});

test('forbindelsen lukker: connection-closed, intet skubbes bagefter, og service workeren faar det at vide', async () => {
  const s = sele();
  s.forbind();
  await s.start();
  await optag(s, 5, 500);
  const n = s.skub().length;
  const ws = s.ws;
  ws.readyState = 3;
  s.live('optForbindelseLukket')(ws);
  await venteTil(() => s.afsluttet().length === 1, 2000);
  assert.deepEqual(s.afsluttet(), [{ type: 'bmcp_rec_ended', id: ID, reason: 'connection-closed' }]);
  assert.equal(s.skub().length, n);
  assert.equal(s.enc.state, 'closed');
  // En anden forbindelse, der lukker, roerer ikke en optagelse.
  const t = sele();
  t.forbind();
  await t.start();
  t.live('optForbindelseLukket')({ readyState: 3 });
  assert.equal(t.live('opt.slut'), false);
});

test('hele offscreen.js: kun den fulde hilsen siger recording: true, og en optagelse slutter, naar dens forbindelse lukker', async () => {
  const koder = [];
  const globale = {
    performance: { now: () => Date.now() },
    VideoEncoder: class {
      static async isConfigSupported() { return { supported: true }; }
      constructor({ output }) { this.output = output; this.state = 'unconfigured'; this.encodeQueueSize = 0; koder.push(this); }
      configure(c) { this.config = c; this.state = 'configured'; }
      encode(f) { const ts = f.timestamp; queueMicrotask(() => this.output({ type: 'key', timestamp: ts, byteLength: 10, copyTo(d) { d.fill(7); } }, { decoderConfig: { description: AVCC.buffer.slice(0) } })); }
      async flush() {}
      close() { this.state = 'closed'; }
    },
    VideoFrame: class { constructor(k, i) { this.timestamp = i.timestamp; } close() {} },
    OffscreenCanvas: class { getContext() { return { fillRect() {}, drawImage() {} }; } },
    createImageBitmap: async () => ({ width: 100, height: 100, close() {} }),
    Blob, atob, btoa, ArrayBuffer, queueMicrotask, TextEncoder,
  };
  const { b, s } = await parretBro({ bro: lavBro({ globale }) });
  try {
    const hilsner = s.sendt.filter((m) => m.type === 'hello');
    assert.equal(hilsner[0].recording, undefined, 'den foerste hilsen (foer beviset) fortalte, at udvidelsen kan optage');
    assert.equal(hilsner.at(-1).recording, true);
    const gen = b.forb(s).gen;
    const start = await b.svar({ type: 'bmcp_rec_start', id: ID, port: PORT, gen, width: 320, height: 200, fps: 2 }, BRO_BAGGRUND, 5000);
    assert.equal(start?.ok, true, JSON.stringify(start));
    assert.deepEqual(await b.svar({ type: 'bmcp_rec_frame', id: ID, data: billedData(100, 100) }, BRO_BAGGRUND, 5000), { ok: true });
    s.lukFraServer();
    await venteTil(() => b.sendt('bmcp_rec_ended').length === 1, 3000);
    assert.deepEqual(b.sendt('bmcp_rec_ended'), [{ type: 'bmcp_rec_ended', id: ID, reason: 'connection-closed' }]);
    assert.equal(koder[0].state, 'closed');
  } finally { b.stop(); }
});
