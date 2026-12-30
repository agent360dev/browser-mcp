/**
 * 1.37 (row 2.5c) browser_download: the server's half of a download - the file, and what the extension pushes into it.
 *
 * The extension reads the file out of Chrome in pieces (1 MB each) and pushes every piece to this server as `download_data {id, seq, data}`;
 * it never keeps the whole file. This module writes the pieces, counts them and hashes them in the order they arrive:
 *  - the file is opened ONCE, with 'wx', under a hidden name in the target's own folder (`.bmcp-download-<random>.part`), and everything is
 *    written through that open file. The target is only made when the whole file is there and its length is the one the extension says:
 *    a download that stops half way leaves no file at the target, and a file that was there before is never touched (overwrite: true
 *    replaces it at the very end, by a rename; without it a link is made (a copy into a new file where the disk has no links), so a file that appeared meanwhile is not replaced either);
 *  - data is only taken from the connection the command was sent to, for a download registered here, with seq exactly one higher, as
 *    valid base64, under the size cap and with at most 16 MB waiting to be written; anything else ends the download (`invalid-data`,
 *    `download-too-large`, `disk-too-slow`) and the piece is dropped;
 *  - the free space is measured when the file is opened and again every 30 seconds (`disk-full`; the floor is 512 MB);
 *  - the file name the page suggests is a suggestion: it is cleaned here (renseFilnavn) and only reported, never used to build a path;
 *  - the answer carries the path, the cleaned name, the size and the SHA-256, never any of the file.
 */
import * as nodeFs from 'node:fs';
import { basename, dirname, join, sep } from 'node:path';
import { randomBytes, createHash } from 'node:crypto';

export const MAKS_BYTES = 100 * 1024 * 1024;
export const DISK_GULV = 512 * 1024 * 1024;
export const DISK_TJEK_MS = 30000;
export const KOE_MAKS = 16 * 1024 * 1024;
export const NAVN_MAKS = 200;
export const KILDER = new Set(['response', 'data', 'blob']);

export class DownloadFejl extends Error {
  constructor(error, note, ekstra = {}) { super(note); this.svar = { ok: false, error, note, ...ekstra }; }
}

const WINDOWS_ENHEDER = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])$/i;

/**
 * The file name the answer reports. The page (or the server of the file) suggests a name, so it is a text from outside: control characters
 * and direction marks go, everything up to the last / or \ goes ("../../evil.bin" is "evil.bin"), characters Windows does not take in a name
 * become _, leading and trailing dots and spaces go, a device name (CON, NUL ...) gets a _ in front, and the length is cut to 200 with the
 * extension kept. A name with nothing left is "download".
 */
export function renseFilnavn(raa, standard = 'download') {
  let t = typeof raa === 'string' ? raa : '';
  try { t = t.normalize('NFC'); } catch { /* a lone surrogate: keep the text as it is */ }
  t = t.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '');
  const dele = t.split(/[\\/]/).filter((d) => d.length > 0);
  t = dele.length ? dele[dele.length - 1] : '';
  t = t.replace(/[<>:"|?*]/g, '_').replace(/^[\s.]+|[\s.]+$/g, '');
  if (!t) return standard;
  if (WINDOWS_ENHEDER.test(t.split('.')[0].replace(/[ .]+$/, ''))) t = '_' + t;
  if (t.length > NAVN_MAKS) {
    const m = /(\.[A-Za-z0-9]{1,16})$/.exec(t);
    const ende = m ? m[1] : '';
    t = t.slice(0, NAVN_MAKS - ende.length) + ende;
  }
  return t;
}

/** The media type of the answer: type/subtype in small letters, no parameters; null when the extension's text is not one. */
export function rensType(raa) {
  if (typeof raa !== 'string') return null;
  const t = raa.split(';')[0].trim().toLowerCase();
  return /^[a-z0-9][a-z0-9!#$&^_.+-]{0,60}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,100}$/.test(t) ? t : null;
}

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

export function lavDownloads({ fs = nodeFs, log = () => {}, maksBytes = MAKS_BYTES, diskGulv = DISK_GULV, diskTjekMs = DISK_TJEK_MS,
  koeMaks = KOE_MAKS, naarAfbrudt = null, nu = Date.now } = {}) {
  const alle = new Map();   // id -> download

  const medSkille = (r) => (r.endsWith(sep) ? r : r + sep);
  const inde = (p, r) => p === r || p.startsWith(medSkille(r));
  const gb = (b) => (b / 1024 ** 3).toFixed(1);

  function ledigPlads(sti) {
    let mappe = dirname(sti);
    for (;;) {
      try { const s = fs.statfsSync(mappe); return Number(s.bavail) * Number(s.bsize); } catch { /* the folder does not exist yet */ }
      if (dirname(mappe) === mappe) return null;
      mappe = dirname(mappe);
    }
  }

  // Removed only when the path is still the file this download opened (same device and inode).
  function fjernHvisSamme(sti, dev, ino) {
    try {
      const st = fs.lstatSync(sti);
      if (st.isFile() && st.dev === dev && st.ino === ino) { fs.unlinkSync(sti); return true; }
    } catch { /* gone */ }
    return false;
  }

  // The missing folders are made one level at a time, and only under a parent whose real path has just been checked inside the working
  // directory: a recursive mkdir follows a link swapped in after the check and makes folders outside.
  function lavMapper(mappe, rod, oprettede) {
    const mangler = [];
    for (let m = mappe; ; m = dirname(m)) {
      let findes = false;
      try { fs.lstatSync(m); findes = true; } catch { /* missing */ }
      if (findes) break;
      mangler.unshift(m);
      if (dirname(m) === m) break;
    }
    for (const ny of mangler) {
      let foraelder = null;
      try { foraelder = fs.realpathSync.native(dirname(ny)); } catch { foraelder = null; }
      if (rod && (!foraelder || !inde(foraelder, rod))) {
        throw new DownloadFejl('path-changed', 'The path changed while its folders were being made (a folder was swapped for a link), so nothing was downloaded. Choose a plain folder inside the working directory.');
      }
      try { fs.mkdirSync(ny); } catch (e) { if (e?.code === 'EEXIST') continue; throw e; }
      const reel = join(foraelder || dirname(ny), basename(ny));
      const st = fs.lstatSync(reel);
      if (st.isDirectory()) oprettede.push({ sti: reel, dev: st.dev, ino: st.ino });
    }
  }

  function rydMapper(oprettede, rod) {
    for (const { sti, dev, ino } of [...oprettede].reverse()) {
      try {
        const st = fs.lstatSync(sti);
        if (st.isDirectory() && st.dev === dev && st.ino === ino && fs.realpathSync.native(sti) === sti && (!rod || inde(sti, rod))) {
          fs.rmdirSync(sti);  // only this download's directories, and only while empty
        }
      } catch { /* gone, moved or in use */ }
    }
  }

  // fsync and close: only «this disk cannot do that» is let through. Any other error means the bytes may not be on the disk.
  function maaUndlades(kald) {
    try { kald(); } catch (e) { if (e?.code !== 'EINVAL' && e?.code !== 'ENOTSUP') throw e; }
  }

  // For a disk without hard links (exFAT, some network shares): the whole file is copied into a new one at the path. 'wx' never opens a
  // file that is there (the EEXIST goes to the caller), and a copy that fails is removed again. The identities are read from the open
  // files, now: such a disk may give a file another number once it has content.
  function kopierTilNy(d, min) {
    const ud = fs.openSync(d.sti, 'wx', 0o644);
    let ind, lukket = false;
    try {
      ind = fs.openSync(d.skrivSti, 'r');
      const her = fs.fstatSync(ind);
      if (her.dev !== min.dev || her.ino !== min.ino) throw new Error('the temporary file was swapped');
      const buf = Buffer.alloc(1024 * 1024);
      let ialt = 0;
      for (let n; (n = fs.readSync(ind, buf, 0, buf.length, null)) > 0; ialt += n) {
        for (let fra = 0, w; fra < n; fra += w) {
          w = fs.writeSync(ud, buf, fra, n - fra);
          if (w <= 0) throw Object.assign(new Error('nothing was written'), { code: 'EIO' });
        }
      }
      if (ialt !== d.skrevet) throw new Error('the copy is shorter than the file');
      maaUndlades(() => fs.fsyncSync(ud));
      lukket = true;
      maaUndlades(() => fs.closeSync(ud));
    } catch (e) {
      let st = null;
      try { st = lukket ? fs.lstatSync(d.sti) : fs.fstatSync(ud); } catch { /* gone */ }
      if (!lukket) { try { fs.closeSync(ud); } catch { /* closed */ } }
      if (st) fjernHvisSamme(d.sti, st.dev, st.ino);
      throw e;
    } finally {
      if (ind !== undefined) { try { fs.closeSync(ind); } catch { /* read only */ } }
    }
  }

  function aktiv() {
    for (const d of alle.values()) if (!d.grund && !d.lukket) return d;
    return null;
  }

  /**
   * Opens the file and registers the download. `sti` is the checked, absolute path; `rodReel` the real path of the working directory.
   * Throws a DownloadFejl with a code; then nothing was created.
   */
  function aabn({ sti, overwrite = false, rodReel, tjekSti = () => {}, bane = null, max = maksBytes }) {
    if (aktiv()) throw new DownloadFejl('download-running', 'This server is already downloading a file. One download at a time: wait for it to answer.');
    const ledig = ledigPlads(sti);
    if (ledig !== null && ledig < diskGulv) {
      throw new DownloadFejl('disk-full', `Only ${gb(ledig)} GB is free where the file would go, and a download needs at least ${gb(diskGulv)} GB. Nothing was downloaded.`);
    }
    const mapper = [];
    const skrivSti = join(dirname(sti), `.bmcp-download-${randomBytes(6).toString('hex')}.part`);
    let fd, st = null;
    try {
      lavMapper(dirname(sti), rodReel, mapper);
      tjekSti(sti);   // again after the folders: one may have been swapped for a link meanwhile
      try {
        fd = fs.openSync(skrivSti, 'wx', 0o644);
      } catch (e) {
        throw new DownloadFejl('write-error', `The file could not be created (${e?.code || e?.message || e}). This tool saved nothing.`);
      }
      // The opened file must be the one this path points to: a plain file with one name, inside the working directory.
      try {
        st = fs.fstatSync(fd);
        const l = fs.lstatSync(skrivSti);
        const mappeReel = fs.realpathSync.native(dirname(skrivSti));
        if (l.dev !== st.dev || l.ino !== st.ino || !l.isFile() || l.nlink !== 1 || (rodReel && !inde(mappeReel, rodReel))) throw new Error('changed');
      } catch {
        throw new DownloadFejl('path-changed', 'The path changed while the file was being created (a folder or the file was swapped for a link). Choose a plain folder inside the working directory.');
      }
    } catch (e) {
      if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* closed */ } }
      if (st) fjernHvisSamme(skrivSti, st.dev, st.ino);
      rydMapper(mapper, rodReel);
      throw e;
    }
    const id = 'dl-' + randomBytes(6).toString('hex');
    const d = { id, sti, skrivSti, fd, dev: st.dev, ino: st.ino, overwrite, bane, conn: null, seq: 0, planlagt: 0, skrevet: 0, koe: 0, kaede: Promise.resolve(),
      hash: createHash('sha256'), mapper, rodReel, skrivefejl: null, eof: false, grund: null, grundNote: null, lukket: false, max, tjekSti, startTid: nu() };
    alle.set(id, d);
    d.timer = setInterval(() => tjekDisk(d), diskTjekMs);
    d.timer.unref?.();
    return d;
  }

  function tjekDisk(d) {
    if (d.grund || d.lukket) return;
    let ledig = null;
    try { ledig = ledigPlads(d.sti); } catch { ledig = null; }
    if (ledig !== null && ledig < diskGulv) {
      log(`download ${d.id}: only ${gb(ledig)} GB free, ending it`);
      afbryd(d, 'disk-full', `Only ${gb(ledig)} GB is free where the file goes, so the download was stopped and this tool saved nothing.`);
    }
  }

  /** The extension took the command on this connection: only it may push data for the download. */
  function bind(id, conn) {
    const d = alle.get(id);
    if (d && !d.conn) d.conn = conn;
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

  /** Ends the download for a reason (first reason wins), tells the extension to stop, and throws the half file away. */
  function afbryd(d, grund, note, ekstra = {}, meld = true) {
    if (d.grund) return d.kaede.then(() => ryd(d));
    d.grund = grund;
    d.grundNote = note;
    d.grundEkstra = ekstra;
    clearInterval(d.timer);
    if (meld && naarAfbrudt) { try { naarAfbrudt(d, grund); } catch (e) { log(`download ${d.id}: ${e?.message || e}`); } }
    return d.kaede.then(() => ryd(d));
  }

  /** exFAT numbers a file by where its content lies, so the half file has another number once it holds something. The open file says which it is now. */
  function sammeFil(d, laes) {
    try { const st = laes(); d.dev = st.dev; d.ino = st.ino; } catch { /* closed: the number from when it was made stands */ }
  }

  function ryd(d) {
    if (d.lukket) return;
    d.lukket = true;
    clearInterval(d.timer);
    if (d.fd !== null) {
      sammeFil(d, () => fs.fstatSync(d.fd));
      try { fs.closeSync(d.fd); } catch { /* closed */ }
    }
    fjernHvisSamme(d.skrivSti, d.dev, d.ino);
    rydMapper(d.mapper, d.rodReel);
    alle.delete(d.id);
  }

  /** A `download_data` message from a connection. Everything that does not hold is dropped and logged; what ends the download says why. */
  function modtag(conn, msg) {
    const d = typeof msg?.id === 'string' ? alle.get(msg.id) : undefined;
    if (!d) { log('download_data for a download this server does not know was dropped'); return false; }
    if (!d.conn || d.conn !== conn) { log(`download_data for ${d.id} from a connection its command was not sent to was dropped`); return false; }
    if (d.grund || d.lukket) { log(`download_data for ${d.id} after it ended (${d.grund}) was dropped`); return false; }
    if (d.eof) { log(`download_data for ${d.id} after its end was dropped`); return false; }
    if (!Number.isInteger(msg.seq) || msg.seq !== d.seq + 1) { log(`download_data for ${d.id} with seq ${msg.seq} (expected ${d.seq + 1}) was dropped`); return false; }
    let data = null;
    if (msg.data !== undefined && msg.data !== null) {
      if (typeof msg.data !== 'string' || !msg.data || msg.data.length > Math.ceil((d.max + 4) / 3) * 4 + 4 || msg.data.length % 4 !== 0 || !BASE64.test(msg.data)) {
        d.seq = msg.seq;
        afbryd(d, 'invalid-data', 'The extension pushed a piece that is not valid base64 (or is far over the size cap), so the download was stopped and this tool saved nothing.');
        return false;
      }
      data = Buffer.from(msg.data, 'base64');
      if (d.planlagt + data.length > d.max) {
        d.seq = msg.seq;
        afbryd(d, 'download-too-large', `The file is over the ${Math.round(d.max / 1048576)} MB this tool carries, so the download was stopped and this tool saved nothing.`);
        return false;
      }
      if (d.koe + data.length > koeMaks) {
        d.seq = msg.seq;
        afbryd(d, 'disk-too-slow', `More than ${Math.round(koeMaks / 1048576)} MB waits to be written, so the download was stopped and this tool saved nothing.`);
        return false;
      }
    }
    d.seq = msg.seq;
    if (data) {
      d.hash.update(data);
      const pos = d.planlagt;
      d.planlagt += data.length;
      d.koe += data.length;
      d.kaede = d.kaede.then(async () => {
        if (d.skrivefejl || d.lukket) { d.koe -= data.length; return; }
        try {
          await skrivVed(d.fd, data, pos);
          d.skrevet = pos + data.length;
        } catch (e) {
          d.skrivefejl = e;
          const fuld = e && (e.code === 'ENOSPC' || e.code === 'EDQUOT');
          log(`download ${d.id}: write failed (${e?.code || e?.message || e})`);
          afbryd(d, fuld ? 'disk-full' : 'write-error', fuld ? 'The disk is full, so the download was stopped and this tool saved nothing.'
            : 'The file could not be written, so the download was stopped and this tool saved nothing.');
        } finally { d.koe -= data.length; }
      });
    }
    if (msg.end === 'eof') d.eof = true;
    return true;
  }

  /**
   * The extension has answered ok. Waits for the last write, checks that the whole file is there and as long as the extension says, and puts it
   * at the target. Throws a DownloadFejl when it is not; the half file is gone then.
   */
  async function afslut(d, res) {
    await d.kaede;
    try {
      if (d.grund) throw new DownloadFejl(d.grund, d.grundNote || 'The download was stopped and this tool saved nothing.', d.grundEkstra || {});
      if (!d.eof) throw new DownloadFejl('download-incomplete', 'The extension answered before it had sent the end of the file, so this tool saved nothing.');
      const bytes = Number(res?.bytes);
      if (!Number.isSafeInteger(bytes) || bytes !== d.skrevet || d.planlagt !== d.skrevet) {
        throw new DownloadFejl('download-incomplete', `The extension says the file is ${Number.isSafeInteger(bytes) ? bytes : 'of an unknown size'} bytes, and ${d.skrevet} reached the disk, so this tool saved nothing.`);
      }
      clearInterval(d.timer);
      d.tjekSti(d.sti);   // the last look at the path, right before the file is put there
      let st = null;
      try { st = fs.lstatSync(d.sti); } catch { /* does not exist */ }
      if (st && !st.isFile()) throw new DownloadFejl('path-changed', `${d.sti} is not a regular file any more, so this tool saved nothing. Choose another name.`);
      // The file is on the disk and closed before it is put at its path: a late write error (a full or lost disk) shows here.
      let min;
      try {
        min = fs.fstatSync(d.fd);
        sammeFil(d, () => min);
        maaUndlades(() => fs.fsyncSync(d.fd));
        const fd = d.fd;
        d.fd = null;
        maaUndlades(() => fs.closeSync(fd));
      } catch (e) {
        throw new DownloadFejl('write-error', `The file could not be written to the disk (${e?.code || e?.message || e}), so this tool saved nothing.`);
      }
      // A length nobody could check (the file may be cut short) never replaces a file: it is only put where nothing is.
      const uvist = res?.length_checked === false;
      if (d.overwrite && !uvist) {
        fs.renameSync(d.skrivSti, d.sti);
      } else {
        // A link fails when a file is there (also one that appeared after the call began); the half name is removed after it.
        // A disk that cannot link gets a copy, which fails the same way when a file is there.
        try {
          try { fs.linkSync(d.skrivSti, d.sti); } catch (e) {
            if (e?.code === 'EEXIST') throw e;
            kopierTilNy(d, min);
          }
        } catch (e) {
          if (e && e.code === 'EEXIST' && d.overwrite) throw new DownloadFejl('length-unknown', `The website gave no length that could be checked, so the file may be cut short, and it does not replace the file at ${d.sti}. This tool saved nothing. Save it under a new path and check it.`);
          if (e && e.code === 'EEXIST') throw new DownloadFejl('file-exists', `A file already exists at ${d.sti}, and this tool saved nothing. Pass overwrite: true to replace it, or choose another name.`);
          throw new DownloadFejl('write-error', `The file could not be put at its path (${e?.code || e?.message || e}), so this tool saved nothing.`);
        }
        try { fs.unlinkSync(d.skrivSti); } catch { /* the hidden name stays only if it cannot be removed */ }
      }
      d.skrivSti = d.sti;
      d.lukket = true;
      alle.delete(d.id);
      return {
        ok: true,
        path: d.sti,
        bytes: d.skrevet,
        sha256: d.hash.digest('hex'),
      };
    } catch (e) {
      await afbryd(d, e?.svar?.error || 'write-error', e?.message || 'The download was stopped and this tool saved nothing.', {}, false);
      throw e instanceof DownloadFejl ? e : new DownloadFejl('write-error', String(e?.message || e).slice(0, 300));
    }
  }

  /** Throws the half file away without an answer from the extension (it never answered, or refused). */
  function kast(d, grund = 'discarded') {
    if (d.lukket) return Promise.resolve();
    if (!d.grund) { d.grund = grund; clearInterval(d.timer); }
    return d.kaede.then(() => ryd(d));
  }

  function forbindelseLukket(conn) {
    for (const d of [...alle.values()]) {
      if (d.conn === conn && !d.grund && !d.lukket) {
        afbryd(d, 'connection-closed', 'The connection to the extension closed while the file came in, so this tool saved nothing.');
      }
    }
  }

  /** The server shuts down: every half file is closed and removed. */
  function lukAlleNu() {
    for (const d of [...alle.values()]) {
      d.grund = d.grund || 'server-shutdown';
      ryd(d);
    }
  }

  return { aabn, bind, modtag, afslut, kast, afbryd, forbindelseLukket, lukAlleNu, aktiv, hent: (id) => alle.get(id) || null, _tjekDisk: tjekDisk };
}
