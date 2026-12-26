/**
 * P19 (1.35.1): can the server read our own extension's log in Chrome's standard folder on macOS without Full Disk Access, and without
 * macOS showing a dialog?
 *
 *   node test/live/parring-selv-p19.mjs     exit 0 = it was read and no dialog · exit 1 = red · exit 2 = not measured
 *
 * No arguments. BMCP_P19_SERVER=<folder> takes the reader from another mcp-server folder than the one beside this file.
 *
 * WHAT IT TOUCHES, and it only reads. Everything else is refused here, before it reaches the disk (see `fence`):
 *  - the names in ~/Library/Application Support/Google/Chrome, and whether each of them has a folder for our own extension id
 *  - in that folder: the names, and the end of the newest logs, opened by the reader itself with the reader's own flags
 *  - which folder it is (device and inode) for Chrome's folder, each folder above it, ~/Library/Containers and ~/Library/Group
 *    Containers: the reader compares them since 1.37, to refuse a folder inside another app's sandbox. Nothing in those two is asked for.
 *  - ~/.Trash is opened and closed again without asking for a single name. macOS keeps that folder for programs with Full Disk Access,
 *    so the answer tells whether this program has it. If it has, nothing in Chrome's folder is touched, for a quiet run proves nothing.
 * Nothing from a file is printed, and no names from the profile: only counts, times, and the reader's fixed words.
 *
 * WHAT IT CANNOT SEE: a yes given earlier to the same program looks like no dialog at all. macOS asks on behalf of the app that
 * started us, so run it from the program that starts the server. Only Chrome's own standard folder is measured, no other browser's.
 */
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs, { constants as FS } from 'node:fs';
import fsp from 'node:fs/promises';
import { homedir, release } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SELF = fileURLToPath(import.meta.url);
const READER = path.join(path.resolve(process.env.BMCP_P19_SERVER || path.join(path.dirname(SELF), '..', '..', 'mcp-server')), 'lokal-hemmelighed.js');
const STORE_ID = 'jdehgalffmffhfhmmhaokfbfnafnmgcl';
const SETTINGS = 'Local Extension Settings';
const START_LIMIT_MS = 60_000;
const READ_LIMIT_MS = 30_000;
/** Nobody reads a dialog and answers it faster than this. A slower step may be a busy disk or an answered dialog: not measured. */
const ANSWERED_MS = 2_000;
/** Words that mean: the folder was read, and there was no record for this (made-up) connection. */
const NORMAL = new Set(['not-found', 'deleted', 'unsettled', 'unreadable', 'other-instance', 'other-port', 'other-connection', 'stale']);

// ── The reading process ─────────────────────────────────────────────────────────────────────────────────────────────────────
// A process of its own, because a file operation that waits for a dialog cannot be stopped from the inside.

async function read(tell) {
  const home = homedir();
  let access;
  try { await (await fsp.opendir(path.join(home, '.Trash'))).close(); access = 'full'; } catch (e) { access = e?.code === 'EPERM' ? 'none' : String(e?.code); }
  tell({ access });
  if (access !== 'none') return;

  const { lavLokalLaeser, idForMappe } = await import(pathToFileURL(READER).href);
  const own = path.join(home, '.browser-mcp', 'extension');
  const pinned = (process.env.BROWSER_MCP_EXTENSION_ID || '').trim();
  const ids = [STORE_ID, idForMappe(own), ...(/^[a-p]{32}$/.test(pinned) ? [pinned] : [])];
  try { ids.push(idForMappe(await fsp.realpath(own))); } catch { /* it has never been unpacked here */ }

  const seen = { operations: 0, slowest: 0, refused: [], outside: [], opened: 0, bytes: 0 };
  let id;
  fence(path.join(home, 'Library', 'Application Support', 'Google', 'Chrome'), own, seen, () => id);
  const find = lavLokalLaeser({ frist: READ_LIMIT_MS, pauser: [] });
  const random = (n) => randomBytes(n).toString('base64url');
  const answers = [];
  tell({ reading: true });
  for (id of new Set(ids)) {
    const answer = await find({ extensionId: id, port: 1, instans: randomBytes(8).toString('hex'), nonce: `${random(16)}.${random(16)}`, procesListe: async () => [] });
    answers.push(answer.ok ? 'found-one' : answer.grund);
    if (answer.grund === 'timeout') break;
  }
  tell({ answers, ...seen });
}

/** From here on node:fs/promises does the reader's own five kinds of lookup in the places named above, and nothing else. */
function fence(chrome, own, seen, id) {
  const real = { ...fsp };
  const missing = () => Object.assign(new Error('outside this proof'), { code: 'ENOENT' });
  const timed = async (name, work) => {
    const from = performance.now();
    seen.operations++;
    try { return await work(); } catch (e) {
      if (e?.code === 'EPERM' || e?.code === 'EACCES') seen.refused.push(`${name} ${e.code}`);
      throw e;
    } finally { seen.slowest = Math.max(seen.slowest, performance.now() - from); }
  };
  for (const [name, value] of Object.entries(real)) if (typeof value === 'function') fsp[name] = async () => { seen.outside.push(name); throw missing(); };

  /** The place inside Chrome's folder, without the profile's name: '' the folder itself, '*' a name in it, and so on. */
  const place = (p) => {
    const steps = path.relative(chrome, String(p)).split(path.sep);
    if (steps[0] === '') return '';
    if (steps[0] === '..') return null;
    const from = steps.lastIndexOf(SETTINGS); // after a profile's name, or first: the root itself is tried as a profile too
    if (from < 0) return steps.length === 1 ? '*' : 'other';
    const rest = steps.slice(from);
    if (from > 1 || (rest.length > 1 && rest[1] !== id())) return 'other';
    return ['settings', 'storage', /^\d{1,15}\.log$/.test(rest[2]) ? 'log' : 'other'][rest.length - 1] ?? 'other';
  };
  const guard = (name, allowed) => (p, ...more) => {
    const at = place(p);
    if (at === null && name === 'lstat') return Promise.reject(missing()); // the other browsers' folders are not part of this
    if (!allowed.includes(at)) { seen.outside.push(name); return Promise.reject(missing()); }
    return timed(name, () => real[name](p, ...more));
  };
  fsp.realpath = (p) => {
    if (p === own) return real.realpath(p);
    return p === chrome ? timed('realpath', () => real.realpath(p)) : Promise.reject(missing());
  };
  const known = new Set(['Containers', 'Group Containers'].map((name) => path.join(homedir(), 'Library', name)));
  for (let at = chrome; !known.has(at); at = path.dirname(at)) known.add(at); // up to and with the root of the disk
  fsp.stat = (p, ...more) => {
    if (!known.has(p) || more.length > 0) { seen.outside.push('stat'); return Promise.reject(missing()); }
    return timed('stat', () => real.stat(p));
  };
  fsp.lstat = guard('lstat', ['', '*', 'settings', 'storage']);
  fsp.readdir = guard('readdir', ['', 'storage']);
  const open = guard('open', ['log']);
  fsp.open = async (p, flags, ...more) => {
    if (flags !== (FS.O_RDONLY | FS.O_NOFOLLOW | FS.O_NONBLOCK) || more.length > 0) { seen.outside.push('open for something else than reading'); throw missing(); }
    const handle = await open(p, flags);
    seen.opened++;
    const some = handle.read.bind(handle);
    handle.read = async (...a) => { const got = await timed('read', () => some(...a)); seen.bytes += got.bytesRead; return got; };
    return handle;
  };
}

// ── The judge ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The apps and programs above us, nearest first. The app that macOS asks on behalf of is normally among them. */
function startedBy() {
  const names = [];
  try {
    for (let pid = process.ppid, n = 0; pid > 1 && n < 30; n++) {
      const [, parent, command] = /^\s*(\d+)\s+(.*)$/.exec(execFileSync('/bin/ps', ['-o', 'ppid=', '-o', 'comm=', '-p', String(pid)], { encoding: 'utf8' }).trimEnd());
      names.push(/([^/]+\.app)\//.exec(command)?.[1] ?? path.basename(command));
      pid = Number(parent);
    }
  } catch { names.push('?'); }
  return [...new Set(names)].join(' < ');
}

function verdict(said, late) {
  const hangs = 'a file operation never answered. macOS is probably waiting for somebody to answer a dialog: look at the screen';
  if (said.access === undefined) return [2, `the reading process did not get started (${said.failed ?? 'no answer'})`];
  if (said.access === 'full') return [2, 'the program that started this has Full Disk Access, so a quiet run would prove nothing. Chrome\'s folder was not touched'];
  if (said.access !== 'none') return [2, `cannot tell whether this program has Full Disk Access (${said.access}). Chrome's folder was not touched`];
  if (!said.answers) return late && said.reading ? [1, hangs] : [2, `the reading process ended without an answer (${said.failed ?? 'no answer'})`];
  if (said.outside.length > 0) return [1, `the reader asked for something it should not: ${[...new Set(said.outside)].join(', ')}. It was refused here`];
  if (said.refused.length > 0) return [1, `macOS refused: ${[...new Set(said.refused)].join(', ')}`];
  if (said.answers.includes('timeout')) return [1, hangs];
  const odd = said.answers.filter((word) => !NORMAL.has(word));
  if (odd.length > 0) return [1, `the reader answered ${odd.join(', ')}`];
  if (said.opened === 0) return [2, 'our extension has no log in Chrome\'s standard folder on this machine'];
  if (said.bytes === 0) return [2, 'our extension\'s log is empty, so nothing was read'];
  if (said.slowest > ANSWERED_MS) return [2, 'one step was so slow that a busy disk and an answered dialog look the same. Run it again when the machine is quiet'];
  return [0, 'our own log was read without Full Disk Access, nothing was refused, and no step was slow enough for a dialog'];
}

async function judge() {
  if (process.platform !== 'darwin') return [2, 'this is about macOS'];
  if (!fs.existsSync(READER)) return [2, 'the reader is not there: set BMCP_P19_SERVER'];
  console.log(`P19 · Darwin ${release()} · node ${process.version} · reader sha256 ${createHash('sha256').update(fs.readFileSync(READER)).digest('hex').slice(0, 12)}`);
  console.log(`P19 · started by ${startedBy()}`);
  const child = spawn(process.execPath, [SELF, 'read'], { stdio: ['ignore', 'pipe', 'ignore'] });
  const said = {};
  let timer;
  const late = await new Promise((done) => {
    let text = '';
    timer = setTimeout(done, START_LIMIT_MS, true);
    child.once('error', () => done(false));
    child.once('close', () => done(false));
    child.stdout.setEncoding('utf8').on('data', (more) => {
      const lines = (text + more).split('\n');
      text = lines.pop();
      try { for (const line of lines) Object.assign(said, JSON.parse(line)); } catch { said.failed = 'an answer that is not JSON'; }
      if (said.answers) done(false);
      else if (said.reading) { clearTimeout(timer); timer = setTimeout(done, READ_LIMIT_MS + 15_000, true); }
    });
  });
  clearTimeout(timer);
  // It may hang in a file operation, and then it does not end by itself. Only this child is stopped, and we do not wait for it.
  child.kill('SIGKILL');
  child.stdout.destroy();
  child.unref();
  if (said.answers) console.log(`P19 · answers ${said.answers.join(', ')} · logs opened ${said.opened} · bytes read ${said.bytes} · lookups ${said.operations} · slowest ${Math.round(said.slowest)} ms`);
  return verdict(said, late);
}

if (process.argv[2] === 'read') {
  const tell = (what) => process.stdout.write(`${JSON.stringify(what)}\n`);
  try { await read(tell); } catch (e) { tell({ failed: String(e?.code ?? e?.name) }); }
} else {
  const [code, why] = await judge().catch((e) => [2, `this script failed: ${e?.code ?? e?.name}`]); // a fault here says nothing about macOS
  console.log(`P19 ${['GREEN', 'RED', 'NOT MEASURED'][code]}: ${why}`);
  process.exitCode = code;
}
