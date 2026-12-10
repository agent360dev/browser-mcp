/**
 * #188 (del 2b): baggrundens del af parringen - afsendertjekket og ikonets maerke.
 *
 *  - Koden (og «Remove» og statussen) tages KUN imod fra popup.html uden fane, sammenlignet paa oprindelse og sti. Hver anden afsender faar et afslag,
 *    og intet gaar videre til broen. Design 7 nr. 11 (udvidelsens side: en kode fra andet end popuppen afvises).
 *  - Det, der sendes videre til broen, er kun de tre operationer, kun med felter af den rigtige form.
 *  - Ikonet viser PAIR, mens en forbindelse venter paa en kode; stop-maerket gaar foer, og antallet vender tilbage.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indlaesUdvidelse, UDVIDELSES_ID, OFFSCREEN_AFSENDER, BAGGRUND_AFSENDER } from './hjaelp/udvidelses-sele.mjs';

const ID = UDVIDELSES_ID;
const POPUP = { id: ID, url: 'chrome-extension://test/popup.html' };
const vent = (ms = 20) => new Promise((ok) => setTimeout(ok, ms));
const TIL_BRO = 'bmcp_bro_parring';

function bg({ broSvar = (m) => ({ ok: true, ekko: m.op }), broFejler = false } = {}) {
  const u = indlaesUdvidelse({ svar: {
    'offscreen.hasDocument': true,
    'runtime.getManifest': { version: '1.35.0' },
    'runtime.sendMessage': (m) => {
      if (m?.type === 'bmcp_ping') return { ok: true, version: '1.35.0' };
      if (m?.type === TIL_BRO) { if (broFejler) throw new Error('Could not establish connection. Receiving end does not exist.'); return broSvar(m); }
      return undefined;
    },
  } });
  const lytter = u.lyttere.get('runtime.onMessage')[0];
  const send = (besked, afsender) => new Promise((ok) => {
    const r = lytter(besked, afsender, (x) => ok(JSON.parse(JSON.stringify(x ?? null))));   // VM'ens objekter har egne prototyper
    if (r !== true) ok({ intetSvar: true });
  });
  const tilBro = () => u.optager.til('runtime.sendMessage').map((k) => JSON.parse(JSON.stringify(k.args[0]))).filter((m) => m?.type === TIL_BRO);
  return { u, send, tilBro };
}

const IKKE_POPUP = {
  'ingen afsender': undefined,
  'tom afsender': {},
  'et andet udvidelses-id': { id: 'en-anden-udvidelse', url: POPUP.url },
  'broens eget dokument': OFFSCREEN_AFSENDER,
  'baggrunden selv': BAGGRUND_AFSENDER,
  'popuppens adresse, men fra en fane': { id: ID, url: POPUP.url, tab: { id: 5, url: 'https://normal.example/' } },
  'en indsproejtet funktion i en fane': { id: ID, url: 'https://normal.example/', tab: { id: 5 } },
  'en anden sti paa samme dokumenttype': { id: ID, url: 'chrome-extension://test/popup.html.html' },
  'en anden mappe': { id: ID, url: 'chrome-extension://test/ekstra/popup.html' },
  'en anden side i udvidelsen': { id: ID, url: 'chrome-extension://test/en-side.html' },
  'en anden udvidelses popup': { id: ID, url: 'chrome-extension://en-anden/popup.html' },
  'en webside, der hedder popup.html': { id: ID, url: 'https://evil.example/popup.html' },
  'ingen adresse': { id: ID },
  'en adresse, der ikke kan laeses': { id: ID, url: 'popup.html' },
};

test('nr. 11: koden, Remove og statussen tages kun imod fra popup.html uden fane - hver anden afsender faar et afslag, og intet gaar til broen', async () => {
  for (const [hvem, afsender] of Object.entries(IKKE_POPUP)) {
    for (const o of [{ op: 'kode', kode: 'K7QX-3MWA-PZ9R' }, { op: 'fjern', server: 'abcdef01' }, { op: 'status' }]) {
      const { send, tilBro } = bg();
      const svar = await send({ type: 'bmcp_parring', ...o }, afsender);
      assert.deepEqual(svar, { ok: false, fejl: 'refused' }, `${hvem}: ${o.op} blev ikke afvist: ${JSON.stringify(svar)}`);
      assert.equal(tilBro().length, 0, `${hvem}: ${o.op} blev sendt videre til broen`);
    }
  }
});

test('popuppens besked sendes videre til broen med kun de rigtige felter, og svaret gives tilbage', async () => {
  const { send, tilBro } = bg({ broSvar: (m) => ({ ok: true, sendt: [9881], ekko: m }) });
  const kode = await send({ type: 'bmcp_parring', op: 'kode', kode: 'K7QX-3MWA-PZ9R', port: 9881, server: 'abcdef01', ondt: '<b>x</b>' }, POPUP);
  assert.equal(kode.ok, true);
  assert.deepEqual(tilBro().at(-1), { type: TIL_BRO, op: 'kode', kode: 'K7QX-3MWA-PZ9R', port: 9881 }, 'felter ud over de tre operationers blev sendt videre');
  const uden = await send({ type: 'bmcp_parring', op: 'kode', kode: 'K7QX-3MWA-PZ9R', port: 'alle' }, POPUP);
  assert.equal(uden.ok, true);
  assert.deepEqual(tilBro().at(-1), { type: TIL_BRO, op: 'kode', kode: 'K7QX-3MWA-PZ9R', port: null });
  await send({ type: 'bmcp_parring', op: 'fjern', server: 'abcdef01', kode: 'x' }, POPUP);
  assert.deepEqual(tilBro().at(-1), { type: TIL_BRO, op: 'fjern', server: 'abcdef01' });
  await send({ type: 'bmcp_parring', op: 'status', kode: 'x', server: 'y' }, POPUP);
  assert.deepEqual(tilBro().at(-1), { type: TIL_BRO, op: 'status' });
});

test('forkerte felter og ukendte operationer fra popuppen naar aldrig broen', async () => {
  const { send, tilBro } = bg();
  for (const b of [
    { op: 'kode' }, { op: 'kode', kode: 12 }, { op: 'kode', kode: 'x'.repeat(65) }, { op: 'kode', kode: null },
    { op: 'fjern' }, { op: 'fjern', server: 'abcdef0' }, { op: 'fjern', server: 'ABCDEF01' }, { op: 'fjern', server: 'abcdef012' }, { op: 'fjern', server: { a: 1 } },
    { op: 'slet-alt' }, { op: undefined }, {},
  ]) {
    const svar = await send({ type: 'bmcp_parring', ...b }, POPUP);
    assert.deepEqual(svar, { ok: false, fejl: 'bad-request' }, `${JSON.stringify(b)} blev ikke afvist`);
  }
  assert.equal(tilBro().length, 0);
});

test('er broen ikke der, siger baggrunden det i stedet for at haenge', async () => {
  const { send } = bg({ broFejler: true });
  assert.deepEqual(await send({ type: 'bmcp_parring', op: 'status' }, POPUP), { ok: false, fejl: 'no-bridge' });
  const { send: send2 } = bg({ broSvar: () => undefined });
  assert.deepEqual(await send2({ type: 'bmcp_parring', op: 'status' }, POPUP), { ok: false, fejl: 'no-bridge' });
});

test('baggrunden bygger broens dokument foer beskeden, hvis det ikke findes (som ved omdoebning)', async () => {
  const u = indlaesUdvidelse({ svar: {
    'offscreen.hasDocument': false,
    'runtime.getManifest': { version: '1.35.0' },
    'runtime.sendMessage': (m) => (m?.type === TIL_BRO ? { ok: true } : undefined),
  } });
  const lytter = u.lyttere.get('runtime.onMessage')[0];
  const svar = await new Promise((ok) => { lytter({ type: 'bmcp_parring', op: 'status' }, POPUP, ok); });
  assert.equal(svar.ok, true);
  assert.ok(u.optager.antal('offscreen.createDocument') >= 1, 'broens dokument blev ikke bygget foer beskeden');
});

// ── Ikonets maerke ────────────────────────────────────────────────────────────────────────────────────────────────────────────

const maerke = (u) => u.optager.sidste('action.setBadgeText')?.args[0].text;
const farve = (u) => u.optager.sidste('action.setBadgeBackgroundColor')?.args[0].color;
const status = (u, o) => u.fyr('runtime.onMessage', { type: 'ws_status', ...o }, {}, () => {});

test('ikonet viser PAIR i rav, mens en forbindelse venter paa en kode og ingen er bevist, og antallet vender tilbage', async () => {
  const u = indlaesUdvidelse();
  await status(u, { connected: false, count: 0, ports: [], venter: 1 });
  assert.equal(maerke(u), 'PAIR');
  assert.equal(farve(u), '#f59e0b');
  assert.match(u.optager.sidste('action.setTitle').args[0].title, /waiting for a pairing code/);
  // En forbindelse bliver bevist, mens en anden stadig venter: opfordringen forsvinder, og antallet, i groent, tager over (review R1c).
  await status(u, { connected: true, count: 1, ports: [1], venter: 1 });
  assert.equal(maerke(u), '1', 'PAIR og opfordringen staar paa ikonet, mens en bevist forbindelse koerer');
  assert.equal(farve(u), '#22c55e');
  assert.equal(u.optager.sidste('action.setTitle').args[0].title, '', 'titlen med «paste it» blev staaende, mens en forbindelse er bevist');
  await status(u, { connected: false, count: 0, ports: [], venter: 1 });
  assert.equal(maerke(u), 'PAIR', 'PAIR kom ikke tilbage, da ingen forbindelse var bevist laengere');
  assert.match(u.optager.sidste('action.setTitle').args[0].title, /waiting for a pairing code/);
  await status(u, { connected: true, count: 2, ports: [1, 2], venter: 0 });
  assert.equal(maerke(u), '2');
  assert.equal(farve(u), '#22c55e');
  assert.equal(u.optager.sidste('action.setTitle').args[0].title, '', 'titlen blev staaende efter parringen');
  await status(u, { connected: false, count: 0, ports: [], venter: 0 });
  assert.equal(maerke(u), '');
});

test('R1c: en bevist forbindelse og en ventende parring: ikonet viser antallet og ingen opfordring - ogsaa naar parringen kommer EFTER beviset', async () => {
  const u = indlaesUdvidelse();
  await status(u, { connected: true, count: 2, ports: [1, 2], venter: 1 });
  assert.equal(maerke(u), '2', 'antallet blev overskrevet af PAIR, selv om to forbindelser er bevist');
  assert.equal(farve(u), '#22c55e');
  const titler = u.optager.til('action.setTitle').map((k) => k.args[0].title);
  assert.ok(titler.every((t) => !/paste it/.test(t)), `titlen opfordrer til at indsaette en kode, mens en forbindelse er bevist: ${JSON.stringify(titler)}`);
  // Popuppen faar stadig at vide, at noget venter (advarslen staar der).
  const lagret = u.optager.til('storage.local.set').map((k) => k.args[0]).filter((o) => 'mcpVenter' in o);
  assert.equal(lagret.at(-1).mcpVenter, 1);
});

test('stop-maerket gaar foer parringsmaerket, og popuppen faar at vide (chrome.storage), hvor mange der venter', async () => {
  const u = indlaesUdvidelse();
  await u.fyr('storage.onChanged', { bmcpPauset: { newValue: { siden: 1 } } }, 'local');
  await status(u, { connected: false, count: 0, ports: [], venter: 1 });
  assert.equal(maerke(u), 'II', 'parringsmaerket overskrev stop-maerket');
  const lagret = u.optager.til('storage.local.set').map((k) => k.args[0]).filter((o) => 'mcpVenter' in o);
  assert.equal(lagret.at(-1).mcpVenter, 1);
  assert.equal(lagret.at(-1).mcpCount, 0);
});
