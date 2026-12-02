/**
 * PARRINGEN ER TRUKKET TILBAGE I 1.30.1 - og disse proever beviser at den er det, begge steder.
 *
 * 1.30.0 udgav en parringsnoegle (issue #10). 26/9 maalte et panel og et review at den ikke holdt:
 *  - udvidelsen sendte noeglen i hilsenen til ENHVER server paa en port i spaendet og tog den
 *    tilbage som bevis, saa et fremmed program kunne parre sig ved at gentage den (0 -> 1 kommando);
 *  - en halvt parret opsaetning kaprede den anden profils server (3 af 8 forsoeg);
 *  - en 1.30.0-udvidelse kunne aldrig laese sin noegle og blev laast ude (4003) af en server med
 *    noeglen sat - som popup'en bad brugeren om.
 * En sikring der ikke sikrer, er vaerre end ingen. Den kommer igen redesignet.
 *
 * Det der IKKE handlede om parring, bevares og proeves stadig her: svar bindes til den forbindelse
 * kommandoen gik til, og offscreen.js roerer kun chrome.runtime.
 */

import { test } from 'node:test';
import { tomtHjem } from './hjaelp/tomt-hjem.mjs';   // 1.35 (#188): serveren faar et tomt hjem, ikke brugerens
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lavBro, parretBro } from './hjaelp/bro-i-vm.mjs';
import { createRequire } from 'node:module';
import { ledigtSpaend } from './hjaelp/ledigt-spaend.mjs';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const krav = createRequire(join(rod, 'mcp-server', 'index.js'));
const WebSocket = krav('ws');

// Spaendet kommer fra den faelles hjaelper - se test/hjaelp/ledigt-spaend.mjs for hvorfor
// faste spaend kostede baade her og i to andre proevefiler.
const SPAEND = await ledigtSpaend();

/** Starter den aegte server, faar den til at binde en port, og giver porten tilbage. */
async function serverMedNoegle(noegle) {
  const p = spawn(process.execPath, [join(rod, 'mcp-server', 'index.js')], {
    // ⛔ MAALT 21/9: uden eget spaend bandt proeven 9876/9877 - Gustavs EGET spaend. Hver
    // `npm test` tog altsaa pladser i den pulje hans 5-12 chats deler, og hans koerende
    // udvidelse forbandt til proevens server og blev afvist igen og igen. Er puljen fuld
    // (maalt 7/9: 37 servere), kaster serveren efter 10 s og seks proever bliver roede paa
    // uaendret kode.
    //
    // BROWSER_MCP_TOKEN nulstilles ogsaa foerst: arves den fra skallen, koerer
    // «uden noegle»-proeverne i virkeligheden MED noegle og maaler det modsatte af deres navn.
    env: { ...process.env, ...tomtHjem(), BROWSER_MCP_TOKEN: '',
      BROWSER_MCP_BASE_PORT: String(SPAEND), BROWSER_MCP_MAX_PORT: String(SPAEND + 4),
      ...(noegle ? { BROWSER_MCP_TOKEN: noegle } : {}) },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let fejl = '';
  p.stderr.on('data', (d) => { fejl += d.toString(); });
  const skriv = (o) => p.stdin.write(JSON.stringify(o) + '\n');
  skriv({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'proeve', version: '0' } } });
  await new Promise((ok) => p.stdout.once('data', ok));
  skriv({ jsonrpc: '2.0', method: 'notifications/initialized' });
  // Porten bindes foerst naar browseren faktisk skal bruges - derfor et vaerktoejskald.
  // Svaret ventes ikke: uden udvidelse proever det i flere sekunder, og det er porten vi vil have.
  skriv({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'browser_list_tabs', arguments: {} } });

  // Porten LAESES af serverens egen log. En skanning af spaendet ville finde den foerste
  // levende browser-mcp paa maskinen - og paa denne maskine koerer der altid nogle - saa
  // testen ville maale en HELT anden proces uden noegle og alligevel se groen ud.
  for (let i = 0; i < 200; i++) {
    const m = fejl.match(/listening on ws:\/\/127\.0\.0\.1:(\d+)/);
    if (m) return { proces: p, port: Number(m[1]), fejl: () => fejl };
    await new Promise((ok) => setTimeout(ok, 50));
  }
  p.kill();
  throw new Error('serveren bandt aldrig en port: ' + fejl);
}

/**
 * Melder sig som udvidelse, sender et vaerktoejskald gennem serveren, og rapporterer hvad der skete.
 *
 * ⛔ Astra 26/9: foerste udgave svarede efter 900 ms uanset hvad, ogsaa naar soklen ALDRIG aabnede.
 * «Ikke lukket» beviser ikke «kom ind». Nu skal soklen aabne inden for fristen, og udvidelsen skal
 * modtage et rigtigt vaerktoejskald - det er det «kom ind» betyder.
 */
async function udvidelseHilser(port, hilsen, server = null) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, { origin: 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' });
  const svar = [];
  let lukket = null;
  ws.on('message', (d) => { try { svar.push(JSON.parse(d.toString())); } catch { /* ikke json */ } });
  ws.on('close', (kode) => { lukket = kode; });
  ws.on('error', () => {});
  const aabnet = await Promise.race([
    new Promise((ok) => ws.on('open', () => ok(true))),
    new Promise((ok) => setTimeout(() => ok(false), 3000)),
  ]);
  if (aabnet) ws.send(JSON.stringify(hilsen));
  await new Promise((ok) => setTimeout(ok, 400));
  let kald = null;
  if (aabnet && server) {
    server.proces.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 77, method: 'tools/call',
      params: { name: 'browser_list_tabs', arguments: {} } }) + '\n');
    for (let n = 0; n < 50 && !kald; n++) {
      kald = svar.find((m) => typeof m?.method === 'string') || null;
      if (!kald) await new Promise((ok) => setTimeout(ok, 100));
    }
  }
  try { ws.close(); } catch { /* lukket */ }
  return { aabnet, svar, lukket, kald };
}


const HILSEN = { type: 'hello', extensionId: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', version: '1.29.2', kode: 'abcdef012345' };

test('uden noegle er intet aendret - udvidelsen kommer ind som i dag', async () => {
  const s = await serverMedNoegle(null);
  try {
    const r = await udvidelseHilser(s.port, HILSEN, s);
    assert.equal(r.aabnet, true, 'soklen aabnede aldrig - proeven kan ikke maale noget');
    assert.equal(r.lukket, null, 'serveren lukkede en helt almindelig udvidelse ude');
    assert.ok(r.kald, 'udvidelsen fik aldrig et vaerktoejskald - den kom ikke ind');
    assert.equal(r.svar.find((m) => m.type === 'parring'), undefined, 'der blev sendt en parringskvittering');
  } finally { s.proces.kill(); }
});

test('BROWSER_MCP_TOKEN ignoreres: en udvidelse uden noegle kommer ind, og serveren siger hvorfor', async () => {
  // Det er netop butikkens 1.30.0-udvidelse: den kan aldrig sende sin noegle. Med parringen
  // aktiv blev den lukket ude med 4003; nu skal den ind, og brugeren skal kunne se hvorfor
  // noeglen ikke virker.
  const s = await serverMedNoegle('arbejde');
  try {
    const r = await udvidelseHilser(s.port, HILSEN, s);
    assert.equal(r.aabnet, true, 'soklen aabnede aldrig - proeven kan ikke maale noget');
    assert.equal(r.lukket, null, `en udvidelse uden noegle blev lukket ude (kode ${r.lukket}) - parringen er ikke trukket tilbage`);
    assert.ok(r.kald, 'udvidelsen uden noegle fik aldrig et vaerktoejskald - serveren holder den stadig ude');
    assert.match(s.fejl(), /BROWSER_MCP_TOKEN is ignored\. From 1\.35 pairing needs no variable/,
      'serveren tier om at noeglen ignoreres - brugeren tror han er beskyttet');
  } finally { s.proces.kill(); }
});

test('med noegle sat gentager serveren den aldrig - heller ikke til en udvidelse der sender en', async () => {
  const s = await serverMedNoegle('arbejde');
  try {
    const r = await udvidelseHilser(s.port, { ...HILSEN, noegle: 'arbejde' });
    assert.equal(r.aabnet, true, 'soklen aabnede aldrig - proeven kan ikke maale noget');
    assert.equal(r.lukket, null);
    assert.equal(r.svar.find((m) => m.type === 'parring'), undefined,
      'serveren sendte en parringskvittering - noeglen er stadig i spil');
    assert.ok(!JSON.stringify(r.svar).includes('arbejde'), 'serveren gentog noeglen over broen');
  } finally { s.proces.kill(); }
});

test('en fremmed forbindelse kan ikke besvare en andens kommando', async () => {
  const s = await serverMedNoegle(null);
  try {
    // Den aegte udvidelse.
    const aegte = new WebSocket(`ws://127.0.0.1:${s.port}`, { origin: 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' });
    const modtaget = [];
    aegte.on('message', (d) => { try { modtaget.push(JSON.parse(d.toString())); } catch { /* ikke json */ } });
    aegte.on('error', () => {});
    await new Promise((ok) => aegte.on('open', ok));
    aegte.send(JSON.stringify(HILSEN));

    // Angriberen: ingen hilsen - men lytter med paa broen.
    const fremmed = new WebSocket(`ws://127.0.0.1:${s.port}`, { origin: 'chrome-extension://cccccccccccccccccccccccccccccccc' });
    fremmed.on('error', () => {});
    await new Promise((ok) => fremmed.on('open', ok));
    await new Promise((ok) => setTimeout(ok, 300));

    // Serveren skal sende et kald til den AEGTE. Angriberen forsoeger at svare foerst.
    s.proces.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/call',
      params: { name: 'browser_list_tabs', arguments: {} } }) + '\n');
    for (let i = 0; i < 40 && modtaget.filter((m) => m.method).length === 0; i++) {
      await new Promise((ok) => setTimeout(ok, 100));
    }
    const kald = modtaget.find((m) => m.method);
    assert.ok(kald, 'den aegte udvidelse fik aldrig kaldet - proeven kan ikke maale noget');

    let svaret = null;
    const slut = new Promise((ok) => {
      const t = setInterval(() => {
        const l = s.fejl();
        if (/Ignored a reply to command/.test(l)) { svaret = 'afvist'; clearInterval(t); ok(); }
      }, 100);
      setTimeout(() => { clearInterval(t); ok(); }, 4000);
    });
    fremmed.send(JSON.stringify({ id: kald.id, result: { tabs: [{ id: 1, url: 'https://forfalsket.example' }] } }));
    await slut;

    assert.equal(svaret, 'afvist',
      'et forfalsket svar fra en fremmed forbindelse blev accepteret - agenten ville handle '
      + 'paa data der aldrig kom fra browseren');
    try { aegte.close(); fremmed.close(); } catch { /* lukket */ }
  } finally { s.proces.kill(); }
});

// ── Udvidelsens side ────────────────────────────────────────────────────────
// 1.35 (#188, del 2b): udvidelsen har en NY parring (parring-udvidelse.test.mjs). Det, der blev laert i 1.30.1, staar stadig: ingen noegle sendes
// nogensinde i en hilsen, og baggrunden udleverer den ikke. Det, der er aendret: en forbindelse udfoerer foerst kommandoer, naar serveren har
// bevist noeglen - 1.30.1's «kommandoer udfoeres med det samme» er det modsatte af 1.35 og er erstattet her.

test('udvidelsen sender ingen noegle i en hilsen - heller ikke en som 1.30.0 naaede at gemme', async () => {
  const b = lavBro();
  b.idb.saet('bmcp-parring', 'noegler', 'serverId', { serverId: 'f'.repeat(32), k: 'gammel-noegle-fra-1.30.0', oprettet: 0, senest: 0 });
  const s = await b.aabn(9876);
  const hello = s.sendt.find((m) => m.type === 'hello');
  assert.ok(hello, 'udvidelsen hilste ikke - proeven kan ikke maale noget');
  assert.equal('noegle' in hello, false, 'hilsenen baerer stadig et noegle-felt');
  assert.equal(JSON.stringify(s.sendt).includes('gammel-noegle'), false);
  assert.equal(b.sendt('bmcp_hent_parringsnoegle').length, 0, 'udvidelsen spoerger stadig baggrunden om noeglen');
});

test('kommandoer udfoeres foerst, naar serveren har bevist noeglen - og saa med det samme, uden en ny kvittering', async () => {
  const b = lavBro();
  const s = await b.aabn(9876);
  await s.onmessage({ data: JSON.stringify({ id: 1, method: 'get_page_content', params: {} }) });
  assert.equal(b.sendt('mcp_command').length, 0, 'en kommando blev udfoert, foer serveren havde bevist noget');
  const { b: b2, s: s2 } = await parretBro({ port: 9876 });
  await s2.onmessage({ data: JSON.stringify({ id: 1, method: 'get_page_content', params: {} }) });
  assert.equal(b2.sendt('mcp_command').length, 1, 'kommandoen blev ikke udfoert paa en bevist forbindelse');
});

test('en parringsbesked fra en gammel server ignoreres, og soklen lever', async () => {
  const b = lavBro();
  const s = await b.aabn(9876);
  await s.onmessage({ data: JSON.stringify({ type: 'parring', ok: true, noegle: 'hvad-som-helst' }) });
  assert.equal(s.readyState, 1, 'udvidelsen lukkede soklen paa en parringsbesked');
  assert.equal(b.sendt('mcp_command').length, 0, 'en besked uden method blev sendt videre som kommando');
});

test('null og beskeder uden method faar ikke udvidelsen til at kaste eller udfoere noget', async () => {
  const { b, s } = await parretBro({ port: 9876 });
  await s.onmessage({ data: 'null' });
  await s.onmessage({ data: JSON.stringify({ id: 7 }) });
  await s.onmessage({ data: 'ikke json' });
  assert.equal(b.sendt('mcp_command').length, 0);
});

test('offscreen.js roerer kun chrome.runtime - alt andet findes ikke der', () => {
  const kilde = readFileSync(join(rod, 'extension/offscreen.js'), 'utf8');
  // Kommentarer ud foerst: filen FORKLARER fejlen, og forklaringen maa ikke udloese vagten.
  const kode = kilde.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const brugt = [...new Set([...kode.matchAll(/\bchrome\.([a-zA-Z]+)/g)].map((m) => m[1]))];

  // ⛔ Detektoren proeves mod et kendt-sandt tilfaelde, foer «ingen fund» betyder noget.
  const proeve = [...new Set([...'chrome.storage.local.get(1)'.matchAll(/\bchrome\.([a-zA-Z]+)/g)].map((m) => m[1]))];
  assert.deepEqual(proeve, ['storage'], 'detektoren finder ikke et chrome-navnerum den faar forelagt');

  assert.deepEqual(brugt, ['runtime'],
    `offscreen.js roerer ${brugt.join(', ')}. Kun runtime findes i et offscreen-dokument - `
    + 'alt andet kaster, og et slugt kast er praecis hvad der gjorde parringen ubrugelig i 1.30.0.');
});

test('popup\'en har ingen parring - brugeren kan ikke taende en sikring der ikke sikrer', () => {
  const html = readFileSync(join(rod, 'extension/popup.html'), 'utf8');
  const js = readFileSync(join(rod, 'extension/popup.js'), 'utf8');
  assert.equal(/id="pairKey"|id="savePair"|Pairing \(optional\)/.test(html), false, 'popup.html viser stadig parringen');
  assert.equal(/parringsnoegle|BROWSER_MCP_TOKEN/.test(js), false, 'popup.js saetter eller viser stadig noeglen');
});

test('baggrunden udleverer ingen noegle og skubber ingen noegle-aendring', async () => {
  const { indlaesUdvidelse } = await import('./hjaelp/udvidelses-sele.mjs');
  const u = indlaesUdvidelse({ svar: { 'storage.local.get': { parringsnoegle: 'arbejde' } } });
  const svar = await new Promise((ok) => {
    for (const fn of u.lyttere.get('runtime.onMessage') || []) fn({ type: 'bmcp_hent_parringsnoegle' }, {}, ok);
    setTimeout(() => ok('intet svar'), 200);
  });
  assert.ok(svar === 'intet svar' || svar?.noegle === undefined, `baggrunden udleverede noeglen: ${JSON.stringify(svar)}`);
  await u.fyr('storage.onChanged', { parringsnoegle: { newValue: 'ny' } }, 'local');
  assert.equal(u.optager.kald.filter((k) => k.args?.[0]?.type === 'bmcp_parringsnoegle_aendret').length, 0,
    'baggrunden skubber stadig noegle-aendringer til offscreen');
});
