/**
 * #133 browser_recording: serverens halvdel (mcp-server/optagelse.js) - filen og det, der skubbes ind i den.
 * Reviewets T8 (disk fuld, skrivefejl), T9 (gulvet for fri plads), T10 (stien byttet ud efter start), T17 (hvem der maa skubbe),
 * T24 (svaret er kun tal og stien), T27 (intet optaget: ingen fil), og S7/S11/S15. Filen laeses af proevens egen laeser.
 * Data er aegte fragmenter fra udvidelsens MP4-skriver (blokken i offscreen.js), saa server og udvidelse proeves mod hinanden.
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { lavOptagelser, tjekStykke } from '../mcp-server/optagelse.js';
import { mp4Skriver } from './hjaelp/optagelse-blokke.mjs';
import { tjekMp4 } from './hjaelp/mp4-laeser.mjs';

const { mp4Hoved, mp4Fragment } = mp4Skriver();
const AVCC = Uint8Array.from([1, 0x42, 0xe0, 0x28, 0xff, 0xe1, 0, 4, 0x67, 0x42, 0xe0, 0x28, 1, 0, 2, 0x68, 0xce]);
const b64 = (u8) => Buffer.from(u8).toString('base64');
const vent = (ms) => new Promise((r) => setTimeout(r, ms));

// Stykke n (1, 2, ...): det foerste baerer hovedet. Hvert fragment er 2 billeder paa 1000 + 1000 ms.
function stykke(n) {
  const frag = mp4Fragment({ seq: n, baseTime: (n - 1) * 2000, samples: [
    { data: new Uint8Array(2000).fill(n), key: true, dur: 1000 }, { data: new Uint8Array(500).fill(n + 1), key: false, dur: 1000 }] });
  return n === 1 ? Buffer.concat([Buffer.from(mp4Hoved({ width: 640, height: 360, avcC: AVCC })), Buffer.from(frag)]) : Buffer.from(frag);
}

let mapper = [];
afterEach(() => { for (const m of mapper) fs.rmSync(m, { recursive: true, force: true }); mapper = []; });
function mappe() {
  const m = fs.realpathSync.native(fs.mkdtempSync(join(tmpdir(), 'bmcp-opt-')));
  mapper.push(m);
  return m;
}
const STOR_DISK = { bavail: 1e7, bsize: 4096 };   // 40 GB
function lav(opt = {}) {
  const log = [];
  const slutBeskeder = [];
  const o = lavOptagelser({ fs: { ...fs, statfsSync: () => STOR_DISK, ...(opt.fs || {}) }, log: (t) => log.push(t),
    naarSlut: (reg, grund) => slutBeskeder.push(grund), ...opt.valg });
  return { o, log, slutBeskeder };
}
const conn = { navn: 'den rigtige' };
const andenConn = { navn: 'en anden' };

async function optag(o, reg, antal, { slutGrund = 'stop' } = {}) {
  for (let n = 1; n <= antal; n++) assert.equal(o.modtag(conn, { id: reg.id, seq: n, data: b64(stykke(n)), stats: { frames: 2 * n } }), true);
  o.modtag(conn, { id: reg.id, seq: antal + 1, end: slutGrund });
  await reg.afsluttet;
}

test('en hel optagelse: tre stykker skrevet i raekkefoelge, laengden skrevet ind i hovedet ved stop (mehd + mvhd), filen holder T12', async () => {
  const m = mappe();
  const { o } = lav();
  const reg = o.aabn({ sti: join(m, 'a.mp4'), rodReel: m });
  o.bind(reg.id, conn);
  await optag(o, reg, 3);
  const info = tjekMp4(fs.readFileSync(join(m, 'a.mp4')));
  assert.equal(info.fragmenter, 3);
  assert.equal(info.varighedMs, 6000);
  assert.equal(info.mehd, 6000, 'mehd har ikke laengden');
  assert.equal(info.mvhdVarighed, 6000, 'mvhd har ikke laengden');
  const s = o.svar(reg);
  assert.equal(s.recording, false);
  assert.equal(s.reason, 'stop');
  assert.equal(s.saved, join(m, 'a.mp4'));
  assert.equal(s.fragments, 3);
  assert.equal(s.duration_s, 6);
  assert.equal(s.frames, 6);
});

test('3/12: status beholder Chromes fane-id, ogsaa over 1e9 (et 32-bit heltal) - ved start og fra hvert stykke', async () => {
  // MAALT 3/12 (e2e): en fane med id 2.065.927.641 forsvandt af status, fordi alle tal havde loftet 1e9. Rod foer rettelsen.
  const m = mappe();
  const { o } = lav();
  const reg = o.aabn({ sti: join(m, 'f.mp4'), rodReel: m });
  o.bind(reg.id, conn);
  o.noter(reg.id, { tab_id: 2065927641, width: 970, height: 226 });
  assert.equal(o.svar(reg).tab_id, 2065927641, 'fane-id over 1e9 fra start mangler i status');
  assert.equal(o.modtag(conn, { id: reg.id, seq: 1, data: b64(stykke(1)), stats: { frames: 2, tab_id: 1508350124 } }), true);
  assert.equal(o.svar(reg).tab_id, 1508350124, 'fane-id over 1e9 fra et stykke mangler i status');
  o.noter(reg.id, { tab_id: 2 ** 31, width: 2e9 });
  assert.equal(o.svar(reg).tab_id, 1508350124, 'et tal over et 32-bit fane-id maa ikke erstatte det');
  assert.equal(o.svar(reg).width, 970, 'de andre tal har stadig loftet 1e9');
  o.modtag(conn, { id: reg.id, seq: 2, end: 'stop' });
  await reg.afsluttet;
});

test('T17: data fra en anden forbindelse, for et ukendt id, med et sprunget seq, efter slut og over loftet aendrer ikke filen', async () => {
  const m = mappe();
  const { o, log } = lav({ valg: { maksBytes: 9000 } });
  const sti = join(m, 'b.mp4');
  const reg = o.aabn({ sti, rodReel: m });
  // foer bind: ingen maa skubbe
  assert.equal(o.modtag(conn, { id: reg.id, seq: 1, data: b64(stykke(1)) }), false);
  o.bind(reg.id, conn);
  o.bind(reg.id, andenConn);   // en anden binding later ikke den foerste
  assert.equal(o.modtag(andenConn, { id: reg.id, seq: 1, data: b64(stykke(1)) }), false, 'en anden forbindelse blev hoert');
  assert.equal(o.modtag(conn, { id: 'rec-000000000000', seq: 1, data: b64(stykke(1)) }), false, 'et ukendt id blev hoert');
  assert.equal(o.modtag(conn, { id: reg.id, seq: 2, data: b64(stykke(1)) }), false, 'et sprunget seq blev hoert');
  assert.equal(o.modtag(conn, { id: reg.id, seq: '1', data: b64(stykke(1)) }), false, 'et seq som tekst blev hoert');
  assert.equal(o.modtag(conn, { id: reg.id, seq: 1, data: b64(stykke(1)) }), true);
  await reg.kaede;
  const efterEt = fs.readFileSync(sti);
  assert.equal(o.modtag(conn, { id: reg.id, seq: 1, data: b64(stykke(2)) }), false, 'samme seq igen blev hoert');
  // stykke 2-4 gaar over loftet paa 9000 byte: det, der ville passere loftet, skrives ikke, og optagelsen slutter med size-cap
  assert.equal(o.modtag(conn, { id: reg.id, seq: 2, data: b64(stykke(2)) }), true);
  assert.equal(o.modtag(conn, { id: reg.id, seq: 3, data: b64(stykke(3)) }), true);
  assert.equal(o.modtag(conn, { id: reg.id, seq: 4, data: b64(stykke(4)) }), false);
  await reg.afsluttet;
  assert.equal(o.svar(reg).reason, 'size-cap');
  assert.equal(o.modtag(conn, { id: reg.id, seq: 5, data: b64(stykke(4)) }), false, 'data efter slut blev hoert');
  const info = tjekMp4(fs.readFileSync(sti));
  assert.equal(info.fragmenter, 3);
  assert.ok(fs.statSync(sti).size <= 9000);
  assert.ok(efterEt.length < fs.statSync(sti).size);
  assert.ok(log.some((t) => /connection its start was not sent to/.test(t)), 'den afviste forbindelse blev ikke logget');
});

test('et stykke, der ikke er hele MP4-fragmenter (eller springer et fragmentnummer over), afslutter med invalid-data og skrives ikke', async () => {
  const m = mappe();
  const { o, slutBeskeder } = lav();
  const reg = o.aabn({ sti: join(m, 'c.mp4'), rodReel: m });
  o.bind(reg.id, conn);
  o.modtag(conn, { id: reg.id, seq: 1, data: b64(stykke(1)) });
  o.modtag(conn, { id: reg.id, seq: 2, data: b64(stykke(3)) });   // fragment 3 efter 1
  await reg.afsluttet;
  assert.equal(o.svar(reg).reason, 'invalid-data');
  assert.deepEqual(slutBeskeder, ['invalid-data'], 'udvidelsen fik ikke besked om at stoppe');
  assert.equal(tjekMp4(fs.readFileSync(join(m, 'c.mp4'))).fragmenter, 1);
  assert.throws(() => tjekStykke(stykke(2), true, 2), /ftyp and moov/);
  assert.throws(() => tjekStykke(stykke(1).subarray(0, 100), true, 1));
});

test('T8: disk fuld (ENOSPC) i tredje skrivning - filen skaeres tilbage til sidste hele fragment og slutter med disk-full', async () => {
  const m = mappe();
  let n = 0;
  const write = (fd, buf, off, len, pos, cb) => {
    n++;
    if (n === 3) return fs.write(fd, buf, off, Math.floor(len / 2), pos, () => cb(Object.assign(new Error('no space'), { code: 'ENOSPC' })));
    return fs.write(fd, buf, off, len, pos, cb);
  };
  const { o, slutBeskeder } = lav({ fs: { write } });
  const reg = o.aabn({ sti: join(m, 'd.mp4'), rodReel: m });
  o.bind(reg.id, conn);
  for (let i = 1; i <= 4; i++) o.modtag(conn, { id: reg.id, seq: i, data: b64(stykke(i)) });
  await reg.afsluttet;
  assert.equal(o.svar(reg).reason, 'disk-full');
  assert.deepEqual(slutBeskeder, ['disk-full']);
  const info = tjekMp4(fs.readFileSync(join(m, 'd.mp4')));
  assert.equal(info.fragmenter, 2, 'filen slutter ikke ved sidste hele fragment');
  assert.equal(info.mehd, 4000);
});

test('T8: en anden skrivefejl (EIO) slutter med write-error, og filen er gyldig op til sidste hele fragment', async () => {
  const m = mappe();
  let n = 0;
  const write = (fd, buf, off, len, pos, cb) => (++n === 2 ? cb(Object.assign(new Error('io'), { code: 'EIO' })) : fs.write(fd, buf, off, len, pos, cb));
  const { o } = lav({ fs: { write } });
  const reg = o.aabn({ sti: join(m, 'e.mp4'), rodReel: m });
  o.bind(reg.id, conn);
  for (let i = 1; i <= 3; i++) o.modtag(conn, { id: reg.id, seq: i, data: b64(stykke(i)) });
  await reg.afsluttet;
  assert.equal(o.svar(reg).reason, 'write-error');
  assert.equal(tjekMp4(fs.readFileSync(join(m, 'e.mp4'))).fragmenter, 1);
});

test('T9: under gulvet ved start afvises start, og ingen fil oprettes; under gulvet ved et senere tjek slutter optagelsen med disk-full', async () => {
  const m = mappe();
  let ledig = 1.5 * 1024 ** 3 / 4096;   // 1,5 GB
  const { o, slutBeskeder } = lav({ fs: { statfsSync: () => ({ bavail: ledig, bsize: 4096 }) } });
  assert.throws(() => o.aabn({ sti: join(m, 'f.mp4'), rodReel: m }), (e) => e.svar?.error === 'disk-full');
  assert.equal(fs.existsSync(join(m, 'f.mp4')), false);
  ledig = 3 * 1024 ** 3 / 4096;
  const reg = o.aabn({ sti: join(m, 'f.mp4'), rodReel: m });
  o.bind(reg.id, conn);
  o.modtag(conn, { id: reg.id, seq: 1, data: b64(stykke(1)) });
  ledig = 1 * 1024 ** 3 / 4096;
  o._tjekDisk(reg);
  await reg.afsluttet;
  assert.equal(o.svar(reg).reason, 'disk-full');
  assert.deepEqual(slutBeskeder, ['disk-full']);
  assert.equal(tjekMp4(fs.readFileSync(join(m, 'f.mp4'))).fragmenter, 1);
});

test('T27/S15: en optagelse uden et eneste billede efterlader ingen fil, og en fil, der er lagt paa stien i stedet, slettes ikke', async () => {
  const m = mappe();
  const { o } = lav();
  const reg = o.aabn({ sti: join(m, 'g.mp4'), rodReel: m });
  o.bind(reg.id, conn);
  assert.ok(fs.existsSync(join(m, 'g.mp4')), 'filen blev ikke aabnet ved start');
  o.modtag(conn, { id: reg.id, seq: 1, end: 'stop', stats: { frames: 0 } });
  await reg.afsluttet;
  assert.equal(fs.existsSync(join(m, 'g.mp4')), false, 'en tom .mp4 blev efterladt');
  assert.equal(o.svar(reg).saved, null);
  assert.equal(o.svar(reg).frames, 0);

  const reg2 = o.aabn({ sti: join(m, 'h.mp4'), rodReel: m });
  o.bind(reg2.id, conn);
  fs.unlinkSync(join(m, 'h.mp4'));
  fs.writeFileSync(join(m, 'h.mp4'), 'en andens fil');   // ny inode paa samme sti
  o.modtag(conn, { id: reg2.id, seq: 1, end: 'stop' });
  await reg2.afsluttet;
  assert.equal(fs.readFileSync(join(m, 'h.mp4'), 'utf8'), 'en andens fil', 'en fil, optagelsen ikke oprettede, blev slettet');
});

test('wx: findes filen, afvises start uden overwrite, og intet aendres', () => {
  const m = mappe();
  fs.writeFileSync(join(m, 'i.mp4'), 'gammel');
  const { o } = lav();
  assert.throws(() => o.aabn({ sti: join(m, 'i.mp4'), rodReel: m }), (e) => e.svar?.error === 'file-exists');
  assert.equal(fs.readFileSync(join(m, 'i.mp4'), 'utf8'), 'gammel');
});

test('overwrite: den gamle fil staar, til foerste fragment er skrevet; en tom optagelse roerer den ikke og efterlader ingen skjult fil', async () => {
  const m = mappe();
  fs.writeFileSync(join(m, 'j.mp4'), 'gammel');
  const { o } = lav();
  const tom = o.aabn({ sti: join(m, 'j.mp4'), rodReel: m, overwrite: true });
  o.bind(tom.id, conn);
  assert.equal(fs.readFileSync(join(m, 'j.mp4'), 'utf8'), 'gammel');
  o.modtag(conn, { id: tom.id, seq: 1, end: 'tab-closed' });
  await tom.afsluttet;
  assert.equal(fs.readFileSync(join(m, 'j.mp4'), 'utf8'), 'gammel', 'en tom optagelse erstattede den gamle fil');
  assert.deepEqual(fs.readdirSync(m), ['j.mp4'], 'en skjult .part-fil blev efterladt');

  const reg = o.aabn({ sti: join(m, 'j.mp4'), rodReel: m, overwrite: true });
  o.bind(reg.id, conn);
  assert.equal(fs.readFileSync(join(m, 'j.mp4'), 'utf8'), 'gammel', 'overwrite toemte den gamle fil, foer et billede kom');
  o.modtag(conn, { id: reg.id, seq: 1, data: b64(stykke(1)) });
  await reg.kaede;
  assert.equal(tjekMp4(fs.readFileSync(join(m, 'j.mp4'))).fragmenter, 1, 'foerste fragment erstattede ikke den gamle fil');
  o.modtag(conn, { id: reg.id, seq: 2, data: b64(stykke(2)), end: 'stop' });
  await reg.afsluttet;
  assert.equal(tjekMp4(fs.readFileSync(join(m, 'j.mp4'))).fragmenter, 2);
  assert.deepEqual(fs.readdirSync(m), ['j.mp4']);
});

test('T10: filen byttet ud med et link til en fil udenfor efter start - filen udenfor roeres ikke', async () => {
  const m = mappe();
  const ude = mappe();
  fs.writeFileSync(join(ude, 'hemmelig.txt'), 'uroert');
  const { o } = lav();
  const reg = o.aabn({ sti: join(m, 'k.mp4'), rodReel: m });
  o.bind(reg.id, conn);
  fs.unlinkSync(join(m, 'k.mp4'));
  fs.symlinkSync(join(ude, 'hemmelig.txt'), join(m, 'k.mp4'));
  await optag(o, reg, 2);
  assert.equal(fs.readFileSync(join(ude, 'hemmelig.txt'), 'utf8'), 'uroert');
});

test('S7 c: er stien et link, eller ligger mappen uden for arbejdsmappen, naar filen er aabnet, afvises start og intet efterlades', () => {
  const m = mappe();
  const ude = mappe();
  fs.symlinkSync(ude, join(m, 'ud'));
  const { o } = lav();
  assert.throws(() => o.aabn({ sti: join(m, 'ud', 'l.mp4'), rodReel: m }), (e) => e.svar?.error === 'path-changed');
  assert.deepEqual(fs.readdirSync(ude), [], 'en fil blev efterladt udenfor');
});

test('S4: mere end 16 MB i skrivekoeen slutter med disk-too-slow', async () => {
  const m = mappe();
  const ventende = [];
  const write = (...a) => { ventende.push(a); };   // disken svarer aldrig
  const { o } = lav({ fs: { write }, valg: { koeMaks: 5000 } });
  const reg = o.aabn({ sti: join(m, 'n.mp4'), rodReel: m });
  o.bind(reg.id, conn);
  assert.equal(o.modtag(conn, { id: reg.id, seq: 1, data: b64(stykke(1)) }), true);
  assert.equal(o.modtag(conn, { id: reg.id, seq: 2, data: b64(stykke(2)) }), false);
  assert.equal(reg.grund, 'disk-too-slow');
  await vent(20);
  assert.equal(ventende.length, 1, 'mere end det ene stykke blev sendt til disken');
  for (const [fd, buf, off, len, pos, cb] of ventende) fs.write(fd, buf, off, len, pos, cb);
  await reg.afsluttet;
});

test('forbindelsen lukker: optagelsen slutter med connection-closed, og filen er gyldig', async () => {
  const m = mappe();
  const { o, slutBeskeder } = lav();
  const reg = o.aabn({ sti: join(m, 'o.mp4'), rodReel: m });
  o.bind(reg.id, conn);
  o.modtag(conn, { id: reg.id, seq: 1, data: b64(stykke(1)) });
  o.forbindelseLukket(andenConn);
  assert.equal(reg.grund, null, 'en anden forbindelses lukning sluttede optagelsen');
  o.forbindelseLukket(conn);
  await reg.afsluttet;
  assert.equal(o.svar(reg).reason, 'connection-closed');
  assert.deepEqual(slutBeskeder, [], 'serveren proevede at sende stop over en lukket forbindelse');
  assert.equal(tjekMp4(fs.readFileSync(join(m, 'o.mp4'))).fragmenter, 1);
});

test('F6 b: serveren gemmer kun den seneste afsluttede optagelse - en lukket, aeldre optagelse slippes, naar en ny starter', async () => {
  const m = mappe();
  const { o } = lav();
  const ids = [];
  for (let i = 0; i < 3; i++) {
    const reg = o.aabn({ sti: join(m, `c${i}.mp4`), rodReel: m });
    o.bind(reg.id, conn);
    await optag(o, reg, 1);
    assert.equal(o.svar(o.senest()).reason, 'stop');
    ids.push(reg.id);
  }
  assert.equal(o.hent(ids[0]), null, 'den foerste optagelse ligger stadig i serverens kort');
  assert.equal(o.hent(ids[1]), null, 'den anden optagelse ligger stadig i serverens kort');
  assert.equal(o.hent(ids[2])?.id, ids[2], 'den seneste skal kunne laeses (status og stop)');
  assert.equal(o.senest().id, ids[2]);
});

test('F7: serveren lukker midt i en skrivning - filen skaeres og lukkes foerst, naar skrivningen er faerdig, og ender ved et helt fragment', async () => {
  // Foer skar lukAlleNu og lukkede med det samme: en skrivning, der kom bagefter, fejlede (EBADF) eller kunne ramme en anden fil.
  const m = mappe();
  const haendelser = [];
  const write = (fd, buf, off, len, pos, cb) => setTimeout(() => fs.write(fd, buf, off, len, pos, (e, n) => {
    haendelser.push(e ? `write-fejl ${e.code}` : 'write');
    cb(e, n);
  }), 50);
  const closeSync = (fd) => { haendelser.push('close'); return fs.closeSync(fd); };
  const ftruncateSync = (fd, n) => { haendelser.push('truncate'); return fs.ftruncateSync(fd, n); };
  const { o } = lav({ fs: { write, closeSync, ftruncateSync } });
  const reg = o.aabn({ sti: join(m, 'luk.mp4'), rodReel: m });
  o.bind(reg.id, conn);
  for (let i = 1; i <= 3; i++) assert.equal(o.modtag(conn, { id: reg.id, seq: i, data: b64(stykke(i)) }), true);
  await vent(10);   // foerste stykke er under skrivning (50 ms)
  o.lukAlleNu();
  await reg.afsluttet;
  await vent(150);   // intet maa komme bagefter
  assert.deepEqual(haendelser, ['write', 'truncate', 'close'], 'skaeret eller lukket under en skrivning, eller skrevet efter lukningen');
  const info = tjekMp4(fs.readFileSync(join(m, 'luk.mp4')));
  assert.equal(info.fragmenter, 1, 'filen slutter ikke ved et helt fragment');
  assert.equal(o.svar(reg).reason, 'server-shutdown');
  assert.equal(o.svar(reg).saved, join(m, 'luk.mp4'));
});

test('F7: uden en skrivning i gang lukkes filen med det samme (processen gaar 300 ms efter)', () => {
  const m = mappe();
  const { o } = lav();
  const reg = o.aabn({ sti: join(m, 'tom.mp4'), rodReel: m });
  o.lukAlleNu();
  assert.equal(reg.lukket, true);
  assert.equal(fs.existsSync(join(m, 'tom.mp4')), false, 'en tom optagelse efterlod en fil');
});

test('COD-R1: afviser sti-reglerne stien, oprettes der heller ingen mapper', () => {
  const m = mappe();
  const { o } = lav();
  assert.throws(() => o.aabn({ sti: join(m, 'ny', 'dyb', 'r.mp4'), rodReel: m, tjekSti: () => { throw new Error('refused'); } }), /refused/);
  assert.equal(fs.existsSync(join(m, 'ny')), false, 'en afvist sti efterlod tomme mapper');
});

test('F14: byttes en mappe ud med et link ud af arbejdsmappen lige foer mapperne oprettes, oprettes intet udenfor, og start afvises', () => {
  // Foer koerte mkdir (rekursivt, gennem links) foer det nye tjek, saa et bytte i mellemtiden kunne lave tomme mapper udenfor.
  const m = mappe();
  const ude = mappe();
  fs.mkdirSync(join(m, 'video'));
  let byttet = false;
  const bytForst = (navn, fn) => (...a) => {
    if (!byttet) { byttet = true; fs.rmSync(join(m, 'video'), { recursive: true }); fs.symlinkSync(ude, join(m, 'video')); }
    return fn(...a);
  };
  // Byttet sker ved foerste mkdir (det rekursive) eller foerste realpath (tjekket foer hvert niveau) - det, der kommer foerst.
  const { o } = lav({ fs: { mkdirSync: bytForst('mkdir', fs.mkdirSync), realpathSync: Object.assign(bytForst('realpath', fs.realpathSync), {
    native: bytForst('realpath', fs.realpathSync.native) }) } });
  assert.throws(() => o.aabn({ sti: join(m, 'video', 'a', 'b', 'x.mp4'), rodReel: m, tjekSti: () => {} }),
    (e) => e.svar?.error === 'path-changed', 'start blev ikke afvist');
  assert.deepEqual(fs.readdirSync(ude), [], 'der blev oprettet noget uden for arbejdsmappen');
});

test('F14: mangler flere mapper inde i arbejdsmappen, oprettes de én ad gangen, og optagelsen starter', async () => {
  const m = mappe();
  const { o } = lav();
  const reg = o.aabn({ sti: join(m, 'a', 'b', 'c', 'x.mp4'), rodReel: m });
  o.bind(reg.id, conn);
  await optag(o, reg, 1);
  assert.equal(o.svar(reg).saved, join(m, 'a', 'b', 'c', 'x.mp4'));
});

test('én optagelse ad gangen i serveren', () => {
  const m = mappe();
  const { o } = lav();
  o.aabn({ sti: join(m, 'p.mp4'), rodReel: m });
  assert.throws(() => o.aabn({ sti: join(m, 'q.mp4'), rodReel: m }), (e) => e.svar?.error === 'recording-running');
  assert.equal(fs.existsSync(join(m, 'q.mp4')), false);
});

test('T24: svaret er kun tal og stien - ingen lang base64, under 4 kB, ogsaa naar udvidelsen sender fremmede felter i stats', async () => {
  const m = mappe();
  const { o } = lav();
  const reg = o.aabn({ sti: join(m, 'r.mp4'), rodReel: m });
  o.bind(reg.id, conn);
  const fremmed = 'A'.repeat(5000);
  o.modtag(conn, { id: reg.id, seq: 1, data: b64(stykke(1)), stats: { frames: 2, image: fremmed, waiting: fremmed, fps_reached: fremmed } });
  for (const s of [o.svar(reg), (await (o.modtag(conn, { id: reg.id, seq: 2, end: fremmed }), reg.afsluttet), o.svar(reg))]) {
    const t = JSON.stringify(s);
    assert.ok(t.length < 4096, `svaret er ${t.length} tegn`);
    assert.doesNotMatch(t, /[A-Za-z0-9+/=]{201}/, 'svaret har en lang base64-streng');
  }
  assert.equal(o.svar(reg).reason, 'ended', 'en ukendt slutgrund fra udvidelsen gik raat igennem');
});
