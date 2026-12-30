/**
 * «Gem i nøglering» (1.37, row 9.5): the server's end of browser_secret_to_keychain. It writes ONE item into the macOS keychain, and it
 * does that only through the runner below.
 *
 * Design: DESIGN-HEMMELIGHED-OVERDRAGELSE.md section 4 («Gem i nøglering», points 4-6), section 5 (A5, A8, P4) and section 7 (what is not built).
 *
 *  - The program is `security -i`, started with the fixed argument `-i` and nothing else. Every command goes on its standard input, so no
 *    command and no value stands among the arguments of a process (`ps` shows arguments to every program of the user).
 *  - The value goes in as hexadecimal text (`-X`), never as a plain argument: a line break, a space or a quote in the value cannot end or change
 *    the command. The value is carried as bytes here, and the buffers that hold it are overwritten when the write is done.
 *  - The item gets a fixed prefix in its service name (PRAEFIKS) and Browser MCP's creator code (`-c`). `-A` (any program may read the item without a
 *    prompt) is never used, and neither is `-T`.
 *  - «Replace» (`-U`) exists only for an item that already carries OUR creator code. An item with that name that does not carry it is never
 *    touched: the answer is exists-not-ours, and nothing is written. The creator code says who made the item, it is not a proof (any program of
 *    the user can write that code); it keeps Browser MCP from overwriting an item it did not make by itself. Measured on a real `security`
 *    (fund/6-9.5-security-maaling.md, 14/12): `find-generic-password -c` does NOT filter on the creator code, and `add-generic-password -U` overwrites
 *    ANY item of that name and gives it the new creator code. So «ours» is decided by reading `"crtr"<uint32>="BMCP"` in the answer of a plain find,
 *    right before the write; the flag `-c` is never trusted to select.
 *  - One command is one line of at most LINJE_MAKS characters (the line break included). `security -i` reads 4095 characters at a time (measured):
 *    a longer line is cut, the rest runs as another command, and the exit code is the last command's. A line that would be longer is refused before
 *    the program starts, and the longest value (VAERDI_MAKS_BYTES) is chosen so that it always fits, with the longest names and -U.
 *  - service and account have to match NAVN_MOENSTER, so a line break or a space in a name can never start another `security` command. The names are checked
 *    here again, right before the runner, whatever the caller did.
 *  - Outside macOS nothing is run: unsupported-platform.
 *
 * The runner is a function that gets the standard input as bytes and answers { status, ud, tekst, fejl }. The tests replace it with a stand-in that
 * records what it was given: nothing in the tests starts `security`. In production it is the real one (lavSecurityKoerer). No environment variable
 * and no switch changes which one is used; only code that runs inside this process can call saetKoerer.
 *
 * ⚠️ Unmeasured (design section 8): what `security -i` prints for a found item, for an item that is not there, and for a failed add. The words
 * below (IKKE_FUNDET, FUNDET, FEJL_ORD) are the ones `man security` and its usual output give. A text that matches none of them is «unclear»,
 * and unclear is never taken for «nothing there» or for «written»: the answer is then a refusal or an honest «could not confirm».
 */
import { spawn } from 'node:child_process';

export const PRAEFIKS = 'browser-mcp.';
export const OPHAVSKODE = 'BMCP';   // four characters, as `-c` wants
export const NAVN_MOENSTER = /^[A-Za-z0-9._-]{1,64}$/;
export const SECURITY_STI = '/usr/bin/security';   // absolute: a `security` earlier on PATH never gets the value
// The longest value in bytes. An add line holds the value as hex (2 characters a byte), and with the longest names and -U the rest of the line is
// 183 characters, so 1950 bytes make a line of 4083 characters: under LINJE_MAKS with room to spare (a test holds that sum).
export const VAERDI_MAKS_BYTES = 1950;
export const LINJE_MAKS = 4095;   // characters of one command including its line break: measured, a line of 4095 characters + the break gives an empty command after it and exit 0 whatever the command did

export const gyldigtNavn = (x) => typeof x === 'string' && NAVN_MOENSTER.test(x);

/** The names as they stand in the keychain: the service gets the prefix, the account stays as it is. */
export function fuldtNavn(service, account) {
  return { service: PRAEFIKS + service, account };
}

// ── The runner ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

const AFKORT = 65536;   // what is kept of the program's two outputs (they hold attribute lines, never the secret: nothing here asks `security` to print one)

/**
 * The real runner: `security -i`, the commands on standard input. Resolves, never rejects: { status, ud, tekst, fejl } - the exit code (null when it did
 * not finish), standard output, standard error, and a short fixed word for a failure to start or a timeout. None of it is passed on to the agent.
 */
export function lavSecurityKoerer({ spawnFn = spawn, sti = SECURITY_STI, fristMs = 15000 } = {}) {
  return (stdin) => new Promise((ok) => {
    let barn;
    try { barn = spawnFn(sti, ['-i'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }); } catch { ok({ status: null, ud: '', fejl: 'start-failed' }); return; }
    let ud = '', fejlTekst = '', fejl = '', faerdig = false;
    const slut = (status) => { if (faerdig) return; faerdig = true; clearTimeout(ur); ok({ status, ud, fejl: fejl || '', tekst: fejlTekst }); };
    const ur = setTimeout(() => { fejl = 'timeout'; try { barn.kill('SIGKILL'); } catch { /* gone already */ } slut(null); }, fristMs);
    ur.unref?.();
    barn.on('error', () => { fejl = fejl || 'start-failed'; slut(null); });
    barn.on('close', (kode) => slut(typeof kode === 'number' ? kode : null));
    barn.stdout?.on('data', (d) => { if (ud.length < AFKORT) ud += d.toString('utf8'); });
    barn.stderr?.on('data', (d) => { if (fejlTekst.length < AFKORT) fejlTekst += d.toString('utf8'); });
    barn.stdin?.on('error', () => {});
    try { barn.stdin.end(Buffer.from(stdin.buffer, stdin.byteOffset, stdin.length)); } catch { fejl = fejl || 'start-failed'; slut(null); }
  });
}

let aktivKoerer = null;     // null = the real runner
let aktivPlatform = null;   // null = this machine's
/** For tests that run the real server with a stand-in (a preload module): the runner, and optionally the platform it pretends to be on. null = back to real. */
export function saetKoerer(f, platform = null) {
  aktivKoerer = typeof f === 'function' ? f : null;
  aktivPlatform = typeof platform === 'string' ? platform : null;
}
const koerer = () => aktivKoerer || (aktivKoerer = lavSecurityKoerer());
export const platformNu = () => aktivPlatform || process.platform;

const kodTekst = (t) => new TextEncoder().encode(t);
const samlBytes = (...dele) => {
  const ud = new Uint8Array(dele.reduce((n, d) => n + d.length, 0));
  let i = 0;
  for (const d of dele) { ud.set(d, i); i += d.length; }
  return ud;
};
const HEX = new TextEncoder().encode('0123456789abcdef');
/** The bytes as hexadecimal ASCII, made byte by byte: the value never becomes a string here. */
function hexBytes(b) {
  const ud = new Uint8Array(b.length * 2);
  for (let i = 0; i < b.length; i++) { ud[2 * i] = HEX[b[i] >> 4]; ud[2 * i + 1] = HEX[b[i] & 15]; }
  return ud;
}

// ── What the program says ───────────────────────────────────────────────────────────────────────────────────────────────────

const IKKE_FUNDET = /could not be found in the keychain/i;
const FUNDET = /"acct"<blob>=|^\s*class:\s*"genp"/m;
// `security -i` ends every failed command with «<command>: returned <N>» (N is not 0) on standard error; «unable to convert» is what it says of a value it cannot read.
const FEJL_ORD = /already exists|could not|denied|failed|invalid|not allowed|User interaction|error|unable to|: returned (?:-\d+|[1-9]\d*)\b/i;

function laesFund(r) {
  const ud = String(r?.ud ?? '');
  const alt = ud + '\n' + String(r?.tekst ?? '');
  if (FUNDET.test(ud)) return 'found';
  if (IKKE_FUNDET.test(alt)) return 'none';
  return 'unclear';
}
// The creator code of a found item, as `find-generic-password` prints it among the attributes (measured: "crtr"<uint32>="ABCD"; an item without one
// shows <NULL>). The names cannot hold a quote, so the line cannot be made up by a name.
// Exactly one such line must be there (round 3, M1): none, or two or more, is not read («unclear») - a line of another field that was cut in front of the real one
// cannot make an item ours.
const CRTR = /^\s*"crtr"<uint32>=(.*)$/gm;

async function koerOrd(linje) {
  const stdin = kodTekst(linje + '\n');
  try { return await koerer()(stdin); } finally { stdin.fill(0); }
}

/**
 * Is there an item with this name, and is it ours? 'none' | 'ours' | 'foreign' | 'unclear'. Reads attributes only: nothing here asks for the value,
 * so the keychain asks the person nothing. A name that is not valid is refused here too: 'invalid'.
 */
export async function undersoeg(service, account) {
  if (!gyldigtNavn(service) || !gyldigtNavn(account)) return 'invalid';
  if (platformNu() !== 'darwin') return 'unsupported';
  const n = fuldtNavn(service, account);
  // One plain find, never `-c`: measured on a real `security`, `-c` does not select on the creator code, so an item of another program answers it too.
  const r = await koerOrd(`find-generic-password -s ${n.service} -a ${n.account}`);
  const fund = laesFund(r);
  if (fund === 'none') return 'none';
  if (fund !== 'found') return 'unclear';
  const koder = [...String(r?.ud ?? '').matchAll(CRTR)];
  if (koder.length !== 1) return 'unclear';   // an item, but the program did not say who made it (or said it twice): never taken for ours
  return koder[0][1].trim() === `"${OPHAVSKODE}"` ? 'ours' : 'foreign';
}

/**
 * Is this standard input one command that `security -i` reads whole and that cannot store a value other than the one given? null = yes, else the error code.
 * The line (with its break) may not be longer than LINJE_MAKS (K1/K2: the program cuts a longer line and runs the rest as another command), and the hex of -X
 * must have an even length (M2: an odd one is accepted and stores another value).
 */
export function linjeFejl(stdin) {
  if (!(stdin instanceof Uint8Array) || stdin.length > LINJE_MAKS) return 'value-too-long';
  let i = stdin.length;
  if (i > 0 && stdin[i - 1] === 0x0a) i--;
  let hex = 0;
  while (i > 0 && ((stdin[i - 1] >= 0x30 && stdin[i - 1] <= 0x39) || (stdin[i - 1] >= 0x61 && stdin[i - 1] <= 0x66))) { i--; hex++; }
  const foer = (k) => (i - k >= 0 ? String.fromCharCode(stdin[i - k]) : '');
  if (foer(1) === ' ' && foer(2) === 'X' && foer(3) === '-' && foer(4) === ' ' && (hex === 0 || hex % 2 === 1)) return 'secret-failed';
  return null;
}

/**
 * Writes the value. `vaerdi` is a Uint8Array (1-VAERDI_MAKS_BYTES bytes), taken over by this function and overwritten with zeros when it is done. `erstat` is
 * what the card showed (true = an item of ours was there and is replaced); the keychain is looked at again right before the write, and a state that
 * is not the one the person approved is refused (keychain-changed). Answers { ok: true, erstattet } or { ok: false, error } with a fixed code.
 */
export async function gem({ service, account, vaerdi, erstat }) {
  let hex = null, stdin = null;
  try {
    if (!gyldigtNavn(service) || !gyldigtNavn(account)) return { ok: false, error: 'invalid-keychain-name' };
    if (!(vaerdi instanceof Uint8Array) || vaerdi.length < 1) return { ok: false, error: 'secret-failed' };
    if (vaerdi.length > VAERDI_MAKS_BYTES) return { ok: false, error: 'value-too-long' };
    if (platformNu() !== 'darwin') return { ok: false, error: 'unsupported-platform' };
    const nu = await undersoeg(service, account);
    if (nu === 'foreign') return { ok: false, error: 'exists-not-ours' };
    if (nu === 'unclear') return { ok: false, error: 'keychain-unreadable' };
    if (nu !== (erstat === true ? 'ours' : 'none')) return { ok: false, error: 'keychain-changed' };
    const n = fuldtNavn(service, account);
    hex = hexBytes(vaerdi);
    stdin = samlBytes(kodTekst(`add-generic-password -s ${n.service} -a ${n.account} -c ${OPHAVSKODE}${erstat === true ? ' -U' : ''} -X `), hex, kodTekst('\n'));
    const lf = linjeFejl(stdin);   // before the program starts: a line it would cut, or a hex it would misread
    if (lf) return { ok: false, error: lf };
    const r = await koerer()(stdin);
    const alt = String(r?.ud ?? '') + '\n' + String(r?.tekst ?? '');
    if (r && r.status !== null && r.status !== 0) return { ok: false, error: /already exists/i.test(alt) ? 'keychain-changed' : 'keychain-write-failed' };
    if (FEJL_ORD.test(alt)) return { ok: false, error: /already exists/i.test(alt) ? 'keychain-changed' : 'keychain-write-failed' };
    // The program said nothing wrong. Look for the item itself before «saved» is said (the exit code of `-i` is not trusted alone).
    const efter = await undersoeg(service, account);
    // An existing item's attributes cannot confirm that -U changed its value. Do not read the
    // password back (that would add a keychain access prompt); report the existing uncertainty.
    if (erstat === true || efter !== 'ours' || !r || r.status !== 0 || r.fejl) return { ok: false, error: 'keychain-write-unverified' };
    return { ok: true, erstattet: erstat === true };
  } finally {
    vaerdi?.fill?.(0); hex?.fill(0); stdin?.fill(0);
  }
}

/**
 * Does this label (the extension's `field`) carry a part of the value? True when the label and the value share 8 bytes in a row (a shorter value: all of it), or
 * the label is 6 or more bytes and sits inside the value. It is tested twice (F1/F2, and F1k in round 3): with spaces and control characters left out of both,
 * and with only letters and digits left, in lower case (a hex key written in capitals, groups with a hyphen, NBSP or a zero-width character between the groups
 * do not hide it; the second reading needs 6 or more of them in both). The label goes to the agent, so it may not hold the key; the extension makes the same
 * test before it answers, this is the server's own, for an extension that does not.
 * Works on bytes: the value never becomes a string here. The copies it makes of the value are overwritten. (The lower case of a letter above ASCII is not
 * made on the value, so a key of such letters that is written with another case in the label is not caught by the second reading; the first one still is.)
 */
export function etiketDelerVaerdi(tekst, vaerdi) {
  const gammel = (b) => { const u = new Uint8Array(b.length); let n = 0; for (const x of b) if (x > 0x20 && x !== 0x7f) u[n++] = x; return u.subarray(0, n); };
  const alnum = (x) => (x >= 0x30 && x <= 0x39) || (x >= 0x61 && x <= 0x7a);
  const ny = (b) => { const u = new Uint8Array(b.length); let n = 0; for (const x of b) { const y = x >= 0x41 && x <= 0x5a ? x + 0x20 : x; if (y >= 0x80 || alnum(y)) u[n++] = y; } return u.subarray(0, n); };
  const delt = (t, v, minimum) => {
    if (v.length < minimum || t.length < minimum) return false;
    const tb = Buffer.from(t.buffer, t.byteOffset, t.length), vb = Buffer.from(v.buffer, v.byteOffset, v.length);
    if (tb.includes(vb)) return true;
    if (t.length >= 6 && vb.includes(tb)) return true;
    const k = Math.min(8, v.length);
    for (let i = 0; i + k <= v.length; i++) if (tb.includes(vb.subarray(i, i + k))) return true;
    return false;
  };
  const raa = Buffer.from(String(tekst ?? ''), 'utf8');
  const sproeg = Buffer.from(String(tekst ?? '').replace(/[^\p{L}\p{N}]/gu, ''), 'utf8');   // the lower case is made by `ny`, on both sides
  const t1 = gammel(raa), v1 = gammel(vaerdi), t2 = ny(sproeg), v2 = ny(vaerdi);
  try {
    return delt(t1, v1, 1) || delt(t2, v2, 6);
  } finally { t1.fill(0); v1.fill(0); t2.fill(0); v2.fill(0); }
}

/**
 * The length in characters (code points) of a UTF-8 value, and its last four characters when it has at least `sidsteFra` of them (else null), read from the
 * bytes: the whole value never becomes a string.
 */
export function tegnInfo(b, sidsteFra = 20) {
  let laengde = 0;
  for (const x of b) if ((x & 0xc0) !== 0x80) laengde++;
  if (laengde < sidsteFra) return { laengde, sidste4: null };
  let i = b.length, tegn = 0;
  while (i > 0 && tegn < 4) { i--; if ((b[i] & 0xc0) !== 0x80) tegn++; }
  return { laengde, sidste4: new TextDecoder('utf-8').decode(b.subarray(i)) };
}
