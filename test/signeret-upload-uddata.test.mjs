/**
 * Fuld-review 8214b0de, trin 3 (D97): hvad signeringen skriver ud, og hvad uploadet bærer.
 *
 * Findes fordi mutationsbeviset (MUT-handover-signering.md, linje 124 og 125) fandt fire huller i den signerede upload, som ingen
 * prøve så:
 *   - signer-crx.mjs skrev den private nøgle ud (hele PEM-teksten) i fejlbeskeden, når zip'en ikke kunne læses,
 *   - signer-crx.mjs skrev de første 40 tegn af CWS_SIGNING_KEY ud, når nøglen var ugyldig,
 *   - publish-cws.sh sendte altid application/zip som Content-Type, også med en signeret .crx,
 *   - publish-cws.sh mistede den linje, der gør Content-Type til application/octet-stream, når der er en nøgle.
 * Koden er rigtig. Den eksisterende prøve (signeret-upload.test.mjs) tjekker kun, at nøglen ikke står i uddata ved en LYKKET
 * signering, og at en ugyldig nøgle giver exit forskellig fra 0; den kigger hverken i uddata ved en fejl eller i curl-kaldets headers.
 *
 * Det, prøven kræver:
 *   1. `node scripts/signer-crx.mjs <zip> <crx>` med en gyldig nøgle i CWS_SIGNING_KEY men en zip, der ikke kan læses: exit ≠ 0, ingen
 *      fil, og hverken PEM-teksten, en linje af den eller de første tegn af nøglen står i stdout eller stderr.
 *   2. Det samme med en ugyldig nøgle (afkortet PEM, nøgle uden PEM-ramme, tekst, en offentlig nøgle, en EC-nøgle).
 *   3. publish-cws.sh mod en falsk curl: med nøgle uploades en .crx (Cr24) som «Content-Type: application/octet-stream»; uden nøgle
 *      uploades zip'en som «Content-Type: application/zip».
 *
 * Ingen Chrome, intet net, ingen porte og ingen rigtige nøgler: nøglerne laves her til engangsbrug med Nodes crypto og findes kun i
 * hukommelsen (og i en tom engangsmappe som miljøvariabel), og curl er et falsk script forrest i PATH.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const modulSti = join(rod, 'scripts', 'signer-crx.mjs');

const harZip = spawnSync('zip', ['-v'], { encoding: 'utf8' }).status === 0;
const udgivelse = {
  skip: (process.platform === 'win32' && 'publish-cws.sh og den falske curl kører på POSIX.')
    || (!harZip && 'zip findes ikke på maskinen; publish-cws.sh bygger pakken med zip.'),
};

// ── Engangsnøgler (kun i hukommelsen) ──────────────────────────────────────────────────────────────────────────────
const nogle = (type, opts = {}) => generateKeyPairSync(type, {
  ...opts, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const engang = nogle('rsa', { modulusLength: 2048 });
const ec = nogle('ec', { namedCurve: 'P-256' });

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
const zip = lilleZip('manifest.json', JSON.stringify({ manifest_version: 3, name: 'Prøve', version: '0.0.14' }));

// ── Nøglen i uddata: ingen del af den må stå i det, kommandolinjen skriver ──────────────────────────────────────────────────────
/** Stykker af nøglen på 12 tegn: hele starten (de første 120 tegn) og slutningen. Ingen af dem må stå i en tekst, der skrives ud. */
function stykker(noegle) {
  const t = String(noegle);
  const ud = [];
  for (let i = 0; i < Math.min(t.length, 120); i += 12) ud.push(t.slice(i, i + 12));
  if (t.length > 12) ud.push(t.slice(-12));
  return [...new Set(ud.map((x) => x.trim()).filter((x) => x.length >= 8))];
}
/** Fundne spor af nøglen i en tekst (tom liste = intet lækket). */
function spor(tekst, noegle) {
  const fund = [];
  if (tekst.includes('PRIVATE KEY')) fund.push('«PRIVATE KEY»');
  if (tekst.includes('BEGIN ')) fund.push('«BEGIN »');
  for (const s of stykker(noegle)) if (tekst.includes(s)) fund.push(`stykket «${s}»`);
  return fund;
}
function intetLaekket(tekst, noegle, hvor) {
  const fund = spor(tekst, noegle);
  assert.deepEqual(fund, [], `${hvor} indeholder dele af nøglen: ${fund.join(', ')}`);
}

test('lækagetjekket ser en nøgle, der skrives ud: hele PEM-teksten, de første 40 tegn og en bid af slutningen', () => {
  // Uden dette kunne prøverne herunder være grønne, fordi tjekket ikke kan se noget.
  for (const noegle of [engang.privateKey, 'HEMMELIGT-token-QZX81-HEMMELIGT-token-QZX81-HEMMELIGT-token']) {
    assert.notDeepEqual(spor(`fejl: ${noegle}`, noegle), [], 'hele nøglen ses ikke');
    assert.notDeepEqual(spor(`fejl: ${noegle.slice(0, 40)}`, noegle), [], 'de første 40 tegn ses ikke');
    assert.notDeepEqual(spor(`fejl ${noegle.slice(-20)}`, noegle), [], 'slutningen ses ikke');
    assert.deepEqual(spor('✗ CWS_SIGNING_KEY er ikke en gyldig privat RSA-nøgle i PEM - der er ikke signeret.', noegle), [], 'den faste tekst må ikke ligne en lækage');
  }
});

/** Kommandolinjen i en tom engangsmappe. `noegle` undefined = ingen miljøvariabel. */
function koerSigner({ noegle, zipSti, crxNavn = 'ud.crx' }) {
  const d = mkdtempSync(join(tmpdir(), 'signer-uddata-'));
  try {
    const crxSti = join(d, crxNavn);
    const arg = zipSti === undefined ? join(d, 'pakke.zip') : zipSti(d);
    const r = spawnSync(process.execPath, [modulSti, arg, crxSti], {
      encoding: 'utf8', timeout: 30000,
      env: { PATH: process.env.PATH, HOME: d, TMPDIR: d, ...(noegle === undefined ? {} : { CWS_SIGNING_KEY: noegle }) },
    });
    return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '', ud: `${r.stdout || ''}${r.stderr || ''}${r.error ? `\n${r.error.message}` : ''}`,
      crxFindes: existsSync(crxSti) };
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
}

test('D97 en zip, der ikke kan læses: kommandolinjen stopper uden fil, og nøglen står ikke i stdout eller stderr', () => {
  const tilfaelde = {
    'zip findes ikke': (d) => join(d, 'findes-ikke.zip'),
    'zip-stien er en mappe': (d) => { mkdirSync(join(d, 'mappe.zip')); return join(d, 'mappe.zip'); },
  };
  for (const [navn, zipSti] of Object.entries(tilfaelde)) {
    for (const [nNavn, noegle] of [['PKCS#8-PEM', engang.privateKey], ['PEM uden sidste linjeskift', engang.privateKey.trimEnd()]]) {
      const r = koerSigner({ noegle, zipSti });
      const hvor = `${navn} (${nNavn})`;
      assert.equal(typeof r.status, 'number', `${hvor}: ${r.ud}`);
      assert.notEqual(r.status, 0, `${hvor}: kommandolinjen skulle stoppe`);
      assert.match(r.stderr, /Kunne ikke læse zip'en/, `${hvor}: fejlen skulle komme fra zip-trinnet: ${r.ud}`);
      assert.equal(r.crxFindes, false, `${hvor}: der må ikke skrives en pakke`);
      intetLaekket(r.stderr, noegle, `${hvor}: stderr`);
      intetLaekket(r.stdout, noegle, `${hvor}: stdout`);
    }
  }
});

test('D97 en ugyldig nøgle: kommandolinjen stopper uden fil, og ingen del af CWS_SIGNING_KEY står i stdout eller stderr', () => {
  const garbage = Buffer.alloc(150, 0x5a).toString('base64').match(/.{1,64}/g).join('\n');
  const krop = engang.privateKey.split('\n').filter((l) => l && !l.startsWith('-----'));
  const tilfaelde = {
    // Rammen saettes sammen ved koersel, saa husets vagt «ingen privat nøgle ligger i repoet» (signeret-upload.test.mjs) ikke ser en ramme i filen.
    'afkortet PEM (rammen er der, indholdet er rod)': `-----BEGIN ${'PRIVATE'} KEY-----\n${garbage}\n-----END ${'PRIVATE'} KEY-----\n`,
    'nøgle uden PEM-ramme, én linje': krop.join(''),
    'nøgle uden PEM-ramme, flere linjer': krop.join('\n'),
    'tekst': 'HEMMELIGT-token-QZX81-HEMMELIGT-token-QZX81-HEMMELIGT-token-QZX81',
    'offentlig nøgle': engang.publicKey,
    'EC-nøgle (ikke RSA)': ec.privateKey,
  };
  for (const [navn, noegle] of Object.entries(tilfaelde)) {
    const r = koerSigner({ noegle, zipSti: (d) => { const s = join(d, 'pakke.zip'); writeFileSync(s, zip); return s; } });
    assert.equal(typeof r.status, 'number', `${navn}: ${r.ud}`);
    assert.notEqual(r.status, 0, `${navn}: kommandolinjen skulle stoppe`);
    assert.match(r.stderr, /CWS_SIGNING_KEY er ikke en gyldig privat RSA-nøgle/, `${navn}: fejlen skulle komme fra nøgletrinnet: ${r.ud}`);
    assert.equal(r.crxFindes, false, `${navn}: der må ikke skrives en pakke`);
    intetLaekket(r.stderr, noegle, `${navn}: stderr`);
    intetLaekket(r.stdout, noegle, `${navn}: stdout`);
  }
});

// ── Uploadets Content-Type: publish-cws.sh mod en falsk curl ───────────────────────────────────────────────────────────────────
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
  const d = mkdtempSync(join(tmpdir(), 'signeret-uddata-'));
  const version = `0.14.${process.pid % 60000}.${++koersel}`;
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
    const anm = readFileSync(anmodninger, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    return {
      status: r.status,
      ud: `${r.stdout || ''}${r.stderr || ''}${r.error ? `\n${r.error.message}` : ''}`,
      anm,
      fanget: existsSync(fanget) ? readFileSync(fanget) : null,
    };
  } finally {
    rmSync(d, { recursive: true, force: true });
    rmSync(zipSti, { force: true });
    rmSync(zipSti.replace(/\.zip$/, '.crx'), { force: true });
  }
}

/** Det ene upload-kald og dets Content-Type-headers og den fil, der sendes med --data-binary. */
function uploadKald(r) {
  const op = r.anm.filter((a) => a.url.endsWith(':upload'));
  assert.equal(op.length, 1, `der skulle være præcis ét upload-kald, var ${op.length}: ${r.ud}`);
  const args = op[0].args;
  const headere = args.flatMap((a, i) => (args[i - 1] === '-H' ? [a] : []));
  const typer = headere.filter((h) => /^content-type:/i.test(h));
  const fil = String(args[args.indexOf('--data-binary') + 1] || '').replace(/^@/, '');
  const goog = headere.filter((h) => /^x-goog-upload-/i.test(h)).sort();
  return { typer, fil, goog };
}

test('D97 med CWS_SIGNING_KEY sendes .crx-pakken som «Content-Type: application/octet-stream»', udgivelse, () => {
  const r = udgiv({ CWS_SIGNING_KEY: engang.privateKey });
  assert.equal(r.status, 0, r.ud);
  const { typer, fil, goog } = uploadKald(r);
  assert.ok(r.fanget && r.fanget.subarray(0, 4).toString('latin1') === 'Cr24', 'uploadet skulle være en signeret CRX (Cr24)');
  assert.ok(fil.endsWith('.crx'), `den uploadede fil skulle være .crx-pakken: ${fil}`);
  assert.deepEqual(typer, ['Content-Type: application/octet-stream'], 'en .crx skal sendes som application/octet-stream');
  // Google: uden de to felter behandler butikken pakken som zip (developer.chrome.com/docs/webstore/update, «HTTP headers»).
  assert.deepEqual(goog, [`X-Goog-Upload-File-Name: ${basename(fil)}`, 'X-Goog-Upload-Protocol: raw'], 'en .crx skal meldes som CRX');
});

test('D97 uden CWS_SIGNING_KEY sendes zip\'en som «Content-Type: application/zip»', udgivelse, () => {
  const r = udgiv();
  assert.equal(r.status, 0, r.ud);
  const { typer, fil, goog } = uploadKald(r);
  assert.ok(r.fanget && r.fanget.subarray(0, 4).toString('latin1') === 'PK\x03\x04', 'uden nøgle skulle uploadet være zip\'en (PK)');
  assert.ok(fil.endsWith('.zip'), `den uploadede fil skulle være zip'en: ${fil}`);
  assert.deepEqual(typer, ['Content-Type: application/zip'], 'en zip skal sendes som application/zip');
  assert.deepEqual(goog, [], 'en usigneret zip sendes uden CRX-felterne');
});
