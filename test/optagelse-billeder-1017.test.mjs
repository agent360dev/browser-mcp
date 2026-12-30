/**
 * 10.17 (#185): browser_recording med mode: "frames". Tre lag, hver for sig og i de rigtige filer:
 *  1. serverens halvdel (mcp-server/optagelse.js): mappen, filerne, frames.jsonl, kvitteringen, loftet, fuld disk og brat stop
 *  2. udvidelsens service worker (background.js): Page.startScreencast, kvittering foerst efter skrivning, pauser og hver slutgrund
 *  3. den aegte server over en sokkel: argumenterne, stien, evnen i hilsenen og svarene
 * Hver proeve begynder med at optage et almindeligt billede, saa den er roed paa 1.37, fordi mode "frames" mangler.
 */
import './token-11-1-mirrors.mjs';
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import * as optagelse from '../mcp-server/optagelse.js';
import { TOOLS } from '../mcp-server/tools.js';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';
import { koderKilde } from './hjaelp/optagelse-blokke.mjs';
import { startServer, nytHjem } from './hjaelp/aegte-server.mjs';

const WebSocket = createRequire(new URL('../mcp-server/package.json', import.meta.url))('ws');
const vent = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const ren = (x) => JSON.parse(JSON.stringify(x));
async function venteTil(fn, hvad, ms = 6000) {
  const slut = Date.now() + ms;
  while (!(await fn())) { if (Date.now() > slut) throw new Error(`ikke opfyldt: ${hvad}`); await vent(10); }
}
/** Et lille, helt JPEG (SOI, SOF0 med maalene, fyld, EOI). */
function jpeg(w = 780, h = 380, fyld = 40) {
  const sof = Buffer.from([0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), sof, Buffer.alloc(fyld, 7), Buffer.from([0xff, 0xd9])]);
}
const linjer = (m) => fs.readFileSync(join(m, 'frames.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));

// ───────────────────────────────────────────────────────────── 1. serverens halvdel
let mapper = [];
afterEach(() => { for (const m of mapper) fs.rmSync(m, { recursive: true, force: true }); mapper = []; });
function rod() {
  const m = fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(), 'bmcp-bil-')));
  mapper.push(m);
  return m;
}
function lav({ fs: f = {}, ...valg } = {}) {
  const kvit = [];
  const slut = [];
  const o = optagelse.lavOptagelser({ fs: { ...fs, statfsSync: () => ({ bavail: 1e7, bsize: 4096 }), ...f },
    naarSlut: (r, g) => slut.push(g), kvitter: (r, seq) => kvit.push(seq), ...valg });
  assert.equal(typeof o.aabnMappe, 'function', 'serveren kan ikke optage enkeltbilleder (mode "frames" mangler)');
  const conn = {};
  const start = (r, navn = 'billeder') => {
    const reg = o.aabnMappe({ sti: join(r, navn), rodReel: r });
    o.bind(reg.id, conn);
    let seq = 0;
    reg.giv = (b = jpeg(), timestamp = 1798300000.123456, mere = {}) => o.modtag(conn, { id: reg.id, seq: ++seq, frame: b.toString('base64'), timestamp, ...mere });
    reg.slutMed = (end) => o.modtag(conn, { id: reg.id, seq: ++seq, end });
    return reg;
  };
  return { o, kvit, slut, start, conn };
}

test('server: nummererede filer og frames.jsonl med seq, file og Chromes tid uaendret; svaret har stoerrelsen og antallet', async () => {
  const r = rod();
  const { o, kvit, start } = lav();
  const reg = start(r, 'a/b');
  const tider = [1798300000.123456, 1798300000.2234567, 1798300001.5];
  const billeder = [jpeg(780, 380), jpeg(780, 380, 90), jpeg(390, 844)];
  billeder.forEach((b, i) => assert.equal(reg.giv(b, tider[i]), true));
  await venteTil(() => kvit.length === 3, 'tre kvitteringer');
  reg.slutMed('stop');
  await reg.afsluttet;
  const m = join(r, 'a/b');
  assert.deepEqual(fs.readdirSync(m).sort(), ['000001.jpg', '000002.jpg', '000003.jpg', 'frames.jsonl']);
  billeder.forEach((b, i) => assert.ok(fs.readFileSync(join(m, `00000${i + 1}.jpg`)).equals(b), `billede ${i + 1} er aendret`));
  assert.deepEqual(linjer(m), tider.map((timestamp, i) => ({ seq: i + 1, file: `00000${i + 1}.jpg`, timestamp })));
  assert.deepEqual(kvit, [1, 2, 3]);
  const s = o.svar(reg);
  assert.deepEqual([s.mode, s.recording, s.reason, s.saved, s.frames, s.width, s.height, s.size_changes, s.duration_s],
    ['frames', false, 'stop', m, 3, 390, 844, 1, 1.4]);
  assert.equal(s.bytes, fs.readdirSync(m).reduce((n, f) => n + fs.statSync(join(m, f)).size, 0));
});

test('server: kvitteringen kommer foerst, naar baade billedet og dets linje staar paa disken', async () => {
  const r = rod();
  let slip;
  const port = new Promise((ok) => { slip = ok; });
  const { kvit, start } = lav({ fs: { write: (...a) => { port.then(() => fs.write(...a)); } } });
  const reg = start(r);
  reg.giv();
  await vent(60);
  assert.deepEqual(kvit, [], 'kvitteret, foer filen var skrevet');
  slip();
  await venteTil(() => kvit.length === 1, 'kvitteringen');
  assert.equal(linjer(join(r, 'billeder')).length, 1);
  assert.equal(fs.statSync(join(r, 'billeder/000001.jpg')).size, jpeg().length);
  reg.slutMed('stop'); await reg.afsluttet;
});

test('server: en mappe med indhold afvises, og intet i den aendres; en tom mappe tages; intet billede overskriver en fil', async () => {
  const r = rod();
  const { o, kvit, start } = lav();
  fs.mkdirSync(join(r, 'fuld')); fs.writeFileSync(join(r, 'fuld/x.txt'), 'gammel');
  assert.throws(() => start(r, 'fuld'), (e) => e.svar?.error === 'folder-not-empty');
  assert.deepEqual(fs.readdirSync(join(r, 'fuld')), ['x.txt']);
  fs.mkdirSync(join(r, 'tom'));
  const reg = start(r, 'tom');
  fs.writeFileSync(join(r, 'tom/000001.jpg'), 'en andens');
  reg.giv();
  await reg.afsluttet;
  assert.equal(o.svar(reg).reason, 'write-error');
  assert.equal(fs.readFileSync(join(r, 'tom/000001.jpg'), 'utf8'), 'en andens');
  assert.deepEqual(kvit, []);
});

test('server: byttes mappen ud med et link efter start, skrives intet udenfor', async () => {
  const r = rod();
  const ude = rod();
  const { o, kvit, start } = lav();
  const reg = start(r);
  // frames.jsonl is open for the whole recording, and Windows does not rename a folder with an open file in it: there the swap
  // itself is refused, and the picture must land in the real folder.
  if (process.platform === 'win32') {
    assert.throws(() => fs.renameSync(join(r, 'billeder'), join(r, 'flyttet')), (e) => ['EPERM', 'EBUSY', 'EACCES'].includes(e.code));
    reg.giv();
    await venteTil(() => kvit.length === 1, 'a receipt for the picture');
    reg.slutMed('stop');
    await reg.afsluttet;
    assert.deepEqual(fs.readdirSync(join(r, 'billeder')).sort(), ['000001.jpg', 'frames.jsonl']);
    assert.deepEqual(fs.readdirSync(ude), []);
    return;
  }
  fs.renameSync(join(r, 'billeder'), join(r, 'flyttet'));
  fs.symlinkSync(ude, join(r, 'billeder'));
  reg.giv();
  await reg.afsluttet;
  assert.equal(o.svar(reg).reason, 'write-error');
  assert.deepEqual(fs.readdirSync(ude), []);
});

test('server: disk fuld midt i et billede - det halve billede fjernes, frames.jsonl har kun hele billeder, grunden er disk-full', async () => {
  const r = rod();
  let n = 0;
  const { o, slut, kvit, start } = lav({ fs: { write: (fd, b, fra, l, pos, cb) => {
    if (++n === 3) return fs.write(fd, b, fra, 10, pos, () => cb(Object.assign(new Error('full'), { code: 'ENOSPC' })));   // billede 2, halvt
    fs.write(fd, b, fra, l, pos, cb);
  } } });
  const reg = start(r);
  reg.giv(); reg.giv();
  await reg.afsluttet;
  assert.deepEqual([o.svar(reg).reason, slut, kvit], ['disk-full', ['disk-full'], [1]]);
  assert.deepEqual(fs.readdirSync(join(r, 'billeder')).sort(), ['000001.jpg', 'frames.jsonl']);
  assert.deepEqual(linjer(join(r, 'billeder')).map((l) => l.seq), [1]);
});

test('server: disk fuld i selve frames.jsonl - linjen skaeres vaek, og billedet uden linje fjernes', async () => {
  const r = rod();
  let n = 0;
  const { o, start } = lav({ fs: { write: (fd, b, fra, l, pos, cb) => {
    if (++n === 4) return fs.write(fd, b, fra, 10, pos, () => cb(Object.assign(new Error('full'), { code: 'EDQUOT' })));
    fs.write(fd, b, fra, l, pos, cb);
  } } });
  const reg = start(r);
  reg.giv(); reg.giv();
  await reg.afsluttet;
  assert.equal(o.svar(reg).reason, 'disk-full');
  assert.deepEqual(linjer(join(r, 'billeder')).map((l) => l.seq), [1]);
  assert.equal(fs.existsSync(join(r, 'billeder/000002.jpg')), false);
});

test('server: loftet - billedet, der ville gaa over, skrives ikke, og grunden er size-cap; standarden er 500 MB', async () => {
  assert.equal(optagelse.MAKS_BYTES, 500 * 1024 * 1024);
  const r = rod();
  const { o, start } = lav({ maksBytes: 1000 });
  const reg = start(r);
  assert.equal(reg.giv(jpeg(780, 380, 400)), true);
  assert.equal(reg.giv(jpeg(780, 380, 400)), false);
  await reg.afsluttet;
  const s = o.svar(reg);
  assert.deepEqual([s.reason, s.frames], ['size-cap', 1]);
  assert.ok(s.bytes <= 1000);
});

test('server: disken naar gulvet undervejs, og under gulvet ved start', async () => {
  const r = rod();
  let ledig = 1e7;
  const { o, start } = lav({ fs: { statfsSync: () => ({ bavail: ledig, bsize: 4096 }) } });
  const reg = start(r);
  reg.giv();
  ledig = 10;
  o._tjekDisk(reg);
  await reg.afsluttet;
  assert.equal(o.svar(reg).reason, 'disk-full');
  assert.throws(() => start(r, 'ny'), (e) => e.svar?.error === 'disk-full');
  assert.equal(fs.existsSync(join(r, 'ny')), false);
});

test('server: forbindelsen lukker (connection-closed), og serveren lukker midt i en skrivning - frames.jsonl kan laeses begge gange', async () => {
  const r = rod();
  const a = lav();
  const reg = a.start(r, 'a');
  reg.giv(); await venteTil(() => a.kvit.length === 1, 'billede 1');
  a.o.forbindelseLukket(a.conn);
  await reg.afsluttet;
  assert.equal(a.o.svar(reg).reason, 'connection-closed');
  assert.equal(linjer(join(r, 'a')).length, 1);
  const b = lav({ fs: { write: (...x) => setTimeout(() => fs.write(...x), 20) } });
  const reg2 = b.start(r, 'b');
  reg2.giv(); reg2.giv(); reg2.giv();
  await vent(5);
  b.o.lukAlleNu();
  await reg2.afsluttet;
  const l = linjer(join(r, 'b'));
  assert.deepEqual(fs.readdirSync(join(r, 'b')).filter((f) => f.endsWith('.jpg')).sort(), l.map((x) => x.file));
  for (const x of l) assert.equal(fs.statSync(join(r, 'b', x.file)).size, jpeg().length);
});

test('server: paa ethvert tidspunkt peger hver linje i frames.jsonl paa en hel fil (processen kan doe naar som helst)', async () => {
  const r = rod();
  let tjek = 0;
  const se = () => {
    const m = join(r, 'billeder');
    if (!fs.existsSync(join(m, 'frames.jsonl'))) return;
    for (const l of linjer(m)) { assert.equal(fs.statSync(join(m, l.file)).size, jpeg().length); tjek++; }
  };
  const { o, start } = lav({ fs: { write: (fd, b, fra, l, pos, cb) => { se(); fs.write(fd, b, fra, l, pos, (...a) => { se(); cb(...a); }); } } });
  const reg = start(r);
  for (let i = 0; i < 4; i++) reg.giv();
  reg.slutMed('stop'); await reg.afsluttet;
  assert.equal(o.svar(reg).reason, 'stop');
  assert.ok(tjek >= 6);
});

test('server: intet billede - listen og den nye mappe fjernes; en mappe, brugeren havde, bliver', async () => {
  const r = rod();
  fs.mkdirSync(join(r, 'brugerens'));
  for (const [navn, tilbage] of [['ny', false], ['brugerens', true]]) {
    const { o, start } = lav();
    const reg = start(r, navn);
    reg.slutMed('stop'); await reg.afsluttet;
    assert.deepEqual([o.svar(reg).saved, o.svar(reg).frames, fs.existsSync(join(r, navn))], [null, 0, tilbage]);
    if (tilbage) assert.deepEqual(fs.readdirSync(join(r, navn)), []);
  }
});

test('server: ikke et helt JPEG, eller en tid, der ikke er et tal, slutter med invalid-data', async () => {
  for (const [b, t] of [[jpeg().subarray(0, 20), 1], [Buffer.from('GIF89a, not a picture at all'), 1], [jpeg(), 'i dag']]) {
    const r = rod();
    const { o, start } = lav();
    const reg = start(r);
    assert.equal(reg.giv(b, t), false);
    await reg.afsluttet;
    assert.equal(o.svar(reg).reason, 'invalid-data');
  }
});

// ───────────────────────────────────────────────────────────── 2. service workeren
const PORT = 9101;
const ID = 'rec-00000000000b';
const MAAL = { cssVisualViewport: { clientWidth: 780, clientHeight: 380 }, visualViewport: { clientWidth: 780, clientHeight: 380 } };
function sele({ skriv = null } = {}) {
  const kald = [];
  const beskeder = [];
  const faner = new Map([[5, { id: 5, url: 'https://x.dk/', title: 'Siden', windowId: 1, active: true }]]);
  let sid = 0;
  const u = indlaesUdvidelse({ svar: {
    'debugger.getTargets': () => [{ tabId: 5, attached: true }],
    'tabs.get': (id) => { const t = faner.get(id); if (!t) throw new Error('No tab'); return t; },
    'tabs.group': 77,
    'debugger.sendCommand': (maal, metode, p) => {
      kald.push({ metode, p: ren(p ?? {}), tabId: maal.tabId });
      if (metode === 'Page.getLayoutMetrics') return MAAL;
      if (metode === 'Page.startScreencast') sid++;
      return {};
    },
    'runtime.sendMessage': (m) => {
      beskeder.push(ren(m));
      if (m?.type === 'bmcp_rec_frame') return skriv ? skriv(m) : { ok: true, written: true };
      if (m?.type === 'bmcp_rec_tick') return { kendt: true };
      if (/^bmcp_rec_/.test(m?.type)) return { ok: true };
      return undefined;
    },
  } });
  u.hent('sessions').set(PORT, { tabIds: new Set([5]), activeTabId: 5, groupId: 11, label: 'Claude 1', color: 'blue', gen: 'g-1', faneGen: new Map() });
  const s = {
    u, kald, beskeder, faner,
    live: (x) => vm.runInContext(x, u.ctx),
    af: (m) => kald.filter((k) => k.metode === m),
    gemt: () => beskeder.filter((m) => m?.type === 'bmcp_rec_frame'),
    grund: () => beskeder.find((m) => m?.type === 'bmcp_rec_end')?.reason,
    start: (p = {}) => u.hent('dispatch')(PORT, 'recording', { action: 'start', id: ID, mode: 'frames', max_duration_s: 600, ...p }).then(ren),
    haendelse: (metode, p, tabId = 5) => u.fyr('debugger.onEvent', { tabId }, metode, p),
    billede: (nr = sid, data = 'QUJD', tid = Date.now() / 1000 + 1) => s.haendelse('Page.screencastFrame', { data, metadata: { timestamp: tid }, sessionId: nr }),
    get sid() { return sid; },
    /** Start og vis, at et almindeligt billede gemmes og kvitteres. */
    iGang: async (p) => {
      const r = await s.start(p);
      assert.equal(r.ok, true, JSON.stringify(r));
      await venteTil(() => sid === 1, 'Page.startScreencast (mode "frames" mangler)', 2500);
      s.billede();
      await venteTil(() => s.gemt().length === 1 && s.af('Page.screencastFrameAck').length === 1, 'det foerste billede gemt og kvitteret');
      return r;
    },
    ryd: () => s.live("optagelse ? optagelseSlut('stop') : null"),
  };
  return s;
}
const proev = (navn, fn, valg) => test(navn, async () => { const s = sele(valg); try { await fn(s); } finally { await s.ryd(); } });

proev('SW: startScreencast er JPEG uden maks-maal og med fast kvalitet 90; billede og tid gaar uaendret videre; intet captureScreenshot', async (s) => {
  const r = await s.iGang();
  assert.equal(r.mode, 'frames');
  assert.deepEqual(s.af('Page.startScreencast').map((k) => k.p), [{ format: 'jpeg', quality: 90 }]);
  s.billede(1, 'WFla', 1798300000.123456);
  await venteTil(() => s.gemt().length === 2, 'billede 2');
  assert.deepEqual(s.gemt()[1], { type: 'bmcp_rec_frame', id: ID, data: 'WFla', timestamp: 1798300000.123456 });
  assert.equal(s.af('Page.captureScreenshot').length, 0);
});

test('SW: Chrome faar foerst kvittering, naar serveren har skrevet - og ingen, hvis den aldrig svarer', async () => {
  let slip;
  let n = 0;
  const s = sele({ skriv: () => (++n === 1 ? { ok: true, written: true } : new Promise((ok) => { slip = () => ok({ ok: true, written: true }); })) });
  try {
    await s.iGang();
    s.billede();
    await venteTil(() => s.gemt().length === 2, 'billede 2 sendt');
    await vent(80);
    assert.equal(s.af('Page.screencastFrameAck').length, 1, 'kvitteret, foer filen var skrevet');
    slip();
    await venteTil(() => s.af('Page.screencastFrameAck').length === 2, 'kvitteringen');
    assert.deepEqual(s.af('Page.screencastFrameAck')[1].p, { sessionId: 1 });
  } finally { await s.ryd(); }
});

// Pauserne: strømmen standses, et billede fra foer eller under pausen gemmes og kvitteres ikke, det taelles, og bagefter startes forfra.
async function pause(s, paa, af, venter) {
  await s.iGang();
  await paa();
  s.billede(1);
  await venteTil(() => s.af('Page.stopScreencast').length === 1, 'strømmen standset i pausen');
  s.billede(1);
  await vent(60);
  assert.equal(s.gemt().length, 1, 'et billede fra pausen blev gemt');
  assert.equal(s.af('Page.screencastFrameAck').length, 1, 'et billede, der ikke er skrevet, blev kvitteret');
  assert.equal(s.live('optStats(optagelse).waiting'), venter);
  await af();
  await venteTil(() => s.sid === 2, 'strømmen startet igen');
  s.billede(1);                       // en efternoeler fra den gamle strøm
  s.billede(2);
  await venteTil(() => s.gemt().length === 2, 'billedet efter pausen');
  await vent(40);
  assert.equal(s.gemt().length, 2, 'en efternoeler fra foer pausen blev gemt');
  assert.equal(s.live('optStats(optagelse).dropped_frames'), 3);
}
proev('pause: ask_user venter paa fanen', (s) => pause(s,
  () => s.live('pendingAsks.set("q", { tabId: 5, startet: Date.now() }); optAskSkiftede(5)'),
  () => s.live('pendingAsks.delete("q"); optAskSkiftede(5)'), 'paused-for-user'));
proev('pause: en aaben JavaScript-dialog', (s) => pause(s,
  () => s.live('dialogFaner.set(5, { ...(dialogFaner.get(5) || {}), boks: { type: "alert" } })'), () => s.live('dialogFaner.delete(5)'), 'dialog'));
proev('pause: et dokument, der er laast for en hemmelighed', (s) => pause(s,
  () => s.live('globalThis.__laast = hemmeligLaast; hemmeligLaast = async () => true'), () => s.live('hemmeligLaast = __laast'), 'locked-for-secret'));

proev('ask_user kom og gik, mens billedet var paa vej: det gemmes ikke', async (s) => {
  await s.iGang();
  s.live('optAskSkiftede(5); optAskSkiftede(5)');
  s.billede();
  await venteTil(() => s.sid === 2, 'strømmen startet forfra');
  assert.equal(s.gemt().length, 1);
});
proev('et laast dokument kom og gik (samme dokument foer og efter): billedet fra den gamle strøm gemmes ikke', async (s) => {
  await s.iGang();
  s.live('laeseLaase.set(5, new Map()); hemmeligLaast = async () => false; laasDokumentId = async () => null');
  s.haendelse('Page.frameNavigated', { frame: { id: 'L' } });
  s.haendelse('Page.frameNavigated', { frame: { id: 'A' } });
  s.billede(1);
  await venteTil(() => s.sid === 2, 'strømmen startet forfra');
  assert.equal(s.gemt().length, 1);
  s.live('laeseLaase.delete(5)');
});

// Hver slutgrund: grunden er rigtig, strømmen standses, og intet billede gemmes eller kvitteres bagefter.
const SLUT = {
  'stop': (s) => s.u.hent('dispatch')(PORT, 'recording', { action: 'stop', id: ID }),
  'stopped-by-user': (s) => s.live('standsForhaandsarbejde()'),
  'tab-closed': (s) => { s.faner.delete(5); s.live('optFaneLukket(5)'); },
  'debugger-detached': (s) => s.u.fyr('debugger.onDetach', { tabId: 5 }, 'canceled_by_user'),
  'tab-crashed': (s) => s.haendelse('Inspector.targetCrashed', {}),
  'session-released': (s) => s.live(`optRydSession(sessions.get(${PORT}))`),
  'disk-full': (s) => s.u.hent('dispatch')(PORT, 'recording', { action: 'stop', id: ID, reason: 'disk-full' }),
  'size-cap': (s) => s.u.hent('dispatch')(PORT, 'recording', { action: 'stop', id: ID, reason: 'size-cap' }),
};
for (const [grund, goer] of Object.entries(SLUT)) {
  proev(`slut: ${grund}`, async (s) => {
    await s.iGang();
    await goer(s);
    await venteTil(() => s.grund(), 'slutgrunden');
    assert.equal(s.grund(), grund);
    await venteTil(() => s.af('Page.stopScreencast').length === 1, 'Page.stopScreencast');
    s.billede();
    await vent(60);
    assert.deepEqual([s.gemt().length, s.af('Page.screencastFrameAck').length, s.sid], [1, 1, 1]);
  });
}
proev('slut: max-duration', async (s) => {
  await s.iGang({ max_duration_s: 1 });
  await venteTil(() => s.grund() === 'max-duration', 'max-duration');
});
test('slut: connection-closed (offscreen siger det paa det naeste billede), og serverens fuld-disk-svar kvitterer intet', async () => {
  let n = 0;
  const s = sele({ skriv: () => (++n === 1 ? { ok: true, written: true } : { kendt: false, grund: 'connection-closed' }) });
  try {
    await s.iGang();
    s.billede();
    await venteTil(() => s.live('optagelse === null'), 'optagelsen slut');
    assert.equal(s.af('Page.screencastFrameAck').length, 1);
  } finally { await s.ryd(); }
});

proev('usynlig fane: svaret paa start og status siger tab-not-visible, og det forsvinder, naar fanen vises', async (s) => {
  const p = s.start();
  await venteTil(() => s.sid === 1, 'startScreencast (mode "frames" mangler)', 2500);
  s.haendelse('Page.screencastVisibilityChanged', { visible: false });
  assert.equal((await p).waiting, 'tab-not-visible');
  s.haendelse('Page.screencastVisibilityChanged', { visible: true }, 6);   // en anden fane
  assert.equal(s.live('optStats(optagelse).waiting'), 'tab-not-visible');
  s.haendelse('Page.screencastVisibilityChanged', { visible: true });
  assert.equal(s.live('optStats(optagelse).waiting'), null);
});

// ───────────────────────────────────────────────────────────── 2b. offscreen-dokumentet
function dokument() {
  const lyttere = [];
  const ur = [];
  const klokke = { nu: 1000 };
  const til = [];
  const ws = { readyState: 1, bufferedAmount: 0, sendt: [], send(d) { this.sendt.push(JSON.parse(d)); } };
  const id = 'a'.repeat(32);
  const ctx = vm.createContext({ console, performance: { now: () => klokke.nu }, setInterval: (f) => ur.push(f), clearInterval() {}, setTimeout, clearTimeout,
    TextEncoder, URL, atob, btoa, Blob, WebSocket: { OPEN: 1 }, connections: new Map([[PORT, ws]]), genAf: new WeakMap([[ws, 'g-1']]), erBevist: () => true,
    chrome: { runtime: { id, getURL: (f) => `chrome-extension://${id}/${f}`, sendMessage: async (m) => { til.push(ren(m)); }, onMessage: { addListener: (f) => lyttere.push(f) } } } });
  vm.runInContext(koderKilde(), ctx);
  const besked = (m) => new Promise((ok) => { for (const f of lyttere) f(m, { id, url: `chrome-extension://${id}/background.js` }, ok); });
  return { ctx, ws, klokke, til, besked, tik: () => ur.forEach((f) => f()), kvit: (seq, fra = ws) => { ctx.__k = { fra, m: { type: 'recording_written', id: ID, seq } }; vm.runInContext('optKvittering(__k.fra, __k.m)', ctx); } };
}
const startDok = async (d) => {
  const r = await d.besked({ type: 'bmcp_rec_start', id: ID, port: PORT, gen: 'g-1', mode: 'frames' });
  assert.equal(r?.ok, true, `offscreen kan ikke mode "frames": ${JSON.stringify(r)}`);
};
test('offscreen: billedet skubbes uaendret, og svaret venter paa serverens kvittering for netop det paa netop den forbindelse', async () => {
  const d = dokument();
  await startDok(d);
  let svar = null;
  const p = d.besked({ type: 'bmcp_rec_frame', id: ID, data: 'WFla', timestamp: 1798300000.123456 }).then((r) => { svar = ren(r); });
  await vent();
  assert.deepEqual(d.ws.sendt, [{ type: 'recording_data', id: ID, seq: 1, stats: {}, frame: 'WFla', timestamp: 1798300000.123456 }]);
  d.kvit(2); d.kvit(1, {});
  await vent();
  assert.equal(svar, null, 'svarede uden den rigtige kvittering');
  d.kvit(1);
  await p;
  assert.deepEqual(svar, { ok: true, written: true });
});
test('offscreen: slut giver grunden videre og slipper et ventende billede; en server, der ikke skriver i 30 s: server-not-keeping-up', async () => {
  const d = dokument();
  await startDok(d);
  const p = d.besked({ type: 'bmcp_rec_frame', id: ID, data: 'WFla', timestamp: 1 });
  await d.besked({ type: 'bmcp_rec_end', id: ID, reason: 'stop', stats: { dropped_frames: 3 } });
  assert.deepEqual(ren(await p), { kendt: false, grund: 'stop' });
  assert.deepEqual([d.ws.sendt.at(-1).end, d.ws.sendt.at(-1).stats], ['stop', { dropped_frames: 3 }]);
  const e = dokument();
  await startDok(e);
  const q = e.besked({ type: 'bmcp_rec_frame', id: ID, data: 'WFla', timestamp: 1 });
  for (let i = 0; i < 4; i++) { e.klokke.nu += 8000; await e.besked({ type: 'bmcp_rec_tick', id: ID, stats: {} }); e.tik(); }
  assert.deepEqual(ren(await q), { kendt: false, grund: 'server-not-keeping-up' });
});

// ───────────────────────────────────────────────────────────── 3. den aegte server
async function opsaet({ hilsen = { recording: true, recording_frames: true }, start = { ok: true, tab_id: 7 } } = {}) {
  const hjem = nytHjem();
  const s = await startServer({ hjem, env: { BROWSER_MCP_TEST_RECORDING_DISK_FLOOR: '0' } });
  const { foerste } = await s.bind();
  const u = { kald: [], fra: [], ws: null, seq: 0 };
  for (let i = 0; i < 400 && !u.ws; i++) {
    for (let p = s.base; p < s.base + 5 && !u.ws; p++) {
      const ws = new WebSocket(`ws://127.0.0.1:${p}`, { origin: 'chrome-extension://' + 'a'.repeat(32) });
      ws.on('error', () => {});
      if (await new Promise((r) => { ws.once('open', () => r(true)); ws.once('error', () => r(false)); })) u.ws = ws;
    }
    if (!u.ws) await vent(50);
  }
  u.ws.on('message', (d) => {
    const m = JSON.parse(String(d));
    u.fra.push(m);
    if (m.id === undefined || !m.method) return;
    if (m.method === 'recording') {
      u.kald.push(m.params);
      if (m.params.action === 'start') u.id = m.params.id;
      if (m.params.action === 'stop') u.skub({ end: 'stop' });
    }
    u.ws.send(JSON.stringify({ id: m.id, result: m.method === 'recording' && m.params.action === 'start' ? start : { ok: true } }));
  });
  u.skub = (o) => u.ws.send(JSON.stringify({ type: 'recording_data', id: u.id, seq: ++u.seq, ...o }));
  u.ws.send(JSON.stringify({ type: 'hello', extensionId: 'a'.repeat(32), version: '1.38.0', name: 'falsk', ...hilsen }));
  await foerste;
  return { s, u, arbejd: join(hjem, 'arbejde') };
}

test('den aegte server: start, billeder med kvittering, status, stop - og afslagene foer noget sendes', { timeout: 90000 }, async () => {
  const { s, u, arbejd } = await opsaet();
  try {
    const optag = (a) => s.kald('browser_recording', { action: 'start', path: 'b', mode: 'frames', ...a });
    fs.mkdirSync(join(arbejd, 'fuld')); fs.writeFileSync(join(arbejd, 'fuld/x'), 'x'); fs.writeFileSync(join(arbejd, 'fil'), 'x');
    fs.symlinkSync(tmpdir(), join(arbejd, 'link'));
    for (const [a, fejl] of [[{ mode: 'gif' }, 'invalid-argument'], [{ ukendt: 1 }, 'invalid-argument'],
      [{ overwrite: true }, 'invalid-argument'], [{ max_fps: 1 }, 'invalid-argument'], [{ max_width: 640 }, 'invalid-argument'],
      [{ path: '../ude' }, 'invalid-argument'], [{ path: '.git' }, 'invalid-argument'], [{ path: 'link' }, 'invalid-argument'],
      [{ path: 'fuld' }, 'folder-not-empty'], [{ path: 'fil' }, 'file-exists']]) {
      const r = await optag(a);
      assert.deepEqual([r.isError, r.json?.error, r.json?.sent], [true, fejl, false], JSON.stringify(a) + r.tekst);
    }
    assert.deepEqual(u.kald, []);
    assert.deepEqual(fs.readdirSync(arbejd).sort(), ['fil', 'fuld', 'link']);
    const r = await optag({ path: 'ny/mappe' });
    assert.equal(r.isError, false, r.tekst);
    assert.deepEqual(u.kald, [{ action: 'start', id: r.json.id, mode: 'frames', max_duration_s: 600 }]);
    assert.deepEqual([r.json.mode, r.json.tab_id], ['frames', 7]);
    assert.deepEqual(Object.keys(r.json).sort(), ['id', 'max_duration_s', 'mode', 'note', 'ok', 'path', 'recording', 'tab_id']);
    u.skub({ frame: jpeg().toString('base64'), timestamp: 1798300000.5, stats: { waiting: null, dropped_frames: 0 } });
    await venteTil(() => u.fra.some((m) => m.type === 'recording_written'), 'recording_written');
    assert.deepEqual(u.fra.find((m) => m.type === 'recording_written'), { type: 'recording_written', id: r.json.id, seq: 1 });
    u.skub({ stats: { waiting: 'tab-not-visible', dropped_frames: 2 } });
    let st;
    await venteTil(async () => { st = (await s.kald('browser_recording', { action: 'status' })).json; return st.waiting; }, 'status');
    assert.deepEqual([st.waiting, st.frames, st.dropped_frames, st.width, st.height], ['tab-not-visible', 1, 2, 780, 380]);
    assert.match(st.note, /not the active tab/);
    assert.match(st.note, /2 pictures from Chrome were thrown away/);
    const stop = await s.kald('browser_recording', { action: 'stop' });
    assert.deepEqual([stop.json.reason, stop.json.saved, stop.json.frames], ['stop', join(arbejd, 'ny/mappe'), 1]);
    assert.deepEqual(linjer(join(arbejd, 'ny/mappe')), [{ seq: 1, file: '000001.jpg', timestamp: 1798300000.5 }]);
    assert.ok(stop.tekst.length < 4096);
  } finally { await s.stop(); }
});

test('den aegte server: en udvidelse uden recording_frames faar intet (den ville optage en video), og ingen mappe bliver til', { timeout: 90000 }, async () => {
  const { s, u, arbejd } = await opsaet({ hilsen: { recording: true } });
  try {
    const r = await s.kald('browser_recording', { action: 'start', path: 'b', mode: 'frames' });
    assert.deepEqual([r.json?.error, r.json?.sent], ['extension-too-old-for-recording', false], r.tekst);
    assert.deepEqual([u.kald, fs.readdirSync(arbejd)], [[], []]);
  } finally { await s.stop(); }
});

test('den aegte server: processen draebes midt i en optagelse, og frames.jsonl kan laeses', { timeout: 90000 }, async () => {
  const { s, u, arbejd } = await opsaet();
  try {
    const r = await s.kald('browser_recording', { action: 'start', path: 'b', mode: 'frames' });
    assert.equal(r.isError, false, r.tekst);
    for (let i = 0; i < 60; i++) u.skub({ frame: jpeg(780, 380, 200000).toString('base64'), timestamp: 1798300000 + i });
    await venteTil(() => u.fra.filter((m) => m.type === 'recording_written').length >= 5, 'fem billeder');
    s.proces.kill('SIGKILL');
    await vent(200);
    const l = linjer(join(arbejd, 'b'));
    assert.ok(l.length >= 5);
    for (const x of l) assert.equal(fs.statSync(join(arbejd, 'b', x.file)).size, jpeg(780, 380, 200000).length);
  } finally { await s.stop(); }
});

test('teksterne: vaerktoejet naevner mode, mappen og hvornaar Chrome intet sender', () => {
  const d = TOOLS.find((t) => t.name === 'browser_recording').description;
  for (const x of [/with mode frames, JPEG files/, /frames\.jsonl/, /new or empty folder/, /only when the page is redrawn/, /none from an inactive tab/]) assert.match(d, x);
});

test('skemaet: mode (video | frames) er det eneste nye felt i browser_recording', () => {
  const p = TOOLS.find((t) => t.name === 'browser_recording').inputSchema.properties;
  assert.deepEqual([p.mode?.type, p.mode?.enum], ['string', ['video', 'frames']], 'mode mangler i skemaet');
  assert.match(p.mode.description, /default video/i);
  assert.deepEqual(Object.keys(p).sort(), ['action', 'max_duration_s', 'max_fps', 'max_width', 'mode', 'overwrite', 'partition', 'path']);
});
