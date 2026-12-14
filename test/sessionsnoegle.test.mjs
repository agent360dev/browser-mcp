/**
 * Row 2.5k: the session key and sealed values in extension/parring-protokol.js (row 230's key, built before "Godkend login").
 *
 * Design: DESIGN-HEMMELIGHED-OVERDRAGELSE.md section 3 item 1 and P1-P3 ("the value encrypted with the pairing key"),
 * DESIGN-PARRING-188.md 4.5 and 4.8 (label «browser-mcp session v1», derived from K like the handshake key).
 *
 * The module only uses WebCrypto. Here it is checked against Node's OWN crypto (node:crypto), written independently of the module:
 * the same K must give the same session key (HKDF with the session info string), and an envelope sealed by one side must be opened
 * by the other. A mistake in the info string, the additional data or the nonce size is then not hidden by both sides sharing the
 * same faulty code.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createCipheriv, createDecipheriv, createHmac, hkdfSync } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as P from '../extension/parring-protokol.js';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const enc = (t) => Buffer.from(t, 'utf8');
const SESSION_INFO = 'browser-mcp session v1';
const HANDSHAKE_INFO = 'browser-mcp handshake v1';
// Independent encoding of the additional data: 4 bytes length (big endian) + bytes, per field.
const lp = (...felter) => Buffer.concat(felter.flatMap((f) => {
  const b = enc(f);
  const l = Buffer.alloc(4); l.writeUInt32BE(b.length);
  return [l, b];
}));
const aadFor = (rolle, bindelse) => lp(SESSION_INFO, 'v1', rolle, bindelse);
const nodeNoegle = (k, info) => Buffer.from(hkdfSync('sha256', k, Buffer.alloc(0), info, 32));

async function nyNoegle() {
  const K = P.tilfaeldige(32);
  return { K, kKey: await P.importerK(K), sess: await P.afledSessionsnoegle(await P.importerK(K)) };
}
const UDV = P.ROLLE_VAERDI_UDVIDELSE, SRV = P.ROLLE_VAERDI_SERVER;
const tekst = (bytes) => new TextDecoder().decode(bytes);

function nodeSeal(noegle, aad, klar, nonce = P.tilfaeldige(12)) {
  const c = createCipheriv('aes-256-gcm', noegle, nonce, { authTagLength: 16 });
  c.setAAD(aad);
  const ct = Buffer.concat([c.update(klar), c.final()]);
  return { v: 1, mk: SESSION_INFO, n: P.tilB64u(nonce), c: P.tilB64u(Buffer.concat([ct, c.getAuthTag()])) };
}
function nodeOpen(noegle, aad, kuvert) {
  const alt = Buffer.from(P.fraB64u(kuvert.c));
  const d = createDecipheriv('aes-256-gcm', noegle, Buffer.from(P.fraB64u(kuvert.n, 12)), { authTagLength: 16 });
  d.setAAD(aad);
  d.setAuthTag(alt.subarray(alt.length - 16));
  return Buffer.concat([d.update(alt.subarray(0, alt.length - 16)), d.final()]);
}
const aendrede = (kuvert, felt, i) => {
  const b = P.fraB64u(kuvert[felt]);
  b[i] ^= 1;
  return { ...kuvert, [felt]: P.tilB64u(b) };
};

test('round trip: a value sealed by one side opens on the other, in both directions, for strings and bytes', async () => {
  const { sess } = await nyNoegle();
  for (const rolle of [UDV, SRV]) {
    const k1 = await P.krypterVaerdi(sess, rolle, 'req-1', 'ABC-123 ÆØÅ');
    assert.equal(tekst(await P.dekrypterVaerdi(sess, rolle, 'req-1', k1)), 'ABC-123 ÆØÅ');
    const rå = P.tilfaeldige(40);
    const k2 = await P.krypterVaerdi(sess, rolle, 'req-2', rå);
    assert.deepEqual(await P.dekrypterVaerdi(sess, rolle, 'req-2', k2), rå);
  }
  // A one-byte value and the largest value both work; the envelope is plain strings (safe to put in JSON).
  const en = await P.krypterVaerdi(sess, UDV, 'req-3', 'x');
  assert.equal(tekst(await P.dekrypterVaerdi(sess, UDV, 'req-3', en)), 'x');
  const stor = P.tilfaeldige(P.VAERDI_MAKS_BYTES);
  const kStor = await P.krypterVaerdi(sess, SRV, 'req-4', stor);
  assert.deepEqual(JSON.parse(JSON.stringify(kStor)), kStor);
  assert.deepEqual(await P.dekrypterVaerdi(sess, SRV, 'req-4', kStor), stor);
  assert.deepEqual(Object.keys(kStor).sort(), ['c', 'mk', 'n', 'v']);
  assert.equal(kStor.mk, P.MAERKE_SESSION);
  assert.equal(kStor.v, P.PROTOKOL_VERSION);
});

test('the session key is HKDF(K, empty salt, info "browser-mcp session v1"): the module and node:crypto agree', async () => {
  const { K, sess } = await nyNoegle();
  assert.equal(P.MAERKE_SESSION, SESSION_INFO);
  // The key itself: AES-256-GCM, cannot be taken out, can only seal and open.
  assert.equal(sess.algorithm.name, 'AES-GCM');
  assert.equal(sess.algorithm.length, 256);
  assert.equal(sess.extractable, false);
  assert.deepEqual([...sess.usages].sort(), ['decrypt', 'encrypt']);
  await assert.rejects(globalThis.crypto.subtle.exportKey('raw', sess));
  const aad = aadFor(UDV, 'req-x');
  // Sealed by the module, opened by node with the independently derived key ...
  const fraModul = await P.krypterVaerdi(sess, UDV, 'req-x', 'one-time-code');
  assert.equal(nodeOpen(nodeNoegle(K, SESSION_INFO), aad, fraModul).toString('utf8'), 'one-time-code');
  // ... and sealed by node, opened by the module. The nonce is 12 bytes and the tag 16.
  const fraNode = nodeSeal(nodeNoegle(K, SESSION_INFO), aad, enc('from-node'));
  assert.equal(tekst(await P.dekrypterVaerdi(sess, UDV, 'req-x', fraNode)), 'from-node');
  assert.equal(P.fraB64u(fraModul.n).length, 12);
  assert.equal(P.fraB64u(fraModul.c).length, 'one-time-code'.length + 16);
});

test('two derivations from the same secret with different labels give different keys', async () => {
  const { K, kKey, sess } = await nyNoegle();
  assert.notEqual(SESSION_INFO, HANDSHAKE_INFO);
  assert.notDeepEqual(nodeNoegle(K, SESSION_INFO), nodeNoegle(K, HANDSHAKE_INFO));
  // The handshake key, in the module, is exactly HKDF(K, handshake info) as an HMAC key and nothing else.
  const hs = await P.afledHaandtryksnoegle(kKey);
  const bevis = Buffer.from(await P.macOver(hs, 'x'));
  assert.deepEqual(bevis, createHmac('sha256', nodeNoegle(K, HANDSHAKE_INFO)).update(P.kod('x')).digest());
  assert.notDeepEqual(bevis, createHmac('sha256', nodeNoegle(K, SESSION_INFO)).update(P.kod('x')).digest());
  // Even if the handshake key MATERIAL were used as an AES key by someone, the session key does not open what it seals.
  const medHaandtryksmateriale = nodeSeal(nodeNoegle(K, HANDSHAKE_INFO), aadFor(UDV, 'req-y'), enc('x-value'));
  await assert.rejects(P.dekrypterVaerdi(sess, UDV, 'req-y', medHaandtryksmateriale), /authenticated/);
  // The session key from another K is another key.
  const anden = await nyNoegle();
  const k = await P.krypterVaerdi(sess, UDV, 'req-y', 'for-the-first-key');
  await assert.rejects(P.dekrypterVaerdi(anden.sess, UDV, 'req-y', k), /authenticated/);
});

test('the handshake key cannot seal or open a session value, and the HMAC route still refuses the session label', async () => {
  const { kKey, sess } = await nyNoegle();
  const hs = await P.afledHaandtryksnoegle(kKey);
  const k = await P.krypterVaerdi(sess, UDV, 'req-h', 'secret-value');
  await assert.rejects(P.dekrypterVaerdi(hs, UDV, 'req-h', k), /not a session key/);
  await assert.rejects(P.krypterVaerdi(hs, UDV, 'req-h', 'secret-value'), /not a session key/);
  await assert.rejects(P.afledSessionsnoegle(hs), /HKDF/);          // an HMAC key is not K
  assert.throws(() => P.afledNoegle(kKey, P.MAERKE_SESSION), /reserved/);
  assert.throws(() => P.afledNoegle(kKey, 'other'), /reserved|unknown/);
  // A key that did not come from afledSessionsnoegle is refused, even when it is an AES-GCM key of the right size.
  const fremmed = await globalThis.crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  await assert.rejects(P.krypterVaerdi(fremmed, UDV, 'req-h', 'secret-value'), /not a session key/);
  await assert.rejects(P.dekrypterVaerdi(fremmed, UDV, 'req-h', k), /not a session key/);
  for (const dum of [null, undefined, 'key', {}, new Uint8Array(32)]) {
    await assert.rejects(P.dekrypterVaerdi(dum, UDV, 'req-h', k), /not a session key/);
  }
  // The value is still there for the right key: none of the refusals above used it up.
  assert.equal(tekst(await P.dekrypterVaerdi(sess, UDV, 'req-h', k)), 'secret-value');
});

test('a changed byte in the ciphertext or the nonce, or a changed label, version or field, is an error', async () => {
  const { sess } = await nyNoegle();
  const ren = await P.krypterVaerdi(sess, UDV, 'req-t', 'twenty-byte-value-ok');
  for (let i = 0; i < 12; i++) await assert.rejects(P.dekrypterVaerdi(sess, UDV, 'req-t', aendrede(ren, 'n', i)), /authenticated/, `nonce byte ${i}`);
  const laengde = P.fraB64u(ren.c).length;
  assert.equal(laengde, 20 + 16);
  for (let i = 0; i < laengde; i++) await assert.rejects(P.dekrypterVaerdi(sess, UDV, 'req-t', aendrede(ren, 'c', i)), /authenticated/, `ciphertext byte ${i}`);
  await assert.rejects(P.dekrypterVaerdi(sess, UDV, 'req-t', { ...ren, mk: 'browser-mcp handshake v1' }), /label/);
  await assert.rejects(P.dekrypterVaerdi(sess, UDV, 'req-t', { ...ren, mk: SESSION_INFO + ' ' }), /label/);
  await assert.rejects(P.dekrypterVaerdi(sess, UDV, 'req-t', { ...ren, mk: undefined }), /label/);
  await assert.rejects(P.dekrypterVaerdi(sess, UDV, 'req-t', { ...ren, v: 2 }), /version/);
  await assert.rejects(P.dekrypterVaerdi(sess, UDV, 'req-t', { ...ren, v: '1' }), /version/);
  await assert.rejects(P.dekrypterVaerdi(sess, UDV, 'req-t', { ...ren, extra: 'x' }), /malformed/);
  await assert.rejects(P.dekrypterVaerdi(sess, UDV, 'req-t', { v: ren.v, mk: ren.mk, n: ren.n }), /malformed/);
  for (const daarlig of [null, undefined, 'text', 7, [], [ren]]) await assert.rejects(P.dekrypterVaerdi(sess, UDV, 'req-t', daarlig), /malformed/);
  // The label, the sender's role and the binding are authenticated, not just checked: the wrong ones do not open it.
  await assert.rejects(P.dekrypterVaerdi(sess, UDV, 'req-other', ren), /authenticated/);
  await assert.rejects(P.dekrypterVaerdi(sess, SRV, 'req-t', ren), /authenticated/);          // reflection back to the sender
  // Nothing above used the value up: the untouched envelope still opens, once.
  assert.equal(tekst(await P.dekrypterVaerdi(sess, UDV, 'req-t', ren)), 'twenty-byte-value-ok');
});

test('the label is part of the authenticated data: an envelope sealed with another label does not open', async () => {
  const { K, sess } = await nyNoegle();
  const aadAndetMaerke = lp(HANDSHAKE_INFO, 'v1', UDV, 'req-l');
  const k = nodeSeal(nodeNoegle(K, SESSION_INFO), aadAndetMaerke, enc('label-value'));
  await assert.rejects(P.dekrypterVaerdi(sess, UDV, 'req-l', k), /authenticated/);
  const aadAndenVersion = lp(SESSION_INFO, 'v2', UDV, 'req-l');
  await assert.rejects(P.dekrypterVaerdi(sess, UDV, 'req-l', nodeSeal(nodeNoegle(K, SESSION_INFO), aadAndenVersion, enc('label-value'))), /authenticated/);
  // Fields cannot be moved across the boundary: ("req", "-l") is not ("req-", "l").
  const flyttet = nodeSeal(nodeNoegle(K, SESSION_INFO), Buffer.concat([lp(SESSION_INFO, 'v1', UDV), enc('req-l')]), enc('label-value'));
  await assert.rejects(P.dekrypterVaerdi(sess, UDV, 'req-l', flyttet), /authenticated/);
});

test('two seals of the same value differ in nonce and ciphertext, and nonces do not repeat', async () => {
  const { sess } = await nyNoegle();
  const a = await P.krypterVaerdi(sess, UDV, 'req-d', 'same-value');
  const b = await P.krypterVaerdi(sess, UDV, 'req-d', 'same-value');
  assert.notEqual(a.n, b.n);
  assert.notEqual(a.c, b.c);
  const set = new Set();
  for (let i = 0; i < 300; i++) set.add((await P.krypterVaerdi(sess, UDV, 'req-d', 'same-value')).n);
  assert.equal(set.size, 300, 'a nonce repeated under one key');
  // Both still open (each envelope has its own nonce, so the replay guard sees two different ones).
  assert.equal(tekst(await P.dekrypterVaerdi(sess, UDV, 'req-d', a)), 'same-value');
  assert.equal(tekst(await P.dekrypterVaerdi(sess, UDV, 'req-d', b)), 'same-value');
});

test('an envelope opens once: a replay is refused, a failed attempt uses nothing up, and two parallel opens cannot both win', async () => {
  const { sess } = await nyNoegle();
  const k = await P.krypterVaerdi(sess, UDV, 'req-r', 'once-only');
  assert.equal(tekst(await P.dekrypterVaerdi(sess, UDV, 'req-r', k)), 'once-only');
  await assert.rejects(P.dekrypterVaerdi(sess, UDV, 'req-r', k), /already used/);
  await assert.rejects(P.dekrypterVaerdi(sess, UDV, 'req-r', { ...k }), /already used/);
  // A tampered copy with the same nonce is refused as tampered, and does not block the real one.
  const k2 = await P.krypterVaerdi(sess, UDV, 'req-r', 'second-value');
  await assert.rejects(P.dekrypterVaerdi(sess, UDV, 'req-r', aendrede(k2, 'c', 0)), /authenticated/);
  await assert.rejects(P.dekrypterVaerdi(sess, UDV, 'req-wrong', k2), /authenticated/);
  assert.equal(tekst(await P.dekrypterVaerdi(sess, UDV, 'req-r', k2)), 'second-value');
  // Two opens at the same time: exactly one gets the value.
  const k3 = await P.krypterVaerdi(sess, UDV, 'req-r', 'parallel-value');
  const udfald = await Promise.allSettled([P.dekrypterVaerdi(sess, UDV, 'req-r', k3), P.dekrypterVaerdi(sess, UDV, 'req-r', k3), P.dekrypterVaerdi(sess, UDV, 'req-r', k3)]);
  assert.equal(udfald.filter((u) => u.status === 'fulfilled').length, 1);
  assert.equal(udfald.filter((u) => u.status === 'rejected').length, 2);
  // Another key object (another connection) has its own record: the guard is per session key.
  const andenForbindelse = await P.afledSessionsnoegle(await P.importerK(P.tilfaeldige(32)));
  const k4 = await P.krypterVaerdi(andenForbindelse, UDV, 'req-r', 'other-connection');
  assert.equal(tekst(await P.dekrypterVaerdi(andenForbindelse, UDV, 'req-r', k4)), 'other-connection');
});

test('an envelope object that changes while the opening waits cannot be opened twice: the authenticated nonce is the one recorded', async () => {
  const { K, sess } = await nyNoegle();
  const falsk = P.tilB64u(P.tilfaeldige(12));
  // (a) the caller changes the object right after starting the call, while the decryption waits (review finding, review of e3ac5488).
  const k1 = await P.krypterVaerdi(sess, UDV, 'req-m', 'mutated-during-await');
  const levende = { ...k1 };
  const aaben = P.dekrypterVaerdi(sess, UDV, 'req-m', levende);
  levende.n = falsk;
  levende.c = falsk;
  assert.equal(tekst(await aaben), 'mutated-during-await');
  await assert.rejects(P.dekrypterVaerdi(sess, UDV, 'req-m', { ...k1 }), /already used/, 'the original envelope opened a second time');
  // The changed nonce was never authenticated, so it is not recorded: a genuine envelope that really carries it still opens.
  const medFalskNonce = nodeSeal(nodeNoegle(K, SESSION_INFO), aadFor(UDV, 'req-m'), enc('carries-the-other-nonce'), P.fraB64u(falsk, 12));
  assert.equal(tekst(await P.dekrypterVaerdi(sess, UDV, 'req-m', medFalskNonce)), 'carries-the-other-nonce');
  // (b) a getter that gives the real nonce the first time and another one afterwards: every field is read once, and the real one is recorded.
  const k2 = await P.krypterVaerdi(sess, UDV, 'req-m', 'getter-value');
  const falsk2 = P.tilB64u(P.tilfaeldige(12));
  const laest = { v: 0, mk: 0, c: 0, n: 0 };
  const medGetter = {
    get v() { laest.v++; return k2.v; }, get mk() { laest.mk++; return k2.mk; }, get c() { laest.c++; return k2.c; },
    get n() { return laest.n++ === 0 ? k2.n : falsk2; },
  };
  assert.equal(tekst(await P.dekrypterVaerdi(sess, UDV, 'req-m', medGetter)), 'getter-value');
  assert.deepEqual(laest, { v: 1, mk: 1, c: 1, n: 1 }, 'a field of the envelope was read more than once');
  await assert.rejects(P.dekrypterVaerdi(sess, UDV, 'req-m', { ...k2 }), /already used/, 'the original envelope opened a second time');
  // (c) a failed opening of a changing object records nothing either.
  const k3 = await P.krypterVaerdi(sess, UDV, 'req-m', 'third-value');
  const daarlig = { ...k3 };
  const fejler = P.dekrypterVaerdi(sess, UDV, 'req-wrong-binding', daarlig);
  daarlig.n = falsk2;
  await assert.rejects(fejler, /authenticated/);
  assert.equal(tekst(await P.dekrypterVaerdi(sess, UDV, 'req-m', { ...k3 })), 'third-value');
});

test('a string with a lone surrogate is refused for the value and for the binding, never changed silently', async () => {
  const { sess } = await nyNoegle();
  const hoej = String.fromCharCode(0xD800), lav = String.fromCharCode(0xDC00);
  const forkerte = [hoej, lav, 'ab' + hoej, hoej + 'ab', 'a' + lav + 'b', lav + hoej, String.fromCharCode(0xD83D) + 'x'];
  // TextEncoder does not throw for these: it would hand back U+FFFD, a different value (the reason for the check).
  for (const s of forkerte) assert.notEqual(new TextDecoder().decode(new TextEncoder().encode(s)), s);
  const ok = await P.krypterVaerdi(sess, UDV, 'req-u', 'fine-value');
  for (const s of forkerte) {
    await assert.rejects(P.krypterVaerdi(sess, UDV, 'req-u', s), /the value is not well-formed/);
    await assert.rejects(P.krypterVaerdi(sess, UDV, s, 'fine-value'), /the binding is not well-formed/);
    await assert.rejects(P.dekrypterVaerdi(sess, UDV, s, ok), /the binding is not well-formed/);
  }
  // Pairs are fine, in the value and in the binding, and come back exactly.
  const nogle = 'key-\u{1F511}-ÆØÅ';
  const k = await P.krypterVaerdi(sess, UDV, 'req-\u{1F511}', nogle);
  assert.equal(tekst(await P.dekrypterVaerdi(sess, UDV, 'req-\u{1F511}', k)), nogle);
  // A byte array is taken as it is (bytes are not text), and a refusal above used nothing up.
  const raa = new Uint8Array([0xEF, 0xBF, 0xBD, 0xFF]);
  assert.deepEqual(await P.dekrypterVaerdi(sess, UDV, 'req-b', await P.krypterVaerdi(sess, UDV, 'req-b', raa)), raa);
  assert.equal(tekst(await P.dekrypterVaerdi(sess, UDV, 'req-u', ok)), 'fine-value');
});

test('a session key opens at most 1024 values, then refuses (it never forgets a nonce to make room)', async () => {
  const { sess } = await nyNoegle();
  const alle = [];
  for (let i = 0; i < 1025; i++) alle.push(await P.krypterVaerdi(sess, SRV, 'req-c', `v${i}`));
  for (let i = 0; i < 1024; i++) await P.dekrypterVaerdi(sess, SRV, 'req-c', alle[i]);
  await assert.rejects(P.dekrypterVaerdi(sess, SRV, 'req-c', alle[1024]), /too many/);
  await assert.rejects(P.dekrypterVaerdi(sess, SRV, 'req-c', alle[0]), /already used/);
});

test('wrong lengths and wrong inputs are errors, never an empty result', async () => {
  const { K, sess } = await nyNoegle();
  const ok = await P.krypterVaerdi(sess, UDV, 'req-n', 'length-check');
  // The value: empty, too long, wrong type.
  await assert.rejects(P.krypterVaerdi(sess, UDV, 'req-n', ''), /1 to 2048 bytes/);
  await assert.rejects(P.krypterVaerdi(sess, UDV, 'req-n', new Uint8Array(0)), /1 to 2048 bytes/);
  await assert.rejects(P.krypterVaerdi(sess, UDV, 'req-n', new Uint8Array(P.VAERDI_MAKS_BYTES + 1)), /1 to 2048 bytes/);
  await assert.rejects(P.krypterVaerdi(sess, UDV, 'req-n', 'x'.repeat(P.VAERDI_MAKS_BYTES + 1)), /1 to 2048 bytes/);
  for (const dum of [null, undefined, 12345, {}, [1, 2], true]) await assert.rejects(P.krypterVaerdi(sess, UDV, 'req-n', dum), /string or a byte array/);
  // The binding and the role.
  for (const b of ['', 'x'.repeat(129), null, undefined, 7, new Uint8Array(3)]) {
    await assert.rejects(P.krypterVaerdi(sess, UDV, b, 'v'), /binding/);
    await assert.rejects(P.dekrypterVaerdi(sess, UDV, b, ok), /binding/);
  }
  for (const r of ['server', 'extension', '', undefined, 'value-other']) {
    await assert.rejects(P.krypterVaerdi(sess, r, 'req-n', 'v'), /role/);
    await assert.rejects(P.dekrypterVaerdi(sess, r, 'req-n', ok), /role/);
  }
  await P.krypterVaerdi(sess, UDV, 'x'.repeat(128), 'v');     // 128 characters is allowed
  // The envelope: nonce of 11 or 13 bytes, ciphertext shorter than a tag plus one byte, or longer than the largest value plus a tag.
  await assert.rejects(P.dekrypterVaerdi(sess, UDV, 'req-n', { ...ok, n: P.tilB64u(P.tilfaeldige(11)) }), /wrong length/);
  await assert.rejects(P.dekrypterVaerdi(sess, UDV, 'req-n', { ...ok, n: P.tilB64u(P.tilfaeldige(13)) }), /wrong length/);
  await assert.rejects(P.dekrypterVaerdi(sess, UDV, 'req-n', { ...ok, n: '' }), /wrong length/);
  await assert.rejects(P.dekrypterVaerdi(sess, UDV, 'req-n', { ...ok, c: '' }), /wrong length/);
  await assert.rejects(P.dekrypterVaerdi(sess, UDV, 'req-n', { ...ok, c: P.tilB64u(P.fraB64u(ok.c).slice(0, 16)) }), /wrong length/);
  await assert.rejects(P.dekrypterVaerdi(sess, UDV, 'req-n', { ...ok, c: P.tilB64u(P.tilfaeldige(P.VAERDI_MAKS_BYTES + 17)) }), /wrong length/);
  await assert.rejects(P.dekrypterVaerdi(sess, UDV, 'req-n', { ...ok, c: 'not base64url!' }), /wrong length/);
  await assert.rejects(P.dekrypterVaerdi(sess, UDV, 'req-n', { ...ok, n: 12 }), /wrong length/);
  // A forged envelope that really authenticates but holds an empty value (made with the right key by someone else) is refused, not returned as empty.
  const tom = nodeSeal(nodeNoegle(K, SESSION_INFO), aadFor(UDV, 'req-n'), Buffer.alloc(0));
  assert.equal(P.fraB64u(tom.c).length, 16);
  await assert.rejects(P.dekrypterVaerdi(sess, UDV, 'req-n', tom), /wrong length/);
  // None of that spent the real one.
  assert.equal(tekst(await P.dekrypterVaerdi(sess, UDV, 'req-n', ok)), 'length-check');
});

test('no error message contains the value, the binding or the key', async () => {
  const { K, sess } = await nyNoegle();
  const hemmeligt = 'SuperSecretValue-9f3a7c';
  const k = await P.krypterVaerdi(sess, UDV, 'req-secret-binding', hemmeligt);
  const fejl = [];
  const proev = async (f) => { try { await f(); fejl.push('(no error)'); } catch (e) { fejl.push(String(e && e.message)); } };
  await proev(() => P.dekrypterVaerdi(sess, UDV, 'req-wrong', k));
  await proev(() => P.dekrypterVaerdi(sess, SRV, 'req-secret-binding', k));
  await proev(() => P.dekrypterVaerdi(sess, UDV, 'req-secret-binding', aendrede(k, 'c', 3)));
  await proev(() => P.dekrypterVaerdi(sess, UDV, 'req-secret-binding', { ...k, mk: 'other' }));
  await proev(() => P.dekrypterVaerdi(sess, UDV, 'req-secret-binding', { ...k, n: 'AAAA' }));
  await proev(() => P.krypterVaerdi(sess, UDV, '', hemmeligt));
  await proev(() => P.krypterVaerdi(sess, 'bad-role', 'req-secret-binding', hemmeligt));
  await proev(() => P.krypterVaerdi({}, UDV, 'req-secret-binding', hemmeligt));
  await proev(() => P.krypterVaerdi(sess, UDV, 'req-secret-binding', new Uint8Array(P.VAERDI_MAKS_BYTES + 1)));
  assert.equal(await P.dekrypterVaerdi(sess, UDV, 'req-secret-binding', k).then(tekst), hemmeligt);
  await proev(() => P.dekrypterVaerdi(sess, UDV, 'req-secret-binding', k));          // replay
  assert.ok(fejl.every((t) => t !== '(no error)' && t.length > 0 && t !== 'undefined'), `a call did not fail: ${fejl.join(' | ')}`);
  for (const t of fejl) {
    assert.ok(!t.includes('SuperSecret') && !t.includes('9f3a7c') && !t.includes('req-secret'), `the error repeats a secret: ${t}`);
    assert.ok(!t.includes(Buffer.from(K).toString('hex')) && !t.includes(P.tilB64u(K)), 'the error repeats K');
  }
});

test('the two copies of parring-protokol.js are byte-identical, and the file still uses only WebCrypto', () => {
  const a = readFileSync(join(rod, 'extension', 'parring-protokol.js'));
  const b = readFileSync(join(rod, 'mcp-server', 'extension', 'parring-protokol.js'));
  assert.ok(a.equals(b), 'extension/parring-protokol.js and mcp-server/extension/parring-protokol.js differ');
  const kode = a.toString('utf8');
  assert.doesNotMatch(kode, /^\s*import\s/m, 'the module must not import anything (it is loaded in the extension too)');
  assert.doesNotMatch(kode, /\brequire\s*\(|\bBuffer\s*\.|\bprocess\s*\.(?:env|argv|exit)/);
  assert.doesNotMatch(kode, /node:crypto|createCipheriv|createDecipheriv/);
});
