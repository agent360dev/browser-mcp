/**
 * #188 raekke 188: en besked, der kommer i samme omgang som forbindelsens lukkeramme, maa ikke smides vaek, hvis forbindelsen var BEVIST.
 *
 * Fejlen (maalt af en anden bygger): `trin()` i mcp-server/parring.js begyndte med `if (conn.ws.readyState !== 1) return;`. Beskederne gaar
 * gennem en promise-kø pr. forbindelse, saa naar en besked og klientens lukkeramme kommer i samme TCP-stykke, er forbindelsen allerede
 * CLOSING, naar koeen naar beskeden, og beskeden forsvandt uden spor. Det ramte `terminate`: udvidelsen sender den og kalder straks
 * `ws.close()` (extension/offscreen.js), saa serveren aldrig slap porten, naar et menneske lukkede sidste fane.
 *
 * Rettelsen har to dele, og begge proeves her:
 *  1. parring.js: en BEVIST forbindelses allerede modtagne beskeder behandles, ogsaa under lukning. Alle andre tilstande taber stadig
 *     beskeden (linjen beskytter dem: en halv parring, der ikke maa bruge koden, skrive en noegle eller staa i `ventende`).
 *  2. index.js: terminate-grenen spoerger «er afsenderen den aktive?», og en forbindelse, der er CLOSING, er ikke aaben, saa den er aldrig
 *     den aktive. Spoergsmaalet stilles derfor ved modtagelsen (hvor soklen var aaben), og svaret bruges, naar soklen er lukket.
 *
 * Proeverne sender beskeden og lukkerammen i ÉT skriv (cork/uncork), saa de er sikre paa at komme i samme stykke. Hver proeve er roed uden
 * den del af rettelsen, den vogter (se commit-beskeden).
 *
 * Oprydning: kun mapper og processer, proeven selv har lavet. Serverproeverne bruger helperens `nytHjem`/`startServer` (mapper med
 * navnetjek, processer paa eget pid); de rene proever laver intet paa disken.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { connect } from 'node:net';
import * as P from '../extension/parring-protokol.js';
import { lavParring } from '../mcp-server/parring.js';
import { startServer } from './hjaelp/aegte-server.mjs';
import { FalskUdvidelse, bevistUdvidelse, WebSocketServer, WebSocket, vent, venteTil } from './hjaelp/falsk-udvidelse.mjs';

const INSTANS_A = '0123456789abcdef', INSTANS_B = 'fedcba9876543210';

/** Sender beskederne og lukkerammen i ét skriv: serveren faar dem i samme stykke, og soklen er CLOSING, naar koeen naar beskeden. */
function sendOgLuk(ws, beskeder, kode = 1000) {
  const sokkel = ws._socket;
  assert.ok(sokkel, 'soklen er aaben (ws._socket findes)');
  sokkel.cork();
  try {
    for (const b of beskeder) ws.send(typeof b === 'string' ? b : JSON.stringify(b));
    ws.close(kode);
  } finally { sokkel.uncork(); }
}

const aaben = (port) => new Promise((ok) => {
  const k = connect({ port, host: '127.0.0.1' });
  k.once('connect', () => { k.destroy(); ok(true); });
  k.once('error', () => ok(false));
});
async function venteTilSen(f, ms = 3000, trin = 25) {
  const t0 = Date.now();
  for (;;) {
    const v = await f();
    if (v) return v;
    if (Date.now() - t0 > ms) return v;
    await vent(trin);
  }
}

// ── Parringen alene: lavParring + en rigtig WebSocket-server i processen (som reproduktionen) ──────────────────────────────────

/**
 * En server i processen, der giver hver ny forbindelse en `conn` fra `forberedt` (den, proeven har gjort klar) og sender dens beskeder
 * gennem par.modtag. `videre` faar de beskeder, der kommer forbi haandtrykket.
 */
async function proevServer(par, videre) {
  const forberedt = [], lukkede = [];
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise((ok) => wss.on('listening', ok));
  const port = wss.address().port;
  wss.on('connection', (ws) => {
    const conn = forberedt.shift();
    conn.ws = ws;
    ws.on('message', (d) => par.modtag(conn, JSON.parse(d.toString()), port, (m) => videre(conn, m)));
    ws.on('close', () => { par.lukket(conn); lukkede.push(conn); });
  });
  /** Forbinder, sender beskederne + lukkerammen i ét skriv, og venter til serveren har set lukningen og koeen er tom. */
  async function proev(conn, beskeder) {
    forberedt.push(conn);
    const klient = new WebSocket(`ws://127.0.0.1:${port}`);
    klient.on('error', () => {});
    await new Promise((ok) => klient.once('open', ok));
    const antalFoer = lukkede.length;
    sendOgLuk(klient, beskeder);
    await venteTil(() => lukkede.length > antalFoer, 3000);
    await conn.parring.koe;
    await vent(5);
    return conn;
  }
  return { proev, luk: () => { for (const c of wss.clients) c.terminate(); wss.close(); } };
}

describe('parringen: en bevist forbindelses besked foer lukningen behandles', { concurrency: 1 }, () => {
  test('en bevist forbindelse sender en besked og lukker i samme stykke: ALLE 100 naar videre (reproduktionen fra raekke 188)', async () => {
    const par = lavParring({ log: () => {} });
    const naaede = [];
    const s = await proevServer(par, (conn, m) => naaede.push(m));
    try {
      const N = 100;
      for (let i = 0; i < N; i++) {
        await s.proev({ harHilst: true, parring: { tilstand: 'bevist', instans: INSTANS_A, koe: Promise.resolve(), timer: null } }, [{ type: 'terminate' }]);
      }
      assert.equal(naaede.length, N, `beskeder der naaede videre: ${naaede.length} af ${N}`);
      assert.ok(naaede.every((m) => m.type === 'terminate'));
    } finally { s.luk(); }
  });

  test('flere beskeder foer lukningen (fuld hilsen, aftryk, svar, terminate) naar alle videre i raekkefoelge', async () => {
    const par = lavParring({ log: () => {} });
    const naaede = [];
    const s = await proevServer(par, (conn, m) => naaede.push(m.type || `svar:${m.id}`));
    try {
      for (let i = 0; i < 20; i++) {
        naaede.length = 0;
        await s.proev({ harHilst: true, parring: { tilstand: 'bevist', instans: INSTANS_A, koe: Promise.resolve(), timer: null } },
          [{ type: 'kode', kode: 'abcdef012345' }, { id: 7, result: { ok: true } }, { type: 'terminate' }]);
        assert.deepEqual(naaede, ['kode', 'svar:7', 'terminate'], `forsoeg ${i}`);
      }
    } finally { s.luk(); }
  });

  test('en forbindelse, der IKKE er bevist, faar intet videre: hverken terminate, fuld hilsen, aftryk eller svar (guard-kontrol)', async () => {
    const par = lavParring({ log: () => {} });
    const naaede = [];
    const s = await proevServer(par, (conn, m) => naaede.push(m));
    try {
      for (const tilstand of ['ny', 'auth-sendt', 'tilbudt', 'pub', 'bevis-sendt']) {
        for (let i = 0; i < 20; i++) {
          await s.proev({ harHilst: true, parring: { tilstand, koe: Promise.resolve(), timer: null } },
            [{ type: 'hello', extensionId: 'a'.repeat(32), version: '9.9.9', instance: INSTANS_A }, { type: 'kode', kode: 'ffffffffffff' },
              { id: 1, result: { opdigtet: true } }, { type: 'terminate' }]);
        }
      }
      assert.equal(naaede.length, 0, `beskeder fra uprøvede forbindelser, der naaede videre: ${JSON.stringify(naaede)}`);
    } finally { s.luk(); }
  });

  test('pair_ready og auth_e fra en forbindelse, der lukker i samme stykke, droppes: tilstanden ruller ikke frem (mit valg, se commit-beskeden)', async () => {
    const par = lavParring({ log: () => {} });
    const s = await proevServer(par, () => {});
    try {
      // pair_ready i tilstanden `pub`: uden lukningen laegger serveren et bevis og gaar til `bevis-sendt` (bruger en levende kode).
      par.kodeudsteder.udsted();
      const serverNoegler = await P.lavNoeglepar(), udvNoegler = await P.lavNoeglepar();
      const pub = await s.proev({ harHilst: true, parring: { tilstand: 'pub', koe: Promise.resolve(), timer: null, serverId: 'a'.repeat(32), port: 1,
        instans: INSTANS_A, nonceE: P.lavNonce(), nonceS: P.lavNonce(), noeglepar: serverNoegler, pubE: udvNoegler.offentlig } }, [{ type: 'pair_ready' }]);
      assert.equal(pub.parring.tilstand, 'pub', 'pair_ready efter lukningen laegger intet bevis');
      assert.equal(pub.parring.forslag, undefined);
      // Kontrol: samme forbindelse uden lukning rykker frem (saa proeven KAN blive roed, hvis droppet forsvinder).
      const vedlige = await (async () => {
        const conn = { harHilst: true, parring: { tilstand: 'pub', koe: Promise.resolve(), timer: null, serverId: 'a'.repeat(32), port: 1,
          instans: INSTANS_A, nonceE: P.lavNonce(), nonceS: P.lavNonce(), noeglepar: serverNoegler, pubE: udvNoegler.offentlig } };
        const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
        await new Promise((ok) => wss.on('listening', ok));
        wss.on('connection', (ws) => { conn.ws = ws; ws.on('message', (d) => par.modtag(conn, JSON.parse(d.toString()), 1, () => {})); });
        const k = new WebSocket(`ws://127.0.0.1:${wss.address().port}`);
        k.on('error', () => {});
        await new Promise((ok) => k.once('open', ok));
        k.send(JSON.stringify({ type: 'pair_ready' }));
        await venteTil(() => conn.parring.tilstand === 'bevis-sendt', 3000);
        k.terminate(); wss.close();
        return conn.parring.tilstand;
      })();
      assert.equal(vedlige, 'bevis-sendt', 'kontrol: uden lukning ruller pair_ready tilstanden frem');
      // auth_e i tilstanden `auth-sendt`: med et gyldigt bevis ville forbindelsen blive `bevist`.
      const K = P.tilfaeldige(32);
      const hs = await P.afledHaandtryksnoegle(await P.importerK(K));
      const felter = { serverId: 'a'.repeat(32), port: 1, instans: INSTANS_A, nonceE: P.lavNonce(), nonceS: P.lavNonce() };
      const macE = await P.udvidelsesBevis(hs, felter);
      const auth = await s.proev({ harHilst: true, parring: { tilstand: 'auth-sendt', koe: Promise.resolve(), timer: null, kHs: hs, ...felter } },
        [{ type: 'auth_e', mac_e: P.tilB64u(macE) }]);
      assert.equal(auth.parring.tilstand, 'auth-sendt', 'auth_e efter lukningen goer ikke forbindelsen bevist');
    } finally { s.luk(); }
  });
});

// ── Den aegte server: en falsk, bevist udvidelse sender terminate og lukker i samme stykke ──────────────────────────────────────

async function serverMedPort(opts) {
  const s = await startServer(opts);
  const { port, foerste } = await s.bind();
  return Object.assign(s, { port, foerste });
}
async function tilbudt(s, opts = {}) {
  const u = await new FalskUdvidelse({ port: s.port, ...opts }).forbind();
  u.hilsen();
  await u.ventPaa('pair_offer');
  await venteTil(() => u.noeglepar, 3000);
  return u;
}
async function parr(s, opts = {}) {
  const u = await tilbudt(s, opts);
  const svar = await s.kald('browser_list_tabs');
  assert.equal(svar.json?.error, 'pairing-needed', svar.tekst);
  u.indsaetKode(svar.json.code);
  await u.ventPaa('pair_ok');
  await venteTil(() => u.parret);
  assert.equal(u.parret, true);
  await vent(80);   // den fulde hilsen skal naa serveren
  return u;
}
const lytter = (s) => (s.log().match(/listening on ws:\/\/127\.0\.0\.1:(\d+)/g) || []).map((l) => Number(l.match(/(\d+)$/)[1]));
/** Binder en port igen efter en frigivelse: et agentkald goer det. Giver den nye port og kaldet (det besvares af den falske udvidelse). */
async function nyPort(s) {
  const foer = lytter(s).length;
  const kald = s.kald('browser_list_tabs', {}, 30000);
  kald.catch(() => {});
  await venteTil(() => lytter(s).length > foer, 5000);
  const porte = lytter(s);
  assert.ok(porte.length > foer, 'serveren bandt en ny port efter frigivelsen');
  return { port: porte[porte.length - 1], kald };
}

describe('den aegte server: terminate lige foer lukningen', { concurrency: 1 }, () => {
  test('en bevist, aktiv forbindelse sender terminate og lukker i samme stykke: porten frigives hver gang (10 gange)', { timeout: 120000 }, async () => {
    const s = await serverMedPort();
    try {
      const u0 = await parr(s, { instans: INSTANS_A });
      let u = u0, port = s.port;
      for (let i = 0; i < 10; i++) {
        assert.equal(await aaben(port), true, `forsoeg ${i}: porten er bundet foer terminate (positiv kontrol)`);
        sendOgLuk(u.ws, [{ type: 'terminate' }]);
        const frigivet = await venteTilSen(async () => !(await aaben(port)), 2500);
        assert.equal(frigivet, true, `forsoeg ${i}: porten ${port} blev IKKE frigivet af en terminate, der kom i samme stykke som lukningen (serverlog: ${s.log().split('\n').slice(-4).join(' | ')})`);
        const ny = await nyPort(s);
        port = ny.port;
        u = await bevistUdvidelse({ port, noegler: u0.noegler, instans: INSTANS_A, svar: () => ({ ok: true }) });
        await vent(80);   // den fulde hilsen
        const svar = await ny.kald;
        assert.equal(svar.isError, false, `forsoeg ${i}: kaldet efter frigivelsen naar den nye forbindelse: ${svar.tekst}`);
      }
      assert.equal((s.log().match(/frigiver port/g) || []).length, 10);
    } finally { await s.stop(); }
  });

  test('en UPARRET forbindelse, der sender terminate og lukker i samme stykke, frigiver intet (12 gange); en bevist forbindelse beholder porten og sine kommandoer', { timeout: 120000 }, async () => {
    const s = await serverMedPort();
    try {
      const bevist = await parr(s, { instans: INSTANS_A, profil: 'rigtig' });
      for (let i = 0; i < 12; i++) {
        const uparret = await tilbudt(s, { instans: INSTANS_B });
        // Alt, hvad en forbindelse kan sige, og terminate til sidst, i samme stykke som lukningen.
        sendOgLuk(uparret.ws, [
          { type: 'hello', extensionId: uparret.id, version: '9.9.9', name: 'x', kode: 'abcdef012345', instance: INSTANS_B, profile: 'falsk-navn', batch_safe: true },
          { type: 'terminate' },
        ]);
        await venteTil(() => uparret.lukketMed, 3000);
        assert.ok(uparret.lukketMed, `forsoeg ${i}: den uparrede forbindelse blev lukket`);
      }
      await vent(150);
      assert.equal(await aaben(s.port), true, 'porten er stadig bundet');
      assert.doesNotMatch(s.log(), /frigiver port/, 'ingen frigivelse');
      const r = await s.kald('browser_list_tabs');
      assert.equal(r.isError, false, r.tekst);
      assert.ok(bevist.kommandoer.length >= 1, 'kaldet gik til den bevist forbindelse');
      const om = await s.kald('browser_about');
      assert.deepEqual(om.json.installations.map((i) => i.profile), ['rigtig']);
      assert.doesNotMatch(om.tekst, /falsk-navn|9\.9\.9|abcdef012345/);
    } finally { await s.stop(); }
  });

  test('pair_confirm med et gyldigt bevis, der kommer i samme stykke som lukningen, bruger ikke koden og gemmer ingen noegle (guarden holder)', { timeout: 120000 }, async () => {
    class LukEfterConfirm extends FalskUdvidelse {
      send(o) {
        const m = typeof o === 'string' ? JSON.parse(o) : o;
        if (this.sendOgLukConfirm && m.type === 'pair_confirm') { this.confirmSendt = true; sendOgLuk(this.ws, [m]); return; }
        super.send(o);
      }
    }
    const s = await serverMedPort();
    try {
      const e = new LukEfterConfirm({ port: s.port, instans: INSTANS_A });
      e.sendOgLukConfirm = true;
      await e.forbind();
      e.hilsen();
      await e.ventPaa('pair_offer');
      await venteTil(() => e.noeglepar, 3000);
      const krav = await s.kald('browser_list_tabs');
      assert.equal(krav.json?.error, 'pairing-needed', krav.tekst);
      e.indsaetKode(krav.json.code);
      assert.ok(await venteTil(() => e.confirmSendt, 4000), 'udvidelsen sendte pair_confirm (positiv kontrol: beviset er gyldigt, ellers ville serveren lukke)');
      await venteTil(() => e.lukketMed, 3000);
      await vent(300);
      const filer = join(s.hjem, '.browser-mcp', 'pairing', `${INSTANS_A}.json`);
      assert.equal(existsSync(filer), false, 'serveren gemte ingen noegle for en forbindelse, der allerede var lukket');
      // Koden er ikke brugt: en ny forbindelse kan parre sig med den samme kode.
      const e2 = await tilbudt(s, { instans: INSTANS_A });
      const krav2 = await s.kald('browser_list_tabs');
      assert.equal(krav2.json?.error, 'pairing-needed', krav2.tekst);
      assert.equal(krav2.json.code, krav.json.code, 'koden er den samme: den blev ikke brugt');
      e2.indsaetKode(krav2.json.code);
      await e2.ventPaa('pair_ok');
      assert.equal(existsSync(filer), true, 'og saa gemmes noeglen');
    } finally { await s.stop(); }
  });
});

// Review 2/12: activeConnection VAELGER ogsaa banens forbindelse (den laaser den). Spoergsmaalet ved modtagelsen maa derfor kun
// stilles for en forbindelse, der har bevist noeglen - ellers kunne et program uden noegle udloese valget ved at sende `terminate`.
// Mutations-verificeret: uden `parring.erBevist(conn)` i udtrykket er proeven roed.
test('«er afsenderen den aktive?» stilles ved modtagelsen kun for en BEVIST forbindelse (kildekontrakt)', () => {
  const kilde = readFileSync(new URL('../mcp-server/index.js', import.meta.url), 'utf8');
  const linjer = kilde.split('\n').filter((l) => /const aktivVedModtagelse\s*=/.test(l));
  assert.equal(linjer.length, 1, 'aktivVedModtagelse udregnes praecis ét sted');
  assert.match(linjer[0], /msg\.type === 'terminate' && parring\.erBevist\(conn\) \? activeConnection\(bane\) === conn : false/,
    'activeConnection kaldes ved modtagelsen for en forbindelse, der ikke har bevist noeglen');
});
