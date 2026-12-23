/**
 * The local pairing secret, read side (1.35.1).
 *
 * The extension writes a one-time secret to its own chrome.storage.local. Only a program running as the same user can read that
 * file, so a server that can name the secret has proved it runs as the person who owns the browser. No code, no click.
 * This module finds that record. It never writes, never takes LevelDB's LOCK, never logs, and never puts anything from a file in
 * a reason or an error.
 *
 * THE RECORD (binding for the extension, the server and this reader):
 *   key    bmcpLokal
 *   value  { instans, port, nonce, hemmelighed, tid }
 *     instans      the extension's instance id, 16 lower-case hex characters
 *     port         the server's port, a number
 *     nonce        "<nonce_e>.<nonce_s>": both nonces of this very connection, base64url with one full stop between them
 *     hemmelighed  32 random bytes as base64url, exactly 43 characters
 *     tid          Date.now() in the extension (Chrome may store it as 1.79798440464e+12)
 *
 * WHERE: <user data dir>/<profile>/Local Extension Settings/<extension id>/<number>.log, LevelDB's write-ahead log. Measured on
 * Chrome 23 Dec 2026: the record is in the log when set() has answered. A record can be split across a 32 KB block boundary, a
 * replaced or deleted value stays in the file as old bytes, and the log is swapped for a new one after about 4 MB. Searching the
 * raw bytes is therefore wrong in all three ways, so the log is parsed.
 *
 * WHAT IS TRUSTED (security rules S1 and S2):
 *  - Only our own extension ids. The Origin header is not proof: any local program can write one, and any extension could write a
 *    record in its own storage. An unknown id is refused before anything on disk is touched.
 *  - Only folders and files owned by the server's own user, with no write access for the group or others, and no links, from the
 *    user data dir down to the open file. Otherwise another user on the machine could start a browser with --user-data-dir=/tmp/x,
 *    plant a secret there and be paired. Links ABOVE the user data dir are followed (/tmp on macOS, /home on some Linux systems).
 *  - --user-data-dir from the process list only for processes of the server's own user, and never where the user id cannot be
 *    measured (Windows). There the known folders under the user's own profile are the only ones read, and ownership is not checked:
 *    the same known limit as for the key files, see lavLager in parring.js.
 */

import fsp from 'node:fs/promises';
import { constants as FS } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import path from 'node:path';
import * as P from './extension/parring-protokol.js';
import { lavLager } from './parring.js';

export const LOKAL_LAGERNOEGLE = 'bmcpLokal';
/** A record older than this is refused. */
export const LOKAL_FRISK_MS = 60_000;
/** One lookup never takes longer than this. The extension's three attempts share five seconds, so three lookups must fit in them. */
export const LOKAL_FRIST_MS = 1_500;

const STORE_ID = 'jdehgalffmffhfhmmhaokfbfnafnmgcl';
const EXTENSION_ID = /^[a-p]{32}$/;
const NONCE_PAIR = /^[A-Za-z0-9_-]{22,86}\.[A-Za-z0-9_-]{22,86}$/;
// 32 bytes are 43 characters, and the last one carries only four bits: anything else is not what the extension wrote.
const SECRET = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
const LOG_FILE = /^\d{1,15}\.log$/;
const SETTINGS_DIR = 'Local Extension Settings';

const BLOCK = 32_768;
const HEADER = 7;
const TAIL_BYTES = 4 * 1024 * 1024;
const MAX_VALUE = 4_096;
const MAX_LOGS = 3;
const MAX_ENTRIES = 1_000;
const MAX_PROCESS_DIRS = 64;
const PROCESS_LIST_LIVES_MS = 5_000;
const PROCESS_LIST_LIMIT_MS = 20_000;

const no = (grund) => ({ ok: false, grund });

// ── The extension ids (S1) ──────────────────────────────────────────────────────────────────────────────────────────────────

/** The id Chrome gives an unpacked extension: the first 16 bytes of SHA-256 over its absolute path, written with a-p for 0-f. */
export function idForMappe(folder, platform = process.platform) {
  const bytes = platform === 'win32' ? Buffer.from(folder.replace(/^[a-z]:/, (d) => d.toUpperCase()), 'utf16le') : Buffer.from(folder, 'utf8');
  return createHash('sha256').update(bytes).digest('hex').slice(0, 32).replace(/[0-9a-f]/g, (c) => String.fromCharCode(97 + parseInt(c, 16)));
}

/**
 * May this extension use the local way? Only the store's id, the id of the folder our own CLI unpacks (~/.browser-mcp/extension) and
 * the one id the user has pinned with BROWSER_MCP_EXTENSION_ID. Opens no file.
 */
export async function erTilladtUdvidelse(extensionId, { hjem = homedir(), platform = process.platform } = {}) {
  if (typeof extensionId !== 'string' || !EXTENSION_ID.test(extensionId)) return false;
  if (extensionId === STORE_ID) return true;
  if (extensionId === (process.env.BROWSER_MCP_EXTENSION_ID || '').trim()) return true;
  const own = path.join(hjem, '.browser-mcp', 'extension');
  if (extensionId === idForMappe(own, platform)) return true;
  try { return extensionId === idForMappe(await fsp.realpath(own), platform); } catch { return false; }
}

// ── LevelDB's log ───────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The whole records in a piece of a log that starts at a block boundary. Each block is 32768 bytes of fragments: checksum (4),
 * length (2), type (1: full, 2: first, 3: middle, 4: last), data. With fewer than 7 bytes left the block is filled with zeros.
 * The checksum is not verified: a torn record fails the JSON or the handshake, and a file we can read is not made safer by it.
 *
 * @returns {{ records: Buffer[], half: boolean }} half: the piece ends in the middle of a record (Chrome is still writing)
 */
export function laesLogposter(buf) {
  const records = [];
  let parts = null;
  let half = false;
  for (let block = 0; block < buf.length; block += BLOCK) {
    const end = Math.min(block + BLOCK, buf.length);
    const lastBlock = end === buf.length;
    let at = block;
    while (end - at >= HEADER) {
      const length = buf.readUInt16LE(at + 4);
      const type = buf[at + 6];
      if (type === 0 && length === 0) { parts = null; break; } // zero filling
      if (type < 1 || type > 4 || at + HEADER + length > end) {
        parts = null;
        half = lastBlock && type >= 1 && type <= 4;
        break;
      }
      const data = buf.subarray(at + HEADER, at + HEADER + length);
      at += HEADER + length;
      if (type === 1) { parts = null; records.push(data); }
      else if (type === 2) parts = [data];
      else if (parts) {
        parts.push(data);
        if (type === 4) { records.push(Buffer.concat(parts)); parts = null; }
      } // a middle or last piece without its first one belongs to a record that began before this window
    }
    if (lastBlock && end - at > 0 && end - at < HEADER && end - block < BLOCK) half = true;
  }
  return { records, half: half || parts !== null };
}

/** Every put and delete in one record (a write batch): sequence (8), count (4), then type (0 delete, 1 put), key and value. */
function* operations(record) {
  let at = 12;
  const size = () => {
    let value = 0;
    for (let shift = 0; shift < 35; shift += 7) {
      if (at >= record.length) return -1;
      const byte = record[at++];
      value += (byte & 0x7f) * 2 ** shift;
      if (byte < 0x80) return value;
    }
    return -1;
  };
  const piece = () => {
    const length = size();
    if (length < 0 || at + length > record.length) return null;
    at += length;
    return record.subarray(at - length, at);
  };
  while (at < record.length) {
    const type = record[at++];
    if (type > 1) return;
    const key = piece();
    const value = key && type === 1 ? piece() : null;
    if (!key || (type === 1 && !value)) return;
    yield { key, value };
  }
}

/** The last thing the log says about our key: { value } with null for a delete, or null when the key is not there. */
function lastWord(records) {
  const wanted = Buffer.from(LOKAL_LAGERNOEGLE);
  let last = null;
  for (const record of records) for (const { key, value } of operations(record)) if (key.equals(wanted)) last = { value };
  return last;
}

// ── Where the browsers keep their profiles ──────────────────────────────────────────────────────────────────────────────────

const CHANNELS = (name, ...more) => ['', ...more].map((m) => name + m);

/** The user data dirs of the Chromium browsers. With `hjem` given, the environment's own overrides are left out. */
function knownRoots({ hjem, platform }) {
  const home = hjem ?? homedir();
  const env = (name, otherwise) => (hjem === undefined && path.isAbsolute(process.env[name] || '') ? process.env[name] : path.join(home, ...otherwise));
  if (platform === 'darwin') {
    const base = path.join(home, 'Library', 'Application Support');
    return [
      ...CHANNELS('Google/Chrome', ' Beta', ' Dev', ' Canary'), 'Chromium', ...CHANNELS('Microsoft Edge', ' Beta', ' Dev', ' Canary'),
      ...CHANNELS('BraveSoftware/Brave-Browser', '-Beta', '-Dev', '-Nightly'), ...CHANNELS('Vivaldi', ' Snapshot'), 'Arc/User Data',
      ...CHANNELS('com.operasoftware.Opera', 'GX', 'Next', 'Developer'), 'Comet',
    ].map((r) => path.join(base, r));
  }
  if (platform === 'win32') {
    const local = env('LOCALAPPDATA', ['AppData', 'Local']);
    const roaming = env('APPDATA', ['AppData', 'Roaming']);
    return [
      ...[...CHANNELS('Google/Chrome', ' Beta', ' Dev', ' SxS'), 'Chromium', ...CHANNELS('Microsoft/Edge', ' Beta', ' Dev', ' SxS'),
        ...CHANNELS('BraveSoftware/Brave-Browser', '-Beta', '-Dev', '-Nightly'), ...CHANNELS('Vivaldi', ' Snapshot'), 'Arc', 'Perplexity/Comet',
      ].map((r) => path.join(local, r, 'User Data')),
      ...['Opera Stable', 'Opera GX Stable', 'Opera Next', 'Opera Developer'].map((r) => path.join(roaming, 'Opera Software', r)),
    ];
  }
  const names = [
    ...CHANNELS('google-chrome', '-beta', '-unstable', '-canary'), 'chromium', ...CHANNELS('microsoft-edge', '-beta', '-dev', '-canary'),
    ...CHANNELS('BraveSoftware/Brave-Browser', '-Beta', '-Dev', '-Nightly'), ...CHANNELS('vivaldi', '-snapshot'),
    ...CHANNELS('opera', '-beta', '-developer'),
  ];
  const flatpak = {
    'com.google.Chrome': 'google-chrome', 'com.google.ChromeDev': 'google-chrome-unstable', 'org.chromium.Chromium': 'chromium',
    'com.microsoft.Edge': 'microsoft-edge', 'com.brave.Browser': 'BraveSoftware/Brave-Browser', 'com.vivaldi.Vivaldi': 'vivaldi',
    'com.opera.Opera': 'opera',
  };
  return [
    ...names.map((r) => path.join(env('XDG_CONFIG_HOME', ['.config']), r)),
    ...Object.entries(flatpak).map(([app, r]) => path.join(home, '.var', 'app', app, 'config', r)),
    path.join(home, 'snap', 'chromium', 'common', 'chromium'),
    path.join(home, 'snap', 'brave', 'current', '.config', 'BraveSoftware', 'Brave-Browser'),
  ];
}

/** The processes of one user: from /proc on Linux (exact arguments), from ps on macOS (one line of text per process). */
async function processesOf(uid, platform) {
  if (platform === 'linux') {
    const list = [];
    for (const pid of await fsp.readdir('/proc')) {
      if (!/^\d+$/.test(pid)) continue;
      try {
        const st = await fsp.stat(`/proc/${pid}`);
        if (st.uid === uid) list.push({ uid: st.uid, args: (await fsp.readFile(`/proc/${pid}/cmdline`, 'utf8')).split('\0') });
      } catch { /* the process has ended */ }
    }
    return list;
  }
  // In the C locale ps writes every letter outside ASCII as M-C..., so a folder name with one would never be found.
  const text = await new Promise((done, fail) => {
    execFile('/bin/ps', ['-U', String(uid), '-ww', '-o', 'uid=', '-o', 'command='],
      { maxBuffer: 32 * 1024 * 1024, timeout: PROCESS_LIST_LIMIT_MS, env: { LC_ALL: 'en_US.UTF-8' } }, (e, out) => (e ? fail(e) : done(out)));
  });
  return text.split('\n').map((line) => /^\s*(\d+)\s(.*)$/.exec(line)).filter(Boolean).map((m) => ({ uid: Number(m[1]), kommando: m[2] }));
}

/** The user data dirs a process may have been started with. In plain text a path with spaces has no clear end: longest first. */
function dirsOf({ args, kommando }) {
  const flag = '--user-data-dir=';
  if (Array.isArray(args)) return args.filter((a) => typeof a === 'string' && a.startsWith(flag)).map((a) => a.slice(flag.length));
  if (typeof kommando !== 'string') return [];
  const from = kommando.lastIndexOf(` ${flag}`);
  if (from < 0) return [];
  let rest = kommando.slice(from + flag.length + 1).split(' --')[0].trimEnd();
  const dirs = [rest];
  while (dirs.length < 8 && rest.includes(' ')) dirs.push(rest = rest.slice(0, rest.lastIndexOf(' ')).trimEnd());
  return dirs;
}

// ── The lookup ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * A reader with its own limits (tests give smaller ones). The server uses findLokalHemmelighed below, so all its connections share
 * one budget: a program that floods the port with forged pairings cannot keep the disk busy.
 */
export function lavLokalLaeser({ frist = LOKAL_FRIST_MS, pauser = [150, 400], runderPrMinut = 60 } = {}) {
  let spent = [];
  let shared = null; // the last process list: { list, started, done }

  function mayRead() {
    const now = performance.now();
    spent = spent.filter((t) => now - t < 60_000);
    if (spent.length >= runderPrMinut) return false;
    spent.push(now);
    return true;
  }

  async function lookup(valg, state) {
    const { extensionId, port, instans, nonce, nu = Date.now, uid: givenUid, hjem, platform = process.platform, procesListe } = valg;
    if (!P.gyldigInstans(instans) || !Number.isInteger(port) || port < 1 || port > 65_535 || typeof nonce !== 'string' || !NONCE_PAIR.test(nonce)) {
      return no('bad-request');
    }
    if (!await erTilladtUdvidelse(extensionId, { hjem, platform })) return no('extension-not-allowed');
    const windows = platform === 'win32';
    const uid = windows ? null : givenUid ?? process.getuid?.() ?? null;
    if (!windows && !Number.isInteger(uid)) return no('owner-unknown');
    const { tjekFil } = lavLager({ uid });
    const began = performance.now();

    /** A plain folder of our own that nobody else can write to? 'missing', 'unsafe' or null. */
    async function wrongFolder(folder) {
      let st;
      try { st = await fsp.lstat(folder); } catch (e) { return e?.code === 'ENOENT' || e?.code === 'ENOTDIR' ? 'missing' : 'unsafe'; }
      if (!st.isDirectory()) return 'unsafe'; // lstat: a link is not a folder
      if (uid !== null && (st.uid !== uid || (st.mode & 0o022) !== 0)) return 'unsafe';
      return null;
    }

    /** The last 4 MB of a log, from a block boundary. The checks are made on the open file, so it cannot be swapped in between. */
    async function readTail(file) {
      if (windows && !(await fsp.lstat(file)).isFile()) return { unsafe: true }; // no O_NOFOLLOW there
      let handle;
      try {
        // Not following links, and not waiting: opening a named pipe would otherwise hang until somebody writes to it.
        handle = await fsp.open(file, windows ? 'r' : FS.O_RDONLY | FS.O_NOFOLLOW | FS.O_NONBLOCK);
      } catch (e) { return e?.code === 'ENOENT' ? { gone: true } : { unsafe: true }; }
      try {
        const st = await handle.stat();
        if (tjekFil(st)) return { unsafe: true };
        const start = Math.max(0, Math.ceil((st.size - TAIL_BYTES) / BLOCK) * BLOCK);
        const buf = Buffer.allocUnsafe(Math.max(0, st.size - start));
        let got = 0;
        while (got < buf.length) {
          const { bytesRead } = await handle.read(buf, got, buf.length - got, start + got);
          if (bytesRead === 0) break;
          got += bytesRead;
        }
        return { buf: buf.subarray(0, got), start };
      } finally { await handle.close(); }
    }

    function judge(value) {
      if (value === null) return no('deleted');
      if (value.length > MAX_VALUE) return no('unreadable');
      let post;
      try { post = JSON.parse(value.toString('utf8')); } catch { return no('unreadable'); }
      if (typeof post !== 'object' || post === null) return no('unreadable');
      if (post.instans !== instans) return no('other-instance');
      if (post.port !== port) return no('other-port');
      if (post.nonce !== nonce) return no('other-connection');
      const now = typeof nu === 'function' ? nu() : nu;
      const age = now - post.tid;
      if (typeof post.tid !== 'number' || !(age >= 0 && age <= LOKAL_FRISK_MS)) return no('stale');
      if (typeof post.hemmelighed !== 'string' || !SECRET.test(post.hemmelighed)) return no('unreadable');
      return { ok: true, hemmelighed: post.hemmelighed };
    }

    /** One extension's storage in one profile. The newest log that mentions the key decides; a log we do not trust ends the search. */
    async function searchStorage(folder) {
      const names = (await fsp.readdir(folder)).filter((n) => LOG_FILE.test(n)).sort((a, b) => parseInt(b, 10) - parseInt(a, 10));
      for (const name of names.slice(0, MAX_LOGS)) {
        if (state.stop) return no('timeout');
        const tail = await readTail(path.join(folder, name));
        if (tail.unsafe) return no('unsafe');
        if (tail.gone) return no('unsettled');
        const { records, half } = laesLogposter(tail.buf);
        const last = lastWord(records);
        if (last) return judge(last.value);
        if (half) return no('unsettled');
        if (tail.start > 0) break; // older logs are older than what we skipped here
      }
      return no('not-found');
    }

    /** Every profile under one user data dir. Opera keeps its profile in the root itself, so the root is tried as well. */
    async function searchRoot(given) {
      let root = path.resolve(given);
      try { root = path.join(await fsp.realpath(path.dirname(root)), path.basename(root)); } catch { return no('not-found'); }
      const wrong = await wrongFolder(root);
      if (wrong) return no(wrong === 'missing' ? 'not-found' : 'unsafe');
      const profiles = (await fsp.readdir(root, { withFileTypes: true })).filter((d) => d.isDirectory() || d.isSymbolicLink()).slice(0, MAX_ENTRIES);
      let answer = no('not-found');
      for (const steps of [[], ...profiles.map((d) => [d.name])]) {
        if (state.stop) return no('timeout');
        let folder = root;
        let bad = null;
        for (const step of [...steps, SETTINGS_DIR, extensionId]) {
          folder = path.join(folder, step);
          bad = await wrongFolder(folder);
          if (bad) break;
        }
        if (bad === 'missing') continue;
        const found = bad ? no('unsafe') : await searchStorage(folder);
        if (found.ok) return found;
        if (found.grund !== 'not-found') answer = found;
      }
      return answer;
    }

    /** All the folders at the same time: most do not exist, and on a busy disk one at a time could cost the whole deadline. */
    async function searchAll(roots) {
      const answers = await Promise.all(roots.map((root) => searchRoot(root).catch(() => no('unreadable'))));
      return answers.find((a) => a.ok) ?? answers.find((a) => a.grund !== 'not-found') ?? no('not-found');
    }

    /**
     * The user data dirs of our own running browsers. ps can be slower than our deadline on a very busy machine (measured: 2-4 s with
     * 850 processes at load 280), so an answer that comes too late is kept for the next attempt.
     */
    async function runningRoots(round) {
      if (uid === null) return [];
      let list;
      if (procesListe) list = await procesListe();
      else {
        const old = shared?.done && performance.now() - shared.done > PROCESS_LIST_LIVES_MS;
        if (!shared || old || (round > 0 && shared.done && shared.started < began)) {
          const mine = shared = { list: processesOf(uid, platform), started: performance.now(), done: 0 };
          mine.list.then(() => { mine.done = performance.now(); }, () => { if (shared === mine) shared = null; });
        }
        list = await shared.list;
      }
      const dirs = list.filter((p) => p?.uid === uid).flatMap(dirsOf).filter((d) => path.isAbsolute(d));
      return [...new Set(dirs)].slice(0, MAX_PROCESS_DIRS);
    }

    const roots = knownRoots({ hjem, platform });
    let answer = no('not-found');
    for (let round = 0; round <= pauser.length; round++) {
      if (round > 0) await new Promise((done) => { setTimeout(done, pauser[round - 1]); });
      if (state.stop) return no('timeout');
      if (!mayRead()) return no('too-many-reads');
      const known = await searchAll(roots);
      if (known.ok) return known;
      let running;
      try { running = await searchAll(await runningRoots(round)); } catch { running = no('not-found'); }
      if (running.ok) return running;
      answer = running.grund !== 'not-found' ? running : known;
    }
    return answer;
  }

  return async function find(valg) {
    const state = { stop: false };
    let timer;
    try {
      const late = new Promise((done) => { timer = setTimeout(() => { state.stop = true; done(no('timeout')); }, frist); });
      return await Promise.race([lookup(valg ?? {}, state).catch(() => no('unexpected')), late]);
    } catch { return no('unexpected'); } finally { state.stop = true; clearTimeout(timer); }
  };
}

const standard = lavLokalLaeser();

/**
 * Finds the one-time secret the extension wrote for exactly this connection. Never throws, and `grund` is always one of the fixed
 * words in this file.
 *
 * @param {object} o
 * @param {string} o.extensionId   from the connection's Origin
 * @param {number} o.port          the server's own port
 * @param {string} o.instans       the extension's instance id
 * @param {string} o.nonce         "<nonce_e>.<nonce_s>" of this connection
 * @param {(() => number)|number} [o.nu]  the clock
 * @param {number|null} [o.uid]    the server's own user id
 * @param {string} [o.hjem]        the home folder (then the environment's overrides are not used)
 * @param {string} [o.platform]
 * @param {() => Promise<{ uid: number, args?: string[], kommando?: string }[]>} [o.procesListe]
 * @returns {Promise<{ ok: true, hemmelighed: string } | { ok: false, grund: string }>}
 */
export async function findLokalHemmelighed(valg) {
  return standard(valg);
}
