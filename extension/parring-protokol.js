/**
 * Parringens protokol (#188, del 2a): det som serveren og udvidelsen skal have helt ens.
 *
 * Kun WebCrypto (`globalThis.crypto.subtle`) og rene sprogfunktioner: ingen Node-moduler, ingen Buffer, ingen process. Det er
 * hele pointen, for den SAMME fil importeres af serveren (mcp-server/parring.js) og skal kunne indlaeses i udvidelsen (offscreen-
 * dokumentet og popuppen). Filen er et ES-modul: `<script type="module">` eller en dynamisk indlaesning. Den ligger i extension/ og i en
 * byte-tro kopi i mcp-server/extension/ (release-coherence holder dem ens).
 *
 * Designet er DESIGN-PARRING-188.md (3. udgave), afsnit 4.2 (parringen) og 4.4 (udfordring og svar):
 *  - Alt, der gaar ind i en MAC eller en noegleudledning, kodes med laengdepraefiks (`kod`), saa to forskellige feltlister aldrig
 *    giver de samme bytes ("ab"+"c" er ikke "a"+"bc").
 *  - K er en HKDF-grundnoegle (ikke en HMAC-noegle): haandtrykkets HMAC-noegle K_hs afledes af den med maerket
 *    «browser-mcp handshake v1», og raekke 230's sessionsnoegle med «browser-mcp session v1» (delskive 2.5k, se bunden af filen:
 *    afledSessionsnoegle, krypterVaerdi, dekrypterVaerdi). De to noegler har hver sit maerke og hver sin type (HMAC / AES-GCM).
 *  - Hvert bevis staar paa begge sides port, instans, server-id og begge nonces. Naar en mellemmand videresender et haandtryk til
 *    en anden port, passer beviset ikke.
 *  - Sammenligning af beviser sker i konstant tid (`crypto.subtle.verify`).
 */

export const PROTOKOL_VERSION = 1;
export const MAERKE_HAANDTRYK = 'browser-mcp handshake v1';
export const MAERKE_PARRING = 'browser-mcp pair v1';
// Den lokale vej (1.35.1): hemmeligheden er skrevet i udvidelsens eget lager og laest derfra af serveren. Eget
// maerke, saa et bevis fra den lokale vej aldrig kan bruges paa kodens vej, eller omvendt.
export const MAERKE_PARRING_LOKAL = 'browser-mcp pair local v1';
// Row 230's session key (slice 2.5k). It is derived by afledSessionsnoegle only; afledNoegle (the HMAC route) still refuses this
// label, so the handshake key and the session key can never be the same key or even the same key type.
export const MAERKE_SESSION = 'browser-mcp session v1';

// Crockford-base32: ingen I, L, O, U. 32 tegn, saa ét tilfaeldigt byte & 31 er ensartet fordelt.
export const KODE_ALFABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const KODE_TEGN = 12;   // 12 x 5 bit = 60 bit

const tekstTilBytes = (t) => new TextEncoder().encode(t);

function kryptering() {
  const c = globalThis.crypto;
  if (!c || !c.subtle || typeof c.getRandomValues !== 'function') throw new Error('WebCrypto is not available');
  return c;
}

/** Tilfaeldige bytes fra den kryptografiske kilde. */
export function tilfaeldige(n) {
  const b = new Uint8Array(n);
  kryptering().getRandomValues(b);
  return b;
}

// ── Kodning ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Saetter bytes sammen til ét. */
export function saml(...dele) {
  const alt = new Uint8Array(dele.reduce((n, d) => n + d.length, 0));
  let i = 0;
  for (const d of dele) { alt.set(d, i); i += d.length; }
  return alt;
}

/**
 * Felter med laengdepraefiks: hvert felt er 4 bytes (big endian) laengde og saa bytene. Tekst kodes som UTF-8, et heltal som sin
 * decimale tekst (porten), en Uint8Array som den er. Alt andet er en programmeringsfejl og kaster.
 */
export function kod(...felter) {
  const dele = [];
  for (const f of felter) {
    let b;
    if (f instanceof Uint8Array) b = f;
    else if (typeof f === 'string') b = tekstTilBytes(f);
    else if (typeof f === 'number' && Number.isInteger(f) && f >= 0) b = tekstTilBytes(String(f));
    else throw new Error('a field must be a string, a byte array or a whole number');
    const laengde = new Uint8Array(4);
    new DataView(laengde.buffer).setUint32(0, b.length);
    dele.push(laengde, b);
  }
  return saml(...dele);
}

/** base64url uden udfyldning: det, der staar i JSON-beskederne. */
export function tilB64u(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Tilbage til bytes. Giver null for alt, der ikke er rent base64url (eller ikke har den forventede laengde, hvis den er givet). */
export function fraB64u(tekst, laengde = null) {
  if (typeof tekst !== 'string' || tekst.length > 4096 || !/^[A-Za-z0-9_-]*$/.test(tekst) || tekst.length % 4 === 1) return null;
  let b;
  try {
    const s = atob(tekst.replace(/-/g, '+').replace(/_/g, '/'));
    b = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  } catch { return null; }
  // Streng: en tekst, der ikke er den kanoniske kodning af sine bytes (loese sidste bits), afvises.
  if (tilB64u(b) !== tekst) return null;
  return laengde !== null && b.length !== laengde ? null : b;
}

export function hex(bytes) {
  return Array.from(bytes, (x) => x.toString(16).padStart(2, '0')).join('');
}

/** Konstant tid for lige lange felter; ulige laengde giver false med det samme (laengden er ikke hemmelig). */
export function konstantLig(a, b) {
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array) || a.length !== b.length) return false;
  let forskel = 0;
  for (let i = 0; i < a.length; i++) forskel |= a[i] ^ b[i];
  return forskel === 0;
}

/** En nonce: 128 bit fra den kryptografiske kilde, ny for hver forbindelse. */
export function lavNonce() { return tilfaeldige(16); }

export const gyldigInstans = (v) => typeof v === 'string' && /^[0-9a-f]{16}$/.test(v);
export const gyldigServerId = (v) => typeof v === 'string' && /^[0-9a-f]{32}$/.test(v);

// ── Nogler ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Et engangs-noeglepar (ECDH P-256). Den private del kan ikke tages ud; den offentlige er 65 bytes (ukomprimeret punkt). */
export async function lavNoeglepar() {
  const { subtle } = kryptering();
  const par = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  const offentlig = new Uint8Array(await subtle.exportKey('raw', par.publicKey));
  return { privat: par.privateKey, offentlig };
}

/** ECDH-hemmeligheden (32 bytes). Et punkt, der ikke ligger paa kurven, faar importKey til at kaste. */
export async function ecdhHemmelighed(privat, andenOffentlig) {
  const { subtle } = kryptering();
  if (!(andenOffentlig instanceof Uint8Array) || andenOffentlig.length !== 65 || andenOffentlig[0] !== 4) {
    throw new Error('the public key is not an uncompressed P-256 point');
  }
  const pub = await subtle.importKey('raw', andenOffentlig, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  return new Uint8Array(await subtle.deriveBits({ name: 'ECDH', public: pub }, privat, 256));
}

/** K som HKDF-grundnoegle, der ikke kan tages ud igen. Bruges baade af serveren (fra filen) og af udvidelsen (fra IndexedDB). */
export function importerK(kBytes) {
  if (!(kBytes instanceof Uint8Array) || kBytes.length !== 32) throw new Error('K must be 32 bytes');
  return kryptering().subtle.importKey('raw', kBytes, 'HKDF', false, ['deriveBits', 'deriveKey']);
}

/**
 * Afleder en HMAC-noegle af K med et maerke. Kun haandtrykkets maerke findes her. Sessionsmaerket afvises bevidst: sessionsnoeglen er
 * en AES-GCM-noegle og afledes af afledSessionsnoegle, saa en HMAC-noegle aldrig kan blive til sessionsnoeglen (eller omvendt).
 */
export function afledNoegle(kKey, maerke) {
  if (maerke !== MAERKE_HAANDTRYK) throw new Error('this label is reserved or unknown');
  return kryptering().subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: tekstTilBytes(maerke) },
    kKey, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign', 'verify']);
}

export const afledHaandtryksnoegle = (kKey) => afledNoegle(kKey, MAERKE_HAANDTRYK);

// ── MAC'er ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

export async function macOver(hsNoegle, ...felter) {
  return new Uint8Array(await kryptering().subtle.sign('HMAC', hsNoegle, kod(...felter)));
}

/** Tjekker en MAC i konstant tid (subtle.verify). En MAC af forkert laengde er aldrig gyldig. */
export async function macGyldig(hsNoegle, mac, ...felter) {
  if (!(mac instanceof Uint8Array) || mac.length !== 32) return false;
  return kryptering().subtle.verify('HMAC', hsNoegle, mac, kod(...felter));
}

// 4.4: mac_s = HMAC(K_hs, "server" || v1 || server_id || port || instance || nonce_e || nonce_s), og mac_e med "extension".
// `port` er den port, SIDEN SELV mener forbindelsen bruger: serveren sin lytteport, udvidelsen den port den forbandt til.
function haandtrykFelter(rolle, f) {
  return [rolle, 'v' + PROTOKOL_VERSION, f.serverId, f.port, f.instans, f.nonceE, f.nonceS];
}
export const serverBevis = (hs, f) => macOver(hs, ...haandtrykFelter('server', f));
export const udvidelsesBevis = (hs, f) => macOver(hs, ...haandtrykFelter('extension', f));
export const tjekServerBevis = (hs, mac, f) => macGyldig(hs, mac, ...haandtrykFelter('server', f));
export const tjekUdvidelsesBevis = (hs, mac, f) => macGyldig(hs, mac, ...haandtrykFelter('extension', f));

// ── Parringen (4.2) ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Udskriften: protokolversion, porten (hver side saetter sin egen ind), instans, server-id, begge nonces og begge offentlige
 * nogler. Begge sider skal komme frem til de samme bytes, ellers fejler beviset.
 */
export function parringsUdskrift(f) {
  return kod('v' + PROTOKOL_VERSION, f.serverId, f.port, f.instans, f.nonceE, f.nonceS, f.pubE, f.pubS);
}

/** K = HKDF(ikm = ECDH, salt = koden, info = "browser-mcp pair v1" || udskrift). Koden er den kanoniske tekst (normaliserKode). */
export async function parringsNoegle(ecdh, kanoniskKode, udskrift, maerke = MAERKE_PARRING) {
  const { subtle } = kryptering();
  const ikm = await subtle.importKey('raw', ecdh, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: tekstTilBytes(kanoniskKode), info: kod(maerke, udskrift) }, ikm, 256));
}

// Parringens tre beviser: server (pair_proof), udvidelse (pair_confirm) og kvittering (pair_ok). Hver har sit eget maerke, og de
// senere daekker de tidligere, saa ingen af dem kan bruges i en andens sted.
export const ROLLE_PAR_SERVER = 'pair-server';
export const ROLLE_PAR_UDVIDELSE = 'pair-extension';
export const ROLLE_PAR_KVITTERING = 'pair-ok';
const ROLLER = new Set([ROLLE_PAR_SERVER, ROLLE_PAR_UDVIDELSE, ROLLE_PAR_KVITTERING]);
function parFelter(rolle, udskrift, tidligere) {
  if (!ROLLER.has(rolle)) throw new Error('unknown pairing role');
  return [rolle, udskrift, ...tidligere];
}
export const parMac = async (hs, rolle, udskrift, ...tidligere) => macOver(hs, ...parFelter(rolle, udskrift, tidligere));
export const tjekParMac = async (hs, mac, rolle, udskrift, ...tidligere) => macGyldig(hs, mac, ...parFelter(rolle, udskrift, tidligere));

// ── Koden ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** En engangskode paa 12 tegn Crockford-base32 (60 bit) fra den kryptografiske kilde. Kanonisk form, uden bindestreger. */
export function lavParringskode() {
  const b = tilfaeldige(KODE_TEGN);
  let k = '';
  for (const x of b) k += KODE_ALFABET[x & 31];
  return k;
}

/** Det brugeren ser: XXXX-XXXX-XXXX. */
export const formaterKode = (kanonisk) => `${kanonisk.slice(0, 4)}-${kanonisk.slice(4, 8)}-${kanonisk.slice(8, 12)}`;

/** Det brugeren har indsat, til den kanoniske kode. Store og smaa bogstaver, bindestreger og mellemrum er lige gyldige, og O, I og L
 *  laeses som 0, 1 og 1 (Crockford). Alt andet end 12 tegn af alfabetet giver null. */
export function normaliserKode(tekst) {
  if (typeof tekst !== 'string' || tekst.length > 64) return null;
  const k = tekst.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (k.length !== KODE_TEGN) return null;
  for (const c of k) if (!KODE_ALFABET.includes(c)) return null;
  return k;
}

// ── Session key and sealed values (row 230, slice 2.5k) ─────────────────────────────────────────────────────────────────────
//
// Design: DESIGN-HEMMELIGHED-OVERDRAGELSE.md section 3 item 1 (":34-43": "the value encrypted with the pairing key") and P1-P3 in
// section 5; DESIGN-PARRING-188.md 4.5 and 4.8 (the label «browser-mcp session v1», derived from K like the handshake key).
//
//  - The session key is AES-256-GCM (the only authenticated cipher WebCrypto has), derived from the same K as the handshake key
//    but with its own HKDF info string, so the two keys are unrelated. It is not extractable.
//  - Every value gets its own random 96-bit nonce, generated in here; a caller cannot pass one. Random nonces make a repeat very
//    unlikely, not impossible (NIST SP 800-38D 8.3 caps random-nonce use at 2^32 calls per key). Nothing in here counts or limits
//    the number of SEALS, across connections or directions: that stays a limit of how the session key is used (one key object per
//    connection, a handful of human-approved values), not something this module enforces.
//  - Additional authenticated data = label, protocol version, the SENDER's role and a caller-chosen binding (the request id, see
//    design A6). A sealed value therefore cannot be replayed under another request. The role is only checked against what the
//    RECEIVER passes in: the receiver must choose the expected sender role itself (the server opens with the extension's role, the
//    extension with the server's), never take it from the message. The role in the authenticated data does not replace that choice.
//  - Strings (the value, the binding) must be well-formed Unicode: a lone surrogate would be silently turned into U+FFFD by the
//    UTF-8 encoder, so it is refused instead. A byte array is taken as it is.
//  - Opening is strict: the envelope must have exactly the expected fields, the right label and version, a 12-byte nonce and a
//    ciphertext of a sane length. Every field is read ONCE, up front, and only those local copies are used from then on (checking,
//    decrypting, recording), so an envelope object that changes while the decryption is waiting cannot change what is recorded.
//    Anything else throws a fixed message that never contains the value. A failed open returns nothing and records nothing.
//  - An envelope opens at most once per session key object (a replayed envelope throws). That state lives as long as the key
//    object, so a caller derives the session key ONCE per connection and keeps it; it must not re-derive it per call. Re-deriving
//    from the same K gives the same key material, so it is not a key rotation. The limit of 1024 counts OPENINGS (the size of the
//    replay record), not seals. The key must come from afledSessionsnoegle in this realm: a key from anywhere else is refused.

/** The sender's role is part of what is authenticated. The receiver passes the sender role it expects; it never reads it from the message. */
export const ROLLE_VAERDI_UDVIDELSE = 'value-extension';
export const ROLLE_VAERDI_SERVER = 'value-server';
const VAERDI_ROLLER = new Set([ROLLE_VAERDI_UDVIDELSE, ROLLE_VAERDI_SERVER]);

export const VAERDI_NONCE_BYTES = 12;
export const VAERDI_TAG_BYTES = 16;
// 2048 bytes keeps the base64url text of the ciphertext well under the 4096 characters that fraB64u accepts.
export const VAERDI_MAKS_BYTES = 2048;
const BINDELSE_MAKS_TEGN = 128;
const MAKS_AABNEDE = 1024;

// Every session key made by afledSessionsnoegle, with the set of nonces it has already opened (the replay guard).
const sessionsnoegler = new WeakMap();

/** The session key: AES-256-GCM from K with the info string «browser-mcp session v1». Derive it once per connection and keep it. */
export async function afledSessionsnoegle(kKey) {
  if (!kKey || !kKey.algorithm || kKey.algorithm.name !== 'HKDF') throw new Error('the session key is derived from K, an HKDF key');
  const noegle = await kryptering().subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: tekstTilBytes(MAERKE_SESSION) },
    kKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  sessionsnoegler.set(noegle, new Set());
  return noegle;
}

function aabnedeNonces(noegle) {
  const set = sessionsnoegler.get(noegle);
  if (!set) throw new Error('not a session key');
  return set;
}

// A lone UTF-16 surrogate (not part of a pair). TextEncoder turns it into U+FFFD without an error, which would change the value
// or the binding silently. Written out here, instead of String.prototype.isWellFormed, so one code path runs in every runtime
// the module is loaded in (server and extension) and the test exercises exactly that path.
const LOES_SURROGAT = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function vaerdiAad(rolle, bindelse) {
  if (!VAERDI_ROLLER.has(rolle)) throw new Error('unknown value role');
  if (typeof bindelse !== 'string' || bindelse.length < 1 || bindelse.length > BINDELSE_MAKS_TEGN) {
    throw new Error('the binding must be 1 to 128 characters');
  }
  if (LOES_SURROGAT.test(bindelse)) throw new Error('the binding is not well-formed Unicode text');
  return kod(MAERKE_SESSION, 'v' + PROTOKOL_VERSION, rolle, bindelse);
}

/**
 * Seals a value for the paired party. `rolle` is the SENDER's role (ROLLE_VAERDI_UDVIDELSE or ROLLE_VAERDI_SERVER), `bindelse` the
 * request the value belongs to, `vaerdi` a string or a byte array of 1 to 2048 bytes (an empty value is refused). A string must be
 * well-formed Unicode (a lone surrogate is refused, never replaced). The nonce is random and made in here; seals are not counted.
 * Returns a plain object of strings, safe to put in a JSON message: { v, mk, n, c }.
 */
export async function krypterVaerdi(sessNoegle, rolle, bindelse, vaerdi) {
  aabnedeNonces(sessNoegle);
  const aad = vaerdiAad(rolle, bindelse);
  if (typeof vaerdi === 'string' && LOES_SURROGAT.test(vaerdi)) throw new Error('the value is not well-formed Unicode text');
  const klar = typeof vaerdi === 'string' ? tekstTilBytes(vaerdi) : vaerdi;
  if (!(klar instanceof Uint8Array)) throw new Error('the value must be a string or a byte array');
  if (klar.length < 1 || klar.length > VAERDI_MAKS_BYTES) throw new Error('the value must be 1 to 2048 bytes');
  const nonce = tilfaeldige(VAERDI_NONCE_BYTES);
  const chiffer = new Uint8Array(await kryptering().subtle.encrypt(
    { name: 'AES-GCM', iv: nonce, additionalData: aad, tagLength: VAERDI_TAG_BYTES * 8 }, sessNoegle, klar));
  return { v: PROTOKOL_VERSION, mk: MAERKE_SESSION, n: tilB64u(nonce), c: tilB64u(chiffer) };
}

/**
 * Opens a sealed value. `rolle` is the SENDER's role that the RECEIVER expects (chosen by the caller, never read from the message),
 * `bindelse` the request the caller expects the value for. Returns the value as bytes (so the caller can overwrite them with zeros
 * when done); never an empty array. Throws, with a fixed text that does not contain the value, for a wrong key, role, binding,
 * label, version, field, length or byte, and for an envelope that was already opened.
 */
export async function dekrypterVaerdi(sessNoegle, rolle, bindelse, kuvert) {
  const set = aabnedeNonces(sessNoegle);
  const aad = vaerdiAad(rolle, bindelse);
  if (!kuvert || typeof kuvert !== 'object' || Array.isArray(kuvert) || Object.keys(kuvert).sort().join(',') !== 'c,mk,n,v') {
    throw new Error('the sealed value is malformed');
  }
  // Each field is read exactly once. Everything below, including the check and the record after the await, uses only these locals:
  // a getter, a proxy or a caller that changes `kuvert` while the decryption waits cannot change what was authenticated.
  const { v, mk, n, c } = kuvert;
  if (v !== PROTOKOL_VERSION) throw new Error('the sealed value has an unsupported version');
  if (mk !== MAERKE_SESSION) throw new Error('the sealed value has the wrong label');
  const nonce = fraB64u(n, VAERDI_NONCE_BYTES);
  const chiffer = fraB64u(c);
  if (!nonce || !chiffer || chiffer.length < VAERDI_TAG_BYTES + 1 || chiffer.length > VAERDI_MAKS_BYTES + VAERDI_TAG_BYTES) {
    throw new Error('the sealed value has the wrong length');
  }
  if (set.has(n)) throw new Error('the sealed value was already used');
  let klar;
  try {
    klar = new Uint8Array(await kryptering().subtle.decrypt(
      { name: 'AES-GCM', iv: nonce, additionalData: aad, tagLength: VAERDI_TAG_BYTES * 8 }, sessNoegle, chiffer));
  } catch { throw new Error('the sealed value could not be authenticated'); }
  // Check and record in one synchronous step: two calls with the same envelope cannot both get past it.
  // The empty check cannot be reached while the length check above holds (a ciphertext of at least tag + 1 byte opens to at least
  // 1 byte); it stays so that "never an empty result" does not depend on a check far away.
  if (klar.length === 0) throw new Error('the sealed value is empty');
  if (set.has(n)) { klar.fill(0); throw new Error('the sealed value was already used'); }
  if (set.size >= MAKS_AABNEDE) { klar.fill(0); throw new Error('this session key has opened too many values; derive a new one'); }
  set.add(n);
  return klar;
}
