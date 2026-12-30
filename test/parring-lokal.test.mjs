/**
 * 1.35.1: parringen uden et menneske, serverens side (mcp-server/parring.js og valget af profil i mcp-server/index.js).
 *
 * Udvidelsen laegger en engangshemmelighed i sit eget lager, og serveren laeser den i Chromes logfil og bruger den paa kodens plads. Den
 * falske udvidelse herunder skriver en LevelDB-log som Chromes (skriveren foelger den, der staar i lokal-hemmelighed.test.mjs) og taler
 * protokollen med samme modul som den rigtige. Laeserens egne regler (rettigheder, links, halve poster) er proevet i lokal-hemmelighed.test.mjs.
 *
 * Det meste koerer i processen: den aegte `lavParring` med en egen noeglemappe, uden sokkel. Det, der handler om agentens kald og om, at
 * delene er sat sammen, koerer mod en aegte server med en midlertidig HOME. Udvidelsens egen side (chrome.storage, setAccessLevel, «Remove»)
 * og en rigtig Chrome proeves ikke her.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as P from '../extension/parring-protokol.js';
import * as SP from '../mcp-server/extension/parring-protokol.js';
import { lavLager, lavParring } from '../mcp-server/parring.js';
import { LOKAL_LAGERNOEGLE, idForMappe, lavLokalLaeser } from '../mcp-server/lokal-hemmelighed.js';
import { startServer, nytHjem } from './hjaelp/aegte-server.mjs';
import { FalskUdvidelse, vent, venteTil } from './hjaelp/falsk-udvidelse.mjs';

const STORE = 'jdehgalffmffhfhmmhaokfbfnafnmgcl';
const INSTANS_A = '0123456789abcdef', INSTANS_B = 'fedcba9876543210', INSTANS_C = '00112233445566aa';
const PORT = 9880;
const POSIX = process.platform !== 'win32';
const DISK = POSIX ? {} : { skip: 'the storage folder of this test is written for macOS and Linux' };
const MILJOE = { XDG_CONFIG_HOME: '' };   // paa Linux skal roden ligge i proevens egen HOME
const noeglefil = (hjem, instans) => join(hjem, '.browser-mcp', 'pairing', `${instans}.json`);
const laesFil = (hjem, instans) => JSON.parse(readFileSync(noeglefil(hjem, instans), 'utf8'));

// ── En Chrome-profil paa disk ─────────────────────────────────────────────────────────────────────────────────────────────────

function varint(n) { const ud = []; while (n > 127) { ud.push((n & 127) | 128); n = Math.floor(n / 128); } ud.push(n); return Buffer.from(ud); }
const bid = (b) => Buffer.concat([varint(b.length), b]);

/** Udvidelsens lager i én profil: én hel post (type 1) pr. skrivning. En proeve skriver hoejst nogle faa kB, saa en blok (32 KB) bliver aldrig fuld. */
class Profil {
  constructor(hjem, id = STORE) {
    const rod = process.platform === 'darwin' ? join(hjem, 'Library', 'Application Support', 'Google', 'Chrome') : join(hjem, '.config', 'google-chrome');
    const mappe = join(rod, 'Default', 'Local Extension Settings', id);
    mkdirSync(mappe, { recursive: true, mode: 0o700 });
    this.fil = join(mappe, '000003.log');
    this.nr = 1;
  }
  skriv(vaerdi) {
    const hoved = Buffer.alloc(12);
    hoved.writeBigUInt64LE(BigInt(this.nr++)); hoved.writeUInt32LE(1, 8);
    const data = Buffer.concat([hoved, Buffer.from([vaerdi === null ? 0 : 1]), bid(Buffer.from(LOKAL_LAGERNOEGLE)), ...(vaerdi === null ? [] : [bid(Buffer.from(vaerdi))])]);
    const ramme = Buffer.alloc(7, 0xaa);
    ramme.writeUInt16LE(data.length, 4); ramme[6] = 1;
    appendFileSync(this.fil, Buffer.concat([ramme, data]), { mode: 0o600 });
  }
  gem(post) { this.skriv(JSON.stringify(post)); }
  slet() { this.skriv(null); }
}

/** Et lager uden disk, til de proever, der ikke handler om laesningen: den seneste post, og kun til den forbindelse, den er skrevet til. */
class Hukommelse {
  gem(post) { this.post = post; }
  slet() { this.post = null; }
  laeser = async (o) => (this.post?.nonce === o.nonce ? { ok: true, hemmelighed: this.post.hemmelighed } : { ok: false, grund: 'not-found' });
}

// ── En udvidelse, der parrer sig selv ─────────────────────────────────────────────────────────────────────────────────────────

class LokalUdvidelse extends FalskUdvidelse {
  /**
   * `lager`      hvor posten skrives (Profil, Hukommelse eller null: den skriver intet)
   * `post`       (post, forsoeg) => det, der faktisk skrives
   * `foelgOp`    false: den lover et lokalt forsoeg i pair_pub, men goer det foerst, naar proeven kalder forsoeg()
   * `vent`       ms, foer den er klar med posten
   * `gammelVia`  hvad den siger om den noegle, den erstatter (pair_confirm.via)
   * `holdBevis`  true: den bekraefter foerst, naar proeven kalder bekraeftNu()
   */
  constructor({ lager = null, post = (p) => p, foelgOp = true, vent: ventMs = 0, gammelVia = null, holdBevis = false, maksForsoeg = 3,
    maerke = P.MAERKE_PARRING_LOKAL, nu = Date.now, ...resten } = {}) {
    super({ id: STORE, version: '1.35.1', ...resten });
    Object.assign(this, { lager, lavPost: post, foelgOp, ventMs, gammelVia, holdBevis, maksForsoeg, maerke, nu });
    this.n = 0;
    this.hemmeligheder = [];
    this.sendt = [];
  }
  send(o) { this.sendt.push(o); super.send(o); }
  hilsen(ekstra = {}, nonceE = null) { return super.hilsen({ local: 1, ...ekstra }, nonceE); }

  async forsoeg() {
    this.n++;
    if (this.ventMs) await vent(this.ventMs);
    this.hemmelighed = P.tilB64u(P.tilfaeldige(32));
    this.hemmeligheder.push(this.hemmelighed);
    const post = this.lavPost({ instans: this.instans, port: this.portSomJeg, nonce: `${P.tilB64u(this.nonceE)}.${P.tilB64u(this.tilbud.nonceS)}`,
      hemmelighed: this.hemmelighed, tid: this.nu() }, this.n);
    if (post) this.lager?.gem(post);
    this.klar(this.n);
  }
  klar(n) { this.n = n; this.send({ type: 'pair_ready', local: 1, n }); }

  async haandter(m) {
    if (m.type === 'pair_offer' && m.local === 1) {
      this.tilbud = { serverId: m.server_id, nonceS: P.fraB64u(m.nonce_s, 16), pubS: P.fraB64u(m.pub_s, 65) };
      this.noeglepar = await P.lavNoeglepar();
      this.send({ type: 'pair_pub', pub_e: P.tilB64u(this.noeglepar.offentlig), local: 1 });
      if (this.foelgOp) await this.forsoeg();
      return;
    }
    if (m.type === 'pair_refused' && m.reason === 'local-not-found') {
      if (this.foelgOp && m.n === this.n && this.n < this.maksForsoeg) await this.forsoeg();
      return;
    }
    if (m.type === 'pair_proof' && m.local === 1) {
      if (m.n !== this.n) return;   // et sent svar paa et tidligere forsoeg
      const t = this.tilbud;
      const udskrift = P.parringsUdskrift({ ...this.felter(t.nonceS, t.serverId), pubE: this.noeglepar.offentlig, pubS: t.pubS });
      const K = await P.parringsNoegle(await P.ecdhHemmelighed(this.noeglepar.privat, t.pubS), this.hemmelighed, udskrift, this.maerke);
      const hs = await P.afledHaandtryksnoegle(await P.importerK(K));
      const macS = P.fraB64u(m.mac_s, 32);
      if (!macS || !(await P.tjekParMac(hs, macS, P.ROLLE_PAR_SERVER, udskrift))) { this.forkertBevis = true; return; }
      const macE = await P.parMac(hs, P.ROLLE_PAR_UDVIDELSE, udskrift, macS);
      this.forslag = { K, hs, udskrift, macS, macE, serverId: t.serverId };
      this.bekraeftNu = () => {
        this.send({ type: 'pair_confirm', mac_e: P.tilB64u(macE), ...(this.gammelVia ? { via: this.gammelVia } : {}) });
        this.lager?.slet();
      };
      if (!this.holdBevis) this.bekraeftNu();
      return;
    }
    return super.haandter(m);
  }
}

// ── Serverens haandtryk i processen ───────────────────────────────────────────────────────────────────────────────────────────

const rigtigLaeser = lavLokalLaeser({ frist: 60_000, pauser: [1, 1], runderPrMinut: 1e6, runderPrInstans: 1e6 });
/** Den aegte laeser med proevens egen hjemmemappe og uden maskinens procesliste. */
const fraDisk = (hjem) => (o) => rigtigLaeser({ ...o, hjem, procesListe: async () => [] });

function rig({ laeser = null, hjem = nytHjem(), nu = Date.now, ...frister } = {}) {
  const laest = [], log = [];
  const lager = lavLager({ mappe: join(hjem, '.browser-mcp') });
  const parring = lavParring({ log: (t) => log.push(String(t)), lager, nu, erTilladt: async (id) => id === STORE, ...frister,
    ...(laeser ? { lokalLaeser: (o) => { laest.push(o); return laeser(o); } } : {}) });
  /** Slutter en udvidelse til serveren uden en sokkel. `port` er den, serveren lytter paa. */
  function kobl(u, port = PORT) {
    const conn = { extensionId: u.id, since: nu(), harHilst: false, videre: [], parring: null, ws: {
      readyState: 1,
      send(t) {
        const m = JSON.parse(t);
        u.mod.push(m);
        if (u.auto) u._kae = u._kae.then(() => u.haandter(m)).catch((e) => { u.fejl = e; });
      },
      close(kode, grund) { this.readyState = 3; u.lukketMed = { kode, grund: String(grund) }; parring.lukket(conn); },
    } };
    const videre = (m) => { conn.videre.push(m); if (m.type === 'hello') conn.harHilst = true; };
    u.ws = { get readyState() { return conn.ws.readyState; }, send: (t) => parring.modtag(conn, JSON.parse(t), port, videre),
      close: () => conn.ws.close(1000, ''), terminate: () => conn.ws.close(1006, '') };
    return conn;
  }
  return { hjem, lager, parring, laest, log, kobl };
}
/** Alt, der er sendt, er behandlet hos begge. */
async function ro(...par) { for (let i = 0; i < 6; i++) for (const [u, conn] of par) { await conn.parring?.koe; await u._kae; } }
/** Udvidelsen har faaet tilbuddet og sendt sin offentlige noegle. */
async function tilPub(u, conn) {
  u.hilsen();
  await u.ventPaa('pair_offer');
  await venteTil(() => conn.parring.tilstand === 'pub');
  assert.equal(conn.parring.tilstand, 'pub');
}
const ikkeFundet = (u) => u.mod.filter((m) => m.type === 'pair_refused' && m.reason === 'local-not-found').map((m) => m.n);
const ny = (o) => new LokalUdvidelse({ port: PORT, ...o });
const erParret = async (u) => { await venteTil(() => u.parret || u.fejl || u.forkertBevis); assert.equal(u.fejl, undefined); assert.equal(u.parret, true, JSON.stringify(u.mod)); };

describe('parring uden et menneske: haandtrykket', () => {

  test('butikkens udvidelse med en rigtig logfil parres uden en kode, og svaret gentager forsoegets nummer', DISK, async () => {
    const hjem = nytHjem();
    const r = rig({ hjem, laeser: fraDisk(hjem) });
    const u = ny({ lager: new Profil(hjem) }), conn = r.kobl(u);
    u.hilsen();
    await erParret(u);
    assert.equal(u.mod.find((m) => m.type === 'pair_offer').local, 1);
    const bevis = u.mod.find((m) => m.type === 'pair_proof');
    assert.equal(bevis.local, 1);
    assert.equal(bevis.n, 1);
    assert.equal(r.parring.erBevist(conn), true);
    assert.equal(r.parring.erKodeparret(conn), false, 'den er bevist, men brugeren har ikke valgt den (S6)');
    assert.equal(laesFil(hjem, INSTANS_A).via, 'local');
    assert.deepEqual(ikkeFundet(u), []);
    assert.equal(r.parring.kodeudsteder.aktuel(), null, 'der er ikke lavet en kode');
    for (const h of u.hemmeligheder) assert.ok(!JSON.stringify([u.mod, u.sendt, r.log, laesFil(hjem, INSTANS_A)]).includes(h), 'hemmeligheden er sendt eller skrevet et sted');
  });

  test('P3: butikkens id uden adgang til lageret faar tre afslag, intet bevis og ingen kommandoer; koden kraeves stadig', DISK, async () => {
    const hjem = nytHjem();
    const r = rig({ hjem, laeser: fraDisk(hjem) });
    const u = ny({ lager: null }), conn = r.kobl(u);
    u.hilsen();
    await venteTil(() => ikkeFundet(u).length >= 3);
    assert.deepEqual(ikkeFundet(u), [1, 2, 3], 'hvert afslag baerer sit forsoegs nummer');
    u.klar(4);
    u.send({ type: 'pair_confirm', mac_e: P.tilB64u(P.tilfaeldige(32)), via: 'code' });
    await ro([u, conn]);
    assert.deepEqual(ikkeFundet(u), [1, 2, 3, 4]);
    assert.equal(r.laest.length, 3, 'det fjerde forsoeg laeser ikke lageret');
    assert.equal(u.antal('pair_proof'), 0);
    assert.equal(r.parring.erBevist(conn), false);
    assert.deepEqual(r.parring.filtrer([conn]), [], 'den slipper ikke gennem gaten');
    assert.deepEqual(conn.videre, [], 'intet fra den naaede resten af serveren');
    assert.equal(r.parring.lokaltIGang(conn), false, 'et kald venter ikke laengere paa den');
    assert.equal(r.lager.noegle(INSTANS_A).ingen, true);
    // Reserven virker: koden fra agentens svar.
    u.indsaetKode(r.parring.kodeTilKald().tekst);
    await erParret(u);
    assert.equal(laesFil(hjem, INSTANS_A).via, 'code');
  });

  test('P4: gennem en mellemmand paa en anden port findes hemmeligheden ikke, og stod serverens port i den, holdt beviset ikke', DISK, async () => {
    const hjem = nytHjem();
    const r = rig({ hjem, laeser: fraDisk(hjem) });
    // Udvidelsen forbandt til mellemmandens port og skriver den i posten; serveren lytter paa PORT.
    const profil = new Profil(hjem);
    const u = ny({ lager: profil, portSomJeg: PORT + 1 }), conn = r.kobl(u);
    u.hilsen();
    await venteTil(() => ikkeFundet(u).length >= 3);
    assert.deepEqual(ikkeFundet(u), [1, 2, 3]);
    assert.equal(u.antal('pair_proof'), 0);
    assert.equal(r.parring.erBevist(conn), false);
    // Selv med serverens port i posten er udvidelsens egen port en del af beviset.
    const v = ny({ instans: INSTANS_B, lager: profil, portSomJeg: PORT + 1, post: (p) => ({ ...p, port: PORT }) }), conn2 = r.kobl(v);
    v.hilsen();
    await venteTil(() => v.forkertBevis || v.parret);
    await ro([v, conn2]);
    assert.equal(v.forkertBevis, true);
    assert.equal(v.antal('pair_ok'), 0);
    assert.equal(r.parring.erBevist(conn2), false);
    assert.equal(r.lager.noegle(INSTANS_B).ingen, true);
  });

  test('P6: en 1.35.0-udvidelse, et fremmed id og en server uden laeser er som foer: ingen lokal vej, intet laeses, koden virker', async () => {
    const m = new Hukommelse(), r = rig({ laeser: m.laeser });
    // 1.35.0: hilser uden `local`.
    const gammel = new FalskUdvidelse({ port: PORT, id: STORE }), c1 = r.kobl(gammel);
    await tilPub(gammel, c1);
    assert.equal('local' in gammel.mod.find((x) => x.type === 'pair_offer'), false);
    assert.equal(r.parring.lokaltIGang(c1), false, 'et kald faar koden med det samme');
    gammel.indsaetKode(r.parring.kodeTilKald().tekst);
    await erParret(gammel);
    assert.equal(gammel.mod.find((x) => x.type === 'pair_proof').local, undefined);
    // S1: et id, vi ikke kender, faar aldrig den lokale vej, heller ikke naar den bare sender beskederne.
    const fremmed = ny({ id: 'b'.repeat(32), instans: INSTANS_B, lager: m, maksForsoeg: 1 }), c2 = r.kobl(fremmed);
    await tilPub(fremmed, c2);
    assert.equal('local' in fremmed.mod.find((x) => x.type === 'pair_offer'), false);
    await fremmed.forsoeg();
    fremmed.send({ type: 'pair_confirm', mac_e: P.tilB64u(P.tilfaeldige(32)), via: 'code' });
    await ro([fremmed, c2]);
    assert.deepEqual(ikkeFundet(fremmed), [1]);
    assert.equal(fremmed.antal('pair_proof'), 0);
    assert.equal(r.parring.erBevist(c2), false);
    assert.equal(r.laest.length, 0, 'lageret er slet ikke laest');
    // En server uden den lokale vej: den nye udvidelse falder tilbage til koden.
    const s = rig(), n = ny({ lager: m }), c3 = s.kobl(n);
    await tilPub(n, c3);
    assert.equal(n.sendt.find((x) => x.type === 'pair_pub').local, undefined);
    n.indsaetKode(s.parring.kodeTilKald().tekst);
    await erParret(n);
  });

  // 7.3 (1.37): Remote bruger lavParring med nyParring: false. MUTANT: `nyParring &&` fjernet i start() (parring.js), saa spoerges der om id'et.
  test('7.3: en server, der ikke maa parre (Remote), gaar heller ikke den lokale vej: intet tilbud, lageret laeses ikke, ingen noegle gemmes', async () => {
    let spurgt = 0;
    const m = new Hukommelse(), r = rig({ laeser: m.laeser, nyParring: false, erTilladt: async () => { spurgt++; return true; } });
    const u = ny({ lager: m }), conn = r.kobl(u);
    u.hilsen();
    await venteTil(() => conn.parring?.tilstand === 'uden-tilbud');
    assert.equal(conn.parring.tilstand, 'uden-tilbud');
    // Udvidelsen sender alligevel hele den lokale vej og kodens, og der ligger en post i lageret.
    m.gem({ nonce: 'x', hemmelighed: P.tilB64u(P.tilfaeldige(32)) });
    u.send({ type: 'pair_pub', pub_e: P.tilB64u((await P.lavNoeglepar()).offentlig), local: 1 });
    u.klar(1);
    u.send({ type: 'pair_ready' });
    u.send({ type: 'pair_confirm', mac_e: P.tilB64u(P.tilfaeldige(32)), via: 'code' });
    await ro([u, conn]);
    assert.deepEqual(u.mod, [], 'serveren svarede paa et forsoeg paa at parre');
    assert.equal(r.laest.length, 0, 'udvidelsens lager blev laest');
    assert.equal(spurgt, 0, 'der blev slaaet op, om id-et maa bruge den lokale vej');
    assert.equal(conn.parring.tilstand, 'uden-tilbud');
    assert.equal(r.parring.erBevist(conn), false);
    assert.equal(r.parring.lokaltIGang(conn), false, 'et kald ville vente paa en parring, der ikke kommer');
    assert.equal(r.parring.kodeTilKald(), null, 'der blev lavet en kode');
    assert.deepEqual(r.parring.udenTilbud([conn]), [conn], 'kaldet kan ikke sige, hvorfor der ikke parres');
    assert.equal(r.lager.noegle(INSTANS_A).ingen, true, 'der blev gemt en noegle');

    // no_key: serveren har en noegle, udvidelsen har den ikke laengere. Heller ikke det maa ende i en ny parring, og noeglen roeres ikke.
    const K = P.tilfaeldige(32);
    r.lager.gemParring(INSTANS_B, K, 'code');
    const v = ny({ instans: INSTANS_B, lager: m }), conn2 = r.kobl(v);
    v.hilsen();
    await venteTil(() => conn2.parring?.tilstand === 'uden-tilbud');
    await ro([v, conn2]);
    assert.deepEqual(v.mod.map((x) => x.type), ['auth']);
    assert.equal(conn2.parring.tilstand, 'uden-tilbud');
    assert.equal(r.laest.length + spurgt, 0);
    assert.deepEqual([...r.lager.noegle(INSTANS_B).K], [...K]);

    // Kontrol: den samme slags udvidelse parres uden et menneske, naar serveren maa parre.
    const lokal = rig({ laeser: m.laeser }), w = ny({ instans: INSTANS_C, lager: m });
    lokal.kobl(w);
    w.hilsen();
    await erParret(w);
    assert.equal(lokal.laest.length, 1);
  });

  // 1.37 (raekke 9.5) oven paa 1.35.1. MUTANT: `p.sess = ...` fjernet i fuldfoer() (parring.js).
  test('9.5: efter en parring uden et menneske har serveren den sessionsnoegle, udvidelsen forsegler «Godkend login» med', async () => {
    const m = new Hukommelse(), r = rig({ laeser: m.laeser });
    const u = ny({ lager: m }), conn = r.kobl(u);
    await (u.hilsen(), erParret(u));
    const sess = r.parring.sessionsnoegle(conn);
    assert.ok(sess, 'forbindelsen er bevist, men har ingen sessionsnoegle');
    const kuvert = await P.krypterVaerdi(await P.afledSessionsnoegle(await P.importerK(u.forslag.K)), P.ROLLE_VAERDI_UDVIDELSE, 'keychain:x', 'proeve');
    // Serverens noegle er afledt i serverens eget eksemplar af modulet og kan kun aabne dér.
    const klar = await SP.dekrypterVaerdi(sess, SP.ROLLE_VAERDI_UDVIDELSE, 'keychain:x', kuvert);
    assert.equal(new TextDecoder().decode(klar), 'proeve');
  });

  const FORKERTE = {
    'over 60 s gammel': (p) => ({ ...p, tid: p.tid - 61_000 }),
    'fra fremtiden': (p) => ({ ...p, tid: p.tid + 600_000 }),
    'en anden forbindelses nonce': (p) => ({ ...p, nonce: `${P.tilB64u(P.lavNonce())}.${P.tilB64u(P.lavNonce())}` }),
    'en anden installation': (p) => ({ ...p, instans: INSTANS_C }),
    'en anden port': (p) => ({ ...p, port: PORT + 7 }),
  };
  for (const [hvad, forkert] of Object.entries(FORKERTE)) {
    test(`P10: en post, der er forkert (${hvad}), afvises, og det naeste forsoeg virker`, DISK, async () => {
      const hjem = nytHjem();
      const r = rig({ hjem, laeser: fraDisk(hjem) });
      const u = ny({ lager: new Profil(hjem), post: (p, n) => (n === 1 ? forkert(p) : p) });
      r.kobl(u);
      u.hilsen();
      await erParret(u);
      assert.deepEqual(ikkeFundet(u), [1]);
      assert.equal(u.mod.find((m) => m.type === 'pair_proof').n, 2);
    });
  }

  test('engangsbrug: den samme hemmelighed giver ét bevis, ogsaa naar to forbindelser spoerger samtidig', async () => {
    const hemmelighed = P.tilB64u(P.tilfaeldige(32));
    const r = rig({ laeser: async () => { await vent(20); return { ok: true, hemmelighed }; } });
    const alle = [];
    for (const instans of [INSTANS_A, INSTANS_B, INSTANS_C]) {
      const u = ny({ instans, foelgOp: false }), conn = r.kobl(u);
      await tilPub(u, conn);
      u.hemmelighed = hemmelighed;
      alle.push([u, conn]);
    }
    const [en, to, tre] = alle;
    en[0].klar(1); to[0].klar(1);
    await venteTil(() => en[0].antal('pair_proof') + to[0].antal('pair_proof') >= 1 && ikkeFundet(en[0]).length + ikkeFundet(to[0]).length >= 1);
    await ro(en, to);
    assert.equal(en[0].antal('pair_proof') + to[0].antal('pair_proof'), 1, 'praecis én af dem fik et bevis');
    tre[0].klar(1);
    await venteTil(() => ikkeFundet(tre[0]).length || tre[0].antal('pair_proof'));
    assert.deepEqual(ikkeFundet(tre[0]), [1], 'og den er brugt bagefter');
    assert.equal([en, to, tre].filter(([, c]) => r.parring.erBevist(c)).length, 1);
  });

  test('loftet: hurtige forsoeg, der overhaler hinanden, laeser lageret hoejst tre gange og faar ikke svar paa de gamle', async () => {
    const r = rig({ laeser: async () => { await vent(20); return { ok: false, grund: 'not-found' }; } });
    const u = ny({ foelgOp: false }), conn = r.kobl(u);
    await tilPub(u, conn);
    for (const n of [1, 2, 3, 4, 5, 6]) u.klar(n);
    await venteTil(() => ikkeFundet(u).includes(6));
    await ro([u, conn]);
    assert.equal(r.laest.length, 3);
    assert.ok(![1, 2, 3].some((n) => ikkeFundet(u).includes(n)), 'et overhalet opslag svarer intet');
    assert.equal(r.parring.lokaltIGang(conn), false, 'kaldet venter ikke mere, naar loftet er naaet');
  });

  test('koden og den lokale vej roerer ikke hinanden: en levende kode bliver, og et lokalt bevis overlever, at koden bruges af en anden', async () => {
    const m = new Hukommelse(), r = rig({ laeser: m.laeser });
    const kode = r.parring.kodeTilKald();
    const venter = new FalskUdvidelse({ port: PORT, id: STORE, instans: INSTANS_C }), c0 = r.kobl(venter);
    await tilPub(venter, c0);
    // En lokal parring fuldfoeres, mens koden lever.
    const a = ny({ lager: m });
    r.kobl(a);
    a.hilsen();
    await erParret(a);
    assert.equal(r.parring.kodeTilKald().kode, kode.kode, 'koden er den samme');
    assert.equal(venter.antal('code_used'), 0, 'og ingen har faaet at vide, at den er brugt');
    // Et lokalt bevis er sendt og venter paa sin bekraeftelse, mens en anden forbindelse bruger koden.
    const b = ny({ instans: INSTANS_B, lager: m, holdBevis: true }), c2 = r.kobl(b);
    b.hilsen();
    await venteTil(() => b.bekraeftNu);
    venter.indsaetKode(kode.tekst);
    await erParret(venter);
    assert.equal(c2.parring.tilstand, 'bevis-sendt', 'beviset staar');
    assert.equal(b.antal('code_used'), 0);
    b.bekraeftNu();
    await erParret(b);
  });

  test('bruges koden af en anden, faar et lokalt forsoeg med et langsomt opslag ikke code_used, heller ikke efter kaldets ventetid', async () => {
    const ur = { t: 1_000_000 };
    let slip;
    const m = new Hukommelse(), laas = new Promise((ok) => { slip = ok; });
    const r = rig({ nu: () => ur.t, laeser: async (o) => { await laas; return m.laeser(o); } });
    const langsom = ny({ lager: m, nu: () => ur.t }), c1 = r.kobl(langsom);
    langsom.hilsen();
    await venteTil(() => r.laest.length === 1);
    const kodet = new FalskUdvidelse({ port: PORT, id: STORE, instans: INSTANS_B }), c2 = r.kobl(kodet);
    const tredje = new FalskUdvidelse({ port: PORT, id: STORE, instans: INSTANS_C }), c3 = r.kobl(tredje);
    await tilPub(kodet, c2); await tilPub(tredje, c3);
    ur.t += 21_000;
    assert.equal(r.parring.lokaltIGang(c1), false);
    kodet.indsaetKode(r.parring.kodeTilKald().tekst);
    await erParret(kodet);
    assert.equal(tredje.antal('code_used'), 1, 'den, der venter paa en kode, faar besked som foer');
    assert.equal(langsom.antal('code_used'), 0);
    slip();
    await erParret(langsom);
  });

  test('et lokalt bevis, der bekraeftes efter mere end 60 s, gaelder ikke', async () => {
    const ur = { t: 1_000_000 };
    const m = new Hukommelse(), r = rig({ nu: () => ur.t, laeser: m.laeser });
    const u = ny({ lager: m, nu: () => ur.t, holdBevis: true, maksForsoeg: 1 }), conn = r.kobl(u);
    u.hilsen();
    await venteTil(() => u.bekraeftNu);
    ur.t += 60_001;
    u.bekraeftNu();
    await venteTil(() => u.antal('pair_refused'));
    assert.equal(u.antal('pair_ok'), 0);
    assert.equal(r.parring.erBevist(conn), false);
    assert.equal(r.lager.noegle(INSTANS_A).ingen, true);
  });

  test('maerket: den lokale hemmelighed under kodens maerke giver en anden noegle', async () => {
    assert.notEqual(P.MAERKE_PARRING_LOKAL, P.MAERKE_PARRING);
    const m = new Hukommelse(), r = rig({ laeser: m.laeser });
    const u = ny({ lager: m, maerke: P.MAERKE_PARRING }), conn = r.kobl(u);
    u.hilsen();
    await venteTil(() => u.forkertBevis || u.parret);
    await ro([u, conn]);
    assert.equal(u.forkertBevis, true);
    assert.equal(r.parring.erBevist(conn), false);
  });

  // S6: `via` i noeglefilen. Udvidelsens felt taeller kun, naar serverens egen noegle er vaek.
  const VIA = [
    ['ingen fil, og udvidelsen siger intet', null, null, 'local'],
    ['ingen fil, og udvidelsen husker en kode', null, 'code', 'code'],
    ['filen siger code', 'code', null, 'code'],
    ['filen er fra foer 1.35.1 og har intet felt', 'mangler', null, 'code'],
    ['filen siger local', 'local', null, 'local'],
    ['filen siger local, og udvidelsen paastaar en kode', 'local', 'code', 'local'],
    ...(POSIX ? [['filen er ikke til at stole paa, og udvidelsen husker en kode', 'afvist', 'code', 'code'], ['filen er ikke til at stole paa', 'afvist', null, 'local']] : []),
  ];
  for (const [hvad, foer, gammelVia, ventet] of VIA) {
    test(`S6: via bliver ${ventet}, naar ${hvad}`, async () => {
      const m = new Hukommelse(), r = rig({ laeser: m.laeser }), sti = noeglefil(r.hjem, INSTANS_A);
      if (foer) assert.equal(r.lager.gemParring(INSTANS_A, P.tilfaeldige(32), foer === 'local' ? 'local' : 'code').ok, true);
      if (foer === 'mangler') { const o = laesFil(r.hjem, INSTANS_A); delete o.via; writeFileSync(sti, JSON.stringify(o)); }
      if (foer === 'afvist') chmodSync(sti, 0o666);
      const u = ny({ lager: m, gammelVia }), conn = r.kobl(u);   // den har ingen noegle: no_key, hvis serveren har en
      u.hilsen();
      await erParret(u);
      assert.equal(u.antal('auth'), foer && foer !== 'afvist' ? 1 : 0);
      assert.equal(laesFil(r.hjem, INSTANS_A).via, ventet);
      assert.equal(r.parring.erKodeparret(conn), ventet === 'code');
    });
  }

  test('P18: under et lokalt forsoeg er gaten som foer, og et kald venter hoejst 20 s fra tilbuddet', async () => {
    const ur = { t: 1_000_000 };
    const r = rig({ nu: () => ur.t, laeser: async () => ({ ok: false, grund: 'not-found' }) });
    const u = ny({ foelgOp: false, nu: () => ur.t }), conn = r.kobl(u);
    await tilPub(u, conn);
    const gammel = { ws: { readyState: 1 }, extensionId: STORE, since: ur.t, harHilst: true, parring: null };
    assert.equal(r.lager.maskinenHarParret(), false, 'ingen parring er fuldfoert paa maskinen');
    const gaten = (hvornaar) => {
      assert.equal(r.parring.erUparretKlar(conn), true, hvornaar);
      assert.deepEqual(r.parring.filtrer([gammel, conn]), [], `${hvornaar}: den gamle faar intet, og den nye er ikke bevist`);
      assert.deepEqual(r.parring.afviste([gammel, conn]), [gammel], hvornaar);
      assert.deepEqual(r.parring.uparredeKlare([gammel, conn]), [conn], hvornaar);
    };
    assert.equal(r.parring.lokaltIGang(conn), true);
    gaten('under forsoeget');
    ur.t += 19_999;
    assert.equal(r.parring.lokaltIGang(conn), true);
    ur.t += 1;
    assert.equal(r.parring.lokaltIGang(conn), false);
    gaten('efter 20 s');
    // En udvidelse, der ikke vil forsoege (fx efter «Remove»), holder ikke kaldet tilbage.
    const uden = ny({ instans: INSTANS_B, foelgOp: false, auto: false, nu: () => ur.t }), c2 = r.kobl(uden);
    uden.hilsen();
    await uden.ventPaa('pair_offer');
    assert.equal(r.parring.lokaltIGang(c2), true);
    uden.send({ type: 'pair_pub', pub_e: P.tilB64u((await P.lavNoeglepar()).offentlig) });
    await ro([uden, c2]);
    assert.equal(r.parring.lokaltIGang(c2), false);
  });

  // S7: et mislykket lokalt forsoeg proeves igen af sig selv. Fristerne er rigtige ure, sat ned til proeven.
  const INTET = async () => ({ ok: false, grund: 'not-found' });

  test('S7: et foerste forsoeg, der er for langsomt, proeves igen uden et menneske, og en levende kode bruges ikke', async () => {
    let slip;
    const m = new Hukommelse(), laas = new Promise((ok) => { slip = ok; });
    const foerste = ny({ lager: m }), anden = ny({ lager: m });
    const r = rig({ lokalIgen: 1000, laeser: async (o) => {
      if (r.laest.length > 1) return m.laeser(o);
      await laas;
      return { ok: true, hemmelighed: foerste.hemmelighed };
    } });
    const { kode } = r.parring.kodeTilKald();
    const c1 = r.kobl(foerste);
    foerste.hilsen();
    await venteTil(() => r.laest.length === 1);
    await venteTil(() => foerste.lukketMed, 10_000);
    assert.equal(foerste.lukketMed?.kode, 1013, 'forbindelsen blev ikke lukket, saa kun et menneske kunne komme videre');
    assert.equal(r.lager.noegle(INSTANS_A).ingen, true);

    // Udvidelsen forbinder igen. Fristen maa ikke loebe, mens noeglen gemmes, og den er vaek, naar forbindelsen er bevist.
    const c2 = r.kobl(anden), gem = r.lager.gemParring;
    let fristVedGem;
    r.lager.gemParring = (...a) => { fristVedGem = c2.parring.timer; return gem.apply(r.lager, a); };
    anden.hilsen();
    await erParret(anden);
    assert.equal(c2.parring.lokalFrist, 2000, 'pausen vokser');
    assert.ok(fristVedGem === null, 'den korte frist loeb stadig, da noeglen blev gemt');
    assert.ok(c2.parring.timer === null, 'en bevist forbindelse har ingen frist');
    assert.equal(laesFil(r.hjem, INSTANS_A).via, 'local');
    assert.notEqual(anden.hemmelighed, foerste.hemmelighed);
    assert.equal(r.parring.kodeudsteder.aktuel(), kode, 'koden lever og er ikke brugt');
    // Det foerste opslag svarer nu, med den rigtige hemmelighed: den lukkede forbindelse faar intet bevis.
    slip();
    await ro([foerste, c1]);
    assert.equal(foerste.antal('pair_proof'), 0);

    // Beviset nulstiller pausen, baade efter en parring og efter en udfordring under en gemt noegle.
    const tredje = ny({ foelgOp: false }), c3 = r.kobl(tredje);   // den har ingen noegle: no_key og et nyt tilbud
    await tilPub(tredje, c3);
    assert.equal(c3.parring.lokalFrist, 1000);
    await venteTil(() => tredje.lukketMed, 10_000);
    const fjerde = ny({ noegler: anden.noegler });
    r.kobl(fjerde);
    fjerde.hilsen();
    await fjerde.ventPaa('auth_ok');
    const femte = ny({ foelgOp: false }), c5 = r.kobl(femte);
    await tilPub(femte, c5);
    assert.equal(c5.parring.lokalFrist, 1000);
    femte.ws.close();
  });

  test('S7: en parring med kode faar de 10 minutter igen, og uden et lokalt forsoeg er der aldrig en kort frist', async () => {
    const r = rig({ lokalIgen: 1000, laeser: INTET });
    // Uden `local` i pair_pub (fx efter «Remove»), og fra et fremmed id, der paastaar et lokalt forsoeg.
    const stille = [];
    for (const [felter, lokal] of [[{ instans: INSTANS_B }, {}], [{ instans: INSTANS_C, id: 'b'.repeat(32) }, { local: 1 }]]) {
      const v = ny({ ...felter, auto: false }), c = r.kobl(v);
      v.hilsen();
      await v.ventPaa('pair_offer');
      v.send({ type: 'pair_pub', pub_e: P.tilB64u((await P.lavNoeglepar()).offentlig), ...lokal });
      await ro([v, c]);
      assert.equal(c.parring.tilstand, 'pub');
      assert.ok(!c.parring.lokalFrist);
      stille.push(v);
    }
    const u = ny({ foelgOp: false }), conn = r.kobl(u);
    await tilPub(u, conn);
    assert.equal(conn.parring.lokalFrist, 1000);
    const frist = conn.parring.timer;
    u.send(u.sendt.find((x) => x.type === 'pair_pub'));
    await ro([u, conn]);
    assert.ok(conn.parring.timer === frist, 'en gentaget pair_pub forlaengede fristen');
    u.send({ type: 'pair_ready' });   // brugeren har trykket Pair, men der lever ingen kode
    await venteTil(() => u.antal('pair_refused'));
    assert.equal(u.mod.at(-1).reason, 'no-code');
    await vent(1500);
    assert.ok(!u.lukketMed, 'et menneske blev afbrudt midt i koden');
    for (const v of stille) assert.ok(!v.lukketMed);
    u.indsaetKode(r.parring.kodeTilKald().tekst);
    await erParret(u);
    assert.equal(laesFil(r.hjem, INSTANS_A).via, 'code');
  });

  test('S7: pausen fordobles pr. instans, hoejst til kodens frist, og 64 instanser huskes', async () => {
    const standard = ny({ foelgOp: false }), c0 = rig({ laeser: INTET }).kobl(standard);
    await tilPub(standard, c0);
    assert.equal(c0.parring.lokalFrist, 30_000);
    standard.ws.close();

    const frister = { lokalIgen: 25, parringFrist: 1000, laeser: INTET };
    /** En forbindelse, der lover et lokalt forsoeg og aldrig bliver bevist: den frist, den fik. */
    const udloeb = async (r, instans) => {
      const u = ny({ instans, foelgOp: false }), conn = r.kobl(u);
      u.hilsen();
      await venteTil(() => u.lukketMed, 10_000);
      assert.equal(u.lukketMed?.kode, 1013);
      return conn.parring.lokalFrist;
    };
    const r = rig(frister), pauser = [];
    for (let i = 0; i < 8; i++) pauser.push(await udloeb(r, INSTANS_A));
    assert.deepEqual(pauser, [25, 50, 100, 200, 400, 800, 1000, 1000]);

    const r2 = rig(frister), nr = (i) => i.toString(16).padStart(16, '0');
    for (let i = 1; i <= 65; i++) assert.equal(await udloeb(r2, nr(i)), 25);
    assert.equal(await udloeb(r2, nr(65)), 50, 'den nyeste huskes');
    assert.equal(await udloeb(r2, nr(2)), 50, 'den 64.-nyeste huskes');
    assert.equal(await udloeb(r2, nr(1)), 25, 'den aeldste skulle vaere glemt: opdigtede instanser fylder hukommelsen');
  });
});

// ── Den aegte server ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Det id, Chrome giver den udpakkede udvidelse i proevens egen HOME. Det findes ingen andre steder, saa intet rigtigt lager kan rammes. */
const egetId = (hjem) => idForMappe(join(hjem, '.browser-mcp', 'extension'));
/** Saa laenge efter bindingen er kaldets faste ventetid foer foerste valg gaaet, og det spoerger hver 1500 ms i godt 10 s mere. */
const KALDET_SPOERGER = 4000;

describe('parring uden et menneske: agentens kald mod den aegte server', { concurrency: 4 }, () => {

  test('kaldet, der bandt porten, lykkes uden en kode, mens en gammel udvidelse intet faar; en anden server bruger noeglen (P9, P11, P18)', DISK, async () => {
    const hjem = nytHjem(), id = egetId(hjem);
    const s = await startServer({ hjem, env: MILJOE });
    const { port, foerste } = await s.bind();
    await vent(KALDET_SPOERGER);
    // 2,5 s om at blive klar: kaldet naar at spoerge mindst én gang, mens forsoeget er i gang.
    const u = await new LokalUdvidelse({ port, id, lager: new Profil(hjem, id), vent: 2500, svar: () => ({ ok: true, fra: 'ny' }) }).forbind();
    u.hilsen();
    const tilbud = await u.ventPaa('pair_offer');
    assert.equal(tilbud.local, 1);
    const gammel = await new FalskUdvidelse({ port, id, auto: false, instans: INSTANS_B }).forbind();
    gammel.send({ type: 'hello', extensionId: id, version: '1.34.0', name: null, instance: INSTANS_B, profile: null });
    const svar = await foerste;
    assert.deepEqual(svar.json, { ok: true, fra: 'ny' }, svar.tekst + '\n' + s.log());
    assert.doesNotMatch(svar.tekst, /pairing-needed/);
    assert.equal(gammel.kommandoer.length, 0, 'den gamle fik intet, selv om maskinen ikke var parret endnu');
    assert.equal(u.mod.find((m) => m.type === 'pair_proof').n, u.n);
    const fil = laesFil(hjem, INSTANS_A);
    assert.equal(fil.via, 'local');
    assert.ok(Buffer.from(P.fraB64u(fil.k, 32)).equals(Buffer.from(u.noegler.get(tilbud.server_id))));
    // S1 paa den aegte server: et fremmed id faar ikke tilbuddet.
    const fremmed = await new LokalUdvidelse({ port, id: 'b'.repeat(32), instans: INSTANS_C }).forbind();
    fremmed.hilsen();
    assert.equal('local' in await fremmed.ventPaa('pair_offer'), false);
    // P11: hemmeligheden staar hverken i loggen, i svarene eller paa forbindelsen.
    const om = await s.kald('browser_about');
    const alt = JSON.stringify([s.log(), svar.tekst, om.tekst, u.mod, u.sendt, fil]);
    assert.ok(u.hemmeligheder.length > 0);
    for (const h of u.hemmeligheder) assert.ok(!alt.includes(h), 'hemmeligheden slap ud');
    // P9: den naeste chats server har samme noeglemappe: udfordring og svar, ingen ny parring.
    const s2 = await startServer({ hjem, env: MILJOE });
    const b2 = await s2.bind();
    const u2 = await new LokalUdvidelse({ port: b2.port, id, noegler: u.noegler, svar: () => ({ ok: true, fra: 'server 2' }) }).forbind();
    u2.hilsen();
    await u2.ventPaa('auth_ok');
    const svar2 = await b2.foerste;
    assert.deepEqual(svar2.json, { ok: true, fra: 'server 2' }, svar2.tekst);
    assert.equal(u2.antal('pair_offer'), 0);
    assert.equal(u2.hemmeligheder.length, 0);
  });

  // Maalt 23/12 paa en Mac med load 270: opslaget tog laengere end kaldets genforsoeg, og agenten bad om en kode, der ikke var brug for.
  test('P18: tager parringen 12 s, venter kaldet og lykkes uden en kode', DISK, async () => {
    const hjem = nytHjem(), id = egetId(hjem);
    const s = await startServer({ hjem, env: MILJOE });
    const { port, foerste } = await s.bind();
    await vent(KALDET_SPOERGER);
    const u = await new LokalUdvidelse({ port, id, lager: new Profil(hjem, id), vent: 12_000, svar: () => ({ ok: true, fra: 'langsom' }) }).forbind();
    u.hilsen();
    const svar = await foerste;
    assert.deepEqual(svar.json, { ok: true, fra: 'langsom' }, svar.tekst + '\n' + s.log());
  });

  // P9 set fra kaldet: udvidelsen lukker et tilbud, der blev forældet, og kommer igen. Ventetiden må ikke have brugt kaldets genforsøg.
  test('P18: lukkes forbindelsen midt i ventetiden, venter kaldet paa den naeste og lykkes uden en kode', DISK, async () => {
    const hjem = nytHjem(), id = egetId(hjem), lager = new Profil(hjem, id);
    const s = await startServer({ hjem, env: MILJOE });
    const { port, foerste } = await s.bind();
    await foerste;   // ingen er forbundet. Porten er ikke laengere ny, saa det naeste kald faar kun sine egne genforsoeg.
    const u = await new LokalUdvidelse({ port, id, lager, foelgOp: false }).forbind();
    u.hilsen();
    await venteTil(() => u.sendt.some((x) => x.type === 'pair_pub'), 10_000);
    const kald = s.kald('browser_list_tabs');
    await vent(8000);
    u.ws.close();
    await vent(700);
    const v = await new LokalUdvidelse({ port, id, lager, svar: () => ({ ok: true, fra: 'naeste' }) }).forbind();
    v.hilsen();
    const svar = await kald;
    assert.deepEqual(svar.json, { ok: true, fra: 'naeste' }, svar.tekst + '\n' + s.log());
  });

  test('P18: falder forbindelsen og kommer igen hele tiden, venter kaldet stadig hoejst 20 s i alt', DISK, async () => {
    const hjem = nytHjem(), id = egetId(hjem), lager = new Profil(hjem, id);
    const s = await startServer({ hjem, env: MILJOE });
    const { port, foerste } = await s.bind();
    await foerste;
    let faerdig = false, klar;
    const begyndt = new Promise((r) => { klar = r; });
    const skift = (async () => {
      for (let i = 0; i < 9 && !faerdig; i++) {   // hoejst 36 s, saa et kald uden loft ogsaa slutter
        const u = await new LokalUdvidelse({ port, id, lager, foelgOp: false }).forbind();
        u.hilsen();
        await venteTil(() => u.sendt.some((x) => x.type === 'pair_pub'), 10_000);
        klar();
        await vent(4000);
        u.ws.close();
      }
    })();
    await begyndt;
    const t0 = performance.now();
    const svar = await s.kald('browser_list_tabs');
    const gik = performance.now() - t0;
    faerdig = true;
    await skift;
    assert.equal(svar.json?.error, 'pairing-needed', svar.tekst + '\n' + s.log());
    assert.ok(gik >= 15_000, `koden kom efter ${Math.round(gik)} ms: kaldet ventede ikke`);
    assert.ok(gik < 29_000, `kaldet ventede ${Math.round(gik)} ms: hver ny forbindelse gav det en ny ventetid`);
  });

  test('P18: en udvidelse, der aldrig foelger op, holder ikke kaldet: koden kommer efter 20 s, og et sent lokalt forsoeg virker stadig', DISK, async () => {
    const hjem = nytHjem(), id = egetId(hjem);
    const s = await startServer({ hjem, env: MILJOE });
    const { port, foerste } = await s.bind();
    await vent(KALDET_SPOERGER);
    const u = await new LokalUdvidelse({ port, id, lager: new Profil(hjem, id), foelgOp: false, svar: () => ({ ok: true, fra: 'sen' }) }).forbind();
    const t0 = performance.now();
    u.hilsen();
    const krav = await foerste;
    const gik = performance.now() - t0;
    assert.equal(krav.json?.error, 'pairing-needed', krav.tekst);
    assert.equal(krav.json.sent, false);
    assert.match(krav.json.note, /could not pair with this Chrome profile by itself/);
    assert.match(krav.json.note, new RegExp(`paste this code: ${krav.json.code}`));
    // S7: udvidelsen proever selv igen om lidt, saa agenten skal vente paa det, foer den spoerger brugeren.
    assert.ok(krav.json.retries_by_itself_in_seconds >= 1 && krav.json.retries_by_itself_in_seconds <= 16, krav.tekst);
    assert.match(krav.json.note, new RegExp(`wait ${krav.json.retries_by_itself_in_seconds} seconds and call again before you ask the user`));
    assert.ok(gik >= 19_900, `koden kom efter ${Math.round(gik)} ms: kaldet ventede ikke paa forsoeget`);
    assert.ok(gik < 29_000, `koden kom foerst efter ${Math.round(gik)} ms (hoejst 20 s og ét genforsoeg; resten er en travl maskine)`);
    await u.forsoeg();
    await erParret(u);
    await vent(200);
    const r = await s.kald('browser_list_tabs');
    assert.deepEqual(r.json, { ok: true, fra: 'sen' }, r.tekst);
  });
});

// ── S6 / P17: hvilken profil kaldet gaar til ──────────────────────────────────────────────────────────────────────────────────

/** En server med to profiler, der allerede er parret: A og B med hver sin `via`. B har den nyeste version og forbinder sidst. */
async function toProfiler({ a, b, env = {} }) {
  const hjem = nytHjem();
  const lager = lavLager({ mappe: join(hjem, '.browser-mcp') });
  const serverId = lager.serverId().id;
  const noegler = (instans, via) => {
    const K = P.tilfaeldige(32);
    assert.equal(lager.gemParring(instans, K, via).ok, true);
    return new Map([[serverId, K]]);
  };
  const s = await startServer({ hjem, env: { ...MILJOE, ...env } });
  const { port, foerste } = await s.bind();
  const tomt = await foerste;   // ingen er forbundet: kaldet slutter uden at have valgt nogen
  assert.equal(tomt.isError, true, tomt.tekst);
  const lav = (instans, version, fra, o) => new FalskUdvidelse({ port, instans, version, profil: o.profil ?? null, noegler: noegler(instans, o.via), svar: () => ({ ok: true, fra }) });
  return { s, A: lav(INSTANS_A, '1.35.0', 'A', a), B: lav(INSTANS_B, '1.36.0', 'B', b) };
}
async function bevis(u) {
  if (!u.ws) await u.forbind();
  u.hilsen();
  await u.ventPaa('auth_ok');
}
/** Venter, til browser_about viser det, `f` leder efter (den fulde hilsen er naaet frem). browser_about vaelger ingen. */
async function naarAbout(s, f, ms = 60_000) {
  for (const slut = Date.now() + ms; ;) {
    const om = (await s.kald('browser_about')).json;
    if (f(om.installations)) return om.installations;
    if (Date.now() > slut) assert.fail(`browser_about: ${JSON.stringify(om.installations)}\n${s.log()}`);
    await vent(150);
  }
}

describe('S6/P17: en profil, der parrede sig selv, flytter ikke agenten', { concurrency: 5 }, () => {

  test('uden navne gaar kaldet til den kodeparrede, ogsaa naar kun den anden var klar, da browser_about og browser_provide_feedback blev kaldt', async () => {
    const { s, A, B } = await toProfiler({ a: { via: 'code' }, b: { via: 'local' } });
    await A.forbind();   // aaben, men har ikke hilst endnu
    await bevis(B);
    await naarAbout(s, (i) => i.length === 1);
    const f = await s.kald('browser_provide_feedback', { kind: 'blocked', what_happened: 'P17: only the second profile is ready' });
    assert.equal(f.isError, false, f.tekst);
    await bevis(A);
    const vist = await naarAbout(s, (i) => i.length === 2);
    assert.deepEqual(vist.map((i) => i.instance).sort(), [INSTANS_A, INSTANS_B].sort(), 'browser_about viser begge');
    const r = await s.kald('browser_list_tabs');
    assert.deepEqual(r.json, { ok: true, fra: 'A' }, r.tekst);
    assert.equal(B.kommandoer.length, 0);
    assert.equal((await naarAbout(s, (i) => i.length === 2)).find((i) => i.driven)?.instance, INSTANS_A);
  });

  test('med navn paa begge taeller den lokalt parrede ikke som et valg: kaldet afvises ikke, det gaar til den kodeparrede', async () => {
    const { s, A, B } = await toProfiler({ a: { via: 'code', profil: 'arbejde' }, b: { via: 'local', profil: 'privat' } });
    await bevis(A); await bevis(B);
    await naarAbout(s, (i) => i.length === 2);
    const r = await s.kald('browser_list_tabs');
    assert.deepEqual(r.json, { ok: true, fra: 'A' }, r.tekst);
    assert.equal(B.kommandoer.length, 0);
  });

  test('et valgt navn gaelder foerst: med den lokalt parredes navn gaar kaldet til den', async () => {
    const { s, A, B } = await toProfiler({ a: { via: 'code', profil: 'arbejde' }, b: { via: 'local', profil: 'privat' }, env: { BROWSER_MCP_PROFILE: 'privat' } });
    await bevis(A); await bevis(B);
    await naarAbout(s, (i) => i.length === 2);
    const r = await s.kald('browser_list_tabs');
    assert.deepEqual(r.json, { ok: true, fra: 'B' }, r.tekst);
    assert.equal(A.kommandoer.length, 0);
  });

  test('har begge det valgte navn, gaar den kodeparrede forud', async () => {
    const { s, A, B } = await toProfiler({ a: { via: 'code', profil: 'arbejde' }, b: { via: 'local', profil: 'arbejde' }, env: { BROWSER_MCP_PROFILE: 'arbejde' } });
    await bevis(A); await bevis(B);
    await naarAbout(s, (i) => i.length === 2);
    const r = await s.kald('browser_list_tabs');
    assert.deepEqual(r.json, { ok: true, fra: 'A' }, r.tekst);
    assert.equal(B.kommandoer.length, 0);
  });

  test('er begge parret lokalt, gaelder reglerne fra 1.35: med to navne vaelges ingen, uden navne vinder den nyeste', async () => {
    const { s, A, B } = await toProfiler({ a: { via: 'local', profil: 'arbejde' }, b: { via: 'local', profil: 'privat' } });
    await bevis(A); await bevis(B);
    await naarAbout(s, (i) => i.length === 2);
    const nej = await s.kald('browser_list_tabs');
    assert.equal(nej.json?.error, 'profile-not-chosen', nej.tekst);
    assert.equal(A.kommandoer.length + B.kommandoer.length, 0);
    A.fuldHello({ profile: null }); B.fuldHello({ profile: null });   // en ny hilsen paa samme forbindelse er en omdoebning
    await naarAbout(s, (i) => i.length === 2 && i.every((x) => x.profile === null));
    const r = await s.kald('browser_list_tabs');
    assert.deepEqual(r.json, { ok: true, fra: 'B' }, r.tekst);
  });
});
