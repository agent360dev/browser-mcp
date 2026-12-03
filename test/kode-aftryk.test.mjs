/**
 * Udgivelsens flowtest skal kunne se at det er KANDIDATENS kode der koerer - ikke bare et versionsnummer der stemmer.
 *
 * MAALT 11/9 af Astra (R2 og e2e-reviewet): flow-gaten kraever én forbundet udvidelse med serverens version. To kopier med
 * samme versionsnummer og forskellig kode er derfor ikke til at skelne, og en udgivelse kan blive godkendt mod gammel kode.
 * Udvidelsen sender nu et fingeraftryk af sin egen `background.js` i haandtrykket (kun et hash - intet forlader maskinen,
 * serveren er 127.0.0.1), serveren viser det i selv-diagnosen, og flowtesten sammenligner med repoets egen fil.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lavBro, parretBro, venteTil } from './hjaelp/bro-i-vm.mjs';
import { kodefiler } from './flow/svar.mjs';


const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const laes = (p) => readFileSync(join(rod, p), 'utf8');

// Samme regnestykke som udvidelsen og flowtesten skal bruge: SHA-256 af udvidelsens kodefiler i fast raekkefoelge,
// de foerste 6 bytes som hex.
// 1.35 (#188, del 2b): aftrykket daekker ogsaa parring-protokol.js, selve beviset.
const KODEFILER = ['background.js', 'offscreen.js', 'parring-protokol.js'];
function aftryk(mappe) {
  const h = createHash('sha256');
  for (const f of KODEFILER) h.update(readFileSync(join(rod, mappe, f)));
  return h.digest('hex').slice(0, 12);
}

test('udvidelsen sender et fingeraftryk af sin egen background.js i haandtrykket', () => {
  const off = laes('extension/offscreen.js');
  assert.match(off, /background\.js/, 'offscreen henter ikke background.js');
  assert.match(off, /SHA-256/, 'der beregnes ikke et SHA-256-aftryk');
  assert.match(off, /kode/, 'haandtrykket sender ikke feltet `kode`');
});

// MAALT 11/9 af Astra (e2e runde 2): haenger hentningen af background.js, blev haandtrykket ALDRIG sendt, og serveren saa
// en forbindelse uden version. Aftrykket er en bekvemmelighed for udgivelsens gate - hilsenen er ikke til forhandling.
// 1.35 (#188, del 2b): hilsenen er nu den FULDE hilsen efter beviset (den foerste er kun en nonce). Proevet mod den aegte offscreen.js og den
// aegte serverside af haandtrykket; aftrykket er det rigtige (SHA-256 af de tre kodefiler), ikke en attrap.
test('haandtrykket sendes selv naar aftrykket aldrig bliver beregnet', async () => {
  const b = lavBro({ search: '?v=1.29.1&i=0123456789abcdef', filFejler: ['background.js'] });
  const { s } = await parretBro({ port: 9876, bro: b });
  const h = s.server.hilsner[0];
  assert.ok(h, `den fulde hilsen blev ikke sendt: ${JSON.stringify(s.sendt)}`);
  assert.equal(h.version, '1.29.1');
  assert.equal(h.kode, null);
});

// MAALT 12/9 af Astra (efterproevning af 19d036a): aftrykket blev kapproendt mod en frist paa 1 s. Tog hentningen 1,3 s,
// sendte udvidelsen `kode: null` - og udgivelsens flow-gate afviste sin EGEN kandidat, selv om koden var den rigtige.
// Et langsomt svar er ikke et forkert svar. Aftrykket eftersendes nu, saa hverken hilsen eller gate afhaenger af et ur.
test('et aftryk der tager laengere end et sekund, eftersendes - hilsenen venter ikke paa det', async () => {
  let slip; const langsomt = new Promise((ok) => { slip = ok; });      // hentningen af background.js hanger, til proeven slipper den
  const b = lavBro({ search: '?v=1.29.1&i=0123456789abcdef', filForsinkelse: { 'background.js': langsomt } });
  const { s } = await parretBro({ port: 9876, bro: b });
  assert.equal(s.server.hilsner[0].kode, null, 'parringen og hilsenen ventede paa aftrykket i stedet for at blive sendt med det samme');
  slip();
  await venteTil(() => s.server.kode, 4000);
  assert.equal(s.server.kode, aftryk('extension'), 'det eftersendte aftryk er ikke SHA-256 af de tre kodefiler i fast raekkefoelge');
});

test('serveren tager ogsaa imod et eftersendt aftryk', () => {
  const srv = laes('mcp-server/index.js');
  assert.match(srv, /msg\.type === 'kode'/, 'serveren tager ikke imod et eftersendt aftryk');
});

test('serveren gemmer aftrykket fra haandtrykket og viser det i selv-diagnosen', () => {
  const srv = laes('mcp-server/index.js');
  assert.match(srv, /conn\.kode = typeof msg\.kode === 'string'/, 'serveren gemmer ikke aftrykket');
  assert.match(srv, /code: c\.kode/, 'selv-diagnosen viser ikke aftrykket pr. udvidelse');
});

test('flowtesten sammenligner udvidelsens aftryk med repoets egen background.js', () => {
  const flow = laes('test/flow/run.mjs');
  assert.match(flow, /createHash\('sha256'\)/, 'flowtesten beregner ikke aftrykket');
  // 3/12-2026 (raekke 44): flowet tager aftrykket af de filer, den maalte udvidelse SELV tager det af (KODEFILER i dens offscreen.js),
  // saa butikkens 1.34 (to filer) og kandidaten (tre) begge maales rigtigt. For kandidaten er det repoets egne kodefiler.
  assert.match(flow, /for \(const fil of kodefiler\(readFileSync\(join\(udvidelsesMappe, 'offscreen\.js'\), 'utf8'\)\)\) repoHash\.update\(readFileSync\(join\(udvidelsesMappe, fil\)\)\)/,
    'flowtesten tager ikke aftrykket af udvidelsens egne kodefiler');
  const egne = kodefiler(laes('extension/offscreen.js'));
  for (const fil of ['background.js', 'offscreen.js']) assert.ok(egne.includes(fil), `udvidelsens aftryk daekker ikke ${fil}: ${egne}`);
  assert.match(flow, /\.slice\(0, 12\)/, 'flowtesten bruger ikke samme laengde som udvidelsen');
  assert.match(flow, /aktiv\[0\]\?\.code|\.code\b/, 'flowtesten sammenligner ikke med det udvidelsen oplyste');
});

test('de to kopier af udvidelsen har samme aftryk - ellers maaler gaten den forkerte fil', () => {
  assert.equal(aftryk('extension'), aftryk('mcp-server/extension'));
  assert.match(aftryk('extension'), /^[0-9a-f]{12}$/);
});

// MAALT 12/9: aftrykket daekkede KUN background.js. Samme dag aendrede jeg offscreen.js (eftersendelsen af aftrykket),
// og den aendring var usynlig for udgivelsens spaerre - en gammel kopi af broen kunne passere som kandidaten.
// Aftrykket daekker nu begge kodefiler. Det er stadig en byggekontrol, ikke et vaern: filerne laeses fra den indlaeste
// udvidelses egen mappe, saa det beviser hvilke FILER der er indlaest, ikke hvilken kode der koerer i et gammelt dokument.
test('aftrykket daekker ogsaa offscreen.js - ellers er broen usynlig for gaten', () => {
  const off = laes('extension/offscreen.js');
  assert.match(off, /KODEFILER|offscreen\.js/, 'udvidelsen hasher ikke offscreen.js med');
  const flow = laes('test/flow/run.mjs');
  assert.match(flow, /offscreen\.js/, 'flowtesten hasher ikke offscreen.js med');
});

test('aendres EN af kodefilerne, aendres aftrykket', () => {
  const h = (indhold) => {
    const c = createHash('sha256');
    for (const [i, f] of KODEFILER.entries()) c.update(indhold[i] ?? readFileSync(join(rod, 'extension', f)));
    return c.digest('hex').slice(0, 12);
  };
  const nu = h([]);
  assert.notEqual(h([Buffer.from('aendret background')]), nu, 'en aendret background.js aendrer ikke aftrykket');
  assert.notEqual(h([null, Buffer.from('aendret offscreen')]), nu, 'en aendret offscreen.js aendrer ikke aftrykket');
});
