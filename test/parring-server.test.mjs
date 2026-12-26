/**
 * #188 (del 2a): parringen mod den AEGTE server med en falsk udvidelse (raa WebSocket, forfalsket Origin) i Node.
 *
 * Hver proeve starter en rigtig server (mcp-server/index.js) med en midlertidig HOME og en FalskUdvidelse, der bruger SAMME
 * protokolmodul som udvidelsen (extension/parring-protokol.js). Designets §7, de numre der kan proeves fra serversiden:
 * 1-6, 8, 9, 11, 13, 17, 20-23. Hvad der mangler til 2b (udvidelsens egen side, popuppen, IndexedDB, background) staar i commit-beskeden.
 * Ingen proevegenvej: serveren har ingen kontakt, der springer parringen over; HOME og porte er proevens egne.
 *
 * Hver vagt er proevet roed uden sin egen kode (planted faults, se commit-beskeden).
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync, mkdirSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import * as P from '../extension/parring-protokol.js';
import { startServer, nytHjem } from './hjaelp/aegte-server.mjs';
import { FalskUdvidelse, bevistUdvidelse, lavMellemmand, WebSocketServer, WebSocket, vent, venteTil } from './hjaelp/falsk-udvidelse.mjs';
import { GAMMEL_NOTE } from './hjaelp/uden-parringsnote.mjs';
import { ledigtSpaend } from './hjaelp/ledigt-spaend.mjs';
import { serverFiler } from './hjaelp/server-filer.mjs';

const INSTANS_A = '0123456789abcdef', INSTANS_B = 'fedcba9876543210';
const KODEFORM = /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;
const pairingDir = (hjem) => join(hjem, '.browser-mcp', 'pairing');
const noeglefil = (hjem, instans) => join(pairingDir(hjem), `${instans}.json`);
const flagfil = (hjem) => join(pairingDir(hjem), 'machine-has-paired');
const tilstand = (sti) => statSync(sti).mode & 0o777;
// Windows har ingen POSIX-filrettigheder (serveren springer tjekket over dér, parring.js:43); MAALT 9/12: 0666 for hver fil.
const POSIX = process.platform !== 'win32';
const noegleIFil = (hjem, instans) => P.fraB64u(JSON.parse(readFileSync(noeglefil(hjem, instans), 'utf8')).k, 32);
const lig = (a, b) => Buffer.from(a).equals(Buffer.from(b));
const fri = async () => ledigtSpaend(1);

/** En server og dens bundne port. `foerste` er svaret paa det kald, der bandt porten (det kan vaere et pairing-needed). */
async function serverMedPort(opts) {
  const s = await startServer(opts);
  const { port, foerste } = await s.bind();
  return Object.assign(s, { port, foerste });
}

/** Forbinder, hilser og venter paa tilbuddet. */
async function tilbudt(s, opts = {}) {
  const u = await new FalskUdvidelse({ port: s.port, ...opts }).forbind();
  u.hilsen();
  const tilbud = await u.ventPaa('pair_offer');
  await venteTil(() => u.noeglepar, 30000);
  return Object.assign(u, { tilbudsbesked: tilbud });
}

/** Parrer en falsk udvidelse hos en server: faar koden af agentens svar og indsaetter den. Giver udvidelsen, bevist og med fuld hilsen. */
async function parr(s, opts = {}) {
  const u = await tilbudt(s, opts);
  const svar = await s.kald('browser_list_tabs');
  assert.equal(svar.json?.error, 'pairing-needed', svar.tekst);
  u.indsaetKode(svar.json.code);
  await u.ventPaa('pair_ok');
  await venteTil(() => u.parret);
  assert.equal(u.parret, true, 'udvidelsen gemte noeglen efter kvitteringen');
  await vent(80);   // den fulde hilsen skal naa serveren
  return u;
}

/** En gammel udvidelse (foer parringen): hilser uden `pairing`, og svarer paa kommandoer. */
async function gammelUdvidelse(port, { instans = INSTANS_A, version = '1.34.0', fra = 'gammel' } = {}) {
  const u = await new FalskUdvidelse({ port, auto: false, instans: instans || INSTANS_A }).forbind();
  u.ws.on('message', (d) => { const m = JSON.parse(String(d)); if (m.method) u.send({ id: m.id, result: { ok: true, fra } }); });
  u.send({ type: 'hello', extensionId: u.id, version, name: null, ...(instans ? { instance: instans } : {}), profile: null });   // instans: null = foer 1.31
  return u;
}

describe('parring mod den aegte server', { concurrency: 6 }, () => {

  test('hele vejen: hilsen, tilbud, kode, bevis, kvittering, fuld hilsen, og foerst saa kommandoer (§7.13 raekke 1)', async () => {
    const s = await serverMedPort();
    const u = await new FalskUdvidelse({ port: s.port, svar: (c) => ({ ok: true, fra: 'parret', method: c.method }) }).forbind();
    u.hilsen();
    const tilbud = await u.ventPaa('pair_offer');
    assert.equal(tilbud.v, 1);
    assert.match(tilbud.server_id, /^[0-9a-f]{32}$/);
    assert.equal(P.fraB64u(tilbud.nonce_s, 16)?.length, 16);
    assert.equal(P.fraB64u(tilbud.pub_s, 65)?.[0], 4);
    await venteTil(() => u.noeglepar);
    // Foer koden er indsat, og foer beviset, faar forbindelsen ingen kommandoer: kaldet svarer pairing-needed, og intet naar udvidelsen.
    const krav = await s.foerste;
    assert.equal(krav.isError, true);
    assert.equal(krav.json.error, 'pairing-needed');
    assert.equal(krav.json.sent, false);
    assert.match(krav.json.code, KODEFORM);
    assert.ok(krav.json.expires_in_seconds > 120 && krav.json.expires_in_seconds <= 600, `levetiden er ${krav.json.expires_in_seconds} s, ikke 10 minutter`);
    assert.match(krav.json.note, new RegExp(`paste this code: ${krav.json.code}`));
    assert.equal(u.kommandoer.length, 0, 'ingen kommando til en forbindelse, der ikke har bevist noeglen');
    assert.equal(existsSync(noeglefil(s.hjem, INSTANS_A)), false);
    u.indsaetKode(krav.json.code);
    const ok = await u.ventPaa('pair_ok');
    await venteTil(() => u.parret);
    assert.equal(u.forkertBevis, false);
    assert.equal(u.parret, true);
    assert.ok(P.fraB64u(ok.mac_ok, 32));
    // Serveren har gemt noeglen (0600, mappen 0700) og sat flaget; udvidelsen har samme noegle.
    assert.ok(lig(noegleIFil(s.hjem, INSTANS_A), u.noegler.get(tilbud.server_id)));
    if (POSIX) assert.equal(tilstand(noeglefil(s.hjem, INSTANS_A)), 0o600);
    if (POSIX) assert.equal(tilstand(pairingDir(s.hjem)), 0o700);
    assert.equal(existsSync(flagfil(s.hjem)), true);
    // Den fulde hilsen er kommet efter beviset, og nu gaar kommandoer til forbindelsen.
    await vent(80);
    const r = await s.kald('browser_list_tabs');
    assert.equal(r.isError, false, r.tekst);
    assert.deepEqual(r.json, { ok: true, fra: 'parret', method: 'list_tabs' });
    assert.equal(u.kommandoer.length, 1);
    const om = await s.kald('browser_about');
    assert.equal(om.json.installations.length, 1);
    assert.equal(om.json.installations[0].instance, INSTANS_A);
    assert.equal(om.json.pairing.unpaired_connections, 0);
    assert.equal(om.json.pairing.machine_has_paired, true);
    // Hver gang derefter: udfordring og svar, serveren bevist foerst, ingen kode.
    const u2 = await bevistUdvidelse({ port: s.port, noegler: u.noegler, svar: () => ({ ok: true, igen: true }) });
    assert.equal(u2.antal('auth'), 1);
    assert.equal(u2.antal('pair_offer'), 0, 'en ny forbindelse faar ingen ny parring');
    assert.equal(u2.bevist, true);
    u.luk();
    await venteTil(() => s.log().includes('Chrome extension disconnected'));
    await vent(100);
    const r2 = await s.kald('browser_list_tabs');
    assert.equal(r2.isError, false, r2.tekst);
    assert.equal(r2.json.igen, true, 'efter en ny forbindelse uden ny kode');
    assert.equal(r2.dele.filter((t) => GAMMEL_NOTE.test(t)).length, 0, 'en 1.35-udvidelse faar ikke advarslen til de gamle');
  });

  test('forskerens prøve: en falsk 426-tjeneste paa en anden port faar ingen kommando udfoert og intet at vide (§7.1)', async () => {
    const s = await serverMedPort();
    const u = await parr(s);
    const serverId = [...u.noegler.keys()][0];
    // Den falske tjeneste: svarer 426 paa et GET, som serveren, saa udvidelsens skanning finder den. Den kender ikke noeglen.
    const fp = await fri();
    const falsk = new WebSocketServer({ host: '127.0.0.1', port: fp });
    const modtaget = [];
    falsk.on('connection', (ws) => ws.on('message', (d) => {
      const m = JSON.parse(String(d)); modtaget.push(m);
      if (m.type !== 'hello') return;
      // Den bruger det rigtige server-id (det staar ikke gemt) og opfinder et bevis, og skyder saa en kommando efter.
      ws.send(JSON.stringify({ type: 'auth', v: 1, server_id: serverId, nonce_s: P.tilB64u(P.lavNonce()), mac_s: P.tilB64u(P.tilfaeldige(32)) }));
      ws.send(JSON.stringify({ id: 1, method: 'get_cookies', params: {} }));
      ws.send(JSON.stringify({ id: 2, method: 'execute_script', params: { code: '1' } }));
    }));
    try {
      assert.equal((await fetch(`http://127.0.0.1:${fp}/`)).status, 426, 'den falske tjeneste ser ud som en server for en skanning');
      assert.equal((await fetch(`http://127.0.0.1:${s.port}/`)).status, 426, '...og den rigtige er ikke til at skelne fra den paa et GET');
      const e = await new FalskUdvidelse({ port: fp, noegler: u.noegler, profil: 'hemmeligt-navn' }).forbind();
      e.hilsen();
      await venteTil(() => e.afvistServer || e.antal('auth') > 0, 30000);
      await venteTil(() => e.afvistServer, 30000);
      assert.match(e.afvistServer || '', /did not hold/, 'udvidelsen afviser en server, der ikke kender noeglen');
      assert.equal(e.kommandoer.length, 2, 'kommandoerne kom (en falsk server kan sende hvad som helst)');
      assert.deepEqual(modtaget.map((m) => m.type), ['hello'], 'den faar KUN den foerste hilsen: intet bevis, ingen kommandosvar');
      assert.deepEqual(Object.keys(modtaget[0]).sort(), ['instance', 'nonce_e', 'pairing', 'type'], 'og i den hverken profilnavn, version, id eller aftryk (F10)');
      assert.doesNotMatch(JSON.stringify(modtaget), /hemmeligt-navn/);
      // Den rigtige server paa en anden port godtages af samme udvidelse med samme noegle.
      const ægte = await bevistUdvidelse({ port: s.port, noegler: u.noegler });
      assert.equal(ægte.bevist, true);
    } finally { falsk.close(); for (const c of falsk.clients) c.terminate(); }
  });

  test('en mellemmand, der videresender haandtrykket til en server paa en anden port, faar intet igennem i nogen retning (§7.4)', async () => {
    // To rigtige servere deler HOME og dermed noegler og server-id. Udvidelsen taler med mellemmanden paa X og tror, den er serveren paa X.
    const hjem = nytHjem();
    const [s1, s2] = await Promise.all([serverMedPort({ hjem }), serverMedPort({ hjem })]);
    const u = await parr(s1);
    const X = await fri();
    const m = await lavMellemmand({ lytPort: X, maalPort: s2.port });
    try {
      const e = await new FalskUdvidelse({ port: X, noegler: u.noegler, svar: () => ({ ok: true, fra: 'mellemmand' }) }).forbind();
      e.hilsen();
      await venteTil(() => e.afvistServer, 30000);
      assert.match(e.afvistServer || '', /did not hold/, 'serverens bevis har serverens port (Y), udvidelsens tjek har X');
      assert.equal(e.antal('auth_e'), 0);
      assert.deepEqual(m.fraKlient.map((x) => x.type), ['hello'], 'udvidelsen sendte intet bevis videre');
      // Den anden retning: en klient, der IKKE tjekker serverens bevis og svarer med et bevis for porten X, afvises af server 2 (porten Y).
      const hs = await P.afledHaandtryksnoegle(await P.importerK(u.noegler.get(u.tilbudsbesked?.server_id ?? [...u.noegler.keys()][0])));
      const raa = await new FalskUdvidelse({ port: s2.port, auto: false }).forbind();
      raa.hilsen();
      const auth = await raa.ventPaa('auth');
      const felter = (port) => ({ serverId: auth.server_id, port, instans: INSTANS_A, nonceE: raa.nonceE, nonceS: P.fraB64u(auth.nonce_s, 16) });
      raa.send({ type: 'auth_e', mac_e: P.tilB64u(await P.udvidelsesBevis(hs, felter(X))) });   // porten udvidelsen troede, den havde
      await venteTil(() => raa.lukketMed, 30000);
      assert.equal(raa.lukketMed?.kode, 1008, 'et bevis for en anden port lukker forbindelsen');
      assert.equal(raa.antal('auth_ok'), 0);
      // Kontrol: det samme bevis med serverens EGEN port godtages.
      const ok = await new FalskUdvidelse({ port: s2.port, auto: false }).forbind();
      ok.hilsen();
      const auth2 = await ok.ventPaa('auth');
      ok.send({ type: 'auth_e', mac_e: P.tilB64u(await P.udvidelsesBevis(hs, { serverId: auth2.server_id, port: s2.port, instans: INSTANS_A, nonceE: ok.nonceE, nonceS: P.fraB64u(auth2.nonce_s, 16) })) });
      await ok.ventPaa('auth_ok');
    } finally { m.luk(); }
  });

  test('en raa sokkel med forfalsket Origin og pairing:1 bliver aldrig parret uden koden; et forkert bevis lukker kun den forbindelse; koden lever (§7.2, §7.23)', async () => {
    const s = await serverMedPort();
    const lovlig = await tilbudt(s);
    const angreb = async () => {
      const a = await new FalskUdvidelse({ port: s.port, auto: false, instans: INSTANS_B }).forbind();
      a.hilsen();
      const tilbud = await a.ventPaa('pair_offer');
      const par = await P.lavNoeglepar();
      a.send({ type: 'pair_pub', pub_e: P.tilB64u(par.offentlig) });
      return { a, tilbud, par };
    };
    // 1) Foer nogen har bedt om en kode findes der ingen: pair_ready faar et afslag, og en bekraeftelse uden bevis er ikke en del af forloebet.
    // Premissen er et TIDSPUNKT: agentens foerste kald (serverMedPort) beder om koden i sit naeste genforsoeg (hvert 1,5 s), saa snart en uparret, parringsklar
    // forbindelse staar paa banen. Paa en travl maskine (load 80-160, MAALT 1/12) gaar der mere end 1,5 s, foer angriberens pair_ready naar serveren, og saa er
    // koden bedt om, og svaret er pair_proof, ikke pair_refused. Begge svar er rigtige for deres tilstand, og proeven siger hvilken, den fik: et afslag skal vaere
    // no-code; et bevis kraever, at agentens kald faktisk har bedt om en kode (ellers har serveren et bevis under en kode, ingen har bedt om). Det, afsnittet
    // vaerner (ingen noegle, ingen pair_ok uden koden), tjekkes bagefter i begge tilfaelde.
    // Bekraeftelsen tjekkes efter grenen: pair_refused lader forbindelsen staa aaben; efter pair_proof er den et forkert bevis,
    // som kun maa lukke denne forbindelse (N4).
    const { a: a1 } = await angreb();
    await vent(60);
    a1.send({ type: 'pair_ready' });
    const foerste = await a1.ventPaa((m) => m.type === 'pair_refused' || m.type === 'pair_proof');
    if (foerste.type === 'pair_refused') assert.equal(foerste.reason, 'no-code');
    else assert.equal((await s.foerste).json?.error, 'pairing-needed', 'et pair_proof uden, at nogen har bedt om en kode');
    a1.send({ type: 'pair_confirm', mac_e: P.tilB64u(P.tilfaeldige(32)) });
    if (foerste.type === 'pair_refused') {
      await vent(150);
      assert.equal(a1.aaben, true, 'en bekraeftelse uden et bevis foer den ignoreres');
    } else {
      await venteTil(() => a1.lukketMed, 30000);
      assert.equal(a1.aaben, false, 'et forkert bevis efter pair_proof lukker kun denne forbindelse (N4)');
      assert.equal(a1.lukketMed?.kode, 1008, 'et forkert bevis efter pair_proof lukkes med 1008, ikke en intern fejl (N4)');
    }
    assert.equal(existsSync(noeglefil(s.hjem, INSTANS_B)), false);
    // 2) Nu findes der en kode (agentens kald). Angriberen ser alt paa ledningen undtagen koden, og gaetter en anden.
    const krav = await s.foerste;
    assert.equal(krav.json.error, 'pairing-needed');
    const kode = krav.json.code;
    // Tre gaet og «ingen kode»: en server, der glemte koden i noeglen, ville godtage netop det sidste.
    for (const gaet of ['0000-0000-0000', '1111-1111-1111', P.formaterKode(P.lavParringskode()), '']) {
      const { a, tilbud, par } = await angreb();
      await vent(60);
      a.send({ type: 'pair_ready' });
      const bevis = await a.ventPaa('pair_proof');
      assert.ok(P.fraB64u(bevis.mac_s, 32));
      const nonceS = P.fraB64u(tilbud.nonce_s, 16), pubS = P.fraB64u(tilbud.pub_s, 65);
      const udskrift = P.parringsUdskrift({ serverId: tilbud.server_id, port: s.port, instans: INSTANS_B, nonceE: a.nonceE, nonceS, pubE: par.offentlig, pubS });
      const K = await P.parringsNoegle(await P.ecdhHemmelighed(par.privat, pubS), gaet === '' ? '' : P.normaliserKode(gaet), udskrift);   // alt rigtigt, undtagen koden
      const hs = await P.afledHaandtryksnoegle(await P.importerK(K));
      const macS = P.fraB64u(bevis.mac_s, 32);
      a.send({ type: 'pair_confirm', mac_e: P.tilB64u(await P.parMac(hs, P.ROLLE_PAR_UDVIDELSE, udskrift, macS)) });
      await venteTil(() => a.lukketMed, 30000);
      assert.equal(a.lukketMed?.kode, 1008, `et forkert bevis (${gaet}) lukker forbindelsen`);
      assert.equal(a.antal('pair_ok'), 0);
    }
    assert.equal(existsSync(noeglefil(s.hjem, INSTANS_B)), false, 'ingen noegle gemt');
    assert.equal(existsSync(flagfil(s.hjem)), false, 'og flaget er ikke sat');
    assert.equal(lovlig.aaben, true, 'den lovlige udvidelses forbindelse er uroert (N4)');
    // 3) Koden lever stadig, og et nyt kald giver den SAMME. Den lovlige udvidelse parrer med den.
    const igen = await s.kald('browser_list_tabs');
    assert.equal(igen.json.code, kode, 'samme kode ved hvert kald, mens den lever');
    lovlig.indsaetKode(kode);
    await lovlig.ventPaa('pair_ok');
    await venteTil(() => lovlig.parret);
    assert.equal(lovlig.parret, true);
  });

  test('en mellemmand, der videresender den foerste parring og vaelger sine egne vaerdier frit, opnaar ingen parring paa nogen side (§7.3)', async () => {
    const s = await serverMedPort();
    const u0 = await tilbudt(s);   // en lovlig forbindelse paa serveren, saa der er en uparret, parringsklar forbindelse og dermed en kode
    const krav = await s.foerste;
    const kode = krav.json.code;
    const prov = async (omskriv) => {
      const X = await fri();
      const M = await P.lavNoeglepar(), M2 = await P.lavNoeglepar();   // mellemmandens egne noegler: mod udvidelsen og mod serveren
      const m = await lavMellemmand({ lytPort: X, maalPort: s.port,
        tilMaal: (b) => (omskriv && b.type === 'pair_pub' ? { ...b, pub_e: P.tilB64u(M2.offentlig) } : b),
        tilKlient: (b) => (omskriv && b.type === 'pair_offer' ? { ...b, pub_s: P.tilB64u(M.offentlig), nonce_s: P.tilB64u(P.lavNonce()) } : b) });
      try {
        const e = await new FalskUdvidelse({ port: X, instans: INSTANS_B }).forbind();
        e.hilsen();
        await e.ventPaa('pair_offer');
        await venteTil(() => e.noeglepar);
        await vent(100);
        e.indsaetKode(kode);   // brugeren indsaetter den RIGTIGE kode (den fra agentens svar) i udvidelsen
        await venteTil(() => e.forkertBevis || e.parret, 30000);
        assert.equal(e.parret, false, 'udvidelsen parrede ikke');
        assert.equal(e.forkertBevis, true, 'udvidelsen afviste serverens bevis: ECDH, porten og nonce passer ikke');
        assert.equal(m.fraKlient.some((x) => x.type === 'pair_confirm'), false, 'og sendte intet bevis, mellemmanden kunne give videre');
        assert.equal(e.noegler.size, 0);
      } finally { m.luk(); }
    };
    await prov(false);   // ordret videresendelse: porten X mod Y staar i udskriften
    await prov(true);    // med egne noegler og egen nonce
    assert.equal(existsSync(noeglefil(s.hjem, INSTANS_B)), false, 'serveren gemte intet');
    assert.equal(existsSync(flagfil(s.hjem)), false);
    // Koden blev ikke brugt: den lovlige udvidelse parrer med den stadig.
    u0.indsaetKode(kode);
    await u0.ventPaa('pair_ok');
    await venteTil(() => u0.parret);
    assert.equal(u0.parret, true);
  });

  test('en genafspilning paa samme port afvises i begge retninger: nye nonces ved hver forbindelse (§7.17)', async () => {
    const s = await serverMedPort();
    const u = await parr(s);
    const K = u.noegler.get([...u.noegler.keys()][0]);
    const hs = await P.afledHaandtryksnoegle(await P.importerK(K));
    const serverId = [...u.noegler.keys()][0];
    // Forbindelse 1: en lovlig udvidelse. Alt, der staar paa ledningen, optages.
    const e1 = await new FalskUdvidelse({ port: s.port, auto: false }).forbind();
    e1.hilsen();
    const a1 = await e1.ventPaa('auth');
    const nonceS1 = P.fraB64u(a1.nonce_s, 16);
    const f1 = { serverId, port: s.port, instans: INSTANS_A, nonceE: e1.nonceE, nonceS: nonceS1 };
    const macE1 = await P.udvidelsesBevis(hs, f1);
    e1.send({ type: 'auth_e', mac_e: P.tilB64u(macE1) });
    await e1.ventPaa('auth_ok');
    // Forbindelse 2: en angriber genbruger udvidelsens nonce_e og genafspiller dens bevis. Serveren sender en NY nonce_s.
    const e2 = await new FalskUdvidelse({ port: s.port, auto: false }).forbind();
    e2.hilsen({}, e1.nonceE);
    const a2 = await e2.ventPaa('auth');
    const nonceS2 = P.fraB64u(a2.nonce_s, 16);
    assert.notEqual(a2.nonce_s, a1.nonce_s, 'nonce_s er ny for hver forbindelse');
    assert.notEqual(a2.mac_s, a1.mac_s, 'og dermed er serverens bevis det ogsaa, selv med samme nonce_e');
    e2.send({ type: 'auth_e', mac_e: P.tilB64u(macE1) });   // genafspilningen
    await venteTil(() => e2.lukketMed, 30000);
    assert.equal(e2.lukketMed?.kode, 1008, 'en genafspilning af udvidelsens bevis lukkes');
    assert.equal(e2.antal('auth_ok'), 0);
    // Den anden retning: serverens bevis fra forbindelse 1 er ikke et bevis paa forbindelse 2's nonce_e, og omvendt.
    const udv = (nonceE, nonceS) => ({ serverId, port: s.port, instans: INSTANS_A, nonceE, nonceS });
    assert.equal(await P.tjekServerBevis(hs, P.fraB64u(a1.mac_s, 32), udv(e1.nonceE, nonceS1)), true, 'kontrol: beviset holder paa sin egen forbindelse');
    assert.equal(await P.tjekServerBevis(hs, P.fraB64u(a1.mac_s, 32), udv(P.lavNonce(), nonceS1)), false, 'en genafspilning mod en ny nonce_e afvises');
    assert.equal(await P.tjekServerBevis(hs, P.fraB64u(a1.mac_s, 32), udv(e1.nonceE, nonceS2)), false, 'og mod en ny nonce_s');
    // Mange forbindelser giver mange forskellige nonce_s.
    const set = new Set([a1.nonce_s, a2.nonce_s]);
    for (let i = 0; i < 6; i++) { const x = await new FalskUdvidelse({ port: s.port, auto: false }).forbind(); x.hilsen(); set.add((await x.ventPaa('auth')).nonce_s); x.luk(); }
    assert.equal(set.size, 8);
  });

  test('en forbindelse, der ikke har bevist noeglen, er ikke en forbindelse: ingen kommando, intet navn, ingen terminate, ingen svar (§7.16, F10)', async () => {
    const s = await serverMedPort();
    const bevist = await parr(s, { instans: INSTANS_A, profil: 'rigtig' });
    const uparret = await tilbudt(s, { instans: INSTANS_B });
    // Den uparrede forsoeger alt, hvad en forbindelse kan: den fulde hilsen med et navn, aftryk, terminate og et opdigtet svar.
    uparret.send({ type: 'hello', extensionId: uparret.id, version: '9.9.9', name: 'x', kode: 'abcdef012345', instance: INSTANS_B, profile: 'falsk-navn', batch_safe: true });
    uparret.send({ type: 'kode', kode: 'ffffffffffff' });
    uparret.send({ type: 'terminate' });
    uparret.send({ id: 1, result: { ok: true, opdigtet: true } });
    await vent(300);
    const om = await s.kald('browser_about');
    assert.deepEqual(om.json.installations.map((i) => i.profile), ['rigtig'], 'navnet fra en uparret forbindelse bliver ikke vist, og den taeller ikke som installation');
    assert.equal(om.json.pairing.unpaired_connections, 1, 'browser_about naevner den uparrede forbindelse');
    assert.match(om.json.pairing.note, /not proven a pairing key/);
    assert.doesNotMatch(om.tekst, /falsk-navn|9\.9\.9|abcdef012345/);
    // terminate fra en uparret forbindelse lukker intet: serveren svarer stadig, og kaldet gaar til den bevist.
    const r = await s.kald('browser_list_tabs');
    assert.equal(r.isError, false, r.tekst);
    assert.equal(bevist.kommandoer.length >= 1, true);
    assert.equal(uparret.kommandoer.length, 0, 'den uparrede forbindelse faar ingen kommandoer');
    assert.doesNotMatch(r.tekst, /opdigtet/);
    assert.match(s.log(), /Chrome extension connected/);
  });

  test('en hilsen foer beviset gaelder ikke bagefter: versionen og navnet kommer fra den fulde hilsen EFTER beviset (F10)', async () => {
    const s = await serverMedPort();
    const u = await tilbudt(s, { instans: INSTANS_A, version: '1.35.0', profil: 'rigtig', fuldHilsen: true });
    u.fuldHello({ version: '9.9.9', profile: 'for-tidligt', batch_safe: false });   // foer beviset: skal smides vaek
    await vent(150);
    const krav = await s.kald('browser_list_tabs');
    u.indsaetKode(krav.json.code);
    await u.ventPaa('pair_ok');
    await venteTil(() => u.parret);
    await vent(200);   // den rigtige fulde hilsen sendes af udvidelsen efter pair_ok
    const om = await s.kald('browser_about');
    assert.equal(om.json.installations.length, 1);
    assert.equal(om.json.installations[0].version, '1.35.0', 'versionen er den fra hilsenen efter beviset, ikke den fra for tidligt');
    assert.equal(om.json.installations[0].profile, 'rigtig');
  });

  test('en gammel udvidelse tages imod med en advarsel i HVERT svar; en forfalsket pairing:1 saetter ikke flaget; en parringsklar forbindelse gaar forud; efter en fuldfoert parring afvises den (§7.5, §7.13 raekke 3, §7.21)', async () => {
    const s = await serverMedPort();
    const gammel = await gammelUdvidelse(s.port);
    await venteTil(() => s.log().includes('Chrome extension connected'));
    const foerste = await s.foerste;   // det kald, der bandt porten, gik til den gamle udvidelse
    assert.equal(foerste.json?.fra, 'gammel', foerste.tekst);
    assert.equal(foerste.dele.filter((t) => GAMMEL_NOTE.test(t)).length, 1);
    // 1) Kommandoerne gaar til den gamle, og HVERT svar bærer advarslen (ogsaa dem, der ikke bruger udvidelsen).
    const svar = [];
    for (let i = 0; i < 3; i++) svar.push(await s.kald('browser_list_tabs'));
    svar.push(await s.kald('browser_about'));
    for (const r of svar) {
      assert.equal(r.isError, false, r.tekst);
      assert.equal(r.dele.filter((t) => GAMMEL_NOTE.test(t)).length, 1, 'advarslen staar i hvert svar, én gang');
      // 1.36.1 (8.3): «virkede», listen fra tools.js og Chrome-sætningen - hele ordlyden holdes i gammel-udvidelse-advarsel.test.mjs.
      assert.match(r.dele.find((t) => GAMMEL_NOTE.test(t)), /^\n⚠️ Notice, not an error: your Browser MCP extension is older than this server\. This call worked\. Tools that need the newer extension: .*Chrome activates a store update when it restarts; restarting Chrome, or Reload at chrome:\/\/extensions, applies one it has already downloaded\. An unpacked copy needs the new files and a reload at chrome:\/\/extensions\.$/s);
    }
    assert.equal(gammel.kommandoer.length, 4);
    // 2) En forfalsket hilsen med pairing:1: flaget saettes ikke (N3), men den parringsklare forbindelse gaar forud for den gamle.
    const forfalsket = await new FalskUdvidelse({ port: s.port, auto: false, instans: INSTANS_B }).forbind();
    forfalsket.hilsen();
    await forfalsket.ventPaa('pair_offer');
    await vent(150);
    assert.equal(existsSync(flagfil(s.hjem)), false, 'en hilsen saetter ikke flaget');
    // Banen er laast til den gamle installation (kaldene gik til den). R2: en kode gives kun til den laaste installation, og en anden
    // profil, der staar uparret, faar ingen; den gamle er stadig afvist, saa laenge den uparrede staar der (foer #188-review R2 faldt
    // her en kode til en profil, chatten ikke havde valgt). Paa en bane, der ikke er laast, giver samme situation en kode (proeven af R2).
    const forud = await s.kald('browser_list_tabs');
    assert.equal(forud.json?.error, 'extension-too-old-to-pair', forud.tekst);
    assert.equal(forud.json?.sent, false);
    // Review af deltaet (2/12, fund 1): maskinen har IKKE parret; grunden er den ventende parringsklare forbindelse.
    assert.match(forud.json.note, /waiting to pair on the same port/, forud.tekst);
    assert.doesNotMatch(forud.json.note, /already completed a pairing/, 'noten paastod en parring, der ikke var sket');
    assert.equal(gammel.kommandoer.length, 4, 'den gamle forbindelse fik ikke kaldet: en parringsklar forbindelse gaar forud');
    // serverMedPort har allerede et kald i gang, og det vaelger 2,5 s efter porten bandt. Stod den gamle udvidelse alene i det
    // vindue, gik kaldet til den og laaste banen - og kaldet herunder svarede extension-too-old-to-pair, fordi en ANDEN installation
    // venter (koersel 48535127706; samme SHA var groen i 48532587783). Den parringsklare forbindelse kommer derfor foerst, og
    // bind-kaldet skal have svaret pairing-needed, foer den gamle forbinder: saa kan det kald ikke laase banen til den gamle.
    const s2 = await serverMedPort({ hjem: s.hjem });
    const forfalsket2 = await tilbudt(s2, { instans: INSTANS_B });
    const bind2 = await s2.foerste;
    assert.equal(bind2.json?.error, 'pairing-needed', `bind-kaldet saa den parringsklare forbindelse, foer nogen gammel laaste banen: ${bind2.tekst}`);
    const gammel2 = await gammelUdvidelse(s2.port, { instans: INSTANS_A, fra: 'gammel2' });
    const krav2 = await s2.kald('browser_list_tabs');
    assert.equal(krav2.json?.error, 'pairing-needed', `paa en bane uden laas faar en parringsklar forbindelse en kode: ${krav2.tekst}`);
    assert.equal(gammel2.kommandoer.length, 0);
    forfalsket2.luk();
    // 3) Forbindelsen forsvinder igen: den gamle er stadig i brug, og en forfalsket hilsen har ikke laast den ude.
    forfalsket.luk();
    await venteTil(() => s.log().split('Chrome extension disconnected').length > 1);
    await vent(150);
    assert.equal(existsSync(flagfil(s.hjem)), false);
    const igen = await s.kald('browser_list_tabs');
    assert.equal(igen.isError, false, igen.tekst);
    assert.equal(gammel.kommandoer.length, 5);
    // 4) En ægte parring fuldfoeres (en anden chat, samme maskine: banen her er laast til den gamle installation, og en kode gives kun til den).
    // Foerst nu saettes flaget, og derefter afvises en gammel forbindelse (T8).
    await venteTil(() => s2.log().includes('Chrome extension disconnected'));
    const ny = await parr(s2, { instans: INSTANS_B });
    assert.equal(existsSync(flagfil(s.hjem)), true);
    ny.luk();
    await venteTil(() => ny.lukketMed || !ny.aaben);
    await vent(200);
    const afvist = await s.kald('browser_list_tabs');
    assert.equal(afvist.json?.error, 'extension-too-old-to-pair', afvist.tekst);
    assert.equal(afvist.json.sent, false);
    assert.match(afvist.json.note, /This computer has already completed a pairing/, afvist.tekst);
    assert.doesNotMatch(afvist.json.note, /waiting to pair/, 'efter en parring er grunden flaget, ikke en ventende forbindelse');
    // Review af deltaet (2/12, fund 4): diagnosen sagde «No Chrome extension is connected» om en forbundet, afvist udvidelse.
    const fb = await s.kald('browser_provide_feedback', { what_happened: 'proeve af en afvist gammel udvidelse' });
    assert.equal(fb.json?.verdict, 'outdated', fb.tekst);
    assert.match(fb.json.findings.join(' '), /older than this server and cannot pair\. This computer has already completed a pairing/, fb.tekst);
    assert.doesNotMatch(fb.json.findings.join(' '), /No Chrome extension is connected/, 'en forbundet, afvist udvidelse er ikke «ingen forbindelse»');
    assert.equal(gammel.kommandoer.length, 5, 'efter en fuldfoert parring faar en gammel forbindelse intet');
  });

  test('en gammel forbindelse, der allerede er valgt, falder ud i det oejeblik en parring er fuldfoert (§6 raekke 3: gaten laeses ved hvert kald)', async () => {
    // To veje uden om liveConnections laa foer i activeConnection: laasen til en udvidelse fra foer 1.31 (ingen installation), og den
    // huskede forbindelse, en diagnose (browser_provide_feedback) har valgt uden at sende noget.
    for (const [hvad, instans, forbered] of [
      ['laast (foer 1.31, uden installation)', null, async (s) => { assert.equal((await s.kald('browser_list_tabs')).json?.fra, 'gammel'); }],
      ['valgt af en diagnose, ikke endnu laast', INSTANS_A, async (s) => { assert.equal((await s.kald('browser_provide_feedback', { what_happened: 'proeve' })).isError, false); }],
    ]) {
      const s = await serverMedPort();
      const gammel = await gammelUdvidelse(s.port, { instans });
      await venteTil(() => s.log().includes('Chrome extension connected'));
      await vent(150);
      await forbered(s);
      await s.foerste;   // det kald, der bandt porten, er afgjort (det gik til den gamle, foer nogen parring var fuldfoert), foer vi taeller
      const foer = gammel.kommandoer.length;
      // En fuldfoert parring, lavet af en anden chat paa samme maskine (banen her kan vaere laast til den gamle installation, og saa
      // faar en anden profil ingen kode, R2): nu er flaget sat.
      const s2 = await serverMedPort({ hjem: s.hjem });
      const ny = await parr(s2, { instans: INSTANS_B });
      ny.luk();
      await vent(250);
      const r = await s.kald('browser_list_tabs');
      assert.equal(r.json?.error, 'extension-too-old-to-pair', `${hvad}: ${r.tekst}`);
      assert.equal(gammel.kommandoer.length, foer, `${hvad}: den gamle forbindelse fik et kald, efter at en parring var fuldfoert`);
    }
  });

  test('pairing-needed vises ikke, naar en bevist forbindelse kan tage kaldet; den gamle noegle bliver, til en ny parring er fuldfoert; profil B kan parres, mens A er parret og forbundet (§7.6, §7.22, N1, N2)', async () => {
    const hjem = nytHjem();
    const s1 = await serverMedPort({ hjem });
    const a = await parr(s1, { instans: INSTANS_A, profil: 'A', svar: () => ({ ok: true, fra: 'A' }) });
    // Profil B forbinder uparret, mens A er bevist og forbundet.
    const b = await tilbudt(s1, { instans: INSTANS_B, profil: 'B', svar: () => ({ ok: true, fra: 'B' }) });
    const uden = await s1.kald('browser_list_tabs');
    assert.deepEqual(uden.json, { ok: true, fra: 'A' }, `et kald, en bevist forbindelse kan tage, faar aldrig en kode: ${uden.tekst}`);
    assert.doesNotMatch(uden.tekst, /pairing-needed|code/);
    assert.equal(b.kommandoer.length, 0);
    // Server 2 vaelger profil B (BROWSER_MCP_PROFILE): ingen bevist forbindelse kan tage kaldet, og B staar uparret paa banen.
    const s2 = await serverMedPort({ hjem, env: { BROWSER_MCP_PROFILE: 'B' } });
    const a2 = await bevistUdvidelse({ port: s2.port, noegler: a.noegler, profil: 'A', instans: INSTANS_A, svar: () => ({ ok: true, fra: 'A2' }) });
    a2.fuldHello();
    const b2 = await tilbudt(s2, { instans: INSTANS_B, profil: 'B', svar: () => ({ ok: true, fra: 'B2' }) });
    const krav = await s2.kald('browser_list_tabs');
    assert.equal(krav.json?.error, 'pairing-needed', `N2: kaldet kan ikke tages af en bevist forbindelse med profilen B: ${krav.tekst}`);
    assert.equal(a2.kommandoer.length, 0, 'og A faar det ikke');
    assert.match(krav.json.code, KODEFORM);
    // Den gamle noegle for A er uroert, mens B parrer; derefter tager B kaldet.
    const aFoer = readFileSync(noeglefil(hjem, INSTANS_A));
    b2.indsaetKode(krav.json.code);
    await b2.ventPaa('pair_ok');
    await venteTil(() => b2.parret);
    await vent(150);
    assert.ok(readFileSync(noeglefil(hjem, INSTANS_A)).equals(aFoer), 'A\'s noeglefil er uroert af B\'s parring');
    assert.ok(existsSync(noeglefil(hjem, INSTANS_B)));
    const efter = await s2.kald('browser_list_tabs');
    assert.deepEqual(efter.json, { ok: true, fra: 'B2' }, efter.tekst);
  });

  test('«Remove»: en udvidelse uden noegle (no_key) faar et tilbud og en ny kode; den gamle noegle bliver, til en ny parring er fuldfoert (§7.20, N1)', async () => {
    const s = await serverMedPort();
    const foer = await parr(s);
    const gammelK = readFileSync(noeglefil(s.hjem, INSTANS_A));
    const gammelId = [...foer.noegler.keys()][0];
    foer.luk();
    await venteTil(() => s.log().includes('Chrome extension disconnected'));
    // Udvidelsen har tabt noeglen (Remove, ryddet lager): den har ingen noegle til server-id'et og svarer no_key.
    const e = await new FalskUdvidelse({ port: s.port, noegler: new Map() }).forbind();
    e.hilsen();
    await e.ventPaa('auth');
    await e.ventPaa('pair_offer');
    await venteTil(() => e.noeglepar);
    assert.equal(e.afvistServer, null, 'ingen alarm: udvidelsen har ingen noegle at tjekke med');
    assert.ok(readFileSync(noeglefil(s.hjem, INSTANS_A)).equals(gammelK), 'serveren sletter eller aendrer intet, fordi en udvidelse siger no_key');
    const krav = await s.kald('browser_list_tabs');
    assert.equal(krav.json?.error, 'pairing-needed', krav.tekst);
    // En falsk udvidelse, der bare siger no_key, faar intet uden koden.
    const snyder = await new FalskUdvidelse({ port: s.port, auto: false }).forbind();
    snyder.hilsen();
    await snyder.ventPaa('auth');
    snyder.send({ type: 'no_key' });
    await snyder.ventPaa('pair_offer');
    snyder.send({ type: 'pair_pub', pub_e: P.tilB64u((await P.lavNoeglepar()).offentlig) });
    await vent(80);
    snyder.send({ type: 'pair_ready' });
    await snyder.ventPaa((m) => m.type === 'pair_refused' || m.type === 'pair_proof');
    snyder.send({ type: 'pair_confirm', mac_e: P.tilB64u(P.tilfaeldige(32)) });   // den kender ikke koden
    await venteTil(() => snyder.lukketMed, 30000);
    assert.equal(snyder.lukketMed?.kode, 1008);
    assert.ok(readFileSync(noeglefil(s.hjem, INSTANS_A)).equals(gammelK), 'og den gamle noegle er stadig uroert');
    e.indsaetKode(krav.json.code);
    await e.ventPaa('pair_ok');
    await venteTil(() => e.parret);
    const nyK = readFileSync(noeglefil(s.hjem, INSTANS_A));
    assert.ok(!nyK.equals(gammelK), 'foerst nu, efter en fuldfoert parring, er noeglen erstattet');
    assert.ok(lig(noegleIFil(s.hjem, INSTANS_A), e.noegler.get(gammelId)));
    // Og den nye noegle virker ved naeste forbindelse.
    const igen = await bevistUdvidelse({ port: s.port, noegler: e.noegler });
    assert.equal(igen.bevist, true);
  });

  test('en forbindelse, der doer efter serverens gem og foer kvitteringen, giver en ny kode og en ny parring (§7.20, N1)', async () => {
    const s = await serverMedPort();
    const e = await tilbudt(s, { afbrydEfterConfirm: true });
    const krav = await s.kald('browser_list_tabs');
    e.indsaetKode(krav.json.code);
    await venteTil(() => existsSync(noeglefil(s.hjem, INSTANS_A)), 30000);
    assert.equal(e.noegler.size, 0, 'udvidelsen naaede ikke at gemme noeglen');
    assert.ok(existsSync(noeglefil(s.hjem, INSTANS_A)), 'serveren har gemt den');
    await vent(150);
    // Naeste forbindelse: serveren kender noeglen, udvidelsen ikke. No_key, tilbud, ny kode.
    const igen = await new FalskUdvidelse({ port: s.port, noegler: new Map() }).forbind();
    igen.hilsen();
    await igen.ventPaa('pair_offer');
    await venteTil(() => igen.noeglepar);
    const krav2 = await s.kald('browser_list_tabs');
    assert.equal(krav2.json?.error, 'pairing-needed', krav2.tekst);
    assert.notEqual(krav2.json.code, krav.json.code, 'koden var brugt: der er en ny');
    igen.indsaetKode(krav2.json.code);
    await igen.ventPaa('pair_ok');
    await venteTil(() => igen.parret);
    assert.equal(igen.parret, true);
  });

  test('naar koden er brugt, faar de andre ventende parringer code_used, og den samme kode virker ikke igen (§7.11, N7)', async () => {
    const s = await serverMedPort();
    const e1 = await tilbudt(s, { instans: INSTANS_A });
    const e2 = await tilbudt(s, { instans: INSTANS_B });
    const krav = await s.kald('browser_list_tabs');
    e1.indsaetKode(krav.json.code);
    await e1.ventPaa('pair_ok');
    await e2.ventPaa('code_used');
    assert.equal(e2.antal('code_used'), 1);
    assert.equal(e2.aaben, true, 'forbindelsen bliver aaben, og udvidelsen kan proeve igen med en ny kode');
    e2.indsaetKode(krav.json.code);
    const afslag = await e2.ventPaa('pair_refused');
    assert.equal(afslag.reason, 'no-code', 'en brugt kode virker ikke en gang til');
    assert.equal(existsSync(noeglefil(s.hjem, INSTANS_B)), false);
    // En ny parring kraever en ny kode, og et kald, som en bevist forbindelse ikke kan tage, giver den (se profil-B-proeven ovenfor).
    assert.equal(e1.parret, true);
  });

  test('uregelmaessige hilsner afvises: ugyldig instans, forkert nonce, ukendt version; ekstra felter bruges ikke', async () => {
    const s = await serverMedPort();
    const proev = async (hilsen) => {
      const x = await new FalskUdvidelse({ port: s.port, auto: false }).forbind();
      x.send(hilsen);
      await venteTil(() => x.lukketMed || x.mod.length, 30000);
      return x;
    };
    const nonce = P.tilB64u(P.lavNonce());
    for (const h of [
      { type: 'hello', pairing: 1, instance: 'xyz', nonce_e: nonce },
      { type: 'hello', pairing: 1, instance: INSTANS_A },
      { type: 'hello', pairing: 1, instance: INSTANS_A, nonce_e: P.tilB64u(P.tilfaeldige(8)) },
      { type: 'hello', pairing: 1, instance: INSTANS_A, nonce_e: 'AA==' },
      { type: 'hello', pairing: 2, instance: INSTANS_A, nonce_e: nonce },
      { type: 'hello', pairing: true, instance: INSTANS_A, nonce_e: nonce },
    ]) {
      const x = await proev(h);
      assert.equal(x.lukketMed?.kode, 1008, `afvist: ${JSON.stringify(h)}`);
      assert.equal(x.mod.length, 0, 'og der blev intet svaret');
    }
    // Ekstra felter i den foerste hilsen er uden virkning: profilen og versionen bruges foerst efter beviset.
    const x = await proev({ type: 'hello', pairing: 1, instance: INSTANS_A, nonce_e: nonce, profile: 'x', version: '9.9.9', name: 'y', kode: 'z' });
    assert.equal(x.mod[0]?.type, 'pair_offer');
    const om = await s.kald('browser_about');
    assert.deepEqual(om.json.installations, []);
  });

  test('en noegle, der er et link, er ikke til at stole paa: der tilbydes en ny parring, og linkets maal roeres ikke (§7.8)', async () => {
    const hjem = nytHjem();
    mkdirSync(pairingDir(hjem), { recursive: true, mode: 0o700 });
    const maal = join(hjem, 'maal.json');
    const indhold = JSON.stringify({ version: 1, instance: INSTANS_A, k: P.tilB64u(new Uint8Array(32).fill(5)) });
    writeFileSync(maal, indhold, { mode: 0o600 });
    symlinkSync(maal, noeglefil(hjem, INSTANS_A));
    const s = await serverMedPort({ hjem });
    const u = await tilbudt(s);
    assert.ok(u.tilbudsbesked, 'et link er ingen noegle: udvidelsen faar et parringstilbud, ikke en udfordring');
    assert.equal(u.antal('auth'), 0);
    await venteTil(() => /was not used/.test(s.log()));
    assert.match(s.log(), /0123456789abcdef\.json was not used: it is a link/, 'afvisningen siges');
    const krav = await s.kald('browser_list_tabs');
    u.indsaetKode(krav.json.code);
    await u.ventPaa('pair_ok');
    await venteTil(() => u.parret);
    assert.equal(readFileSync(maal, 'utf8'), indhold, 'linkets maal er uroert: omdoebningen erstatter linket, ikke filen bag det');
    assert.equal(statSync(noeglefil(hjem, INSTANS_A)).isFile(), true);
    if (POSIX) assert.equal(tilstand(noeglefil(hjem, INSTANS_A)), 0o600);
  });

  test('en noeglemappe, der ikke kan bruges, siges til agenten (pairing-store-unusable), og forbindelsen lukkes (§4.1: ellers afvises filen, og det siges)', async () => {
    const hjem = nytHjem();
    mkdirSync(join(hjem, '.browser-mcp'), { recursive: true });
    mkdirSync(join(hjem, 'et-andet-sted'));
    symlinkSync(join(hjem, 'et-andet-sted'), pairingDir(hjem));   // mappen er et link
    const s = await serverMedPort({ hjem });
    const u = await new FalskUdvidelse({ port: s.port, auto: false }).forbind();
    u.hilsen();
    await venteTil(() => u.lukketMed, 30000);
    assert.equal(u.lukketMed?.kode, 1011);
    const r = await s.kald('browser_list_tabs', {}, 30000);
    assert.equal(r.json?.error, 'pairing-store-unusable', r.tekst);
    assert.equal(r.json.sent, false);
    assert.match(r.json.note, /not a plain folder/);
    assert.deepEqual(readdirSync(join(hjem, 'et-andet-sted')), [], 'intet skrevet gennem linket');
  });

  test('to servere, der starter samtidig, faar samme server-id, og to chats, der parrer hver sin profil samtidig, beholder begge noegler (§7.8)', async () => {
    const hjem = nytHjem();
    const [s1, s2] = await Promise.all([serverMedPort({ hjem }), serverMedPort({ hjem })]);
    const [a, b] = await Promise.all([tilbudt(s1, { instans: INSTANS_A }), tilbudt(s2, { instans: INSTANS_B })]);
    assert.equal(a.tilbudsbesked.server_id, b.tilbudsbesked.server_id, 'samme server-id fra begge servere');
    const [k1, k2] = await Promise.all([s1.kald('browser_list_tabs'), s2.kald('browser_list_tabs')]);
    assert.notEqual(k1.json.code, k2.json.code, 'hver server har sin egen kode');
    a.indsaetKode(k1.json.code); b.indsaetKode(k2.json.code);
    await Promise.all([a.ventPaa('pair_ok'), b.ventPaa('pair_ok')]);
    await venteTil(() => a.parret && b.parret);
    assert.ok(lig(noegleIFil(hjem, INSTANS_A), a.noegler.get(a.tilbudsbesked.server_id)));
    assert.ok(lig(noegleIFil(hjem, INSTANS_B), b.noegler.get(b.tilbudsbesked.server_id)), 'begge noegler er der');
    // Og en parring lavet af den ene chat virker i den anden med det samme (filerne laeses ved hvert haandtryk).
    const iAndenChat = await bevistUdvidelse({ port: s2.port, noegler: a.noegler, instans: INSTANS_A });
    assert.equal(iAndenChat.bevist, true);
    assert.equal(iAndenChat.antal('pair_offer'), 0, 'ingen ny kode i den anden chat');
  });

  test('upload, skaermbillede og PDF under ~/.browser-mcp/pairing afvises, ogsaa med arbejdsmappen = hjemmet (§7.9)', async () => {
    const hjem = nytHjem();
    const s = await serverMedPort({ hjem, cwd: hjem });
    const u = await parr(s);
    const fil = noeglefil(hjem, INSTANS_A);
    const foer = readFileSync(fil);
    const afvist = (r) => r.isError && /~\/\.browser-mcp|path is not allowed|cannot be uploaded/.test(r.tekst);
    for (const [vaerktoej, args] of [
      ['browser_upload_file', { selector: 'input', files: [fil] }],
      ['browser_upload_file', { selector: 'input', files: ['~/.browser-mcp/pairing/' + INSTANS_A + '.json'] }],
      ['browser_upload_file', { selector: 'input', files: ['.browser-mcp/pairing/server-id'] }],
      ['browser_upload_file', { selector: 'input', files: ['.browser-mcp/pairing/machine-has-paired'] }],
      ['browser_screenshot', { path: '.browser-mcp/pairing/x.png', overwrite: true }],
      ['browser_pdf', { path: '.browser-mcp/pairing/server-id.pdf', overwrite: true }],
    ]) {
      const r = await s.kald(vaerktoej, args);
      assert.equal(afvist(r), true, `${vaerktoej} ${JSON.stringify(args)}: ${r.tekst}`);
    }
    assert.ok(readFileSync(fil).equals(foer), 'noeglefilen er uroert');
    assert.deepEqual(readdirSync(pairingDir(hjem)).filter((n) => /\.(png|pdf)$/.test(n)), []);
    assert.equal(u.kommandoer.filter((c) => ['upload_file', 'screenshot', 'pdf'].includes(c.method)).length, 0, 'intet af det naaede udvidelsen');
  });

  test('ingen kontakt springer parringen over: intet i serverens kilder laeser en miljoevariabel om den, hverken ved navn eller gennem en klamme (F13, N5, R5)', () => {
    // Alle serverens egne kilder, ogsaa bin/cli.js (som starter serveren). extension/ er udvidelsens og laeses ikke af serveren.
    // 1.37 (fuld-review A4, B3): filerne FINDES her (alle .js under mcp-server/ uden node_modules og extension/), de er ikke en liste skrevet i haanden:
    // noeglering.js og fane-loft.js stod ikke i den, og en miljoevariabel, der skifter noegleringsprogrammet, slap igennem.
    const filer = serverFiler();
    for (const maa of ['index.js', 'tools.js', 'parring.js', 'noeglering.js', 'fane-loft.js', 'download.js', 'bin/cli.js']) assert.ok(filer.includes(maa), `${maa} er ikke fundet af vagten: ${filer.join(', ')}`);
    assert.ok(filer.length >= 10, `vagten fandt kun ${filer.length} filer: ${filer.join(', ')}`);
    const kilder = Object.fromEntries(filer.map((f) => [f, readFileSync(new URL(`../mcp-server/${f}`, import.meta.url), 'utf8')]));
    // Kun index.js og bin/cli.js laeser miljoeet. Resten er rene moduler, der faar alt udefra (en ny frist eller et nyt program i fane-loft.js eller noeglering.js
    // skal komme ind gennem index.js, hvor vagten herunder ser den).
    assert.deepEqual(Object.entries(kilder).filter(([, k]) => /process\.env\b/.test(k)).map(([f]) => f), ['bin/cli.js', 'index.js', 'lokal-hemmelighed.js'], 'en anden fil end index.js, bin/cli.js og lokal-hemmelighed.js laeser miljoeet');
    // 1.35.1: lokal-hemmelighed.js laeser selv miljoeet. Praecis disse to steder, intet andet: den ene udvidelses-id, brugeren selv har
    // laast serveren til (README, BROWSER_MCP_EXTENSION_ID - den udvider, HVEM der maa parre sig lokalt, men springer ikke parringen over),
    // og Chrome-mapperne fra styresystemets tre faste navne.
    const lokal = kilder['lokal-hemmelighed.js'];
    assert.deepEqual(lokal.match(/process\.env\b(\.\w+|\[\w+\])?/g), ['process.env.BROWSER_MCP_EXTENSION_ID', 'process.env[name]', 'process.env[name]'], 'lokal-hemmelighed.js laeser noget nyt i miljoeet');
    assert.deepEqual([...lokal.matchAll(/\benv\('([^']*)'/g)].map((m) => m[1]).sort(), ['APPDATA', 'LOCALAPPDATA', 'XDG_CONFIG_HOME'], 'mappenavnene fra miljoeet');
    const alt = Object.values(kilder).join('\n');
    const navne = [...alt.matchAll(/process\.env\.([A-Za-z0-9_]+)/g)].map((m) => m[1]);
    assert.deepEqual(navne.filter((n) => /PAIR|PARRING|TOKEN|KEY|NOEGLE|PUBLIC_PORT/i.test(n)).sort(), ['BROWSER_MCP_TOKEN'], 'kun den gamle, ignorerede BROWSER_MCP_TOKEN (1.30.1)');
    assert.doesNotMatch(alt, /BROWSER_MCP_PUBLIC_PORT/);
    assert.doesNotMatch(alt, /BROWSER_MCP_TEST_PAIR|SKIP_PAIR|NO_PAIR/i);
    // 9.5b round 2 (fuld-review 1.37, fund 6): a contact that switches the keychain program need not have a name with KEY or TOKEN in it (`if (process.env.BROWSER_MCP_SECURITY_BIN)
    // saetKoerer(lavSecurityKoerer({ sti }))` in index.js). The program is chosen in noeglering.js alone; only the tests call saetKoerer, and only noeglering.js makes a runner.
    assert.deepEqual(Object.entries(kilder).filter(([, k]) => /\bsaetKoerer\s*\(|\blavSecurityKoerer\s*\(/.test(k)).map(([f]) => f), ['noeglering.js'], 'the keychain program is switched from outside noeglering.js');
    // R5: en klamme-opslag (process.env[navn]) ser en navnemoenster-proeve ikke. Den eneste, der findes, er proeveFrist's, og hver
    // proeveFrist-kald har en kendt bogstavelig tekst som navn (kun frister: ingen af dem er en parrings-kontakt).
    // #133: optagelsens loft paa filens stoerrelse i proeverne (et loft, ingen parrings-kontakt).
    // #159: hvor laenge efter en afvisning svaret siger «afvist» (et vindue, ingen parrings-kontakt).
    // 1.37 (8.1): fanevagtens interval (BROWSER_MCP_TEST_FANE_LOFT_MS) er en frist som de andre, ingen parrings-kontakt.
    // 1.37 (2.5c): browser_download's loft paa filens stoerrelse og paa koeen af stykker (BROWSER_MCP_TEST_DOWNLOAD_MAX_BYTES, ..._QUEUE_MAX) er loft som de andre.
    const KENDTE_FRISTER = ['BROWSER_MCP_TEST_AGENTCODE_MARGIN_MS', 'BROWSER_MCP_TEST_BATCH_CONNECT_MS', 'BROWSER_MCP_TEST_CALL_TIMEOUT_MS',
      'BROWSER_MCP_TEST_DOWNLOAD_MAX_BYTES', 'BROWSER_MCP_TEST_DOWNLOAD_QUEUE_MAX', 'BROWSER_MCP_TEST_FANE_LOFT_MS',
      'BROWSER_MCP_TEST_PDF_MAX_BASE64', 'BROWSER_MCP_TEST_RECORDING_MAX_BYTES', 'BROWSER_MCP_TEST_REFUSED_WINDOW_MS'];
    const klammer = Object.entries(kilder).flatMap(([f, k]) => [...k.matchAll(/process\.env\s*\[\s*([^\]]*?)\s*\]/g)].map((m) => `${f}: process.env[${m[1]}]`));
    assert.deepEqual(klammer, ['index.js: process.env[navn]', 'lokal-hemmelighed.js: process.env[name]', 'lokal-hemmelighed.js: process.env[name]'], 'et opslag med klamme findes kun i proeveFrist og i lokal-hemmelighed.js (pinnet ovenfor)');
    assert.match(kilder['index.js'], /function proeveFrist\(navn, standard\) \{\s*const v = Number\(process\.env\[navn\]\);/, 'og det er proeveFrist, der laeser det');
    const kald = Object.entries(kilder).flatMap(([f, k]) => [...k.matchAll(/(?<!function )\bproeveFrist\(\s*([^,)]*)/g)].map((m) => `${f}: ${m[1].trim()}`));
    assert.deepEqual(kald.map((x) => x.replace(/^index\.js: '(.*)'$/, '$1')).sort(), KENDTE_FRISTER, 'hvert proeveFrist-kald har en kendt bogstavelig tekst');
    // Og ingen anden maade at faa fat i hele miljoeet paa end cli.js' videregivelse til den proces, den starter.
    const helt = Object.entries(kilder).flatMap(([f, k]) => [...k.matchAll(/process\.env(?![.\[\w])/g)].map(() => f));
    assert.deepEqual(helt, ['bin/cli.js'], 'process.env som helhed (spredning, Object.keys) findes kun i cli.js');
    // ...og miljoeet naas heller ikke uden om navnet `process.env`: en destrukturering af process, en klamme paa process, globalThis.process.
    const omveje = Object.entries(kilder).flatMap(([f, k]) => [...k.matchAll(/\{[^}]*\benv\b[^}]*\}\s*=\s*process\b|\bprocess\s*\[|globalThis\.process\b/g)].map(() => f));
    assert.deepEqual(omveje, [], 'miljoeet naas ikke gennem en destrukturering af process, en klamme paa process eller globalThis');
  });

});
