/**
 * Del 9.7 (D97) · Signerede uploads til Chrome Web Store.
 *
 * Gustavs ord: kortet BMCP-H3 «Signerede uploads til Chrome Web Store», Godkend 14/12-2026 04.31.48 (SVAR-PLAN.json;
 * IMPL-browsermcp-e2e-2026-12-10.md linje 123 og 645): «Du opretter og gemmer nøglen, udgivelsen signerer, og signeringen
 * prøves lokalt. Opt In slår du først til, når prøven er grøn.» Det er den prøve, denne fil er.
 *
 * Det, prøven kræver, og som mangler på 52658ba6:
 *
 *   scripts/signer-crx.mjs (nyt modul, kun Nodes indbyggede moduler, ingen import fra repoet):
 *     export function signerCrx(zip: Buffer, privatNoegle: string | KeyObject): Buffer
 *       Laver en CRX3-pakke af zip'en, signeret med RSA-nøglen (PKCS#1 v1.5, SHA-256). Nøglen kan være PEM (PKCS#8 eller
 *       PKCS#1) eller en KeyObject. Kaster ved en ugyldig nøgle, en offentlig nøgle eller en nøgle, der ikke er RSA.
 *     export function efterproevCrx(crx: Buffer, offentligNoegle: string | KeyObject): boolean
 *       true kun når pakken er signeret med netop den nøgle, og intet i den er ændret. Kaster aldrig.
 *     Kommandolinje: node scripts/signer-crx.mjs <zip> <crx-ud>. Nøglen læses kun fra miljøvariablen CWS_SIGNING_KEY (PEM).
 *       Mangler den, eller er den ugyldig: exit forskellig fra 0, og ingen fil skrives. Nøglen skrives aldrig ud.
 *
 *   scripts/publish-cws.sh: er CWS_SIGNING_KEY sat, signeres zip'en, før der går noget på nettet, og det er CRX'en, der
 *   uploades. Uden nøglen uploades zip'en som i dag (Opt In er ikke slået til endnu).
 *
 * Formatet (CRX3): «Cr24» · LE32 version 3 · LE32 headerlængde N · CrxFileHeader (protobuf, N bytes) · zip uændret.
 * CrxFileHeader: felt 2 sha256_with_rsa = AsymmetricKeyProof {1 public_key (SPKI, DER), 2 signature}; felt 10000
 * signed_header_data = SignedData {1 crx_id = de første 16 bytes af SHA-256(SPKI)}. Der signeres over
 * «CRX3 SignedData\x00» · LE32 længden af signed_header_data · signed_header_data · zip.
 * Kilde: Chromiums components/crx_file/crx3.proto og crx_verifier.cc, gengivet fra hukommelsen. «Cr24» og
 * «CRX3 SignedData\x00» står side om side i den lokale Chrome 159-binær. Felterne og nøgletypen tjekkes mod butikkens
 * primære dokumentation før staging (FOER-LIVE.md); afviger de, rettes modul og prøve sammen.
 *
 * Ingen Chrome, intet net, ingen porte og ingen rigtige nøgler: nøglerne laves her til engangsbrug med Nodes crypto og
 * findes kun i hukommelsen, og curl er et falsk script forrest i PATH.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { constants, createHash, createPrivateKey, createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const modulSti = join(rod, 'scripts', 'signer-crx.mjs');

const harZip = spawnSync('zip', ['-v'], { encoding: 'utf8' }).status === 0;
const udgivelse = {
  skip: (process.platform === 'win32' && 'publish-cws.sh og den falske curl kører på POSIX.')
    || (!harZip && 'zip findes ikke på maskinen; publish-cws.sh bygger pakken med zip.'),
};

// ── Engangsnøgler (kun i hukommelsen) ──────────────────────────────────────────────────────────────────────────────
const rsa = () => generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const engang = rsa();
const fremmed = rsa();
const engangPkcs1 = createPrivateKey(engang.privateKey).export({ type: 'pkcs1', format: 'pem' });
const ec = generateKeyPairSync('ec', {
  namedCurve: 'P-256',
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
// Hver base64-linje i den private nøgle. Ingen af dem må stå i et output eller et curl-kald.
const noegleLinjer = engang.privateKey.split('\n').filter((l) => l && !l.startsWith('-----'));

function hemmelighedenErIkkeLaekket(tekst, hvor) {
  assert.ok(!tekst.includes('PRIVATE KEY'), `${hvor} indeholder en privat nøgle`);
  for (const l of noegleLinjer) assert.ok(!tekst.includes(l), `${hvor} indeholder en bid af den private nøgle`);
}

// ── En lille, gyldig zip (stored, ét manifest), bygget i hånden ────────────────────────────────────────────────────
const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(b) {
  let c = 0xffffffff;
  for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function lilleZip(navn, tekst) {
  const n = Buffer.from(navn);
  const d = Buffer.from(tekst);
  const crc = crc32(d);
  const lokal = Buffer.alloc(30);
  lokal.writeUInt32LE(0x04034b50, 0); lokal.writeUInt16LE(20, 4); lokal.writeUInt16LE(0x21, 12);
  lokal.writeUInt32LE(crc, 14); lokal.writeUInt32LE(d.length, 18); lokal.writeUInt32LE(d.length, 22);
  lokal.writeUInt16LE(n.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0x21, 14); central.writeUInt32LE(crc, 16); central.writeUInt32LE(d.length, 20);
  central.writeUInt32LE(d.length, 24); central.writeUInt16LE(n.length, 28);
  const slut = Buffer.alloc(22);
  slut.writeUInt32LE(0x06054b50, 0); slut.writeUInt16LE(1, 8); slut.writeUInt16LE(1, 10);
  slut.writeUInt32LE(46 + n.length, 12); slut.writeUInt32LE(30 + n.length + d.length, 16);
  return Buffer.concat([lokal, n, d, central, n, slut]);
}
const zip = lilleZip('manifest.json', JSON.stringify({ manifest_version: 3, name: 'Prøve', version: '0.0.97' }));

// ── En uafhængig CRX3-læser (deler ingen kode med modulet) ─────────────────────────────────────────────────────────
function varint(buf, pos) {
  let v = 0;
  let gange = 1;
  let b;
  do {
    if (pos >= buf.length) throw new Error('varint uden ende');
    b = buf[pos++];
    v += (b & 0x7f) * gange;
    gange *= 128;
    if (gange > 2 ** 49) throw new Error('varint for lang');
  } while (b & 0x80);
  return [v, pos];
}
function felter(buf) {
  const ud = [];
  let pos = 0;
  while (pos < buf.length) {
    let tag;
    [tag, pos] = varint(buf, pos);
    const nr = Math.floor(tag / 8);
    const type = tag % 8;
    if (type === 0) { let v; [v, pos] = varint(buf, pos); ud.push({ nr, type, v }); }
    else if (type === 2) {
      let n;
      [n, pos] = varint(buf, pos);
      if (pos + n > buf.length) throw new Error('felt længere end headeren');
      ud.push({ nr, type, data: buf.subarray(pos, pos + n) });
      pos += n;
    } else if (type === 1) pos += 8;
    else if (type === 5) pos += 4;
    else throw new Error('ukendt wiretype ' + type);
  }
  if (pos !== buf.length) throw new Error('headeren slutter midt i et felt');
  return ud;
}
function laesCrx3(crx) {
  assert.ok(crx.length >= 12, 'pakken er for kort til en CRX-ramme');
  assert.equal(crx.subarray(0, 4).toString('latin1'), 'Cr24', 'pakken starter ikke med «Cr24»');
  assert.equal(crx.readUInt32LE(4), 3, 'pakken er ikke CRX version 3');
  const n = crx.readUInt32LE(8);
  assert.ok(12 + n <= crx.length, 'headerlængden peger ud over pakken');
  const header = crx.subarray(12, 12 + n);
  const f = felter(header);
  const beviser = f.filter((x) => x.nr === 2 && x.type === 2).map((x) => {
    const g = felter(x.data);
    return { noegle: g.find((y) => y.nr === 1 && y.type === 2)?.data, sig: g.find((y) => y.nr === 2 && y.type === 2)?.data };
  });
  const shd = f.filter((x) => x.nr === 10000 && x.type === 2);
  assert.equal(shd.length, 1, 'headeren skal have præcis ét signed_header_data (felt 10000)');
  const crxId = felter(shd[0].data).find((y) => y.nr === 1 && y.type === 2)?.data;
  return { n, zip: crx.subarray(12 + n), beviser, shd: shd[0].data, crxId };
}
function spki(offentlig) {
  return createPublicKey(offentlig).export({ type: 'spki', format: 'der' });
}
function holderSignaturen(crx, offentlig) {
  try {
    const { zip: indhold, beviser, shd, crxId } = laesCrx3(crx);
    const egen = spki(offentlig);
    const bevis = beviser.find((b) => b.noegle && b.sig && Buffer.compare(b.noegle, egen) === 0);
    if (!bevis) return false;
    const laengde = Buffer.alloc(4);
    laengde.writeUInt32LE(shd.length);
    const signeret = Buffer.concat([Buffer.from('CRX3 SignedData\x00', 'latin1'), laengde, shd, indhold]);
    const ok = verify('sha256', signeret, { key: createPublicKey(offentlig), padding: constants.RSA_PKCS1_PADDING }, bevis.sig);
    return ok && !!crxId && Buffer.compare(crxId, createHash('sha256').update(egen).digest().subarray(0, 16)) === 0;
  } catch {
    return false;
  }
}

// ── Modulet ────────────────────────────────────────────────────────────────────────────────────────────────────────
async function modul() {
  assert.ok(existsSync(modulSti),
    'scripts/signer-crx.mjs mangler: udgivelsen kan ikke signere pakken (signerCrx og efterproevCrx, se topkommentaren)');
  const m = await import(pathToFileURL(modulSti).href);
  assert.equal(typeof m.signerCrx, 'function', 'scripts/signer-crx.mjs eksporterer ikke signerCrx(zip, privatNoegle)');
  assert.equal(typeof m.efterproevCrx, 'function', 'scripts/signer-crx.mjs eksporterer ikke efterproevCrx(crx, offentligNoegle)');
  return m;
}
async function signer(m, indhold, noegle) {
  const crx = await m.signerCrx(indhold, noegle);
  assert.ok(crx instanceof Uint8Array, 'signerCrx skal give pakken som en Buffer');
  return Buffer.from(crx);
}

test('en pakke signeret med engangsnøglen holder, og zip\'en ligger uændret efter headeren', async () => {
  const m = await modul();
  const crx = await signer(m, zip, engang.privateKey);
  const laest = laesCrx3(crx);
  assert.equal(Buffer.compare(laest.zip, zip), 0, 'zip\'en efter headeren er ikke den zip, der blev signeret');
  assert.equal(laest.beviser.length, 1, 'headeren skal have præcis ét sha256_with_rsa-bevis (felt 2)');
  assert.equal(Buffer.compare(laest.beviser[0].noegle, spki(engang.publicKey)), 0, 'beviset bærer ikke engangsnøglens offentlige del (SPKI)');
  assert.equal(laest.crxId?.length, 16, 'crx_id skal være 16 bytes');
  assert.equal(Buffer.compare(laest.crxId, createHash('sha256').update(spki(engang.publicKey)).digest().subarray(0, 16)), 0,
    'crx_id er ikke de første 16 bytes af SHA-256 af den offentlige nøgle');
  assert.equal(holderSignaturen(crx, engang.publicKey), true, 'signaturen holder ikke i den uafhængige efterprøvning');
  assert.equal(await m.efterproevCrx(crx, engang.publicKey), true, 'efterproevCrx afviser en korrekt signeret pakke');
});

test('nøglen kan komme som PKCS#8, PKCS#1 eller KeyObject', async () => {
  const m = await modul();
  for (const [navn, noegle] of [['PKCS#1', engangPkcs1], ['KeyObject', createPrivateKey(engang.privateKey)]]) {
    const crx = await signer(m, zip, noegle);
    assert.equal(holderSignaturen(crx, engang.publicKey), true, `${navn}: signaturen holder ikke`);
    assert.equal(await m.efterproevCrx(crx, createPublicKey(engang.publicKey)), true, `${navn}: efterproevCrx afviser pakken`);
  }
});

test('en ændret pakke afvises', async () => {
  const m = await modul();
  const crx = await signer(m, zip, engang.privateKey);
  const { n } = laesCrx3(crx);
  const vendt = (i) => { const k = Buffer.from(crx); k[i] ^= 0x01; return k; };
  const tilfaelde = [
    ['et vendt byte i zip-delen', vendt(crx.length - 1)],
    ['et vendt byte midt i zip-delen', vendt(12 + n + Math.floor((crx.length - 12 - n) / 2))],
    ['en tilføjet byte', Buffer.concat([crx, Buffer.from([0])])],
    ['et vendt byte i headeren', vendt(12 + Math.floor(n / 2))],
  ];
  for (const [navn, aendret] of tilfaelde) {
    assert.equal(holderSignaturen(aendret, engang.publicKey), false, `${navn}: den uafhængige efterprøvning skulle afvise`);
    assert.equal(await m.efterproevCrx(aendret, engang.publicKey), false, `${navn}: efterproevCrx godtog en ændret pakke`);
  }
});

test('en anden nøgle, en afkortet fil, en ren zip og affald giver false uden at kaste', async () => {
  const m = await modul();
  const crx = await signer(m, zip, engang.privateKey);
  const andenSigner = await signer(m, zip, fremmed.privateKey);
  const tilfaelde = [
    ['verificeret med en anden nøgle', crx, fremmed.publicKey],
    ['signeret af en anden nøgle', andenSigner, engang.publicKey],
    ['afkortet i headeren', crx.subarray(0, 40), engang.publicKey],
    ['afkortet i zip-delen', crx.subarray(0, crx.length - 10), engang.publicKey],
    ['en ren zip', zip, engang.publicKey],
    ['tom', Buffer.alloc(0), engang.publicKey],
    ['kun rammen', Buffer.from('Cr24\x03\x00\x00\x00\xff\xff\xff\x7f', 'latin1'), engang.publicKey],
  ];
  for (const [navn, pakke, noegle] of tilfaelde) {
    assert.equal(await m.efterproevCrx(pakke, noegle), false, `${navn}: efterproevCrx skulle give false`);
  }
});

test('en ugyldig nøgle, en offentlig nøgle eller en nøgle, der ikke er RSA, afvises ved signering', async () => {
  const m = await modul();
  for (const [navn, noegle] of [['ikke en nøgle', 'ikke en nøgle'], ['offentlig nøgle', engang.publicKey], ['EC-nøgle', ec.privateKey]]) {
    await assert.rejects(async () => m.signerCrx(zip, noegle), `${navn}: signerCrx skulle kaste`);
  }
});

test('kommandolinjen signerer med nøglen fra CWS_SIGNING_KEY og nægter uden den', async () => {
  await modul();
  const d = mkdtempSync(join(tmpdir(), 'signer-crx-'));
  try {
    const zipSti = join(d, 'pakke.zip');
    writeFileSync(zipSti, zip);
    const koer = (crxSti, ekstra) => spawnSync(process.execPath, [modulSti, zipSti, crxSti], {
      encoding: 'utf8', timeout: 30000, env: { PATH: process.env.PATH, HOME: d, TMPDIR: d, ...ekstra },
    });

    const ok = koer(join(d, 'ok.crx'), { CWS_SIGNING_KEY: engang.privateKey });
    assert.equal(ok.status, 0, ok.stdout + ok.stderr);
    hemmelighedenErIkkeLaekket(ok.stdout + ok.stderr, 'kommandolinjens output');
    const crx = readFileSync(join(d, 'ok.crx'));
    assert.equal(holderSignaturen(crx, engang.publicKey), true, 'den skrevne CRX holder ikke');
    assert.equal(Buffer.compare(laesCrx3(crx).zip, zip), 0, 'den skrevne CRX bærer ikke den zip, der blev givet');

    const uden = koer(join(d, 'uden.crx'), {});
    assert.notEqual(uden.status, 0, 'uden CWS_SIGNING_KEY skal kommandolinjen stoppe');
    assert.equal(existsSync(join(d, 'uden.crx')), false, 'uden nøgle må der ikke skrives en pakke');

    const ugyldig = koer(join(d, 'ugyldig.crx'), { CWS_SIGNING_KEY: 'ikke en nøgle' });
    assert.notEqual(ugyldig.status, 0, 'med en ugyldig nøgle skal kommandolinjen stoppe');
    assert.equal(existsSync(join(d, 'ugyldig.crx')), false, 'med en ugyldig nøgle må der ikke skrives en pakke');
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

// ── publish-cws.sh mod en falsk curl ───────────────────────────────────────────────────────────────────────────────
const falskCurl = `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const url = args.find((a) => a.startsWith('https://')) || '';
fs.appendFileSync(process.env.MOCK_REQUESTS, JSON.stringify({ url, args }) + '\\n');
const i = args.indexOf('--data-binary');
if (i > -1 && String(args[i + 1]).startsWith('@')) fs.copyFileSync(args[i + 1].slice(1), process.env.MOCK_FANGET);
if (url === 'https://oauth2.googleapis.com/token') process.stdout.write(JSON.stringify({ access_token: 'fake-access-token' }));
else if (url.endsWith(':upload')) process.stdout.write(JSON.stringify({ uploadState: 'SUCCEEDED', crxVersion: process.env.MOCK_VERSION }));
else process.stdout.write('{}');
`;

let koersel = 0;
function udgiv(ekstra = {}) {
  const d = mkdtempSync(join(tmpdir(), 'signeret-upload-'));
  const version = `0.97.${process.pid % 60000}.${++koersel}`;
  const zipSti = `/tmp/agent360-browser-mcp-${version}.zip`;
  try {
    mkdirSync(join(d, 'scripts'));
    mkdirSync(join(d, 'extension'));
    mkdirSync(join(d, 'falsk'));
    for (const f of ['publish-cws.sh', 'flow-daekning.sh', 'signer-crx.mjs']) {
      if (existsSync(join(rod, 'scripts', f))) copyFileSync(join(rod, 'scripts', f), join(d, 'scripts', f));
    }
    writeFileSync(join(d, 'extension', 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'Prøve', version }));
    writeFileSync(join(d, 'extension', 'baggrund.js'), '// engangsprøve\n');
    writeFileSync(join(d, 'falsk', 'curl'), falskCurl, { mode: 0o755 });
    const anmodninger = join(d, 'anmodninger.jsonl');
    writeFileSync(anmodninger, '');
    const fanget = join(d, 'fanget.bin');
    const r = spawnSync('bash', [join(d, 'scripts', 'publish-cws.sh'), '--draft'], {
      cwd: d, encoding: 'utf8', timeout: 30000,
      env: {
        PATH: [join(d, 'falsk'), dirname(process.execPath), process.env.PATH].join(':'), HOME: d, TMPDIR: d,
        CWS_CLIENT_ID: 'fake-client-id', CWS_CLIENT_SECRET: 'fake-client-secret', CWS_REFRESH_TOKEN: 'fake-refresh-token',
        CWS_EXTENSION_ID: 'fake-item', CWS_PUBLISHER_ID: 'fake-publisher',
        CWS_SKIP_TESTS: '1', SPRING_FLOW_OVER: '1',
        MOCK_REQUESTS: anmodninger, MOCK_FANGET: fanget, MOCK_VERSION: version,
        ...ekstra,
      },
    });
    const raa = readFileSync(anmodninger, 'utf8');
    return {
      status: r.status,
      ud: `${r.stdout || ''}${r.stderr || ''}${r.error ? `\n${r.error.message}` : ''}`,
      raa,
      anm: raa.split('\n').filter(Boolean).map((l) => JSON.parse(l)),
      fanget: existsSync(fanget) ? readFileSync(fanget) : null,
      zip: existsSync(zipSti) ? readFileSync(zipSti) : null,
    };
  } finally {
    rmSync(d, { recursive: true, force: true });
    rmSync(zipSti, { force: true });
    rmSync(zipSti.replace(/\.zip$/, '.crx'), { force: true });
  }
}

test('publish-cws.sh: med CWS_SIGNING_KEY signeres pakken, og det er CRX\'en, der uploades', udgivelse, () => {
  const r = udgiv({ CWS_SIGNING_KEY: engang.privateKey });
  assert.equal(r.status, 0, r.ud);
  assert.equal(r.anm.filter((a) => a.url.endsWith(':upload')).length, 1, 'der skulle være præcis én upload');
  assert.ok(r.fanget, 'ingen fil blev sendt med --data-binary');
  assert.equal(r.fanget.subarray(0, 4).toString('latin1'), 'Cr24',
    'publish-cws.sh uploadede zip\'en usigneret, selvom CWS_SIGNING_KEY er sat');
  assert.equal(holderSignaturen(r.fanget, engang.publicKey), true, 'den uploadede CRX holder ikke med engangsnøglen');
  assert.ok(r.zip, 'den byggede zip findes ikke');
  assert.equal(Buffer.compare(laesCrx3(r.fanget).zip, r.zip), 0, 'den uploadede CRX bærer ikke den zip, scriptet byggede');
  hemmelighedenErIkkeLaekket(r.ud, 'udgivelsens output');
  hemmelighedenErIkkeLaekket(r.raa, 'curl-kaldene');
});

test('publish-cws.sh: uden CWS_SIGNING_KEY uploades zip\'en som i dag', udgivelse, () => {
  const r = udgiv();
  assert.equal(r.status, 0, r.ud);
  assert.equal(r.anm.filter((a) => a.url.endsWith(':upload')).length, 1, 'der skulle være præcis én upload');
  assert.ok(r.fanget, 'ingen fil blev sendt med --data-binary');
  assert.equal(r.fanget.subarray(0, 4).toString('latin1'), 'PK\x03\x04', 'uden nøgle skal zip\'en uploades uændret');
  assert.ok(r.zip && Buffer.compare(r.fanget, r.zip) === 0, 'den uploadede fil er ikke den byggede zip');
});

test('publish-cws.sh: en ugyldig nøgle stopper udgivelsen, før der går noget på nettet', udgivelse, () => {
  const r = udgiv({ CWS_SIGNING_KEY: 'ikke en nøgle' });
  assert.equal(typeof r.status, 'number', r.ud);
  assert.notEqual(r.status, 0, 'en ugyldig nøgle skal stoppe udgivelsen');
  assert.deepEqual(r.anm, [], 'signeringen skal ske før OAuth og upload; der gik kald på nettet');
});

// En GitHub-hemmelighed, der ikke findes, giver en TOM variabel i trinnet (ikke en usat).
test('publish-cws.sh: en tom CWS_SIGNING_KEY (hemmeligheden findes ikke) uploader usigneret og siger det', udgivelse, () => {
  const r = udgiv({ CWS_SIGNING_KEY: '' });
  assert.equal(r.status, 0, r.ud);
  assert.match(r.ud, /usigneret zip: CWS_SIGNING_KEY er ikke sat/);
  assert.equal(r.anm.filter((a) => a.url.endsWith(':upload')).length, 1, 'der skulle være præcis én upload');
  assert.ok(r.zip && r.fanget && Buffer.compare(r.fanget, r.zip) === 0, 'den uploadede fil er ikke den byggede zip');
});

// ── Workflowet giver nøglen videre ─────────────────────────────────────────────────────────────────────────────────
// publish-cws.sh ser kun CWS_SIGNING_KEY, hvis trinnet, der kører udgivelses-scriptet, har den i SIN env. Uden linjen
// uploades der usigneret, uanset at hemmeligheden er oprettet i GitHub.
test('udgivelse.yml giver CWS_SIGNING_KEY videre til netop det trin, der kalder publish-cws.sh', () => {
  const udgivScript = readFileSync(join(rod, '.internal', 'runbrowsermcpupdate.sh'), 'utf8');
  assert.match(udgivScript, /^\s*run \.\/scripts\/publish-cws\.sh\b/m, 'udgivelses-scriptet kalder ikke længere publish-cws.sh');
  const linjer = readFileSync(join(rod, '.github', 'workflows', 'udgivelse.yml'), 'utf8').split('\n')
    .filter((l) => !/^\s*#/.test(l));
  // Ét trin: fra «      - » til næste trin eller næste job.
  const trin = [];
  let nu = null;
  for (const l of linjer) {
    if (/^ {6}- /.test(l)) trin.push(nu = [l]);
    else if (/^ {0,4}\S/.test(l)) nu = null;
    else nu?.push(l);
  }
  // Trin med --skip-cws altid på (kandidat) når aldrig publish-cws.sh.
  const kalder = trin.filter((t) => {
    const tekst = t.join('\n');
    return tekst.includes('runbrowsermcpupdate.sh') && !/runbrowsermcpupdate\.sh .*--skip-cws/.test(tekst);
  });
  assert.equal(kalder.length, 1, 'der skal være præcis ét trin, der kan nå publish-cws.sh');
  const env = [];
  let iEnv = false;
  for (const l of kalder[0]) {
    if (/^ {8}env:\s*$/.test(l)) iEnv = true;
    else if (/^ {8}\S/.test(l)) iEnv = false;
    else if (iEnv) env.push(l.trim());
  }
  assert.ok(env.includes('CWS_SIGNING_KEY: ${{ secrets.CWS_SIGNING_KEY }}'),
    'trinnet, der kalder publish-cws.sh, får ikke CWS_SIGNING_KEY: der uploades usigneret');
  assert.equal(linjer.filter((l) => l.includes('CWS_SIGNING_KEY')).length, 1,
    'nøglen må kun gives til det ene trin (ikke job, workflow eller andre trin)');
});

// Køres scriptet med sporing (bash -x, til fejlsøgning), må nøglen stadig ikke stå i loggen.
test('publish-cws.sh: nøglen står ikke i output, heller ikke under bash -x', udgivelse, () => {
  const r = udgiv({ CWS_SIGNING_KEY: engang.privateKey, SHELLOPTS: 'xtrace' });
  assert.equal(r.status, 0, r.ud);
  assert.match(r.ud, /^\++ /m, 'sporingen var ikke slået til, så prøven ser intet');
  hemmelighedenErIkkeLaekket(r.ud, 'udgivelsens sporede output');
});

// ── Ingen privat nøgle i repoet ────────────────────────────────────────────────────────────────────────────────────
test('ingen privat nøgle ligger i repoet', () => {
  const moenster = new RegExp('-----BEGIN ' + '(?:[A-Z0-9]+ )*' + 'PRIVATE' + ' KEY-----');
  const springOver = (navn) => navn === 'node_modules' || navn === '.git' || navn.startsWith('.env');
  const fund = [];
  const gaa = (mappe) => {
    for (const e of readdirSync(mappe, { withFileTypes: true })) {
      if (springOver(e.name) || e.isSymbolicLink()) continue;
      const sti = join(mappe, e.name);
      if (e.isDirectory()) gaa(sti);
      else if (e.isFile() && statSync(sti).size <= 2_000_000 && moenster.test(readFileSync(sti, 'latin1'))) fund.push(sti.slice(rod.length + 1));
    }
  };
  for (const m of ['scripts', 'extension', 'mcp-server', 'test', '.github', 'plugin', 'plugins']) {
    if (existsSync(join(rod, m))) gaa(join(rod, m));
  }
  for (const e of readdirSync(rod, { withFileTypes: true })) {
    if (e.isFile() && !springOver(e.name) && statSync(join(rod, e.name)).size <= 2_000_000
      && moenster.test(readFileSync(join(rod, e.name), 'latin1'))) fund.push(e.name);
  }
  assert.deepEqual(fund, [], 'en privat nøgle ligger i repoet; den hører kun i GitHub-hemmeligheden CWS_SIGNING_KEY');
});
