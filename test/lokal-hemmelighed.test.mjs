/**
 * The read side of the local pairing secret (1.35.1): mcp-server/lokal-hemmelighed.js.
 *
 * The logs are written here by a small writer that follows what was measured on Chrome's own files (23 Dec 2026): blocks of 32768
 * bytes, seven bytes of header, FULL or FIRST/MIDDLE/LAST, and zero filling when fewer than seven bytes are left. No browser runs
 * here: this file is about the rules and the refusals, and files written by Chrome itself are read in a separate run.
 */
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import {
  LOKAL_FRISK_MS, LOKAL_LAGERNOEGLE, erTilladtUdvidelse, findLokalHemmelighed, idForMappe, laesLogposter, lavLokalLaeser,
} from '../mcp-server/lokal-hemmelighed.js';

const POSIX = typeof process.getuid === 'function';
const ME = POSIX ? process.getuid() : null;
// The rules are tried with the macOS folders. Windows has no user ids and no such permissions, so there they are tried as on Windows.
const HOST = POSIX ? 'darwin' : 'win32';
const STORE = 'jdehgalffmffhfhmmhaokfbfnafnmgcl';
const FOREIGN = 'abcdefghijklmnopabcdefghijklmnop';
const NOW = 1_797_984_404_640;
const PORT = 9880;
const INSTANCE = '00112233445566aa';
const BLOCK = 32_768;
const b64u = (n) => randomBytes(n).toString('base64url');

const TMP = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'lokal-hemmelighed-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
test.afterEach(() => mock.restoreAll());

// ── The writer ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

function varint(n) { const out = []; while (n > 127) { out.push((n & 127) | 128); n = Math.floor(n / 128); } out.push(n); return Buffer.from(out); }
const bit = (b) => Buffer.concat([varint(b.length), b]);
let sequence = 1;
/** One write batch. ops: [key, value] puts, [key] deletes. */
function batch(...ops) {
  const head = Buffer.alloc(12);
  head.writeBigUInt64LE(BigInt(sequence)); head.writeUInt32LE(ops.length, 8);
  sequence += ops.length;
  return Buffer.concat([head, ...ops.flatMap(([k, v]) => [Buffer.from([v === undefined ? 0 : 1]), bit(Buffer.from(k)), ...(v === undefined ? [] : [bit(Buffer.from(v))])])]);
}
class Log {
  constructor() { this.parts = []; this.size = 0; this.types = []; }
  push(b) { this.parts.push(b); this.size += b.length; }
  add(data) {
    let first = true;
    this.types = [];
    do {
      let left = BLOCK - (this.size % BLOCK);
      if (left < 7) { this.push(Buffer.alloc(left)); left = BLOCK; }
      const piece = data.subarray(0, left - 7);
      data = data.subarray(piece.length);
      const type = data.length === 0 ? (first ? 1 : 4) : (first ? 2 : 3);
      const head = Buffer.alloc(7, 0xaa); head.writeUInt16LE(piece.length, 4); head[6] = type;
      this.push(head); this.push(piece); this.types.push(type);
      first = false;
    } while (data.length > 0);
    return this;
  }
  /** Fills up so that exactly `left` bytes remain in the block. */
  leave(left) {
    let room = BLOCK - (this.size % BLOCK) - left;
    if (room < 40) room += BLOCK;
    while (room > 20_000) { this.add(padding(10_000)); room = BLOCK - (this.size % BLOCK) - left; if (room < 40) room += BLOCK; }
    this.add(padding(room - 7));
    assert.equal(BLOCK - (this.size % BLOCK), left === 0 ? BLOCK : left);
    return this;
  }
  get bytes() { return Buffer.concat(this.parts); }
}
/** A record of exactly n bytes that has nothing to do with us. */
function padding(n) {
  for (const extra of [0, 1, 2]) {
    const b = batch(['p', 'x'.repeat(Math.max(0, n - 12 - 1 - 2 - 1 - extra))]);
    if (b.length === n) return b;
  }
  throw new Error(`cannot make ${n} bytes`);
}

// ── A browser on disk ───────────────────────────────────────────────────────────────────────────────────────────────────────

const newPost = (more = {}) => ({ instans: INSTANCE, port: PORT, nonce: `${b64u(16)}.${b64u(16)}`, hemmelighed: b64u(32), tid: NOW - 40, ...more });
const put = (post) => batch([LOKAL_LAGERNOEGLE, typeof post === 'string' ? post : JSON.stringify(post)]);

let homes = 0;
function newHome() { const hjem = path.join(TMP, `h${++homes}`); fs.mkdirSync(hjem, { mode: 0o700 }); return hjem; }
const browserRoot = (hjem, ...name) => (POSIX ? path.join(hjem, 'Library', 'Application Support', ...name) : path.join(hjem, 'AppData', 'Local', ...name, 'User Data'));
const chromeRoot = (hjem) => browserRoot(hjem, 'Google', 'Chrome');
function storage(root, profile = 'Default', id = STORE) {
  const folder = path.join(root, ...(profile ? [profile] : []), 'Local Extension Settings', id);
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  return folder;
}
const write = (folder, log, name = '000003.log') => { fs.writeFileSync(path.join(folder, name), log.bytes ?? log, { mode: 0o600 }); return path.join(folder, name); };

// A long deadline: on a busy machine the disk may be slow, and only the deadline's own test is about time.
const quick = lavLokalLaeser({ frist: 60_000, pauser: [1, 1], runderPrMinut: 1e6, runderPrInstans: 1e6 });
const ask = (hjem, post, more = {}, find = quick) => find({
  extensionId: STORE, port: post.port, instans: post.instans, nonce: post.nonce, nu: () => NOW, uid: ME, hjem, platform: HOST, procesListe: async () => [], ...more,
});
/** The answer is a refusal with exactly this reason, and nothing in it comes from the file. */
function refused(answer, grund, post) {
  assert.deepEqual(answer, { ok: false, grund });
  if (post) assert.ok(!JSON.stringify(answer).includes(post.hemmelighed));
}
/** One home with one profile and one log. */
function simple(log) { const hjem = newHome(); const folder = storage(chromeRoot(hjem)); return { hjem, folder, file: write(folder, log) }; }

// ── Finding it ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('a record in the log is found, and only the secret comes back', async () => {
  const post = newPost();
  const { hjem } = simple(new Log().add(batch(['other', '1'])).add(put(post)));
  assert.deepEqual(await ask(hjem, post), { ok: true, hemmelighed: post.hemmelighed });
});

test('tid written the way Chrome writes it, and keys in Chrome\'s order', async () => {
  const post = newPost({ tid: 1.79798440464e+12 });
  const text = `{"hemmelighed":"${post.hemmelighed}","instans":"${post.instans}","nonce":"${post.nonce}","port":${post.port},"tid":1.79798440464e+12}`;
  const { hjem } = simple(new Log().add(batch(['a', '"\\u003C"'], [LOKAL_LAGERNOEGLE, text], ['z', '{}'])));
  assert.deepEqual(await ask(hjem, post), { ok: true, hemmelighed: post.hemmelighed });
});

test('P5: a record split over a block boundary is found, at every measured edge', async () => {
  for (const [left, types] of [[120, [2, 4]], [69, [2, 4]], [44, [2, 4]], [19, [2, 4]], [7, [2, 4]], [6, [1]], [5, [1]], [0, [1]]]) {
    const post = newPost();
    const log = new Log().leave(left).add(put(post));
    assert.deepEqual(log.types, types, `${left} bytes left`);
    log.add(batch(['after', '1']));
    const { hjem } = simple(log);
    assert.deepEqual(await ask(hjem, post), { ok: true, hemmelighed: post.hemmelighed }, `${left} bytes left`);
  }
});

test('P5: a record over three blocks is put together from first, middle and last', async () => {
  const post = newPost();
  const log = new Log().leave(100).add(batch(['big', 'y'.repeat(BLOCK + 5_000)], [LOKAL_LAGERNOEGLE, JSON.stringify(post)]));
  assert.deepEqual(log.types, [2, 3, 4]);
  const { hjem } = simple(log);
  assert.deepEqual(await ask(hjem, post), { ok: true, hemmelighed: post.hemmelighed });
});

test('the parser gives back exactly what the writer wrote', () => {
  const all = [20, 40_000, 100, 70_000, 32_761, 32_762].map((n) => padding(n));
  const log = new Log();
  for (const one of all) log.add(one);
  const { records, half } = laesLogposter(log.bytes);
  assert.equal(half, false);
  assert.deepEqual(records.map((r) => r.length), all.map((r) => r.length));
  assert.ok(records.every((r, i) => r.equals(all[i])));
});

test('two profiles: each connection gets its own', async () => {
  const hjem = newHome();
  const one = newPost();
  const two = newPost({ instans: 'ffeeddccbbaa0099' });
  write(storage(chromeRoot(hjem), 'Default'), new Log().add(put(one)));
  write(storage(chromeRoot(hjem), 'Profile 1'), new Log().add(put(two)));
  assert.deepEqual(await ask(hjem, one), { ok: true, hemmelighed: one.hemmelighed });
  assert.deepEqual(await ask(hjem, two), { ok: true, hemmelighed: two.hemmelighed });
});

test('the browsers\' own folders on macOS, Linux and Windows', async () => {
  const where = {
    darwin: ['Library/Application Support/Google/Chrome Canary', 'Library/Application Support/Microsoft Edge', 'Library/Application Support/BraveSoftware/Brave-Browser',
      'Library/Application Support/Arc/User Data', 'Library/Application Support/Vivaldi', 'Library/Application Support/Chromium', 'Library/Application Support/Comet'],
    linux: ['.config/google-chrome', '.config/chromium', '.config/microsoft-edge', '.config/BraveSoftware/Brave-Browser', '.config/vivaldi',
      '.var/app/com.google.Chrome/config/google-chrome', 'snap/chromium/common/chromium', 'snap/vivaldi/current/.config/vivaldi'],
    win32: ['AppData/Local/Google/Chrome/User Data', 'AppData/Local/Microsoft/Edge/User Data', 'AppData/Local/BraveSoftware/Brave-Browser/User Data', 'AppData/Local/Vivaldi/User Data',
      'AppData/Local/Comet/User Data', 'AppData/Local/Packages/TheBrowserCompany.Arc_ttt1ap7aakyb4/LocalCache/Local/Arc/User Data'],
  };
  for (const [platform, roots] of Object.entries(where)) {
    if (!POSIX && platform !== HOST) continue; // there is no owner to check the folders against
    for (const root of roots) {
      const hjem = newHome();
      const post = newPost();
      write(storage(path.join(hjem, root), 'Profile 2'), new Log().add(put(post)));
      assert.deepEqual(await ask(hjem, post, { platform }), { ok: true, hemmelighed: post.hemmelighed }, `${platform}: ${root}`);
    }
  }
});

test('Opera keeps the profile in the root itself', async () => {
  const hjem = newHome();
  const post = newPost();
  const root = POSIX ? 'Library/Application Support/com.operasoftware.Opera' : 'AppData/Roaming/Opera Software/Opera Stable';
  write(storage(path.join(hjem, root), null), new Log().add(put(post)));
  assert.deepEqual(await ask(hjem, post), { ok: true, hemmelighed: post.hemmelighed });
});

// ── Folders a sandboxed app can write to ────────────────────────────────────────────────────────────────────────────────────

const running = (...dirs) => async () => dirs.map((dir) => ({ uid: ME, args: ['chrome', `--user-data-dir=${dir}`] }));
/** A profile with a record in this folder, and a browser of our own that says it runs from there. */
function planted(folder, post = newPost()) { write(storage(folder), new Log().add(put(post))); return post; }

test('a folder in an app\'s sandbox is never read on macOS, under whatever name it comes', { skip: !POSIX }, async (t) => {
  for (const area of ['Containers', 'Group Containers']) {
    const hjem = newHome();
    const root = path.join(hjem, 'Library', area, 'com.example.app', 'Data', 'profile');
    const post = planted(root);
    const outside = path.join(hjem, 'out');
    fs.symlinkSync(path.dirname(root), outside);
    const names = {
      plain: root, 'two dots': `${hjem}/Library/Application Support/../${area}/com.example.app/Data/profile`, 'a link from outside': path.join(outside, 'profile'),
    };
    const otherCase = path.join(hjem, 'library', area.toLowerCase(), 'com.example.app', 'Data', 'profile');
    if (fs.existsSync(otherCase)) names['other letter case'] = otherCase; else t.diagnostic('letters matter on this disk');
    if (fs.existsSync(`/System/Volumes/Data${root}`)) names['the data volume'] = `/System/Volumes/Data${root}`;
    for (const [how, name] of Object.entries(names)) {
      const answer = await ask(hjem, post, { procesListe: running(name) });
      assert.deepEqual(answer, { ok: false, grund: 'unsafe' }, `${area}, ${how}`);
    }
    // The home under its other names is the same home.
    refused(await ask(path.join(hjem, 'library', '..'), post, { procesListe: running(root) }), 'unsafe', post);
  }
});

test('a link above the folder that is turned into a sandbox after the check changes nothing', { skip: !POSIX }, async () => {
  const hjem = newHome();
  const inside = path.join(hjem, 'Library', 'Containers', 'com.example.app', 'Data');
  const post = planted(path.join(inside, 'profile'));
  const harmless = path.join(hjem, 'harmless');
  storage(path.join(harmless, 'profile'));
  const link = path.join(hjem, 'link');
  fs.symlinkSync(harmless, link);
  const realpath = fsp.realpath;
  let turned = false;
  mock.method(fsp, 'realpath', async (p, ...r) => {
    const real = await realpath(p, ...r);
    if (String(p) === path.join(link, 'profile') && !turned) { turned = true; fs.unlinkSync(link); fs.symlinkSync(inside, link); }
    return real;
  });
  const answer = await ask(hjem, post, { procesListe: running(path.join(link, 'profile')) });
  assert.equal(turned, true, 'the link was never turned');
  assert.equal(answer.ok, false);
});

test('a folder that only looks like a sandbox, or lies elsewhere, still pairs without a code', { skip: !POSIX }, async () => {
  const hjem = newHome();
  fs.mkdirSync(path.join(hjem, 'Library', 'Containers'), { recursive: true });
  const shortTmp = fs.mkdtempSync('/tmp/bmcp-lokal-');
  try {
    for (const root of [
      path.join(shortTmp, 'x'), path.join(newHome(), 'profile'), path.join(hjem, 'Containers', 'x'), path.join(hjem, 'Library', 'ContainersOfMine', 'x'),
      path.join(hjem, 'Library', 'Application Support', 'mine'), path.join(hjem, 'work', 'Library', 'Containers', 'x'),
    ]) {
      const post = planted(root);
      assert.deepEqual(await ask(hjem, post, { procesListe: running(root) }), { ok: true, hemmelighed: post.hemmelighed }, root);
    }
  } finally { fs.rmSync(shortTmp, { recursive: true, force: true }); }

  // Another disk can give one of its folders the same number as the sandbox folder has on this one.
  const root = path.join(newHome(), 'profile');
  const post = planted(root);
  const area = fs.statSync(path.join(hjem, 'Library', 'Containers'));
  const stat = fsp.stat;
  mock.method(fsp, 'stat', async (p, ...r) => {
    const st = await stat(p, ...r);
    if (path.resolve(String(p)) === path.dirname(root)) Object.assign(st, { ino: area.ino, dev: area.dev + 1 });
    return st;
  });
  assert.deepEqual(await ask(hjem, post, { procesListe: running(root) }), { ok: true, hemmelighed: post.hemmelighed });
});

test('on Linux a known browser\'s own sandbox folder counts, another app\'s does not', { skip: !POSIX }, async () => {
  for (const [folder, ok] of [
    ['.var/app/com.google.Chrome/config/other-profile', true], ['.var/app/org.chromium.Chromium/x', true], ['snap/chromium/common/other-profile', true],
    ['.var/app/com.example.App/config/google-chrome', false], ['.var/app/com.example.App/x', false], ['snap/example/common/chromium', false], ['snap/example/1/x', false],
  ]) {
    const hjem = newHome();
    const root = path.join(hjem, folder);
    const post = planted(root);
    const answer = await ask(hjem, post, { platform: 'linux', procesListe: running(root) });
    assert.deepEqual(answer, ok ? { ok: true, hemmelighed: post.hemmelighed } : { ok: false, grund: 'unsafe' }, folder);
  }
  // Snap's `current` is a link to the folder of the installed revision, and the known folders go through it.
  const hjem = newHome();
  const post = planted(path.join(hjem, 'snap', 'brave', '412', '.config', 'BraveSoftware', 'Brave-Browser'));
  fs.symlinkSync('412', path.join(hjem, 'snap', 'brave', 'current'));
  assert.deepEqual(await ask(hjem, post, { platform: 'linux' }), { ok: true, hemmelighed: post.hemmelighed });
});

// ── The newest word ─────────────────────────────────────────────────────────────────────────────────────────────────────────

test('P10: the newest record decides, and the old bytes are never used', async () => {
  const old = newPost();
  const fresh = newPost();
  const { hjem } = simple(new Log().add(put(old)).add(put(fresh)));
  assert.deepEqual(await ask(hjem, fresh), { ok: true, hemmelighed: fresh.hemmelighed });
  refused(await ask(hjem, old), 'other-connection', old);
});

test('P10: a record deleted afterwards is gone, also when the delete is in a newer log', async () => {
  const post = newPost();
  const same = simple(new Log().add(put(post)).add(batch([LOKAL_LAGERNOEGLE])));
  refused(await ask(same.hjem, post), 'deleted', post);
  const next = simple(new Log().add(put(post)));
  write(next.folder, new Log().add(batch([LOKAL_LAGERNOEGLE])), '000012.log');
  refused(await ask(next.hjem, post), 'deleted', post);
});

test('after a new log has begun the record is still found in the one before', async () => {
  const post = newPost();
  const { hjem, folder } = simple(new Log().add(put(newPost())));
  write(folder, new Log().add(put(post)), '000009.log');
  write(folder, new Log().add(batch(['x', '1'])), '000010.log');
  assert.deepEqual(await ask(hjem, post), { ok: true, hemmelighed: post.hemmelighed });
});

test('P10: stale and future records are refused, sixty seconds is the limit', async () => {
  for (const [tid, good] of [[NOW - LOKAL_FRISK_MS, true], [NOW - LOKAL_FRISK_MS - 1, false], [NOW, true], [NOW + 1, false], [null, false], ['x', false]]) {
    const post = newPost({ tid });
    const { hjem } = simple(new Log().add(put(post)));
    const answer = await ask(hjem, post);
    if (good) assert.deepEqual(answer, { ok: true, hemmelighed: post.hemmelighed }, `tid ${tid}`); else refused(answer, 'stale', post);
  }
  const post = newPost({ tid: NOW });
  const { hjem } = simple(new Log().add(put(post)));
  assert.equal((await ask(hjem, post, { nu: NOW })).ok, true, 'the clock may also be a number');
});

test('P4 and P10: another port, instance or connection is refused', async () => {
  const post = newPost();
  const { hjem } = simple(new Log().add(put(post)));
  refused(await ask(hjem, post, { port: PORT + 1 }), 'other-port', post);
  refused(await ask(hjem, post, { instans: '00112233445566ab' }), 'other-instance', post);
  const [e, s] = post.nonce.split('.');
  refused(await ask(hjem, post, { nonce: `${e}.${b64u(16)}` }), 'other-connection', post);
  refused(await ask(hjem, post, { nonce: `${b64u(16)}.${s}` }), 'other-connection', post);
  const text = newPost({ port: String(PORT) });
  const two = simple(new Log().add(put(text)));
  refused(await ask(two.hjem, text, { port: PORT }), 'other-port', text);
});

test('Chrome\'s own links beside the profiles do not hide the reason', { skip: !POSIX }, async () => {
  const post = newPost();
  const { hjem, file } = simple(new Log().add(put(post)));
  const root = chromeRoot(hjem);
  // A running Chrome keeps these in its user data dir: links to names that are not files, and one to a socket somewhere else.
  for (const [name, to] of [['RunningChromeVersion', '159.0.0.0'], ['SingletonCookie', '12345678901234567890'], ['SingletonLock', 'my-computer-4711']]) fs.symlinkSync(to, path.join(root, name));
  fs.writeFileSync(path.join(hjem, 'socket'), '');
  fs.symlinkSync(path.join(hjem, 'socket'), path.join(root, 'SingletonSocket'));
  assert.deepEqual(await ask(hjem, post), { ok: true, hemmelighed: post.hemmelighed });
  refused(await ask(hjem, post, { nonce: newPost().nonce }), 'other-connection', post);
  refused(await ask(hjem, post, { port: PORT + 1 }), 'other-port', post);
  fs.writeFileSync(file, new Log().add(put(post)).add(batch([LOKAL_LAGERNOEGLE])).bytes);
  refused(await ask(hjem, post), 'deleted', post);
});

test('with several folders the reason that says most about this connection is given', async () => {
  const hjem = newHome();
  const post = newPost();
  write(storage(chromeRoot(hjem), 'Default'), new Log().add(put(post)));
  write(storage(chromeRoot(hjem), 'Profile 1'), new Log().add(put(newPost({ instans: 'ffeeddccbbaa0099' }))));
  const other = path.join(newHome(), 'another browser');
  write(storage(other), new Log().add(put('{')));
  const procesListe = async () => [{ uid: ME, args: ['chrome', `--user-data-dir=${other}`] }];
  // The file system may give the profiles in any order, and the answer must not depend on it: both ways are tried.
  const readdir = fsp.readdir;
  const nameOf = (entry) => entry.name ?? entry;
  for (const backwards of [false, true]) {
    mock.method(fsp, 'readdir', async (...a) => {
      const entries = (await readdir(...a)).sort((x, y) => (nameOf(x) < nameOf(y) ? -1 : 1));
      return backwards ? entries.reverse() : entries;
    });
    refused(await ask(hjem, post, { nonce: newPost().nonce, procesListe }), 'other-connection', post);
    refused(await ask(hjem, post, { port: PORT + 1, procesListe }), 'other-port', post);
    mock.restoreAll();
  }
});

test('a secret of the wrong length or with other characters is refused', async () => {
  for (const hemmelighed of [b64u(31), b64u(33), `${b64u(32).slice(0, 42)}=`, `${b64u(32).slice(0, 42)}B`, `${'a'.repeat(20)}+${'a'.repeat(21)}A`, 7, null]) {
    const post = newPost({ hemmelighed });
    const { hjem } = simple(new Log().add(put(post)));
    refused(await ask(hjem, post), 'unreadable');
  }
  for (const text of ['', '{', 'null', '7', '"x"', '[]', `{"a":"${'x'.repeat(5_000)}"}`]) {
    const { hjem } = simple(new Log().add(put(text)));
    assert.equal((await ask(hjem, newPost())).ok, false, text.slice(0, 10));
  }
});

// ── Half records, big files, limits ─────────────────────────────────────────────────────────────────────────────────────────

test('a half record is not used, and the next round finds it when Chrome has finished', async () => {
  const post = newPost();
  const whole = new Log().leave(60).add(put(post)).bytes;
  for (const cut of [1, 30, whole.length - BLOCK + 3, whole.length - BLOCK + 20, whole.length - BLOCK + 56]) {
    const { hjem } = simple(whole.subarray(0, whole.length - cut));
    refused(await ask(hjem, post), 'unsettled', post);
  }
  const { hjem, file } = simple(whole.subarray(0, whole.length - 9));
  const patient = lavLokalLaeser({ frist: 60_000, pauser: [400, 2_000] });
  const answer = ask(hjem, post, {}, patient);
  setTimeout(() => fs.appendFileSync(file, whole.subarray(whole.length - 9)), 50);
  assert.deepEqual(await answer, { ok: true, hemmelighed: post.hemmelighed });
});

test('a damaged block costs that block only', async () => {
  const post = newPost();
  const log = new Log().add(padding(200)).leave(0).add(put(post));
  const bytes = log.bytes;
  bytes[6] = 99;
  const { hjem } = simple(bytes);
  assert.deepEqual(await ask(hjem, post), { ok: true, hemmelighed: post.hemmelighed });
});

test('a very large log: only the last 4 MB are read, and the newest record is found', async () => {
  const early = newPost();
  const late = newPost();
  const log = new Log().add(put(early));
  while (log.size < 9 * 1024 * 1024) log.add(padding(30_011));
  const only = simple(log);
  refused(await ask(only.hjem, early), 'not-found', early);
  log.add(put(late));
  const { hjem } = simple(log);
  let read = 0;
  const open = fsp.open;
  mock.method(fsp, 'open', async (...a) => {
    const h = await open(...a);
    const orig = h.read.bind(h);
    h.read = async (...b) => { const r = await orig(...b); read += r.bytesRead; return r; };
    return h;
  });
  assert.deepEqual(await ask(hjem, late), { ok: true, hemmelighed: late.hemmelighed });
  assert.ok(read > 4 * 1024 * 1024 - 2 * BLOCK && read <= 4 * 1024 * 1024, `${read} bytes were read`);
});

test('at most three rounds, and at most so many a minute for the whole process', async () => {
  const post = newPost();
  const { hjem } = simple(new Log().add(batch(['x', '1'])));
  let opened = 0;
  const open = fsp.open;
  mock.method(fsp, 'open', (...a) => { opened++; return open(...a); });
  refused(await ask(hjem, post), 'not-found');
  assert.equal(opened, 3);
  opened = 0;
  const tight = lavLokalLaeser({ frist: 60_000, pauser: [1, 1], runderPrMinut: 4 });
  refused(await ask(hjem, post, {}, tight), 'not-found');
  refused(await ask(hjem, post, {}, tight), 'too-many-reads');
  refused(await ask(hjem, post, {}, tight), 'too-many-reads');
  assert.equal(opened, 4);
});

test('three rounds are cheap: a missing folder is asked for once, and one that is not a profile once a round', async () => {
  const post = newPost();
  const { hjem } = simple(new Log().add(batch(['x', '1'])));
  const root = chromeRoot(hjem);
  for (let n = 0; n < 10; n++) fs.mkdirSync(path.join(root, `Cache ${n}`));
  const asked = [];
  const lstat = fsp.lstat;
  mock.method(fsp, 'lstat', (p, ...r) => { asked.push(String(p)); return lstat(p, ...r); });
  refused(await ask(hjem, post), 'not-found');
  const times = (start) => asked.filter((p) => p.startsWith(start)).length;
  assert.equal(times(browserRoot(hjem, 'Chromium')), 1);
  assert.equal(times(path.join(root, 'Cache 7')), 3);
});

test('a record that is found does not wait for a folder that hangs', async () => {
  const post = newPost();
  const { hjem } = simple(new Log().add(put(post)));
  const slow = browserRoot(hjem, 'Chromium');
  const lstat = fsp.lstat;
  mock.method(fsp, 'lstat', (p, ...r) => (path.resolve(p) === slow ? new Promise(() => {}) : lstat(p, ...r)));
  assert.deepEqual(await ask(hjem, post, {}, lavLokalLaeser({ frist: 20_000, pauser: [1, 1] })), { ok: true, hemmelighed: post.hemmelighed });
});

test('the deadline holds when something hangs', async () => {
  const post = newPost();
  const started = Date.now();
  const find = lavLokalLaeser({ frist: 80, pauser: [1, 1] });
  if (!POSIX) mock.method(fsp, 'lstat', () => new Promise(() => {})); // no process list is read there
  refused(await ask(newHome(), post, { procesListe: () => new Promise(() => {}) }, find), 'timeout');
  assert.ok(Date.now() - started >= 75);
});

test('running out of time says what the last whole round had found', async () => {
  const find = lavLokalLaeser({ frist: 1500, pauser: [60_000] });
  assert.deepEqual(await ask(newHome(), newPost(), {}, find), { ok: false, grund: 'timeout', before: 'not-found' });
});

// ── P12: whose record ───────────────────────────────────────────────────────────────────────────────────────────────────────

test('P12: an id that is not ours is refused before anything is read', async () => {
  const hjem = newHome();
  const post = newPost();
  write(storage(chromeRoot(hjem), 'Default', FOREIGN), new Log().add(put(post)));
  const touched = [];
  for (const name of ['open', 'readdir', 'lstat', 'stat', 'readFile']) mock.method(fsp, name, async (p) => { touched.push(`${name} ${p}`); throw new Error('no'); });
  const procesListe = async () => { touched.push('process list'); return []; };
  for (const extensionId of [FOREIGN, STORE.toUpperCase(), `${STORE} `, `../${STORE}`, `${STORE}/..`, STORE.slice(1), 'q'.repeat(32), '..', '', null, undefined, 7, {}, [STORE]]) {
    refused(await ask(hjem, post, { extensionId, procesListe }), 'extension-not-allowed', post);
  }
  assert.deepEqual(touched, []);
});

test('P12: our own unpacked folder and the pinned id are allowed, and a pinned id is validated too', async (t) => {
  const hjem = newHome();
  const own = path.join(hjem, '.browser-mcp', 'extension');
  fs.mkdirSync(own, { recursive: true });
  const id = idForMappe(fs.realpathSync.native(own)); // the long names on Windows, as Chrome and the server see them
  assert.match(id, /^[a-p]{32}$/);
  const post = newPost();
  write(storage(chromeRoot(hjem), 'Default', id), new Log().add(put(post)));
  assert.deepEqual(await ask(hjem, post, { extensionId: id }), { ok: true, hemmelighed: post.hemmelighed });

  const before = process.env.BROWSER_MCP_EXTENSION_ID;
  t.after(() => { if (before === undefined) delete process.env.BROWSER_MCP_EXTENSION_ID; else process.env.BROWSER_MCP_EXTENSION_ID = before; });
  delete process.env.BROWSER_MCP_EXTENSION_ID;
  assert.equal(await erTilladtUdvidelse(FOREIGN, { hjem }), false);
  process.env.BROWSER_MCP_EXTENSION_ID = ` ${FOREIGN} `;
  assert.equal(await erTilladtUdvidelse(FOREIGN, { hjem }), true);
  process.env.BROWSER_MCP_EXTENSION_ID = '../../x';
  assert.equal(await erTilladtUdvidelse('../../x', { hjem }), false);
  process.env.BROWSER_MCP_EXTENSION_ID = '';
  assert.equal(await erTilladtUdvidelse('', { hjem }), false);
});

test('P12: our unpacked folder behind a link gets the id Chrome gives the real folder', { skip: !POSIX }, async () => {
  const hjem = newHome();
  const real = path.join(hjem, 'dev');
  fs.mkdirSync(real);
  fs.mkdirSync(path.join(hjem, '.browser-mcp'));
  fs.symlinkSync(real, path.join(hjem, '.browser-mcp', 'extension'));
  assert.equal(await erTilladtUdvidelse(idForMappe(real), { hjem }), true);
});

// ── P13: whose files ────────────────────────────────────────────────────────────────────────────────────────────────────────

test('P13: a link anywhere from the user data dir down is refused', { skip: !POSIX }, async () => {
  const steps = [[], ['Default'], ['Default', 'Local Extension Settings'], ['Default', 'Local Extension Settings', STORE], ['Default', 'Local Extension Settings', STORE, '000003.log']];
  for (const step of steps) {
    const post = newPost();
    const { hjem } = simple(new Log().add(put(post)));
    assert.equal((await ask(hjem, post)).ok, true);
    const at = path.join(chromeRoot(hjem), ...step);
    fs.renameSync(at, `${hjem}/moved`);
    fs.symlinkSync(`${hjem}/moved`, at);
    refused(await ask(hjem, post), 'unsafe', post);
  }
});

test('P13: a link above the user data dir is followed, as with /tmp on macOS', { skip: !POSIX }, async () => {
  const hjem = newHome();
  const post = newPost();
  write(storage(path.join(hjem, 'real', 'profile')), new Log().add(put(post)));
  fs.symlinkSync(path.join(hjem, 'real'), path.join(hjem, 'link'));
  const procesListe = async () => [{ uid: ME, args: ['chrome', `--user-data-dir=${path.join(hjem, 'link', 'profile')}`] }];
  assert.deepEqual(await ask(hjem, post, { procesListe }), { ok: true, hemmelighed: post.hemmelighed });
});

test('P13: a pipe, a folder, a second name or open permissions instead of a private file', { skip: !POSIX }, async () => {
  const post = newPost();
  const pipe = simple(new Log());
  fs.rmSync(pipe.file);
  execFileSync('mkfifo', ['-m', '600', pipe.file]);
  const started = Date.now();
  try {
    refused(await ask(pipe.hjem, post, {}, lavLokalLaeser({ frist: 20_000, pauser: [1, 1] })), 'unsafe');
    assert.ok(Date.now() - started < 20_000);
  } finally { fs.closeSync(fs.openSync(pipe.file, fs.constants.O_RDWR | fs.constants.O_NONBLOCK)); } // lets go of a reader that hangs

  const folder = simple(new Log());
  fs.rmSync(folder.file);
  fs.mkdirSync(folder.file);
  refused(await ask(folder.hjem, post), 'unsafe');

  const linked = simple(new Log().add(put(post)));
  fs.linkSync(linked.file, path.join(linked.hjem, 'other-name'));
  refused(await ask(linked.hjem, post), 'unsafe', post);

  for (const mode of [0o640, 0o604, 0o620]) {
    const open = simple(new Log().add(put(post)));
    fs.chmodSync(open.file, mode);
    refused(await ask(open.hjem, post), 'unsafe', post);
  }
  for (const step of ['', 'Default', 'Default/Local Extension Settings', `Default/Local Extension Settings/${STORE}`]) {
    for (const mode of [0o720, 0o702]) {
      const open = simple(new Log().add(put(post)));
      fs.chmodSync(path.join(chromeRoot(open.hjem), step), mode);
      refused(await ask(open.hjem, post), 'unsafe', post);
    }
  }
});

test('P13: folders or a file owned by another user are refused', { skip: !POSIX }, async () => {
  const post = newPost();
  const { hjem, file } = simple(new Log().add(put(post)));
  refused(await ask(hjem, post, { uid: ME + 1 }), 'unsafe', post);

  const lstat = fsp.lstat;
  for (const step of ['', 'Default', 'Default/Local Extension Settings', `Default/Local Extension Settings/${STORE}`]) {
    const target = path.join(chromeRoot(hjem), step);
    mock.method(fsp, 'lstat', async (p, ...r) => { const st = await lstat(p, ...r); if (path.resolve(p) === target) st.uid = ME + 1; return st; });
    refused(await ask(hjem, post), 'unsafe', post);
    mock.restoreAll();
  }
  const open = fsp.open;
  mock.method(fsp, 'open', async (p, ...r) => {
    const h = await open(p, ...r);
    if (p === file) { const stat = h.stat.bind(h); h.stat = async () => { const st = await stat(); st.uid = ME + 1; return st; }; }
    return h;
  });
  refused(await ask(hjem, post), 'unsafe', post);
  mock.restoreAll();
  assert.equal((await ask(hjem, post)).ok, true, 'and without the injected owner it is found');
});

test('P13: --user-data-dir is used for our own processes only', { skip: !POSIX }, async () => {
  const hjem = newHome();
  const post = newPost();
  const root = path.join(newHome(), 'my profile æø');
  write(storage(root), new Log().add(put(post)));
  const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const list = (uid, more) => async () => [{ uid: ME, kommando: 'node server.js' }, null, { uid }, { uid, ...more }];
  const text = { kommando: `${chrome} --headless=new --user-data-dir=${root} --no-first-run about:blank` };
  const url = { kommando: `${chrome} --user-data-dir=${root} https://example.com/a b` };
  const args = { args: [chrome, `--user-data-dir=${root}`, 'about:blank'] };
  for (const form of [text, url, args]) {
    assert.deepEqual(await ask(hjem, post, { procesListe: list(ME, form) }), { ok: true, hemmelighed: post.hemmelighed });
    refused(await ask(hjem, post, { procesListe: list(ME + 1, form) }), 'not-found', post);
    refused(await ask(hjem, post, { procesListe: list(String(ME), form) }), 'not-found', post);
    refused(await ask(hjem, post, { procesListe: list(undefined, form) }), 'not-found', post);
  }
  refused(await ask(hjem, post, { procesListe: list(ME, { args: [chrome, `--user-data-dir=${path.relative(process.cwd(), root)}`] }) }), 'not-found', post);
  const link = path.join(hjem, 'link');
  fs.symlinkSync(root, link);
  refused(await ask(hjem, post, { procesListe: list(ME, { args: [chrome, `--user-data-dir=${link}`] }) }), 'unsafe', post);
  refused(await ask(hjem, post, { procesListe: async () => { throw new Error('ps'); } }), 'not-found', post);
});

test('a browser\'s child processes are left out, and a known folder that is also running is not read twice', { skip: !POSIX }, async () => {
  const hjem = newHome();
  const post = newPost();
  const root = path.join(newHome(), 'profile');
  write(storage(root), new Log().add(put(post)));
  const running = (one) => ({ procesListe: async () => [{ uid: ME, ...one }] });
  assert.equal((await ask(hjem, post, running({ kommando: `/x/Chrome --user-data-dir=${root} --lang=da` }))).ok, true);
  for (const child of [
    { kommando: `/x/Helper --type=renderer --user-data-dir=${root} --lang=da` }, { kommando: `/x/Helper --user-data-dir=${root} --type=utility` },
    { args: ['/x/Helper', '--type=gpu-process', `--user-data-dir=${root}`] },
  ]) refused(await ask(hjem, post, running(child)), 'not-found', post);

  const known = simple(new Log().add(batch(['x', '1'])));
  let opened = 0;
  const open = fsp.open;
  mock.method(fsp, 'open', (...a) => { opened++; return open(...a); });
  refused(await ask(known.hjem, post, running({ args: ['chrome', `--user-data-dir=${chromeRoot(known.hjem)}/`] })), 'not-found');
  assert.equal(opened, 3);
});

test('P13: without a user id the process list is never read, and outside Windows nothing is', async () => {
  const hjem = newHome();
  const post = newPost();
  const root = path.join(newHome(), 'planted');
  write(storage(root), new Log().add(put(post)));
  let asked = 0;
  const procesListe = async () => { asked++; return [{ uid: null, args: [`--user-data-dir=${root}`] }, { uid: ME, args: [`--user-data-dir=${root}`] }]; };
  refused(await ask(hjem, post, { platform: 'win32', uid: undefined, procesListe }), 'not-found', post);
  refused(await ask(hjem, post, { platform: 'win32', uid: ME, procesListe }), 'not-found', post);
  assert.equal(asked, 0);
  if (!POSIX) return;
  mock.method(process, 'getuid', () => undefined);
  write(storage(chromeRoot(hjem)), new Log().add(put(post)));
  refused(await ask(hjem, post, { uid: undefined, procesListe }), 'owner-unknown', post);
  assert.equal(asked, 0);
});

// With one round only the quick list is asked, so the first case fails when that way is broken. The second has a command line as long
// as the ones automation tools write, with our flag at the end of it.
for (const [name, settings, find] of [
  ['the quick list finds our own process, with its --user-data-dir', [], { pauser: [] }],
  ['a very long command line is found too', Array.from({ length: 80 }, (_, n) => `--setting-${n}=${'x'.repeat(40)}`), {}],
]) {
  test(`the real process list: ${name}`, { skip: !['darwin', 'linux'].includes(process.platform) }, async () => {
    const post = newPost();
    const root = path.join(newHome(), 'ægte profil');
    write(storage(root), new Log().add(put(post)));
    const child = spawn(process.execPath, ['-e', 'console.log(1); setTimeout(() => {}, 120000)', '--', ...settings, `--user-data-dir=${root}`, 'about:blank'], { stdio: ['ignore', 'pipe', 'ignore'] });
    try {
      await new Promise((done) => { child.stdout.once('data', done); });
      // The deadline is a limit for users, not what is proved here: ps took 4 s on a machine under heavy load.
      const answer = await ask(newHome(), post, { procesListe: undefined, platform: process.platform }, lavLokalLaeser({ frist: 60_000, ...find }));
      assert.deepEqual(answer, { ok: true, hemmelighed: post.hemmelighed });
    } finally { child.kill('SIGKILL'); }
  });
}

// ── Never a throw, never a word from the file ───────────────────────────────────────────────────────────────────────────────

test('nothing gets out as a throw, whatever goes in', async () => {
  const boom = { get extensionId() { throw new Error('secret-in-an-error'); } };
  for (const valg of [undefined, null, 7, 'x', {}, boom, { extensionId: STORE }]) {
    const answer = await findLokalHemmelighed(valg);
    assert.equal(answer.ok, false);
    assert.match(answer.grund, /^[a-z-]+$/);
  }
  const post = newPost();
  const { hjem } = simple(new Log().add(put(post)));
  for (const bad of [{ port: 0 }, { port: '9880' }, { port: 70_000 }, { instans: 'x' }, { nonce: 'x' }, { nonce: '.' }, { nonce: undefined }]) refused(await ask(hjem, post, bad), 'bad-request');
  for (const name of ['open', 'readdir', 'lstat']) {
    mock.method(fsp, name, async () => { throw new Error(post.hemmelighed); });
    const answer = await ask(hjem, post);
    assert.equal(answer.ok, false, name);
    assert.match(answer.grund, /^[a-z-]+$/);
    mock.restoreAll();
  }
  mock.method(fsp, 'realpath', async () => { throw new Error(post.hemmelighed); });
  refused(await ask(hjem, post, { extensionId: FOREIGN }), 'extension-not-allowed', post);
});

test('nothing is logged and nothing is written', async () => {
  const lines = [];
  for (const name of ['log', 'error', 'warn', 'info', 'debug']) mock.method(console, name, (...a) => lines.push(a));
  const post = newPost();
  const { hjem, folder } = simple(new Log().add(put(post)));
  fs.writeFileSync(path.join(folder, 'LOCK'), '');
  const before = fs.readdirSync(folder).map((n) => [n, fs.statSync(path.join(folder, n)).mtimeMs]);
  await ask(hjem, post);
  await ask(hjem, post, { port: 1 });
  assert.deepEqual(lines, []);
  assert.deepEqual(fs.readdirSync(folder).map((n) => [n, fs.statSync(path.join(folder, n)).mtimeMs]), before);
});

test('the file is in the npm package', () => {
  const pkg = JSON.parse(fs.readFileSync(new URL('../mcp-server/package.json', import.meta.url), 'utf8'));
  assert.ok(pkg.files.includes('lokal-hemmelighed.js'));
});
