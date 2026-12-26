// Signerede uploads til Chrome Web Store (planens 9.7, kortet BMCP-H3).
//
// Pakker en zip som CRX3 signeret med udgiverens RSA-nøgle, så butikken efter Opt In kan se, at pakken
// kommer fra os. Kun Nodes indbyggede moduler: prøven kopierer filen alene ud og kører den derfra.
//
// CRX3-formatet (Chromiums components/crx_file/crx3.proto):
//   "Cr24" · LE32(3) · LE32(headerlængde) · CrxFileHeader · zip
//   CrxFileHeader { 2: AsymmetricKeyProof sha256_with_rsa, 10000: bytes signed_header_data }
//   AsymmetricKeyProof { 1: bytes public_key (SPKI-DER), 2: bytes signature }
//   SignedData { 1: bytes crx_id } (de første 16 bytes af SHA-256 over SPKI)
//   Der signeres over "CRX3 SignedData\0" · LE32(len(signed_header_data)) · signed_header_data · zip.
//
// Kommandolinje: CWS_SIGNING_KEY=<PEM> node scripts/signer-crx.mjs <zip> <crx-ud>
// Nøglen læses kun fra miljøet og skrives aldrig ud.

import { createHash, createPrivateKey, createPublicKey, sign, verify, KeyObject } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const MAGI = Buffer.from('Cr24', 'latin1');
const SIGNATUR_PRAEFIKS = Buffer.from('CRX3 SignedData\x00', 'latin1');

function varint(n) {
  const ud = [];
  if (n > 0xffffffff) throw new Error('for stor længde');
  let v = n >>> 0;
  while (v >= 0x80) { ud.push((v & 0x7f) | 0x80); v >>>= 7; }
  ud.push(v);
  return Buffer.from(ud);
}

function le32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0, 0);
  return b;
}

function felt(tag, data) {
  return Buffer.concat([Buffer.from(tag), varint(data.length), data]);
}

function privatNoegleAf(privatNoegle) {
  const noegle = privatNoegle instanceof KeyObject ? privatNoegle : createPrivateKey(privatNoegle);
  if (noegle.type !== 'private') throw new Error('nøglen er ikke privat');
  if (noegle.asymmetricKeyType !== 'rsa') throw new Error('nøglen er ikke RSA');
  return noegle;
}

function signeredeData(signedHeaderData, zip) {
  return Buffer.concat([SIGNATUR_PRAEFIKS, le32(signedHeaderData.length), signedHeaderData, zip]);
}

function crxIdAf(spki) {
  return createHash('sha256').update(spki).digest().subarray(0, 16);
}

export function signerCrx(zip, privatNoegle) {
  const zipBuf = Buffer.from(zip);
  const noegle = privatNoegleAf(privatNoegle);
  const spki = createPublicKey(noegle).export({ type: 'spki', format: 'der' });
  const crxId = crxIdAf(spki);
  const signedHeaderData = felt([0x0a], crxId);
  const signatur = sign('sha256', signeredeData(signedHeaderData, zipBuf), noegle);
  const proof = Buffer.concat([felt([0x0a], spki), felt([0x12], signatur)]);
  const header = Buffer.concat([felt([0x12], proof), felt([0x82, 0xf1, 0x04], signedHeaderData)]);
  return Buffer.concat([MAGI, le32(3), le32(header.length), header, zipBuf]);
}

// Læser en protobuf-besked som en liste af { nr, type, vaerdi }. Kaster ved afkortede eller ugyldige data.
function laesVarint(buf, pos) {
  let v = 0;
  let skift = 0;
  for (;;) {
    if (pos >= buf.length) throw new Error('afkortet varint');
    const b = buf[pos++];
    if (skift >= 35) throw new Error('for lang varint');
    v += (b & 0x7f) * 2 ** skift;
    skift += 7;
    if ((b & 0x80) === 0) return [v, pos];
  }
}

function laesBesked(buf) {
  const felter = [];
  let pos = 0;
  while (pos < buf.length) {
    let noegle;
    [noegle, pos] = laesVarint(buf, pos);
    const nr = Math.floor(noegle / 8);
    const type = noegle % 8;
    if (nr === 0) throw new Error('felt 0');
    if (type === 0) {
      let v; [v, pos] = laesVarint(buf, pos);
      felter.push({ nr, type, vaerdi: v });
    } else if (type === 1) {
      if (pos + 8 > buf.length) throw new Error('afkortet');
      pos += 8;
    } else if (type === 2) {
      let len; [len, pos] = laesVarint(buf, pos);
      if (pos + len > buf.length) throw new Error('afkortet');
      felter.push({ nr, type, vaerdi: buf.subarray(pos, pos + len) });
      pos += len;
    } else if (type === 5) {
      if (pos + 4 > buf.length) throw new Error('afkortet');
      pos += 4;
    } else {
      throw new Error('ukendt wiretype');
    }
  }
  return felter;
}

export function efterproevCrx(crx, offentligNoegle) {
  try {
    const buf = Buffer.from(crx);
    if (buf.length < 12) return false;
    if (!buf.subarray(0, 4).equals(MAGI)) return false;
    if (buf.readUInt32LE(4) !== 3) return false;
    const headerLaengde = buf.readUInt32LE(8);
    if (12 + headerLaengde > buf.length) return false;
    const header = buf.subarray(12, 12 + headerLaengde);
    const zip = buf.subarray(12 + headerLaengde);

    const noegle = offentligNoegle instanceof KeyObject && offentligNoegle.type === 'public'
      ? offentligNoegle
      : createPublicKey(offentligNoegle);
    if (noegle.asymmetricKeyType !== 'rsa') return false;
    const spki = noegle.export({ type: 'spki', format: 'der' });

    const felter = laesBesked(header);
    const signedHeaderFelter = felter.filter((f) => f.nr === 10000 && f.type === 2);
    if (signedHeaderFelter.length !== 1) return false;
    const signedHeaderData = signedHeaderFelter[0].vaerdi;

    const idFelter = laesBesked(signedHeaderData).filter((f) => f.nr === 1 && f.type === 2);
    if (idFelter.length !== 1 || !idFelter[0].vaerdi.equals(crxIdAf(spki))) return false;

    const data = signeredeData(signedHeaderData, zip);
    for (const f of felter) {
      if (f.nr !== 2 || f.type !== 2) continue;
      const bevis = laesBesked(f.vaerdi);
      const pk = bevis.find((b) => b.nr === 1 && b.type === 2);
      const sig = bevis.find((b) => b.nr === 2 && b.type === 2);
      if (!pk || !sig || !pk.vaerdi.equals(spki)) continue;
      if (verify('sha256', data, noegle, sig.vaerdi)) return true;
    }
    return false;
  } catch {
    return false;
  }
}

if (process.argv[1]?.endsWith('signer-crx.mjs')) {
  const [zipSti, crxSti] = process.argv.slice(2);
  if (!zipSti || !crxSti) {
    console.error('brug: CWS_SIGNING_KEY=<PEM> node scripts/signer-crx.mjs <zip> <crx-ud>');
    process.exit(1);
  }
  const pem = process.env.CWS_SIGNING_KEY;
  if (!pem || !pem.trim()) {
    console.error('✗ CWS_SIGNING_KEY er ikke sat - der er ikke signeret.');
    process.exit(1);
  }
  let noegle;
  try {
    noegle = privatNoegleAf(pem);
  } catch {
    // Fast tekst: crypto's egen fejlbesked kunne i princippet gengive dele af nøglen.
    console.error('✗ CWS_SIGNING_KEY er ikke en gyldig privat RSA-nøgle i PEM - der er ikke signeret.');
    process.exit(1);
  }
  let zip;
  try {
    zip = readFileSync(zipSti);
  } catch {
    console.error(`✗ Kunne ikke læse zip'en: ${zipSti}`);
    process.exit(1);
  }
  let crx;
  try {
    crx = signerCrx(zip, noegle);
  } catch {
    console.error('✗ Signeringen fejlede - der er ikke signeret.');
    process.exit(1);
  }
  if (!efterproevCrx(crx, createPublicKey(noegle))) {
    console.error('✗ Den signerede pakke holdt ikke ved efterprøvningen - der er ikke skrevet nogen fil.');
    process.exit(1);
  }
  try {
    writeFileSync(crxSti, crx);
  } catch {
    console.error(`✗ Kunne ikke skrive CRX'en: ${crxSti}`);
    process.exit(1);
  }
  console.log(`CRX signeret: ${crxSti}`);
}
