/**
 * #188 (del 2a): protokolmodulet, som serveren og udvidelsen deler (extension/parring-protokol.js).
 *
 * Modulet bruger kun WebCrypto. Her proeves det mod Node's EGEN kryptografi (node:crypto), skrevet uafhaengigt af modulet: samme
 * bytes ind skal give de samme bytes ud. Saa er en fejl i modulets kodning, noegleudledning eller MAC ikke skjult af, at begge
 * sider bruger den samme fejlbehaengte kode.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHmac, hkdfSync } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as P from '../extension/parring-protokol.js';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const enc = (t) => Buffer.from(t, 'utf8');
// Uafhaengig kodning: 4 bytes laengde (big endian) + bytes, for hvert felt.
const lp = (...felter) => Buffer.concat(felter.flatMap((f) => {
  const b = typeof f === 'string' ? enc(f) : typeof f === 'number' ? enc(String(f)) : Buffer.from(f);
  const l = Buffer.alloc(4); l.writeUInt32BE(b.length);
  return [l, b];
}));

test('kod: laengdepraefiks goer feltgraenserne entydige', () => {
  assert.notDeepEqual(P.kod('ab', 'c'), P.kod('a', 'bc'));
  assert.notDeepEqual(P.kod('', 'abc'), P.kod('abc', ''));
  assert.deepEqual(Buffer.from(P.kod('ab', 'c')), lp('ab', 'c'));
  assert.deepEqual(Buffer.from(P.kod('x', 9881, new Uint8Array([1, 2, 3]))), lp('x', '9881', new Uint8Array([1, 2, 3])));
  assert.throws(() => P.kod({}), /field/);
  assert.throws(() => P.kod(-1), /field/);
  assert.throws(() => P.kod(1.5), /field/);
});

test('base64url: rundtur, streng afvisning og laengdekrav', () => {
  const b = P.tilfaeldige(16);
  assert.deepEqual(P.fraB64u(P.tilB64u(b)), b);
  assert.deepEqual(P.fraB64u(P.tilB64u(b), 16), b);
  assert.equal(P.fraB64u(P.tilB64u(b), 17), null, 'forkert laengde');
  assert.equal(P.fraB64u('AA=='), null, 'udfyldning er ikke kanonisk her');
  assert.equal(P.fraB64u('A+/B'), null, 'kun url-alfabetet');
  assert.equal(P.fraB64u('AB'), null, 'loese sidste bits er ikke kanoniske');
  assert.equal(P.fraB64u(42), null);
  assert.equal(P.fraB64u('A'.repeat(5000)), null);
  assert.deepEqual(P.fraB64u(''), new Uint8Array(0));
});

test('konstantLig: kun ens bytes af samme laengde', () => {
  assert.equal(P.konstantLig(new Uint8Array([1, 2]), new Uint8Array([1, 2])), true);
  assert.equal(P.konstantLig(new Uint8Array([1, 2]), new Uint8Array([1, 3])), false);
  assert.equal(P.konstantLig(new Uint8Array([1, 2]), new Uint8Array([1, 2, 0])), false);
  assert.equal(P.konstantLig('ab', 'ab'), false);
});

test('K_hs er HKDF-SHA256 af K med maerket, og MAC er HMAC-SHA256 over den laengdepraefiksede kodning (mod node:crypto)', async () => {
  const K = new Uint8Array(32).map((_, i) => i * 7 + 1);
  const hs = await P.afledHaandtryksnoegle(await P.importerK(K));
  assert.equal(hs.extractable, false, 'K_hs kan ikke tages ud');
  const forventetHs = Buffer.from(hkdfSync('sha256', K, Buffer.alloc(0), 'browser-mcp handshake v1', 32));
  const f = { serverId: 'a'.repeat(32), port: 9881, instans: '0123456789abcdef', nonceE: new Uint8Array(16).fill(5), nonceS: new Uint8Array(16).fill(9) };
  const mac = await P.serverBevis(hs, f);
  const forventet = createHmac('sha256', forventetHs).update(lp('server', 'v1', f.serverId, 9881, f.instans, f.nonceE, f.nonceS)).digest();
  assert.equal(Buffer.from(mac).toString('hex'), forventet.toString('hex'), 'mac_s er ikke den uafhaengige beregning');
  const macE = await P.udvidelsesBevis(hs, f);
  const forventetE = createHmac('sha256', forventetHs).update(lp('extension', 'v1', f.serverId, 9881, f.instans, f.nonceE, f.nonceS)).digest();
  assert.equal(Buffer.from(macE).toString('hex'), forventetE.toString('hex'));
  assert.notEqual(Buffer.from(mac).toString('hex'), Buffer.from(macE).toString('hex'), 'retningerne har hver sit maerke');
});

test('haandtrykkets beviser: hvert felt tæller, og et bevis for den ene rolle gælder ikke for den anden', async () => {
  const hs = await P.afledHaandtryksnoegle(await P.importerK(P.tilfaeldige(32)));
  const f = { serverId: 'b'.repeat(32), port: 9876, instans: 'fedcba9876543210', nonceE: P.lavNonce(), nonceS: P.lavNonce() };
  const mac = await P.serverBevis(hs, f);
  assert.equal(await P.tjekServerBevis(hs, mac, f), true);
  assert.equal(await P.tjekUdvidelsesBevis(hs, mac, f), false, 'server-beviset kan ikke spejles som udvidelsens');
  for (const [felt, ny] of [['serverId', 'c'.repeat(32)], ['port', 9877], ['instans', '0000000000000000'],
    ['nonceE', P.lavNonce()], ['nonceS', P.lavNonce()]]) {
    assert.equal(await P.tjekServerBevis(hs, mac, { ...f, [felt]: ny }), false, `${felt} skal staa i beviset`);
  }
  const andenNoegle = await P.afledHaandtryksnoegle(await P.importerK(P.tilfaeldige(32)));
  assert.equal(await P.tjekServerBevis(andenNoegle, mac, f), false, 'en anden K giver et andet bevis');
  const flippet = new Uint8Array(mac); flippet[31] ^= 1;
  assert.equal(await P.tjekServerBevis(hs, flippet, f), false);
  assert.equal(await P.tjekServerBevis(hs, mac.slice(0, 31), f), false, 'for kort');
  assert.equal(await P.tjekServerBevis(hs, 'x', f), false);
});

test('sessionsmaerket afvises af afledNoegle (HMAC-vejen): sessionsnoeglen afledes kun af afledSessionsnoegle', async () => {
  const k = await P.importerK(P.tilfaeldige(32));
  assert.equal(P.MAERKE_SESSION, 'browser-mcp session v1');
  assert.throws(() => P.afledNoegle(k, P.MAERKE_SESSION), /reserved/);
  assert.throws(() => P.afledNoegle(k, 'andet'), /reserved|unknown/);
  assert.notEqual(P.MAERKE_SESSION, P.MAERKE_HAANDTRYK);
  assert.throws(() => P.importerK(new Uint8Array(31)), /32 bytes/);
});

test('ECDH: begge sider faar samme hemmelighed, og et ugyldigt punkt afvises', async () => {
  const a = await P.lavNoeglepar(), b = await P.lavNoeglepar();
  assert.equal(a.offentlig.length, 65);
  assert.equal(a.offentlig[0], 4);
  const ab = await P.ecdhHemmelighed(a.privat, b.offentlig), ba = await P.ecdhHemmelighed(b.privat, a.offentlig);
  assert.deepEqual(ab, ba);
  assert.equal(ab.length, 32);
  const c = await P.lavNoeglepar();
  assert.notDeepEqual(await P.ecdhHemmelighed(a.privat, c.offentlig), ab);
  const udenForKurven = new Uint8Array(a.offentlig); udenForKurven[64] ^= 1;
  await assert.rejects(() => P.ecdhHemmelighed(b.privat, udenForKurven));
  await assert.rejects(() => P.ecdhHemmelighed(b.privat, new Uint8Array(65)), /uncompressed/);
  await assert.rejects(() => P.ecdhHemmelighed(b.privat, a.offentlig.slice(0, 33)), /uncompressed/);
  await assert.rejects(() => crypto.subtle.exportKey('raw', a.privat), 'den private del kan ikke tages ud');
});

test('parringsnoegle: koden, porten, begge nonces og begge offentlige noegler staar i K (mod node:crypto)', async () => {
  const a = await P.lavNoeglepar(), b = await P.lavNoeglepar();
  const f = { serverId: 'd'.repeat(32), port: 9890, instans: '1111222233334444', nonceE: P.lavNonce(), nonceS: P.lavNonce(), pubE: a.offentlig, pubS: b.offentlig };
  const u = P.parringsUdskrift(f);
  assert.deepEqual(Buffer.from(u), lp('v1', f.serverId, 9890, f.instans, f.nonceE, f.nonceS, f.pubE, f.pubS));
  const e = await P.ecdhHemmelighed(a.privat, b.offentlig);
  const K = await P.parringsNoegle(e, 'K7QX3MWAPZ9R', u);
  const uafhaengig = Buffer.from(hkdfSync('sha256', e, enc('K7QX3MWAPZ9R'), lp('browser-mcp pair v1', u), 32));
  assert.equal(Buffer.from(K).toString('hex'), uafhaengig.toString('hex'));
  const hex = (x) => Buffer.from(x).toString('hex');
  assert.notEqual(hex(await P.parringsNoegle(e, 'K7QX3MWAPZ9S', u)), hex(K), 'koden');
  for (const [felt, ny] of [['serverId', 'e'.repeat(32)], ['port', 9891], ['instans', '9999999999999999'], ['nonceE', P.lavNonce()], ['nonceS', P.lavNonce()],
    ['pubE', b.offentlig], ['pubS', a.offentlig]]) {
    assert.notEqual(hex(await P.parringsNoegle(e, 'K7QX3MWAPZ9R', P.parringsUdskrift({ ...f, [felt]: ny }))), hex(K), `${felt} skal staa i udskriften`);
  }
});

test('parringens tre beviser: eget maerke hver, og de senere daekker de tidligere', async () => {
  const hs = await P.afledHaandtryksnoegle(await P.importerK(P.tilfaeldige(32)));
  const u = P.kod('udskrift');
  const s = await P.parMac(hs, P.ROLLE_PAR_SERVER, u);
  const e = await P.parMac(hs, P.ROLLE_PAR_UDVIDELSE, u, s);
  const ok = await P.parMac(hs, P.ROLLE_PAR_KVITTERING, u, s, e);
  assert.equal(new Set([s, e, ok].map((x) => Buffer.from(x).toString('hex'))).size, 3);
  assert.equal(await P.tjekParMac(hs, s, P.ROLLE_PAR_SERVER, u), true);
  assert.equal(await P.tjekParMac(hs, s, P.ROLLE_PAR_UDVIDELSE, u), false, 'mac_s kan ikke bruges som mac_e');
  assert.equal(await P.tjekParMac(hs, e, P.ROLLE_PAR_UDVIDELSE, u, s), true);
  assert.equal(await P.tjekParMac(hs, e, P.ROLLE_PAR_UDVIDELSE, u, new Uint8Array(32)), false, 'mac_e daekker mac_s');
  assert.equal(await P.tjekParMac(hs, ok, P.ROLLE_PAR_KVITTERING, u, s, e), true);
  assert.equal(await P.tjekParMac(hs, ok, P.ROLLE_PAR_KVITTERING, u, e, s), false, 'raekkefoelgen taeller');
  await assert.rejects(() => P.parMac(hs, 'andet', u), /role/);
});

test('koden: 12 tegn Crockford-base32 fra den kryptografiske kilde, og indsatte koder laeses tolerant', () => {
  const set = new Set();
  const brugt = new Set();
  for (let i = 0; i < 2000; i++) {
    const k = P.lavParringskode();
    assert.match(k, /^[0-9A-HJKMNP-TV-Z]{12}$/);
    set.add(k);
    for (const c of k) brugt.add(c);
  }
  assert.equal(set.size, 2000, 'ingen gentagelser i 2000 traek');
  assert.equal(brugt.size, 32, 'alle 32 tegn bruges (ensartet fordeling)');
  assert.equal(P.formaterKode('K7QX3MWAPZ9R'), 'K7QX-3MWA-PZ9R');
  assert.equal(P.normaliserKode('k7qx-3mwa-pz9r'), 'K7QX3MWAPZ9R');
  assert.equal(P.normaliserKode(' K7QX 3MWA PZ9R '), 'K7QX3MWAPZ9R');
  assert.equal(P.normaliserKode('K7QX-3MWA-PZ9R'), 'K7QX3MWAPZ9R');
  assert.equal(P.normaliserKode('o1l1-0000-0000'), '011100000000', 'O som 0, I og L som 1');
  assert.equal(P.normaliserKode('K7QX-3MWA-PZ9'), null, 'for kort');
  assert.equal(P.normaliserKode('K7QX-3MWA-PZ9R-A'), null, 'for lang');
  assert.equal(P.normaliserKode('K7QU-3MWA-PZ9R'), null, 'U findes ikke i alfabetet');
  assert.equal(P.normaliserKode('K7QX-3MWA-PZ9!'), null);
  assert.equal(P.normaliserKode(null), null);
  assert.equal(P.normaliserKode('K'.repeat(100)), null);
});

test('modulet bruger kun WebCrypto og rene sprogfunktioner: intet fra Node, saa udvidelsen kan indlaese det', () => {
  const kilde = readFileSync(join(rod, 'extension/parring-protokol.js'), 'utf8');
  // Kommentarer skaeres ud: de maa naevne node og Buffer.
  const kode = kilde.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(kode, /\bimport\b|\brequire\s*\(|node:|\bBuffer\b|\bprocess\b|\bfs\b|child_process/, 'ingen Node-afhaengighed');
  assert.match(kode, /globalThis\.crypto/);
  assert.doesNotMatch(kode, /createHmac|createHash|randomBytes|Math\.random/, 'tilfaeldighed og MAC kun fra WebCrypto');
  // Samme bytes i begge mapper (release-coherence holder resten af kopien).
  assert.equal(readFileSync(join(rod, 'mcp-server/extension/parring-protokol.js'), 'utf8'), kilde);
});
