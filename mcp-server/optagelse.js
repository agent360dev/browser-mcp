/**
 * #133 browser_recording: serverens halvdel af en optagelse - filen og det, der skubbes ind i den.
 *
 * Designet er DESIGN-OPTAGELSE-133.md §7 (byggespecifikationen) og reviewet REVIEW-DESIGN-133-EFTER-MAALINGER-0212.md (B2, S4, S7, S11, S15).
 *  - Filen aabnes ÉN gang ved start, med 'wx' (findes stien, oprettes intet), og alt skrives gennem den aabne fil: et link, der
 *    senere laegges ind paa stien, aendrer intet (T10). Efter aabningen tjekkes, at det aabnede er det, stien peger paa (S7 c).
 *  - `overwrite`: der skrives til et skjult navn i samme mappe, og det flyttes over maalet, foerst naar foerste fragment er skrevet
 *    (S7 d). En optagelse, der aldrig fik et billede, roerer altsaa ikke den gamle fil.
 *  - Udvidelsen skubber `recording_data {id, seq, data}`. Det tages kun imod fra den forbindelse, start blev sendt til, for en
 *    optagelse, der er registreret her, med seq praecis én hoejere, og under loftet (B2). Alt andet smides vaek og logges.
 *  - Hvert stykke er hele aesker (hoved + fragmenter) og skrives med ÉN positionel skrivning ved en kendt plads (S7 a). En skrivefejl
 *    skaerer filen tilbage til slutningen af sidste hele fragment og afslutter (`disk-full` for ENOSPC/EDQUOT, ellers `write-error`).
 *  - Fri plads maales ved start og hvert 30. sekund (fs.statfs); gulvet er 2 GB. Mere end 16 MB i skrivekoeen: `disk-too-slow` (S4).
 *  - Ved slut skrives laengden ind paa stedet (S11): `free`-pladsen i mvex bliver en mehd, og mvhd faar varigheden. Faste felter,
 *    intet flyttes. En tom optagelse efterlader ingen fil - efter et tjek af, at stien stadig er den samme fil (inode), S15.
 *  - Svarene baerer kun tal og stien, aldrig billeddata.
 */
import * as nodeFs from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { randomBytes } from 'node:crypto';

export const MAKS_BYTES = 500 * 1024 * 1024;
export const DISK_GULV = 2 * 1024 * 1024 * 1024;
export const DISK_TJEK_MS = 30000;
export const KOE_MAKS = 16 * 1024 * 1024;

// De grunde, udvidelsen kan melde, naar den afslutter. En anden tekst bliver til 'ended' (den naar aldrig modellen raat).
export const UDVIDELSENS_GRUNDE = new Set(['stop', 'max-duration', 'size-cap', 'tab-closed', 'tab-crashed', 'debugger-detached', 'connection-closed',
  'stopped-by-user', 'extension-update', 'session-released', 'encoder-error', 'encoder-config-changed', 'server-not-keeping-up',
  'extension-background-restarted', 'page-not-recordable']);

// Tal, udvidelsen kan melde med hvert stykke (og kun dem). Alt andet i `stats` smides vaek.
// skipped_frames: de billeder, max_fps ville have givet, men som tempo-reglen sprang over (en tung side, maalt 2/12: ned til ca. ét hvert 4-5 s).
const STATS_TAL = ['frames', 'keyframes', 'heartbeats', 'dropped_frames', 'skipped_frames', 'capture_timeouts', 'paused_for_user_s',
  'seconds_without_frames', 'fps_reached', 'tab_id', 'width', 'height', 'first_frame_after_s'];
const STATS_VENTER = new Set(['covered', 'dialog', 'paused-for-user', 'locked-for-secret']);

export class OptagelsesFejl extends Error {
  constructor(error, note) { super(note); this.svar = { ok: false, error, note }; }
}

const u32 = (b, i) => b.readUInt32BE(i);

/** Aeskerne i `buf` fra `fra` til `til`. Kaster, hvis en aeske ikke passer helt. */
function aesker(buf, fra, til) {
  const ud = [];
  let i = fra;
  while (i < til) {
    if (til - i < 8) throw new Error(`a box starts at ${i} with only ${til - i} bytes left`);
    const stoerrelse = u32(buf, i);
    if (stoerrelse < 8 || i + stoerrelse > til) throw new Error(`a box at ${i} has size ${stoerrelse}, which does not fit`);
    ud.push({ type: buf.toString('latin1', i + 4, i + 8), start: i, stoerrelse, krop: i + 8 });
    i += stoerrelse;
  }
  return ud;
}
const indeni = (buf, a) => aesker(buf, a.krop, a.start + a.stoerrelse);

/**
 * Er stykket hele aesker af den rigtige slags? Det foerste stykke er ftyp + moov + mindst ét moof/mdat-par; de senere kun par.
 * Fragmenternes numre skal fortsaette fra `naesteSeq`, trun's data skal pege ind i den mdat, der foelger, og mdat skal vaere
 * praecis billedernes bytes. Giver { hoved, fragmenter, varighed } (hoved: pladserne i stykket, hvor laengden skrives ved stop).
 */
export function tjekStykke(buf, foerste, naesteSeq) {
  const top = aesker(buf, 0, buf.length);
  let i = 0;
  let hoved = null;
  if (foerste) {
    if (top[0]?.type !== 'ftyp' || top[1]?.type !== 'moov') throw new Error('the first piece does not start with ftyp and moov');
    const mv = indeni(buf, top[1]);
    const mvhd = mv.find((a) => a.type === 'mvhd');
    const mvex = mv.find((a) => a.type === 'mvex');
    if (!mvhd || buf[mvhd.krop] !== 0 || mvhd.stoerrelse < 28 || !mvex) throw new Error('moov has no version-0 mvhd or no mvex');
    const ex = indeni(buf, mvex);
    if (ex[0]?.type !== 'free' || ex[0].stoerrelse !== 16) throw new Error('mvex does not start with the 16-byte free box');
    hoved = { mvhdVarighed: mvhd.krop + 16, free: ex[0].start };
    i = 2;
  }
  const par = top.length - i;
  if (par < 2 || par % 2) throw new Error('the piece is not whole moof + mdat pairs');
  let seq = naesteSeq;
  let varighed = 0;
  for (; i < top.length; i += 2) {
    const moof = top[i];
    const mdat = top[i + 1];
    if (moof.type !== 'moof' || mdat.type !== 'mdat') throw new Error(`expected moof + mdat, found ${moof.type} + ${mdat.type}`);
    const mf = indeni(buf, moof);
    const mfhd = mf.find((a) => a.type === 'mfhd');
    const traf = mf.find((a) => a.type === 'traf');
    if (!mfhd || !traf) throw new Error('moof has no mfhd or traf');
    if (u32(buf, mfhd.krop + 4) !== seq) throw new Error(`fragment number ${u32(buf, mfhd.krop + 4)}, expected ${seq}`);
    const trun = indeni(buf, traf).find((a) => a.type === 'trun');
    if (!trun || (u32(buf, trun.krop) & 0xffffff) !== 0x000701) throw new Error('traf has no trun with duration, size and flags');
    const antal = u32(buf, trun.krop + 4);
    if (antal < 1 || trun.stoerrelse !== 8 + 12 + antal * 12) throw new Error('trun does not hold its samples');
    if (moof.start + u32(buf, trun.krop + 8) !== mdat.krop) throw new Error('the data offset does not point into the following mdat');
    let bytes = 0;
    for (let j = 0; j < antal; j++) {
      varighed += u32(buf, trun.krop + 12 + j * 12);
      bytes += u32(buf, trun.krop + 16 + j * 12);
    }
    if (bytes !== mdat.stoerrelse - 8) throw new Error('mdat is not the sum of its samples');
    seq++;
  }
  return { hoved, fragmenter: seq - naesteSeq, varighed };
}

// 3/12-2026: Chromes fane-id er et 32-bit heltal og kan vaere over 1e9 (maalt i e2e: 1.045.107.908-2.065.927.641). Med det faelles
// loft paa 1e9 forsvandt tab_id af status, saa svaret ikke sagde, hvilken fane der blev optaget. Kun fane-id'et faar 32-bit-loftet.
const STATS_LOFT = { tab_id: 2 ** 31 };

function rensStats(s, gammel) {
  const ud = { ...gammel };
  if (!s || typeof s !== 'object') return ud;
  for (const k of STATS_TAL) {
    const v = Number(s[k]);
    if (s[k] !== undefined && s[k] !== null && Number.isFinite(v) && v >= 0 && v < (STATS_LOFT[k] ?? 1e9)) ud[k] = Math.round(v * 10) / 10;
  }
  if (s.waiting === null || STATS_VENTER.has(s.waiting)) ud.waiting = s.waiting;
  return ud;
}

/**
 * Optagelserne i denne server. `tjekSti(sti)` kaster, hvis stien ikke laengere maa skrives (serverens sti-regler, igen lige foer
 * aabningen og flytningen). `naarSlut(reg, grund)` faar besked, naar SERVEREN afslutter (disk, loft, data): saa skal udvidelsen stoppe.
 */
export function lavOptagelser({ fs = nodeFs, log = () => {}, maksBytes = MAKS_BYTES, diskGulv = DISK_GULV, diskTjekMs = DISK_TJEK_MS,
  koeMaks = KOE_MAKS, naarSlut = null, nu = Date.now } = {}) {
  const alle = new Map();   // id -> optagelse
  let senest = null;        // den sidste optagelse (ogsaa efter den er slut), til status og stop

  const medSkille = (r) => (r.endsWith(sep) ? r : r + sep);
  const inde = (p, r) => p === r || p.startsWith(medSkille(r));

  function ledigPlads(sti) {
    let mappe = dirname(sti);
    for (;;) {
      try { const s = fs.statfsSync(mappe); return Number(s.bavail) * Number(s.bsize); } catch { /* findes ikke endnu */ }
      if (dirname(mappe) === mappe) return null;
      mappe = dirname(mappe);
    }
  }
  const gb = (b) => (b / 1024 ** 3).toFixed(1);

  // En fil fjernes kun, hvis stien stadig er den fil, optagelsen aabnede (samme enhed og inode).
  function fjernHvisSamme(sti, dev, ino) {
    try {
      const st = fs.lstatSync(sti);
      if (st.isFile() && st.dev === dev && st.ino === ino) { fs.unlinkSync(sti); return true; }
    } catch { /* findes ikke */ }
    return false;
  }

  // Review F14: de manglende mapper oprettes ét niveau ad gangen, og kun under en foraelder, hvis aegte sti lige er tjekket inde i
  // arbejdsmappen. Et rekursivt mkdir fulgte et link, der var byttet ind efter tjekket, og lavede tomme mapper udenfor.
  function lavMapper(mappe, rod) {
    const mangler = [];
    for (let m = mappe; ; m = dirname(m)) {
      let findes = false;
      try { fs.lstatSync(m); findes = true; } catch { /* mangler */ }
      if (findes) break;
      mangler.unshift(m);
      if (dirname(m) === m) break;
    }
    for (const ny of mangler) {
      let foraelder = null;
      try { foraelder = fs.realpathSync.native(dirname(ny)); } catch { foraelder = null; }
      if (rod && (!foraelder || !inde(foraelder, rod))) {
        throw new OptagelsesFejl('path-changed', `The path changed while its folders were being made (a folder was swapped for a link), so nothing was recorded. Choose a plain folder inside the working directory.`);
      }
      try { fs.mkdirSync(ny); } catch (e) { if (e?.code !== 'EEXIST') throw e; }
    }
  }

  function aktiv() {
    for (const r of alle.values()) if (!r.grund) return r;
    return null;
  }

  /**
   * Opretter filen og registrerer optagelsen. `sti` er den tjekkede, absolutte sti; `rodReel` arbejdsmappens aegte sti.
   * Kaster OptagelsesFejl med en fejlkode; saa er intet oprettet.
   */
  function aabn({ sti, overwrite = false, rodReel, tjekSti = () => {}, bane = null }) {
    const koerer = aktiv();
    if (koerer) {
      throw new OptagelsesFejl('recording-running', `This server is already recording (to ${koerer.sti}). Stop it first: one recording at a time.`);
    }
    const ledig = ledigPlads(sti);
    if (ledig !== null && ledig < diskGulv) {
      throw new OptagelsesFejl('disk-full', `Only ${gb(ledig)} GB is free where the file would go, and a recording needs at least ${gb(diskGulv)} GB. Nothing was recorded.`);
    }
    tjekSti(sti);   // before any folder is made: a refused path leaves nothing behind
    lavMapper(dirname(sti), rodReel);
    tjekSti(sti);   // igen efter mapperne: en mappe kan vaere byttet ud med et link imens
    const skrivSti = overwrite ? join(dirname(sti), `.bmcp-recording-${randomBytes(6).toString('hex')}.part`) : sti;
    let fd;
    try {
      fd = fs.openSync(skrivSti, 'wx', 0o644);
    } catch (e) {
      if (e && e.code === 'EEXIST') throw new OptagelsesFejl('file-exists', `A file already exists at ${sti}, and nothing was recorded. Pass overwrite: true to replace it, or choose another name.`);
      throw new OptagelsesFejl('write-error', `The file could not be created (${e?.code || e?.message || e}). Nothing was recorded.`);
    }
    // S7 c: det aabnede skal vaere det, stien peger paa - en almindelig fil med ét navn, i en mappe inde i arbejdsmappen.
    let st = null;
    try {
      st = fs.fstatSync(fd);
      const l = fs.lstatSync(skrivSti);
      const mappeReel = fs.realpathSync.native(dirname(skrivSti));
      if (l.dev !== st.dev || l.ino !== st.ino || !l.isFile() || l.nlink !== 1 || (rodReel && !inde(mappeReel, rodReel))) throw new Error('changed');
    } catch {
      try { fs.closeSync(fd); } catch { /* lukket */ }
      if (st) fjernHvisSamme(skrivSti, st.dev, st.ino);
      throw new OptagelsesFejl('path-changed', `The path changed while the file was being created (a folder or the file was swapped for a link), so nothing was recorded. Choose a plain folder inside the working directory.`);
    }
    const id = 'rec-' + randomBytes(6).toString('hex');
    const reg = { id, sti, skrivSti, fd, dev: st.dev, ino: st.ino, overwrite, flyttet: !overwrite, bane, conn: null, seq: 0,
      planlagt: 0, fragPlanlagt: 0, skrevet: 0, koe: 0, kaede: Promise.resolve(), skrivefejl: null, fragmenter: 0, varighedMs: 0, hoved: null,
      stats: {}, grund: null, slutFra: null, startTid: nu(), slutTid: null, lukket: false, gemt: null, tjekSti };
    // Loeftet om, at filen er lukket (skrevet faerdig, laengden sat, eller fjernet, hvis den er tom). Det samme for hver slutvej.
    reg.afsluttet = new Promise((ok) => { reg.naarLukket = ok; });
    // Review F6: kun den seneste afsluttede optagelse gemmes (status og stop laeser den); de lukkede, aeldre slippes her.
    for (const [gammelId, gammel] of alle) if (gammel.lukket) alle.delete(gammelId);
    alle.set(id, reg);
    senest = reg;
    reg.timer = setInterval(() => tjekDisk(reg), diskTjekMs);
    reg.timer.unref?.();
    return reg;
  }

  function tjekDisk(reg) {
    if (reg.grund) return;
    let ledig = null;
    try { ledig = ledigPlads(reg.sti); } catch { ledig = null; }
    if (ledig !== null && ledig < diskGulv) {
      log(`recording ${reg.id}: only ${gb(ledig)} GB free, ending it`);
      slut(reg, 'disk-full');
    }
  }

  /** Udvidelsen tog imod start paa denne forbindelse: kun den maa skubbe data til optagelsen. */
  function bind(id, conn) {
    const reg = alle.get(id);
    if (reg && !reg.conn) reg.conn = conn;
  }

  function skrivVed(fd, buf, pos) {
    return new Promise((ok, fejl) => {
      const en = (fra) => fs.write(fd, buf, fra, buf.length - fra, pos + fra, (e, n) => {
        if (e) return fejl(e);
        if (n <= 0) return fejl(Object.assign(new Error('nothing was written'), { code: 'EIO' }));
        if (fra + n < buf.length) return en(fra + n);
        ok();
      });
      en(0);
    });
  }

  function flyt(reg) {
    // overwrite: foerste fragment er skrevet, saa den skjulte fil flyttes over maalet. Stien tjekkes igen lige foer.
    reg.tjekSti(reg.sti);
    let st = null;
    try { st = fs.lstatSync(reg.sti); } catch { /* findes ikke */ }
    if (st && (!st.isFile() || st.nlink !== 1)) throw new Error('the target is not a plain file any more');
    fs.renameSync(reg.skrivSti, reg.sti);
    reg.skrivSti = reg.sti;
    reg.flyttet = true;
  }

  function skriv(reg, data, del) {
    const pos = reg.planlagt;
    reg.planlagt += data.length;
    reg.fragPlanlagt += del.fragmenter;
    reg.koe += data.length;
    if (del.hoved) reg.hoved = { mvhdVarighed: pos + del.hoved.mvhdVarighed, free: pos + del.hoved.free };
    reg.kaede = reg.kaede.then(async () => {
      if (reg.skrivefejl || reg.lukket || reg.stopSkriv) return;
      reg.iFlugt = true;   // review F7: lukAlleNu skaerer og lukker ikke, mens en skrivning er i gang
      try {
        await skrivVed(reg.fd, data, pos);
        reg.skrevet = pos + data.length;
        reg.fragmenter += del.fragmenter;
        reg.varighedMs += del.varighed;
        if (!reg.flyttet) {
          try { flyt(reg); } catch (e) {
            reg.skrivefejl = e;
            log(`recording ${reg.id}: the file could not be moved to ${reg.sti}: ${e?.message || e}`);
            slut(reg, 'write-error');
          }
        }
      } catch (e) {
        reg.skrivefejl = e;
        // Tilbage til slutningen af sidste hele fragment: en fil, der slutter midt i et fragment, kan QuickTime ikke afspille (M2).
        try { fs.ftruncateSync(reg.fd, reg.skrevet); } catch (t) { log(`recording ${reg.id}: could not cut the file back: ${t?.message || t}`); }
        const fuld = e && (e.code === 'ENOSPC' || e.code === 'EDQUOT');
        log(`recording ${reg.id}: write failed (${e?.code || e?.message || e})`);
        slut(reg, fuld ? 'disk-full' : 'write-error');
      } finally {
        reg.iFlugt = false;
        reg.koe -= data.length;
      }
    });
  }

  /** En `recording_data`-besked fra en forbindelse. Alt, der ikke holder, smides vaek og logges. */
  function modtag(conn, msg) {
    const reg = typeof msg?.id === 'string' ? alle.get(msg.id) : undefined;
    if (!reg) { log('recording_data for a recording this server does not know was dropped'); return false; }
    if (!reg.conn || reg.conn !== conn) { log(`recording_data for ${reg.id} from a connection its start was not sent to was dropped`); return false; }
    if (reg.grund) { log(`recording_data for ${reg.id} after it ended (${reg.grund}) was dropped`); return false; }
    if (!Number.isInteger(msg.seq) || msg.seq !== reg.seq + 1) { log(`recording_data for ${reg.id} with seq ${msg.seq} (expected ${reg.seq + 1}) was dropped`); return false; }
    let data = null;
    let del = null;
    if (msg.data !== undefined && msg.data !== null) {
      if (typeof msg.data !== 'string' || !msg.data || msg.data.length > Math.ceil((maksBytes + 4) / 3) * 4 + 4) {
        log(`recording_data for ${reg.id} without usable data was dropped`);
        return false;
      }
      data = Buffer.from(msg.data, 'base64');
      if (reg.planlagt + data.length > maksBytes) {
        reg.seq = msg.seq;
        log(`recording ${reg.id}: the next piece would pass the size cap, ending it`);
        slut(reg, 'size-cap');
        return false;
      }
      try { del = tjekStykke(data, reg.planlagt === 0, reg.fragPlanlagt + 1); } catch (e) {
        reg.seq = msg.seq;
        log(`recording ${reg.id}: a piece was not whole MP4 fragments (${e.message}), ending it`);
        slut(reg, 'invalid-data');
        return false;
      }
      if (reg.koe + data.length > koeMaks) {
        reg.seq = msg.seq;
        log(`recording ${reg.id}: more than ${Math.round(koeMaks / 1048576)} MB waits to be written, ending it`);
        slut(reg, 'disk-too-slow');
        return false;
      }
    }
    reg.seq = msg.seq;
    if (msg.stats) reg.stats = rensStats(msg.stats, reg.stats);
    if (data) skriv(reg, data, del);
    if (typeof msg.end === 'string') slut(reg, UDVIDELSENS_GRUNDE.has(msg.end) ? msg.end : 'ended', 'udvidelsen');
    return true;
  }

  function luk(reg) {
    if (reg.lukket) return;
    reg.lukket = true;
    try { lukFil(reg); } finally {
      if (senest !== reg) alle.delete(reg.id);   // review F6: en aeldre optagelse, der lukker efter en ny er startet
      reg.naarLukket();
    }
  }

  function lukFil(reg) {
    if (reg.skrevet === 0 || !reg.flyttet) {
      // Intet billede naaede filen (eller den skjulte fil kunne ikke flyttes): ingen fil efterlades - kun den, vi selv oprettede.
      try { fs.closeSync(reg.fd); } catch { /* lukket */ }
      fjernHvisSamme(reg.skrivSti, reg.dev, reg.ino);
      reg.gemt = null;
      return;
    }
    if (reg.hoved) {
      // S11: laengden skrives ind paa stedet. free (16 byte) -> mehd version 0; mvhd's varighed. Fejler det, er filen stadig gyldig.
      try {
        const mehd = Buffer.alloc(16);
        mehd.writeUInt32BE(16, 0); mehd.write('mehd', 4, 'latin1'); mehd.writeUInt32BE(0, 8); mehd.writeUInt32BE(reg.varighedMs >>> 0, 12);
        fs.writeSync(reg.fd, mehd, 0, 16, reg.hoved.free);
        const v = Buffer.alloc(4); v.writeUInt32BE(reg.varighedMs >>> 0, 0);
        fs.writeSync(reg.fd, v, 0, 4, reg.hoved.mvhdVarighed);
      } catch (e) { log(`recording ${reg.id}: the length could not be written into the header: ${e?.code || e?.message || e}`); }
    }
    try { fs.closeSync(reg.fd); } catch { /* lukket */ }
    reg.gemt = reg.sti;
  }

  /** Afslutter optagelsen (foerste grund vinder) og lukker filen, naar alt i koeen er skrevet. */
  function slut(reg, grund, fra = 'server') {
    if (reg.grund) return reg.afsluttet;
    reg.grund = grund;
    reg.slutFra = fra;
    reg.slutTid = nu();
    clearInterval(reg.timer);
    if (fra === 'server' && naarSlut) { try { naarSlut(reg, grund); } catch (e) { log(`recording ${reg.id}: ${e?.message || e}`); } }
    reg.kaede.then(() => luk(reg));
    return reg.afsluttet;
  }

  /** Tal, udvidelsen gav ved start (fanen, billedets stoerrelse), med samme regler som skubbets stats. */
  function noter(id, stats) {
    const reg = alle.get(id);
    if (reg) reg.stats = rensStats(stats, reg.stats);
  }

  function forbindelseLukket(conn) {
    for (const reg of alle.values()) if (reg.conn === conn && !reg.grund) slut(reg, 'connection-closed', 'forbindelsen');
  }

  /**
   * Serveren lukker: hver optagelse skaeres tilbage til sidste hele fragment og lukkes. Der tages ikke flere stykker. Er en skrivning
   * i gang, skaeres og lukkes der foerst, naar den er faerdig (review F7: en skrivning efter lukningen fejlede med EBADF eller kunne
   * ramme en anden fil, der havde faaet samme nummer). Naar processen gaar foerst, lukker styresystemet filen.
   */
  function lukAlleNu() {
    for (const reg of [...alle.values()]) {
      if (reg.lukket) continue;
      reg.grund = reg.grund || 'server-shutdown';
      reg.stopSkriv = true;
      clearInterval(reg.timer);
      const skaerOgLuk = () => {
        if (reg.lukket) return;
        try { fs.ftruncateSync(reg.fd, reg.skrevet); } catch { /* lukket */ }
        luk(reg);
      };
      if (reg.iFlugt) reg.kaede.then(skaerOgLuk); else skaerOgLuk();
    }
  }

  /** Svaret til modellen: kun tal og stien. */
  function svar(reg) {
    if (!reg) return { ok: true, recording: false, note: 'No recording has been started by this server.' };
    const s = reg.stats;
    const erSlut = Boolean(reg.grund);
    const ud = {
      ok: true,
      recording: !erSlut,
      id: reg.id,
      path: reg.sti,
      ...(erSlut ? { reason: reg.grund, saved: reg.lukket ? reg.gemt : null } : {}),
      duration_s: Math.round(reg.varighedMs / 100) / 10,
      elapsed_s: Math.round(((reg.slutTid || nu()) - reg.startTid) / 100) / 10,
      bytes: reg.skrevet,
      fragments: reg.fragmenter,
    };
    for (const k of STATS_TAL) if (s[k] !== undefined) ud[k] = s[k];
    if (!erSlut && s.waiting) ud.waiting = s.waiting;
    return ud;
  }

  return {
    aabn, bind, modtag, slut, noter, forbindelseLukket, lukAlleNu, svar, aktiv,
    hent: (id) => alle.get(id) || null,
    senest: () => senest,
    _tjekDisk: tjekDisk,
  };
}
