/**
 * Adfaerdstests for broen (extension/offscreen.js).
 *
 * MAALT 22/8: broen havde INGEN adfaerdstest. Jeg erstattede hele dens videresendelse
 * til background med `{ __muteret: true }` - altsaa en udvidelse der ikke gjorde
 * noget som helst - og suiten var 116/116 groen. Det er den fejl denne fil lukker.
 *
 * Funktionerne klippes ud af den aegte kilde og koeres mod stubbede globaler.
 * Hver test er mutations-verificeret: koden er braekket, testen set blive roed,
 * koden sat tilbage.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const kilde = readFileSync(new URL('../extension/offscreen.js', import.meta.url), 'utf8');

function udklip(navn) {
  const start = kilde.search(new RegExp(`(async )?function ${navn}\\s*\\(`));
  assert.ok(start > -1, `${navn} findes ikke i offscreen.js`);
  let dybde = 0;
  for (let j = kilde.indexOf('{', start); j < kilde.length; j++) {
    if (kilde[j] === '{') dybde++;
    else if (kilde[j] === '}' && --dybde === 0) return kilde.slice(start, j + 1);
  }
  throw new Error(`kunne ikke afgraense ${navn}`);
}

/** Rejser scanPorts + harServer mod stubbede fetch/WebSocket og rapporterer adfaerden. */
async function koerSkan({ levende = [], fremmede = [], allerede = new Map() } = {}) {
  const log = { probet: [], forbundet: [] };

  // `fremmede` er porte hvor der sidder en HELT anden HTTP-server. De svarer altsaa
  // paent - bare ikke 426. Uden dem i stubben kunne testen ikke se forskel paa
  // "tjekker status" og "tjekker at der kom et svar overhovedet".
  const fetchStub = async (url) => {
    const port = Number(url.match(/:(\d+)/)[1]);
    log.probet.push(port);
    if (levende.includes(port)) return { status: 426 };
    if (fremmede.includes(port)) return { status: 200 };
    throw new Error('ECONNREFUSED');
  };
  const WebSocketStub = function (url) {
    log.forbundet.push(Number(url.match(/:(\d+)/)[1]));
    this.readyState = 0;
    this.close = () => {};
  };
  WebSocketStub.OPEN = 1; WebSocketStub.CONNECTING = 0;

  const src = [
    'const BASE_PORT = 9876, MAX_PORT = 9895;',
    'const PROBE_TIMEOUT_MS = 400;',
    // ⛔ Laeses fra kilden, ikke skrevet af. En kopi her ville tavst afvige fra produktet,
    // og saa maaler proeven en anden konstant end den der koerer. Sikkerhedsventilen paa
    // skannings-laasen er selv vogtet i test/skanner-laas.test.mjs.
    (kilde.match(/const SCAN_MAX_MS = \d+;/) || ['const SCAN_MAX_MS = 15000;'])[0],
    'let skanner = false;',
    // Porte med en probe i luften - samme mekanik som i produktet, se offscreen.js.
    'const iLuften = new Set();',
    // Ejeren af skannings-laasen (Astra A#16) - samme mekanik som i produktet, se offscreen.js.
    'let skanEjer = 0;',
    // 1.35 (#188): porte, der netop har afvist et bevis, springes over; i denne proeve har ingen gjort det.
    'const afvisteIndtil = new Map();',
    // 1.35.1: baggrunden er tjekket, og udvidelsen skal ikke genindlaeses (maalt i test/gammel-baggrund.test.mjs).
    'const baggrundTjekket = Promise.resolve();',
    'function tryConnect(p) { new WebSocket(`ws://127.0.0.1:${p}`); }',
    udklip('harServer'),
    udklip('scanPorts'),
    'return scanPorts();',
  ].join('\n');

  const fn = new Function('fetch', 'WebSocket', 'connections', 'AbortSignal', 'console',
    `return (async () => { ${src} })()`);
  await fn(fetchStub, WebSocketStub, allerede, { timeout: () => undefined }, { log() {}, warn() {} });
  return log;
}

// ── Mutations-verificeret: `svar.status === 426` -> `true` gav roed.
test('der aabnes KUN WebSockets mod porte hvor der faktisk sidder en server', async () => {
  const r = await koerSkan({ levende: [9878, 9881] });
  assert.equal(r.probet.length, 20, 'alle 20 porte skal probes - det er gratis i Chromes regnskab');
  assert.deepEqual(r.forbundet.sort(), [9878, 9881],
    'en WebSocket mod en doed port taeller som et mislykket haandtryk og goer Chromes bremse haardere');
});

// ── Mutations-verificeret: fjernet `continue` for aabne forbindelser gav roed.
test('en port der allerede er forbundet proeves ikke igen', async () => {
  const aaben = new Map([[9878, { readyState: 1 }]]);
  const r = await koerSkan({ levende: [9878, 9881], allerede: aaben });
  assert.ok(!r.probet.includes(9878), 'en aaben forbindelse skal ikke engang probes');
  assert.deepEqual(r.forbundet, [9881]);
});

// ── Mutations-verificeret: fjernet CONNECTING-tjekket gav roed.
test('en port midt i et haandtryk faar lov at goere det faerdigt', async () => {
  const undervejs = new Map([[9880, { readyState: 0 }]]);
  const r = await koerSkan({ levende: [9880], allerede: undervejs });
  assert.deepEqual(r.forbundet, [], 'at aabne endnu en socket mod samme port var dobbeltforbindelses-fejlen fra 21/8');
});

test('ingen levende porte betyder ingen WebSockets overhovedet', async () => {
  const r = await koerSkan({ levende: [] });
  assert.equal(r.forbundet.length, 0);
});

// ── Mutations-verificeret: `svar.status === 426` -> `true` gav roed FOERST efter
//    at stubben kunne svare 200. Med en stub der bare kastede, slap mutationen
//    igennem - testen maalte "kom der et svar", ikke "var det en ws-server".
test('en fremmed HTTP-server paa porten forveksles ikke med en MCP-server', async () => {
  const r = await koerSkan({ levende: [9878], fremmede: [9880, 9884] });
  assert.deepEqual(r.forbundet, [9878],
    'kun 426 betyder ws-server. Et vilkaarligt 200-svar er en anden tjeneste, ' +
    'og at aabne en WebSocket mod den er baade nytteloest og usikkert.');
});

// ── Den vigtigste taerskel. Chromes bremse kan lovligt holde et haandtryk i op til
//    5000 ms (services/network/websocket_throttler.cc). Lukker vi foer, taeller det
//    som en FEJL der goer bremsen haardere - en spiral vi selv driver.
//    MAALT 22/8: med 2000 ms var den 10. chat 15,5 sek om at komme op.
test('afbryderen ligger OVER Chromes 5-sekunders bremse', () => {
  const m = kilde.match(/const connectTimeout = setTimeout\([\s\S]{0,120}?\},\s*(\d+)\);/);
  assert.ok(m, 'connectTimeout skal findes');
  assert.ok(Number(m[1]) > 5000,
    `afbryderen er ${m[1]} ms - under Chromes maksimale bremse paa 5000 ms. ` +
    'Hver for tidlig lukning taeller som et mislykket haandtryk og forlaenger den naeste.');
});

// ── Mutations-verificeret: erstattet sendMessage-kaldet med en konstant gav roed.
//    Det er praecis den mutation der slap igennem den gamle suite.
test('broen videresender faktisk kommandoer til background', () => {
  // 1.35 (#188): kommandoen udfoeres af udfoerKommando, som behandl kalder, naar forbindelsen er bevist.
  const blok = udklip('udfoerKommando');
  // 30/11: kaldet gaar nu gennem sendTilBaggrund (et nyt forsoeg, naar baggrundsdelen ikke lytter), og den skal selv sende det.
  assert.match(blok, /await sendTilBaggrund\(/,
    'uden det her kald er udvidelsen fuldstaendig stum - den modtager kommandoer og goer intet');
  const hjaelper = kilde.slice(kilde.indexOf('async function sendTilBaggrund'), kilde.indexOf('function updateStatus'));
  assert.match(hjaelper, /return await chrome\.runtime\.sendMessage\(besked\)/, 'sendTilBaggrund skal faktisk sende beskeden til background');
  assert.match(blok, /port/, 'porten skal med, ellers ved background ikke hvilken session der ejer fanen');
  assert.match(blok, /type: 'mcp_command'/);
  assert.match(udklip('behandl'), /udfoerKommando\(ws, st, msg\)/, 'en bevist forbindelses kommando naar aldrig udfoerKommando');
  assert.ok(kilde.indexOf('ws.onmessage') > 0, 'onmessage-handleren skal findes');
});

// ── Mutations-verificeret: fjernet hello-blokken gav roed.
test('den foerste hilsen sendes naar forbindelsen aabner, og den fulde foerst efter beviset', () => {
  // Grænsen er den naeste handler, ikke et fast antal tegn - ellers braekker testen
  // naar en kommentar vokser, og det er ikke det den skal maale.
  const i = kilde.indexOf('ws.onopen');
  const blok = kilde.slice(i, kilde.indexOf('ws.onmessage', i));
  assert.ok(blok.length > 0, 'onopen-blokken skal kunne afgraenses');
  assert.match(blok, /sendFoersteHilsen\(ws, st\)/, 'onopen sender ikke den foerste hilsen');
  const foerste = udklip('sendFoersteHilsen');
  assert.match(foerste, /type: 'hello'/, 'uden hello kan serveren ikke se at to udvidelser slaas om den');
  assert.match(foerste, /pairing/);
  assert.match(foerste, /nonce_e/);
  // At beskeden BYGGES er ikke nok - den skal sendes. MAALT 22/8 i en mutations-gennemgang.
  assert.match(foerste, /sendJson\(ws, \{ type: 'hello'/, 'haandtrykket skal faktisk sendes over forbindelsen');
  // Den foerste hilsen har INTET af det, der foerst maa sendes efter beviset.
  const hilsenen = foerste.slice(foerste.indexOf("sendJson(ws, { type: 'hello'"));
  for (const ord of ['extensionId', 'version', 'profile', 'kode', 'batch_safe', 'dialog_leave_page', 'name']) {
    assert.ok(!hilsenen.slice(0, hilsenen.indexOf(');')).includes(ord), `den foerste hilsen baerer «${ord}»`);
  }
  // Den fulde hilsen bygges ét sted, og sendes kun fra sendFuldHilsen, som kun bevisFaerdig kalder.
  const fuld = udklip('byggFuldHilsen');
  assert.match(fuld, /type: 'hello'/); assert.match(fuld, /extensionId/); assert.match(fuld, /version/);
  assert.equal((kilde.match(/sendFuldHilsen\(ws\)/g) || []).length, 2, 'sendFuldHilsen skal kaldes ét sted (og defineres ét)');
  assert.match(udklip('bevisFaerdig'), /sendFuldHilsen\(ws\)/);
  // Og det maa ikke ligge i en tom fangst - det var praecis derfor det forsvandt
  // usynligt i en aegte Chrome, mens fetch-probet i samme fil virkede.
  // Kommentarer strippes foerst - ellers matcher tjekket den kommentar der FORKLARER
  // fejlen, i stedet for fejlen selv. (Det gjorde det, foerste gang jeg skrev den.)
  for (const tekst of [blok, foerste]) {
    const udenKommentar = tekst.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    assert.ok(!/catch\s*\{\s*\}/.test(udenKommentar),
      'en tom catch her sluger aarsagen og goer fejlen usynlig for baade server og udvikler');
  }
});

// ── Mutations-verificeret: flyttet connections.set ned i onopen gav roed.
test('forbindelsen registreres FOER onopen - ellers laver naeste skan en dublet', () => {
  const iSet = kilde.indexOf('connections.set(port, ws)');
  const iOpen = kilde.indexOf('ws.onopen');
  assert.ok(iSet > -1 && iOpen > -1);
  assert.ok(iSet < iOpen,
    'i vinduet mellem `new WebSocket` og onopen stod der intet i kortet, saa naeste ' +
    'skan lavede endnu en forbindelse. Den foerste blev foraeldreloes: aldrig lukket, fuldt aaben.');
});
