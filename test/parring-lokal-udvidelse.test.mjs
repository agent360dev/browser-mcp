/**
 * 1.35.1 (del 9.9b): parringen uden et menneske, udvidelsens halvdel, proevet mod den AEGTE offscreen.js og background.js.
 *
 * Udvidelsen laegger en engangshemmelighed i sit eget lager; en server, der koerer som samme bruger, laeser den dér og bruger den paa kodens
 * plads i det samme haandtryk. Reglerne er P1-P18 i KONTRAKT-PARRING-SELV-2312.md. Serveren her er en lille proeveserver bygget af
 * protokollens egne byggesten (parring-protokol.js), saa hvert skridt kan holdes tilbage eller forvanskes. Serverens rigtige halvdel har sine
 * egne proever i mcp-server, og laesningen af Chromes filer sine; at Chrome skriver posten, som laeseren finder den, vises kun i en rigtig Chrome.
 *
 * Over hver proeve staar MUTANT: den aendring i extension/, der skal goere netop den roed. Alle proever skal desuden vaere roede mod extension/
 * fra 59acf19e, hvor den lokale vej ikke findes.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runInContext } from 'node:vm';
import { lavBro, venteTil, vent, FalskIDB, P, INSTANS, UDV_ID } from './hjaelp/bro-i-vm.mjs';
import { indlaesUdvidelse, UDVIDELSES_ID, OFFSCREEN_AFSENDER, BAGGRUND_AFSENDER } from './hjaelp/udvidelses-sele.mjs';

const A = 19001, B = 19002, C = 19003;
const KODE = 'K7QX3MWAPZ9R';   // kanonisk form; popuppen maa sende den med bindestreger
const rent = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const tilstand = (b, s) => b.forb(s)?.tilstand;
const besked = (s, type) => s.sendt.find((m) => m.type === type);
const beskeder = (s, type) => s.sendt.filter((m) => m.type === type);
const lokale = (b) => b.sendt('bmcp_lokal');
const skrevne = (b) => lokale(b).filter((m) => m.op === 'skriv');
const noegler = (b) => b.idb.alle('bmcp-parring', 'noegler');
const maerker = (b) => b.idb.alle('bmcp-parring', 'bevist');
/** Ikonets tal: hvor mange forbindelser der venter paa en kode, i hver status sendt til baggrunden. */
const ikonetsTal = (b) => b.tilBaggrund.filter((m) => m && 'ports' in m && 'venter' in m).map((m) => m.venter);
// Rundhaandet frist: en travl maskine maa ikke goere en proeve roed. Den venter kun saa laenge, hvis noget er galt.
async function naar(fn, hvad, hoejst = 20000) {
  try { await venteTil(fn, hoejst); } catch { /* sagt nedenfor, med hvad der manglede */ }
  assert.ok(fn(), `det skete ikke: ${hvad}`);
}
function lavLaas() { let aabn; const loefte = new Promise((ok) => { aabn = ok; }); return { loefte, aabn }; }

/**
 * En server, der kan den lokale vej. `K` er noeglen, den har (null: den har mistet den eller aldrig haft en).
 *  - `laeser: false`  den kan ikke laese udvidelsens lager og siger local-not-found
 *  - `local: 0`       en server fra foer 1.35.1: intet `local` i tilbuddet
 *  - `kode`           den kode, dens agent har vist (kanonisk)
 *  - `bevisPort`      den port, dens beviser staar paa (en mellemmand, der videresender)
 *  - `udgaaende(m, conn)`  ser hver besked, foer den sendes: giver den (evt. aendret) eller null; maa vente
 */
function lavLokalServer({ serverId = P.hex(P.tilfaeldige(16)), K = null, local = 1, laeser = true, kode = null, bevisPort = null, udgaaende = (m) => m } = {}) {
  const p = {
    serverId, K, via: K ? 'code' : null, local, laeser, kode, bevisPort, udgaaende, b: null, fejl: [], lukket() {}, leverTilServer: null,
    ops: () => lokale(p.b),
    /** Det, laeseren ville finde paa disken lige nu: den sidste skrivning, hvis intet er slettet siden, og kun til netop denne forbindelse. */
    find(port, nonce) {
      const sidste = p.ops().at(-1);
      const post = sidste?.op === 'skriv' ? sidste.post : null;
      return post && post.instans === INSTANS && post.port === port && post.nonce === nonce ? post.hemmelighed : null;
    },
    tilslut(sokkel, port) {
      const conn = { sokkel, port, hilsen: null, hilsner: [], fik: [], nonceS: P.lavNonce(), par: null, pubE: null, K: null, hs: null, udskrift: null, macS: null, lokalt: false };
      const send = async (m) => { const ud = await p.udgaaende(m, conn); if (ud && sokkel.readyState === 1) sokkel.fraServer(ud); };
      const felter = () => ({ serverId: p.serverId, port: p.bevisPort ?? port, instans: conn.hilsen.instance, nonceE: P.fraB64u(conn.hilsen.nonce_e, 16), nonceS: conn.nonceS });
      const tilbud = async () => {
        conn.par = await P.lavNoeglepar();
        await send({ type: 'pair_offer', v: 1, server_id: p.serverId, nonce_s: P.tilB64u(conn.nonceS), pub_s: P.tilB64u(conn.par.offentlig), ...(p.local ? { local: 1 } : {}) });
      };
      const bevis = async (hemmelighed, maerke, ekstra) => {
        conn.udskrift = P.parringsUdskrift({ ...felter(), pubE: conn.pubE, pubS: conn.par.offentlig });
        conn.K = await P.parringsNoegle(await P.ecdhHemmelighed(conn.par.privat, conn.pubE), hemmelighed, conn.udskrift, maerke);
        conn.hs = await P.afledHaandtryksnoegle(await P.importerK(conn.K));
        conn.macS = await P.parMac(conn.hs, P.ROLLE_PAR_SERVER, conn.udskrift);
        await send({ type: 'pair_proof', mac_s: P.tilB64u(conn.macS), ...ekstra });
      };
      const trin = {
        async hello(m) {
          if (conn.hilsen) { conn.hilsner.push(m); return; }   // den fulde hilsen, efter beviset
          conn.hilsen = m;
          if (!p.K) { await tilbud(); return; }
          const hs = await P.afledHaandtryksnoegle(await P.importerK(p.K));
          await send({ type: 'auth', v: 1, server_id: p.serverId, nonce_s: P.tilB64u(conn.nonceS), mac_s: P.tilB64u(await P.serverBevis(hs, felter())) });
        },
        no_key: tilbud,
        async pair_pub(m) { conn.pubE = P.fraB64u(m.pub_e, 65); },
        async pair_ready(m) {
          conn.lokalt = m.local === 1;
          if (!conn.lokalt) { await (p.kode ? bevis(p.kode, P.MAERKE_PARRING, {}) : send({ type: 'pair_refused', reason: 'no-code' })); return; }
          const h = p.laeser ? p.find(port, `${conn.hilsen.nonce_e}.${P.tilB64u(conn.nonceS)}`) : null;
          await (h ? bevis(h, P.MAERKE_PARRING_LOKAL, { local: 1, n: m.n }) : send({ type: 'pair_refused', reason: 'local-not-found', n: m.n }));
        },
        async pair_confirm(m) {
          const macE = P.fraB64u(m.mac_e, 32);
          if (!(await P.tjekParMac(conn.hs, macE, P.ROLLE_PAR_UDVIDELSE, conn.udskrift, conn.macS))) throw new Error('udvidelsens bekraeftelse holder ikke');
          p.via = !conn.lokalt ? 'code' : p.K ? p.via : m.via === 'code' ? 'code' : 'local';
          p.K = conn.K;
          await send({ type: 'pair_ok', mac_ok: P.tilB64u(await P.parMac(conn.hs, P.ROLLE_PAR_KVITTERING, conn.udskrift, conn.macS, macE)) });
        },
        async auth_e(m) {
          const hs = await P.afledHaandtryksnoegle(await P.importerK(p.K));
          if (!(await P.tjekUdvidelsesBevis(hs, P.fraB64u(m.mac_e, 32), felter()))) throw new Error('udvidelsens bevis holder ikke');
          await send({ type: 'auth_ok' });
        },
      };
      let kae = Promise.resolve();
      conn.modtag = (m) => { conn.fik.push(m); kae = kae.then(() => trin[m.type]?.(m)).catch((e) => { p.fejl.push(e); }); };
      sokkel.server = conn;
      return conn;
    },
  };
  return p;
}
const aabn = (b, port, p) => { p.b = b; return b.aabn(port, p); };
/** En post til en noegle fra foer, som udvidelsen selv ville have gemt den. Giver noeglens bytes. */
async function laegPost(idb, serverId, ekstra = {}, K = P.tilfaeldige(32)) {
  idb.saet('bmcp-parring', 'noegler', 'serverId', { serverId, k: await P.importerK(K), oprettet: 1000, senest: Date.now(), ...ekstra });
  return K;
}

// ── P1, P11: vejen uden et menneske ───────────────────────────────────────────────────────────────────────────────────────────────

// MUTANT 1: gemNoegle uden `via` (`...(via === 'local' ? { via } : {})` fjernet), eller 'lokal' lagt til VENTER_PAA_KODE (ikonet beder om en kode).
test('P1: en ny server parres uden popup, kode eller klik, og begge sider staar med den samme noegle', async () => {
  const b = lavBro();
  const p = lavLokalServer();
  const s = await aabn(b, A, p);
  await naar(() => tilstand(b, s) === 'bevist', 'forbindelsen blev bevist uden et menneske');
  assert.equal(besked(s, 'hello').local, 1);
  assert.equal(besked(s, 'pair_pub').local, 1);
  assert.equal(skrevne(b).length, 1);
  const { post } = skrevne(b)[0];
  assert.deepEqual(Object.keys(post).sort(), ['hemmelighed', 'instans', 'nonce', 'port', 'tid'], 'posten er ikke den, serverens laeser venter');
  assert.equal(post.instans, INSTANS);
  assert.equal(post.port, A);
  assert.equal(post.nonce, `${besked(s, 'hello').nonce_e}.${s.mod.find((m) => m.type === 'pair_offer').nonce_s}`);
  assert.equal(P.fraB64u(post.hemmelighed, 32)?.length, 32, 'hemmeligheden er ikke 256 bit');
  assert.ok(Number.isFinite(post.tid) && Math.abs(Date.now() - post.tid) < 120000, 'tiden er ikke et tidsstempel');
  assert.deepEqual(beskeder(s, 'pair_ready'), [{ type: 'pair_ready', local: 1, n: 1 }]);
  assert.equal('via' in besked(s, 'pair_confirm'), false, 'en foerste parring erstatter intet og siger intet om en kode');
  const [rec, ...flere] = noegler(b);
  assert.equal(flere.length, 0);
  assert.equal(rec.serverId, p.serverId);
  assert.equal(rec.via, 'local');
  assert.equal(rec.k.extractable, false, 'noeglen kan tages ud af lageret');
  assert.equal(p.via, 'local');
  const tal = ikonetsTal(b);
  assert.ok(tal.length > 0, 'ingen status naaede baggrunden');
  assert.deepEqual(tal.filter((n) => n !== 0), [], 'ikonet bad om en kode undervejs');
  // Noeglen er den samme paa begge sider: den naeste forbindelse bevises med den, uden en ny parring.
  const s2 = await aabn(b, B, p);
  await naar(() => tilstand(b, s2) === 'bevist', 'den naeste forbindelse blev bevist med noeglen');
  assert.equal(besked(s2, 'pair_pub'), undefined);
  assert.equal(skrevne(b).length, 1);
  assert.deepEqual(p.fejl, []);
});

// MUTANT 2: `await sletLokalHemmelighed()` i lokaltForsoeg fjernet, eller hemmeligheden lagt i pair_ready eller i en loglinje.
test('P11: hemmeligheden er vaek fra lageret bagefter og staar hverken paa forbindelsen, i loggen eller i status', async () => {
  const linjer = [];
  const skriv = (...a) => { linjer.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x) ?? String(x))).join(' ')); };
  const b = lavBro({ globale: { console: { log: skriv, warn: skriv, error: skriv, debug: skriv, info: skriv } } });
  const s = await aabn(b, A, lavLokalServer());
  await naar(() => tilstand(b, s) === 'bevist', 'parringen lykkedes');
  await naar(() => lokale(b).at(-1).op === 'slet', 'hemmeligheden blev slettet');
  assert.deepEqual(lokale(b).map((m) => m.op), ['slet', 'skriv', 'slet'], 'opstartens oprydning, én skrivning og én sletning');
  const { hemmelighed } = skrevne(b)[0].post;
  assert.ok(linjer.length > 0, 'loggen blev ikke fanget');
  for (const [hvor, tekst] of Object.entries({
    'det, udvidelsen sendte': JSON.stringify(s.sendt), 'det, serveren sendte': JSON.stringify(s.mod), loggen: linjer.join('\n'),
    'svaret til popuppen': JSON.stringify(await b.status()), 'andre beskeder til baggrunden': JSON.stringify(b.tilBaggrund.filter((m) => m?.op !== 'skriv')),
  })) assert.equal(tekst.includes(hemmelighed), false, `hemmeligheden staar i ${hvor}`);
});

// MUTANT 3: `opryddet.then(...)` foran skrivningen fjernet.
test('P11: en sletning, der haenger fra opstarten, kan ikke ramme en ny hemmelighed', async () => {
  const ops = [];
  const laas = lavLaas();
  let foerste = true;
  const b = lavBro({ globale: { chrome: { runtime: {
    id: UDV_ID, getURL: (f) => `chrome-extension://${UDV_ID}/${f}`, onMessage: { addListener() {} },
    sendMessage: async (m) => {
      if (m?.type !== 'bmcp_lokal') return { ok: true };
      if (foerste) { foerste = false; await laas.loefte; }
      ops.push(rent(m));
      return { ok: true };
    },
  } } } });
  const p = lavLokalServer();
  p.ops = () => ops;
  const s = await aabn(b, A, p);
  await naar(() => besked(s, 'pair_pub')?.local === 1, 'et lokalt forsoeg blev lovet');
  await vent(200);
  assert.deepEqual(ops, [], 'hemmeligheden blev skrevet, foer opstartens sletning var faerdig');
  laas.aabn();
  await naar(() => tilstand(b, s) === 'bevist', 'parringen lykkedes, da oprydningen var faerdig');
  await naar(() => ops.length === 3, 'hemmeligheden blev slettet igen');
  assert.deepEqual(ops.map((m) => m.op), ['slet', 'skriv', 'slet']);
});

// ── P2, P4, P10: et program, der ikke er serveren ─────────────────────────────────────────────────────────────────────────────────

// MUTANT 4: `if (!holder)` i haandterBevis gaelder kun kodens vej (det lokale bevis tjekkes ikke).
test('P2: et program, der siger, at det har laest hemmeligheden, men ikke har den, faar intet udfoert og ingen noegle', async () => {
  const b = lavBro();
  const p = lavLokalServer({ udgaaende: (m, conn) => {
    if (m.type !== 'pair_proof') return m;
    conn.sokkel.fraServer({ ...m, mac_s: P.tilB64u(P.tilfaeldige(32)) });
    conn.sokkel.fraServer({ id: 41, method: 'browser_get_cookies', params: { domain: 'example.com' } });
    return null;
  } });
  const s = await aabn(b, A, p);
  await naar(() => s.readyState === 3, 'forbindelsen blev lukket');
  assert.equal(beskeder(s, 'pair_ready')[0]?.local, 1, 'proeven naaede aldrig den lokale vej');
  assert.equal(besked(s, 'pair_confirm'), undefined, 'udvidelsen bekraeftede et bevis, der ikke holdt');
  assert.equal(b.sendt('mcp_command').length, 0, 'en kommando blev udfoert');
  assert.deepEqual(noegler(b), []);
  assert.deepEqual((await b.status()).alarmer, [{ port: A }]);
  await naar(() => lokale(b).at(-1).op === 'slet', 'hemmeligheden blev slettet');
});

// MUTANT 5: LOKAL_FORSOEG = 1000 (forsoegene stopper foerst ved loftet), eller lokalOpgivet saetter ikke 'tilbud'.
test('P2: en server uden adgang til lageret faar hoejst tre forsoeg med hver sin hemmelighed, og saa er koden vejen som foer', async () => {
  const b = lavBro();
  const p = lavLokalServer({ laeser: false });
  const s = await aabn(b, A, p);
  await naar(() => tilstand(b, s) === 'tilbud', 'koden blev tilbudt, da forsoegene var brugt');
  const n = beskeder(s, 'pair_ready').map((m) => m.n);
  assert.ok(n.length >= 1 && n.length <= 3, `der var ${n.length} forsoeg`);
  assert.deepEqual(n, n.map((_, i) => i + 1));
  const hemmeligheder = skrevne(b).map((m) => m.post.hemmelighed);
  assert.equal(new Set(hemmeligheder).size, hemmeligheder.length, 'en hemmelighed blev brugt to gange');
  await naar(() => lokale(b).at(-1).op === 'slet', 'den sidste hemmelighed blev slettet');
  assert.deepEqual(noegler(b), []);
  assert.deepEqual((await b.status()).venter.map((v) => v.port), [A], 'popuppen viser ikke, at en kode kan indsaettes');
  p.kode = KODE;
  assert.equal((await b.op('kode', { kode: 'K7QX-3MWA-PZ9R', port: null })).ok, true);
  await naar(() => tilstand(b, s) === 'bevist', 'koden virkede bagefter');
  assert.equal('via' in noegler(b)[0], false, 'en noegle lavet med en kode blev gemt som lokal');
});

// MUTANT 6: `f.port` taget ud af parringsUdskrift i extension/parring-protokol.js (P1 er stadig groen, for begge sider mangler den).
test('P4: et bevis regnet til en anden port holder ikke, selv om hemmeligheden er den rigtige', async () => {
  const b = lavBro();
  const s = await aabn(b, A, lavLokalServer({ bevisPort: C }));
  await naar(() => s.readyState === 3, 'forbindelsen blev lukket');
  assert.equal(s.mod.find((m) => m.type === 'pair_proof')?.local, 1, 'proeven naaede aldrig beviset');
  assert.equal(besked(s, 'pair_confirm'), undefined);
  assert.deepEqual(noegler(b), []);
});

// MUTANT 7: `msg.n !== lokal.nr` i haandterBevis, eller tjekket af msg.n i haandterAfvist, fjernet.
test('P10: et svar med et andet forsoegs nummer aendrer intet', async () => {
  const b = lavBro();
  const p = lavLokalServer({ udgaaende: (m, conn) => {
    if (m.type !== 'pair_proof') return m;
    conn.sokkel.fraServer({ type: 'pair_refused', reason: 'local-not-found', n: m.n + 7 });
    conn.sokkel.fraServer({ ...m, n: m.n + 7, mac_s: P.tilB64u(P.tilfaeldige(32)) });
    return m;
  } });
  const s = await aabn(b, A, p);
  await naar(() => tilstand(b, s) === 'bevist', 'det rigtige svar blev brugt');
  assert.equal(beskeder(s, 'pair_ready').length, 1, 'et afslag paa et andet forsoeg afsluttede dette');
  assert.deepEqual((await b.status()).alarmer, []);
});

// MUTANT 8: hemmeligheden laves én gang pr. forbindelse i stedet for én gang pr. forsoeg.
test('P10: et bevis fra en brugt hemmelighed kan ikke bruges i det naeste forsoeg', async () => {
  const b = lavBro();
  let gemt = null;
  const p = lavLokalServer({ udgaaende: (m) => {
    if (m.type !== 'pair_proof') return m;
    if (!gemt) { gemt = m; return { type: 'pair_refused', reason: 'local-not-found', n: m.n }; }
    return { ...gemt, n: m.n };
  } });
  const s = await aabn(b, A, p);
  await naar(() => s.readyState === 3, 'forbindelsen blev lukket');
  assert.equal(beskeder(s, 'pair_ready').length, 2, 'proeven naaede aldrig andet forsoeg');
  assert.equal(besked(s, 'pair_confirm'), undefined);
  assert.deepEqual(noegler(b), []);
});

// ── P6: en server fra foer 1.35.1 ─────────────────────────────────────────────────────────────────────────────────────────────────

// MUTANT 9: `msg.local === 1 &&` i haandterTilbud fjernet (udvidelsen skriver hemmeligheder til en server, der ikke kan laese dem).
test('P6: en server uden den lokale vej moedes som foer: ingen hemmelighed skrives, og koden virker', async () => {
  const b = lavBro();
  const p = lavLokalServer({ local: 0, kode: KODE });
  const s = await aabn(b, A, p);
  await naar(() => besked(s, 'pair_pub'), 'udvidelsen svarede paa tilbuddet');
  assert.equal(besked(s, 'hello').local, 1, 'udvidelsen siger ikke, at den kan den lokale vej');
  assert.equal('local' in besked(s, 'pair_pub'), false, 'et lokalt forsoeg blev lovet, uden at serveren kan det');
  assert.equal(tilstand(b, s), 'tilbud', 'koden blev ikke tilbudt med det samme');
  assert.equal((await b.op('kode', { kode: KODE, port: null })).ok, true);
  await naar(() => tilstand(b, s) === 'bevist', 'koden virkede');
  assert.deepEqual(skrevne(b), []);
  assert.equal('via' in noegler(b)[0], false);
  assert.equal(p.via, 'code');
});

// ── P8, S6: serveren har mistet sin noegle ────────────────────────────────────────────────────────────────────────────────────────

// MUTANT 10: `via: 'code'` i pair_confirm fjernet, eller `st.via` altid 'local'.
for (const foer of [undefined, 'local']) {
  test(`P8 og S6: har serveren mistet noeglen, parrer udvidelsen selv igen, og noeglens oprindelse foelger med (foer: ${foer || 'kode'})`, async () => {
    const idb = new FalskIDB();
    const p = lavLokalServer();
    const gammel = await laegPost(idb, p.serverId, foer ? { via: foer } : {});
    const b = lavBro({ idb });
    const s = await aabn(b, A, p);
    await naar(() => tilstand(b, s) === 'bevist', 'forbindelsen blev bevist uden et menneske');
    assert.equal(besked(s, 'pair_confirm').via, foer ? undefined : 'code', 'serveren fik ikke den rigtige oprindelse at vide');
    const [rec] = noegler(b);
    assert.equal(rec.via, foer);
    assert.equal('ny' in rec, false, 'den midlertidige noegle blev liggende');
    assert.equal(p.via, foer || 'code');
    assert.deepEqual(ikonetsTal(b).filter((n) => n !== 0), [], 'ikonet bad om en kode');
    // Den gamle noegle gaelder ikke laengere: et program, der kun har den, afvises.
    const s2 = await aabn(b, B, lavLokalServer({ serverId: p.serverId, K: gammel }));
    await naar(() => s2.readyState === 3, 'den gamle noegle blev afvist');
  });
}

// MUTANT 11: gemNyNoegle kaldes ikke foer pair_confirm, eller `rec.ny` proeves ikke i haandterAuth.
test('P8: naar kvitteringen aldrig frem, staar begge sider ikke laast med hver sin noegle', async () => {
  const idb = new FalskIDB();
  const p = lavLokalServer({ udgaaende: (m) => (m.type === 'pair_ok' ? null : m) });
  await laegPost(idb, p.serverId);
  const b = lavBro({ idb });
  const s = await aabn(b, A, p);
  await naar(() => p.K !== null, 'serveren gemte den nye noegle');
  s.lukFraServer();
  await naar(() => lokale(b).at(-1).op === 'slet', 'forsoeget sluttede');
  const s2 = await aabn(b, A, p);
  await naar(() => tilstand(b, s2) === 'bevist', 'naeste forbindelse blev bevist med den nye noegle');
  assert.equal(besked(s2, 'pair_pub'), undefined, 'der skulle en ny parring til');
  const [rec] = noegler(b);
  assert.equal('ny' in rec, false);
  assert.equal('via' in rec, false, 'et menneskes kode blev glemt undervejs');
  assert.deepEqual((await b.status()).alarmer, []);
  // 1.37 (raekke 9.5): «Godkend login» forsegles med den noegle, beviset holdt under. MUTANT: afledSessionsnoegle(rec.k) i haandterAuth.
  const { sealed } = await b.ctx.forsegl(b.forb(s2), 'c1', 'secret_to_keychain', { ok: true, __forsegl: { vaerdi: 'proeve' } });
  assert.ok(sealed, 'vaerdien blev ikke forseglet');
  const klar = await P.dekrypterVaerdi(await P.afledSessionsnoegle(await P.importerK(p.K)), P.ROLLE_VAERDI_UDVIDELSE, 'keychain:c1', rent(sealed));
  assert.equal(new TextDecoder().decode(klar), 'proeve', 'serveren kan ikke aabne det, udvidelsen forsegler');
});

// ── P9: flere servere paa én gang ─────────────────────────────────────────────────────────────────────────────────────────────────

// MUTANT 12: `lokalIGang ||` i lokalTur fjernet.
test('P9: to servere paa én gang faar hver sit forsoeg efter hinanden, og begge ender med en noegle', async () => {
  const b = lavBro();
  const laas = lavLaas();
  const p1 = lavLokalServer({ udgaaende: async (m) => { if (m.type === 'pair_ok') await laas.loefte; return m; } });
  const p2 = lavLokalServer();
  const s1 = await aabn(b, A, p1);
  await naar(() => besked(s1, 'pair_confirm'), 'den foerste server blev bekraeftet');
  const s2 = await aabn(b, B, p2);
  await naar(() => besked(s2, 'pair_pub')?.local === 1, 'den anden server blev lovet et forsoeg');
  await vent(150);
  assert.equal(skrevne(b).length, 1, 'to hemmeligheder var i spil paa én gang');
  assert.deepEqual(await b.op('kode', { kode: KODE, port: null }), { ok: false, fejl: 'nothing-waiting' }, 'en kode blev taget, mens det lokale forsoeg var i gang');
  laas.aabn();
  await naar(() => tilstand(b, s1) === 'bevist' && tilstand(b, s2) === 'bevist', 'begge servere blev parret');
  await naar(() => lokale(b).length === 5, 'begge hemmeligheder blev slettet');
  assert.deepEqual(lokale(b).map((m) => m.op), ['slet', 'skriv', 'slet', 'skriv', 'slet']);
  assert.deepEqual(noegler(b).map((r) => r.serverId).sort(), [p1.serverId, p2.serverId].sort());
});

// MUTANT 13: `genaabnMedServerId` ikke kaldt i gemParringen.
test('P9: to serverprocesser med samme server-id deler den ene noegle, og kun én af dem parrer', async () => {
  const b = lavBro();
  const laas = lavLaas();
  const p = lavLokalServer({ udgaaende: async (m) => { if (m.type === 'pair_ok') await laas.loefte; return m; } });
  const s1 = await aabn(b, A, p);
  await naar(() => besked(s1, 'pair_confirm'), 'den foerste blev bekraeftet');
  const anden = lavLokalServer({ serverId: p.serverId });   // laeste noeglefilen, foer den foerste proces gemte
  const s2 = await aabn(b, B, anden);
  await naar(() => besked(s2, 'pair_pub')?.local === 1, 'den anden venter paa sin tur');
  laas.aabn();
  await naar(() => tilstand(b, s1) === 'bevist' && s2.readyState === 3, 'den anden forbindelse blev lukket, da noeglen var gemt');
  assert.equal(skrevne(b).length, 1, 'den anden parrede ogsaa');
  anden.K = p.K;
  const s3 = await aabn(b, B, anden);
  await naar(() => tilstand(b, s3) === 'bevist', 'den blev bevist med den faelles noegle');
  assert.equal(noegler(b).length, 1);
});

// Maalt i en rigtig Chrome 23/12 (to chats aabnet samtidig): den anden servers tilbud var undervejs, da den foerste gemte noeglen. Forbindelsen
// havde endnu intet server-id, saa genaabnMedServerId fandt den ikke, og den stod i 'tilbud-afvist', mens agenten bad om en kode, ingen tog imod.
// MUTANT 26: blokken med `rec.oprettet >= st.hilsenTid` i haandterTilbud fjernet.
test('P9: gemmes noeglen, mens den anden proces\' tilbud er undervejs, aabnes forbindelsen igen og bevises uden kode', async () => {
  const b = lavBro();
  const laas = lavLaas();
  const p = lavLokalServer();
  const anden = lavLokalServer({ serverId: p.serverId, udgaaende: async (m) => { if (m.type === 'pair_offer') await laas.loefte; return m; } });
  const s2 = await aabn(b, B, anden);
  await naar(() => besked(s2, 'hello'), 'den anden hilste, foer noeglen fandtes');
  const s1 = await aabn(b, A, p);
  await naar(() => tilstand(b, s1) === 'bevist', 'den foerste parrede sig selv');
  assert.equal(s2.readyState, 1, 'proeven rammer ikke kaploebet: den anden blev lukket, foer dens tilbud kom');
  anden.K = p.K;   // de deler noeglemappe
  laas.aabn();
  await naar(() => s2.readyState === 3, 'den anden forbindelse blev lukket i stedet for at staa stille');
  assert.equal(beskeder(s2, 'pair_pub').length, 0, 'den anden begyndte ogsaa at parre');
  const s3 = await aabn(b, B, anden);
  await naar(() => tilstand(b, s3) === 'bevist', 'den blev bevist med den faelles noegle');
  assert.equal(skrevne(b).length, 1);
  assert.equal(noegler(b).length, 1);
  assert.deepEqual(ikonetsTal(b).filter((n) => n !== 0), [], 'ikonet bad om en kode');
});

// MUTANT 27: `&& rec.oprettet <= Date.now()` fjernet (saa blev forbindelsen lukket hvert 2. sekund, til uret naaede frem).
test('P9: staar noeglens tid i fremtiden, fordi uret er stillet tilbage, lukkes forbindelsen ikke igen og igen', async () => {
  const idb = new FalskIDB();
  const p = lavLokalServer({ laeser: false });
  await laegPost(idb, p.serverId, { oprettet: Date.now() + 3600_000 });
  const b = lavBro({ idb });
  const s = await aabn(b, A, p);
  await naar(() => besked(s, 'pair_pub')?.local === 1, 'den lokale vej blev proevet');
  assert.equal(s.readyState, 1);
});

// MUTANT 14: `if (!st.lokal?.gemmer)` foran slut() i onclose fjernet, eller readyState-tjekket foran bevisFaerdig i gemParringen fjernet.
test('P9: lukker forbindelsen, mens noeglen gemmes, holdes pladsen til den er gemt, og forbindelsen bliver ikke bevist', async () => {
  let luk = null;
  const b = lavBro({ globale: { navigator: { storage: { persist: async () => { luk?.(); return true; } } } } });
  const vedSletning = [];
  const send = b.ctx.chrome.runtime.sendMessage;
  b.ctx.chrome.runtime.sendMessage = async (m) => { if (m?.type === 'bmcp_lokal' && m.op === 'slet') vedSletning.push(noegler(b).length); return send(m); };
  const laas = lavLaas();
  const p = lavLokalServer({ udgaaende: async (m) => { if (m.type === 'pair_ok') await laas.loefte; return m; } });
  const s = await aabn(b, A, p);
  await naar(() => besked(s, 'pair_confirm'), 'serveren blev bekraeftet');
  luk = () => { luk = null; s.lukFraServer(); };   // gemNoegle beder om vedvarende lager, lige foer den skriver
  laas.aabn();
  await naar(() => vedSletning.length === 1, 'forsoeget sluttede');
  assert.equal(s.readyState, 3, 'forbindelsen blev ikke lukket undervejs');
  assert.deepEqual(vedSletning, [1], 'pladsen blev givet videre, foer noeglen var gemt');
  await vent(50);
  assert.notEqual(tilstand(b, s), 'bevist', 'en lukket forbindelse blev kaldt bevist');
});

// ── P14 (S3): udvidelsen har allerede en noegle ───────────────────────────────────────────────────────────────────────────────────

// MUTANT 15: lokalOpgivet saetter altid 'tilbud' (saa kunne et program faa brugeren til at overskrive en noegle med en kode).
test('P14: mislykkes det lokale forsoeg, og har vi en noegle, tilbydes koden aldrig, og den gamle noegle gaelder stadig', async () => {
  const idb = new FalskIDB();
  const p = lavLokalServer({ laeser: false, kode: KODE });
  const K = await laegPost(idb, p.serverId);
  const b = lavBro({ idb });
  const s = await aabn(b, A, p);
  await naar(() => ['tilbud', 'tilbud-afvist'].includes(tilstand(b, s)), 'forsoegene blev brugt');
  assert.equal(tilstand(b, s), 'tilbud-afvist');
  assert.ok(beskeder(s, 'pair_ready').length >= 1, 'der blev aldrig proevet lokalt');
  assert.deepEqual(await b.op('kode', { kode: KODE, port: null }), { ok: false, fejl: 'nothing-waiting' });
  assert.equal(s.sendt.some((m) => m.type === 'pair_ready' && m.local !== 1), false, 'koden blev brugt');
  assert.deepEqual(ikonetsTal(b).filter((n) => n !== 0), [], 'ikonet bad om en kode');
  const [rec] = noegler(b);
  assert.equal(rec.oprettet, 1000, 'den gamle noegle blev skrevet om');
  assert.equal('ny' in rec, false);
  const s2 = await aabn(b, B, lavLokalServer({ serverId: p.serverId, K }));
  await naar(() => tilstand(b, s2) === 'bevist', 'den gamle noegle virker stadig');
});

// MUTANT 16: linjen med `harNoegle && [...connections.values()].some(...)` i maaProeveLokalt fjernet.
test('P14: er serveren bevist paa en anden forbindelse, kan et program med samme server-id ikke faa noeglen erstattet', async () => {
  const idb = new FalskIDB();
  const aegte = lavLokalServer({ K: P.tilfaeldige(32) });
  await laegPost(idb, aegte.serverId, {}, aegte.K);
  const b = lavBro({ idb });
  const s1 = await aabn(b, A, aegte);
  await naar(() => tilstand(b, s1) === 'bevist', 'den aegte server blev bevist');
  const anden = lavLokalServer({ serverId: aegte.serverId });
  const s2 = await aabn(b, B, anden);
  await naar(() => tilstand(b, s2) === 'tilbud-afvist', 'tilbuddet blev afvist');
  assert.equal(besked(s2, 'pair_pub'), undefined);
  assert.deepEqual(skrevne(b), []);
  // Er den aegte forbindelse vaek, er det serveren, der har mistet noeglen, og saa parres der igen uden et menneske.
  s1.lukFraServer();
  s2.lukFraServer();
  const s3 = await aabn(b, B, anden);
  await naar(() => tilstand(b, s3) === 'bevist', 'den parrede selv igen bagefter');
});

// ── P15 (S4): lageret er lukket for websider, foer hemmeligheden skrives ──────────────────────────────────────────────────────────

const POST = { instans: INSTANS, port: A, nonce: `${'a'.repeat(22)}.${'b'.repeat(22)}`, hemmelighed: 'c'.repeat(43), tid: 1000 };
function baggrund(luk) {
  const u = indlaesUdvidelse({ svar: { 'offscreen.hasDocument': true, 'runtime.getManifest': { version: '1.35.0' },
    'runtime.sendMessage': (m) => (m?.type === 'bmcp_ping' ? { ok: true, version: '1.35.0' } : undefined) } });
  const spor = [];
  const lager = u.chrome.storage.local;
  if (luk) lager.setAccessLevel = async (o) => { spor.push(['luk', rent(o)]); await vent(20); await luk(); spor.push(['lukket']); };
  lager.set = async (o) => { if ('bmcpLokal' in o) spor.push(['set', rent(o.bmcpLokal)]); };
  lager.remove = async (n) => { if (n === 'bmcpLokal') spor.push(['slet']); };
  const lytter = u.lyttere.get('runtime.onMessage')[0];
  const send = (m, afsender = OFFSCREEN_AFSENDER) => new Promise((ok) => {
    if (lytter(m, afsender, (x) => ok(rent(x ?? null))) !== true) ok({ intetSvar: true });
  });
  return { spor, send };
}

// MUTANT 17: `await` foran setAccessLevel fjernet, eller skriv og slet uden om lokalKae.
test('P15: baggrunden lukker lageret for websider og venter paa svaret, foer hemmeligheden skrives, og sletter i samme raekkefoelge', async () => {
  const { spor, send } = baggrund(async () => {});
  const svar = await Promise.all([send({ type: 'bmcp_lokal', op: 'skriv', post: { ...POST, ekstra: 'x' } }), send({ type: 'bmcp_lokal', op: 'slet' })]);
  assert.deepEqual(svar, [{ ok: true }, { ok: true }]);
  assert.deepEqual(spor, [['luk', { accessLevel: 'TRUSTED_CONTEXTS' }], ['lukket'], ['set', POST], ['slet']]);
});

// MUTANT 18: `return { ok: false, fejl: 'no-access-level' }` i skrivLokalPost fjernet (saa skrives der alligevel).
test('P15: kan lageret ikke lukkes for websider, skrives intet', async () => {
  for (const luk of [null, async () => { throw new Error('not supported'); }]) {
    const { spor, send } = baggrund(luk);
    assert.deepEqual(await send({ type: 'bmcp_lokal', op: 'skriv', post: POST }), { ok: false, fejl: 'no-access-level' });
    assert.equal(spor.some(([hvad]) => hvad === 'set'), false, 'hemmeligheden blev skrevet i et aabent lager');
  }
});

// MUTANT 19: `erFraEgetOffscreen(sender)` i lytteren fjernet, eller erLokalPost giver altid true.
test('P15: kun broens eget dokument kan skrive eller slette, og kun en post af den rigtige form', async () => {
  const fremmede = {
    'ingen afsender': null, 'baggrunden selv': BAGGRUND_AFSENDER, popuppen: { id: UDVIDELSES_ID, url: 'chrome-extension://test/popup.html' },
    'en webside': { id: UDVIDELSES_ID, url: 'https://normal.example/', tab: { id: 5 } }, 'en anden udvidelse': { ...OFFSCREEN_AFSENDER, id: 'en-anden-udvidelse' },
  };
  for (const [hvem, afsender] of Object.entries(fremmede)) {
    const { spor, send } = baggrund(async () => {});
    for (const m of [{ op: 'skriv', post: POST }, { op: 'slet' }]) {
      assert.deepEqual(await send({ type: 'bmcp_lokal', ...m }, afsender), { ok: false, fejl: 'refused' }, `${hvem}: ${m.op} blev ikke afvist`);
    }
    assert.deepEqual(spor, [], `${hvem} kom til lageret`);
  }
  const { spor, send } = baggrund(async () => {});
  const forkerte = [undefined, {}, { ...POST, instans: 'x' }, { ...POST, port: 0 }, { ...POST, nonce: 'x' }, { ...POST, hemmelighed: 'kort' }, { ...POST, tid: 'nu' }];
  for (const post of forkerte) assert.deepEqual(await send({ type: 'bmcp_lokal', op: 'skriv', post }), { ok: false, fejl: 'bad-request' });
  assert.deepEqual(spor, []);
});

// MUTANT 20: `lokalUmuligIndtil` saettes ikke efter `no-access-level` (hver ny server loves et forsoeg, der ikke kan lykkes).
test('P15: kan lageret ikke lukkes, er koden vejen med det samme, og den naeste server loves ikke et forsoeg', async () => {
  const b = lavBro();
  const send = b.ctx.chrome.runtime.sendMessage;
  b.ctx.chrome.runtime.sendMessage = async (m) => { const r = await send(m); return m?.type === 'bmcp_lokal' && m.op === 'skriv' ? { ok: false, fejl: 'no-access-level' } : r; };
  const s = await aabn(b, A, lavLokalServer());
  await naar(() => tilstand(b, s) === 'tilbud', 'koden blev tilbudt');
  assert.equal(besked(s, 'pair_pub').local, 1);
  assert.equal(skrevne(b).length, 1, 'der blev proevet igen, selv om det ikke kunne lykkes');
  assert.equal(besked(s, 'pair_ready'), undefined, 'serveren blev bedt om at laese noget, der ikke er skrevet');
  const s2 = await aabn(b, B, lavLokalServer());
  await naar(() => besked(s2, 'pair_pub'), 'udvidelsen svarede den naeste server');
  assert.equal('local' in besked(s2, 'pair_pub'), false);
  assert.equal(tilstand(b, s2), 'tilbud');
  assert.equal(skrevne(b).length, 1);
});

// MUTANT 25: LOKAL_UMULIG_MS = 60000 (roed: intet lokalt forsoeg efter 30 s, og serverens LOKAL_IGEN_MS er da for laengst gaaet).
// Uret staar stille og flyttes kun i haanden, saa load ikke kan goere proeven roed.
test('S7: efter `no-access-level` proeves der ikke lokalt paa en ny forbindelse foer 20 s, men igen efter 30 s', async () => {
  let nu = Date.now();
  class Ur extends Date { static now() { return nu; } }
  const b = lavBro({ globale: { Date: Ur } });
  const send = b.ctx.chrome.runtime.sendMessage;
  b.ctx.chrome.runtime.sendMessage = async (m) => { const r = await send(m); return m?.type === 'bmcp_lokal' && m.op === 'skriv' ? { ok: false, fejl: 'no-access-level' } : r; };
  const s = await aabn(b, A, lavLokalServer());
  await naar(() => tilstand(b, s) === 'tilbud', 'koden blev tilbudt');
  b.ctx.chrome.runtime.sendMessage = send;   // lageret kan lukkes igen
  nu += 19999;
  const s2 = await aabn(b, B, lavLokalServer());
  await naar(() => besked(s2, 'pair_pub'), 'udvidelsen svarede foer de 20 s');
  assert.equal('local' in besked(s2, 'pair_pub'), false, 'der blev lovet et lokalt forsoeg foer de 20 s');
  assert.equal(skrevne(b).length, 1);
  nu += 10001;   // 30 s efter fejlen
  const s3 = await aabn(b, C, lavLokalServer());
  await naar(() => besked(s3, 'pair_pub'), 'udvidelsen svarede efter 30 s');
  assert.equal(besked(s3, 'pair_pub').local, 1, 'der blev ikke proevet lokalt igen efter 30 s');
  await naar(() => tilstand(b, s3) === 'bevist', 'den parrede selv igen');
});

// ── P16 (S5): «Remove» er brugerens nej ───────────────────────────────────────────────────────────────────────────────────────────

// MUTANT 21: erFjernet giver altid false, eller gemNoegle rydder ikke maerket efter en kode.
test('P16: efter «Remove» parrer serveren aldrig sig selv igen, heller ikke efter en genstart; kun en indsat kode aabner for den', async () => {
  const idb = new FalskIDB();
  const b = lavBro({ idb });
  const p = lavLokalServer();
  const s = await aabn(b, A, p);
  await naar(() => tilstand(b, s) === 'bevist', 'den parrede selv foerste gang');
  await naar(() => lokale(b).at(-1).op === 'slet', 'forsoeget sluttede');
  assert.equal((await b.op('fjern', { server: p.serverId.slice(0, 8) })).ok, true);
  assert.equal(s.readyState, 3);
  assert.deepEqual(noegler(b), []);
  const s2 = await aabn(b, A, p);
  await naar(() => besked(s2, 'pair_pub'), 'udvidelsen svarede paa det nye tilbud');
  assert.equal('local' in besked(s2, 'pair_pub'), false, 'der blev lovet et lokalt forsoeg efter «Remove»');
  assert.equal(tilstand(b, s2), 'tilbud');
  assert.equal(skrevne(b).length, 1);
  // Et nyt dokument med det samme lager: brugerens nej staar stadig.
  const b2 = lavBro({ idb });
  const s3 = await aabn(b2, A, p);
  await naar(() => besked(s3, 'pair_pub'), 'udvidelsen svarede efter en genstart');
  assert.equal(tilstand(b2, s3), 'tilbud');
  assert.deepEqual(skrevne(b2), []);
  p.kode = KODE;
  assert.equal((await b2.op('kode', { kode: KODE, port: null })).ok, true);
  await naar(() => tilstand(b2, s3) === 'bevist', 'koden parrede igen');
  assert.equal(maerker(b2).some((m) => m.fjernet), false, 'maerket fra «Remove» blev staaende');
  // Nu gaelder den lokale vej igen: mister serveren noeglen, kraever det ikke et menneske.
  s3.lukFraServer();
  p.K = null; p.kode = null;
  const s4 = await aabn(b2, A, p);
  await naar(() => tilstand(b2, s4) === 'bevist', 'den lokale vej er aaben igen');
  assert.equal(besked(s4, 'pair_confirm').via, 'code');
});

// ── P18: loftet, og det, der falder efter bekraeftelsen ───────────────────────────────────────────────────────────────────────────

// Tiderne er de rigtige (7 s pr. forsoeg, 20 s i alt), saa de to naeste tager ca. 20 s hver. De maaler ikke tid, saa load ikke goer dem roede.
test('P18: en tavs server holder hverken sig selv eller de andre i koen ud over loftet', async () => {
  const b = lavBro();
  const tavs = lavLokalServer({ udgaaende: (m) => (m.type === 'pair_offer' ? m : null) });
  const s1 = await aabn(b, A, tavs);
  await naar(() => besked(s1, 'pair_ready')?.local === 1, 'den tavse server fik sit forsoeg');
  const s2 = await aabn(b, B, lavLokalServer());
  await naar(() => tilstand(b, s2) === 'bevist', 'den naeste server fik pladsen og blev parret');
  await naar(() => tilstand(b, s1) === 'tilbud', 'den tavse server endte ved koden', 60000);
  assert.ok(beskeder(s1, 'pair_ready').length <= 3, 'der var plads til flere forsoeg end loftet giver');
  await naar(() => lokale(b).at(-1).op === 'slet', 'den sidste hemmelighed blev slettet');
});

// MUTANT 22: `st.lokalLoft = setTimeout(...)` fjernet (saa venter den bekraeftede forbindelse for evigt paa kvitteringen).
// MUTANT 23: `lokal-bekraeftet` i lokalLoftNaaet lukker ikke forbindelsen (den stod da uden kode og uden noegle).
test('P18: udebliver kvitteringen, lukkes forbindelsen ved loftet, intet gemmes, og pladsen bliver fri', async () => {
  const b = lavBro();
  const s = await aabn(b, A, lavLokalServer({ udgaaende: (m) => (m.type === 'pair_ok' ? null : m) }));
  await naar(() => besked(s, 'pair_confirm'), 'serveren blev bekraeftet');
  await naar(() => s.readyState === 3, 'forbindelsen blev lukket ved loftet', 60000);
  assert.deepEqual(noegler(b), []);
  await naar(() => lokale(b).at(-1).op === 'slet', 'hemmeligheden blev slettet');
  const s2 = await aabn(b, B, lavLokalServer());
  await naar(() => tilstand(b, s2) === 'bevist', 'den naeste server fik pladsen');
});

// MUTANT 24: lokalPause(st) fjernet i haandterAfvist og gemParringen (scanneren gentog da parringen hvert 2. sekund uden et menneske til at stoppe den).
for (const [hvad, svar] of Object.entries({
  'serveren kunne ikke gemme noeglen': () => ({ type: 'pair_refused', reason: 'store-failed' }),
  'kvitteringen holder ikke': () => ({ type: 'pair_ok', mac_ok: P.tilB64u(P.tilfaeldige(32)) }),
})) {
  test(`P18: falder parringen efter bekraeftelsen (${hvad}), gemmes intet, og porten faar en pause`, async () => {
    const b = lavBro();
    const s = await aabn(b, A, lavLokalServer({ udgaaende: (m) => (m.type === 'pair_ok' ? svar() : m) }));
    await naar(() => s.readyState === 3, 'forbindelsen blev lukket');
    assert.ok(besked(s, 'pair_confirm'), 'proeven naaede aldrig bekraeftelsen');
    assert.deepEqual(noegler(b), []);
    assert.ok(runInContext('afvisteIndtil', b.ctx).get(A) > Date.now(), 'scanneren ville proeve porten igen med det samme');
  });
}
