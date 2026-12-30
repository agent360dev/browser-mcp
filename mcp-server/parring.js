/**
 * Parringen mellem udvidelsen og serveren (#188, del 2a): noeglemappen, engangskoden og haandtrykket paa serversiden.
 *
 * Designet er DESIGN-PARRING-188.md (3. udgave). Kryptoen bor i extension/parring-protokol.js (kun WebCrypto, samme fil i
 * udvidelsen). Her er det, der kraever filsystemet, uret og forbindelserne:
 *
 *  - `lavLager`: ~/.browser-mcp/pairing/ (4.1). 0700 ogsaa naar mappen findes, én fil pr. instans oprettet med 'wx' og 0600 fra
 *    foerste byte og omdoebt paa plads, server-id i en midlertidig fil lagt paa plads med link(), lstat-tjek ved hver laesning,
 *    et versionsfelt, og flaget «maskinen har fuldfoert en parring» (N3), der kun saettes af en fuldfoert parring.
 *  - `lavKodeudsteder`: engangskoden (4.2.2): 12 tegn, 10 minutter, kun én gang, og den SAMME kode ved hvert kald, mens den lever.
 *  - `lavParring`: haandtrykket pr. forbindelse (4.2 og 4.4): serveren beviser foerst, udvidelsen svarer, og foerst derefter er
 *    forbindelsen bevist. Ukendt instans eller `no_key` giver et parringstilbud, og parringen kraever koden - eller (1.35.1) den
 *    hemmelighed, udvidelsen lige har lagt i sit eget lager, og som kun et program, der koerer som brugeren, kan laese.
 *
 * Ingen proevegenvej: hverken miljoevariabel eller kontakt springer noget af det over (F13). Proeverne giver lageret en anden
 * mappe (og et andet fs) gennem parametre, og serverproeverne saetter HOME.
 */

import * as realFs from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import * as P from './extension/parring-protokol.js';

const FORMAT_VERSION = 1;
const NOEGLEFIL = /^[0-9a-f]{16}\.json$/;
const FLAGFIL = 'machine-has-paired';
const SERVERID_FIL = 'server-id';

// ── Noeglemappen ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Windows (R6, kendt begraensning, staar i SECURITY.md): paa Windows er `uid` null, saa ejer- og tilstandstjekket springes over, og
 * `mode` og `chmod` goer intet ved Windows' rettigheder. Noeglefilerne er der kun beskyttet af den rettighedsliste, mappen arver fra
 * %USERPROFILE%. Peger den paa et andet drev eller et netvaerksdrev, hvor «Authenticated Users» arver Modify, kan en anden bruger paa
 * maskinen laese noeglen. Det er ikke lukket her: en eksplicit rettighedsliste (icacls, ingen arv, kun brugeren) kan ikke proeves uden
 * en Windows-maskine og er derfor ikke bygget blindt. Den ligger som en aaben raekke efter del 2a.
 *
 * @param {object} [o]
 * @param {string} [o.mappe]  ~/.browser-mcp (proever giver en anden)
 * @param {object} [o.fs]     node:fs (proever kan iagttage skrivningen)
 * @param {number|null} [o.uid] ejerens id; null (Windows) springer ejer- og tilstandstjek over
 * @param {(t:string)=>void} [o.log]
 */
export function lavLager({ mappe = join(homedir(), '.browser-mcp'), fs = realFs, uid = typeof process.getuid === 'function' ? process.getuid() : null,
  log = () => {} } = {}) {
  const dir = join(mappe, 'pairing');

  /** Er det en fil, vi stoler paa? Almindelig fil, ejet af brugeren, ingen bits til gruppe og andre, kun ét navn. Giver en grund eller null. */
  function tjekFil(st, { flereNavne = false } = {}) {
    if (!st.isFile()) return st.isSymbolicLink() ? 'it is a link' : 'it is not a regular file';
    if (st.nlink > 1 && !flereNavne) return 'it has more than one name on disk';
    if (uid !== null && st.uid !== uid) return 'it is owned by another user';
    if (uid !== null && (st.mode & 0o077) !== 0) return 'it has permissions for the group or others';
    return null;
  }

  /** Mappen findes, er en rigtig mappe, ejet af brugeren og sat til 0700 (ogsaa hvis den fandtes). Kaster med en grund. */
  function sikrMappe() {
    fs.mkdirSync(mappe, { recursive: true, mode: 0o700 });
    try { fs.mkdirSync(dir, { mode: 0o700 }); } catch (e) { if (e?.code !== 'EEXIST') throw e; }
    const st = fs.lstatSync(dir);
    if (!st.isDirectory()) throw new Error('the pairing folder is not a plain folder (it may be a link)');
    if (uid !== null && st.uid !== uid) throw new Error('the pairing folder is owned by another user');
    fs.chmodSync(dir, 0o700);
  }

  function lavTmpNavn(stamme) { return join(dir, `${stamme}.${P.hex(P.tilfaeldige(6))}.tmp`); }

  /** Skriver en NY fil, der er 0600 fra foerste byte ('wx' og modus i selve open-kaldet, aldrig chmod bagefter). Returnerer stien. */
  function skrivNyFil(sti, tekst) {
    const fd = fs.openSync(sti, 'wx', 0o600);
    try {
      fs.writeSync(fd, tekst);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  }

  // `flereNavne`: server-id laegges paa plads med link() og har to navne et oejeblik. Det er ikke en hemmelighed; ejer og bits tjekkes stadig.
  function laesTekstSikkert(sti, valg = {}) {
    let st;
    try { st = fs.lstatSync(sti); } catch (e) { return e?.code === 'ENOENT' ? { ingen: true } : { afvist: `it cannot be read (${e?.code || 'error'})` }; }
    const grund = tjekFil(st, valg);
    if (grund) return { afvist: grund };
    try { return { tekst: fs.readFileSync(sti, 'utf8') }; } catch (e) { return { afvist: `it cannot be read (${e?.code || 'error'})` }; }
  }

  function afvis(hvad, grund) {
    log(`The pairing file ${hvad} was not used: ${grund}.`);
    return { afvist: grund };
  }

  return {
    mappe, dir, tjekFil,

    /** Serverens id: laves én gang pr. maskine, laeses ved hvert haandtryk. Giver { id } eller { fejl }. */
    serverId() {
      try {
        sikrMappe();
        const sti = join(dir, SERVERID_FIL);
        const laes = () => {
          const r = laesTekstSikkert(sti, { flereNavne: true });
          if (r.ingen) return null;
          if (r.afvist) return { fejl: `the server id file was not used: ${r.afvist}` };
          const t = r.tekst.trim();
          return P.gyldigServerId(t) ? { id: t } : { fejl: 'the server id file does not hold a valid id' };
        };
        const fundet = laes();
        if (fundet) return fundet;
        // Skrives helt i en midlertidig fil og laegges paa plads med link(): det fejler med EEXIST, hvis en anden server kom foerst, og
        // saa laeses dens id. Ingen laeser derfor nogensinde en tom eller halv fil.
        const tmp = lavTmpNavn(SERVERID_FIL);
        const id = P.hex(P.tilfaeldige(16));
        skrivNyFil(tmp, id + '\n');
        try {
          try { fs.linkSync(tmp, sti); } catch (e) { if (e?.code !== 'EEXIST') throw e; }
        } finally {
          try { fs.unlinkSync(tmp); } catch {}
        }
        return laes() || { fejl: 'the server id file could not be created' };
      } catch (e) {
        return { fejl: `the pairing folder cannot be used: ${e?.message || e}` };
      }
    },

    /** Noeglen for en instans. Giver { K, via }, { ingen: true } eller { afvist: grund } (filen er ikke til at stole paa). Laeses hver gang. */
    noegle(instans) {
      if (!P.gyldigInstans(instans)) return { ingen: true };
      const sti = join(dir, `${instans}.json`);
      const r = laesTekstSikkert(sti);
      if (r.ingen) return { ingen: true };
      if (r.afvist) return afvis(`${instans}.json`, r.afvist);
      let o;
      try { o = JSON.parse(r.tekst); } catch { return afvis(`${instans}.json`, 'it is not valid JSON'); }
      if (!o || typeof o !== 'object') return afvis(`${instans}.json`, 'it is not an object');
      // En nyere server kan have skrevet et format, vi ikke kender: det laeses ikke og overskrives aldrig.
      if (o.version !== FORMAT_VERSION) return afvis(`${instans}.json`, o.version > FORMAT_VERSION ? 'it was written by a newer version' : 'its format is unknown');
      const K = P.fraB64u(o.k, 32);
      if (!K || o.instance !== instans) return afvis(`${instans}.json`, 'its content does not match');
      // 1.35.1 (S6): hvordan der blev parret. Mangler feltet, er filen fra foer 1.35.1, og da fandtes kun koden.
      return { K, via: o.via === 'local' ? 'local' : 'code' };
    },

    /** Gemmer en fuldfoert parring: foerst noeglen (ny fil, 0600 fra foerste byte, omdoebt paa plads), saa flaget (N3). */
    gemParring(instans, K, via = 'code') {
      try {
        if (!P.gyldigInstans(instans) || !(K instanceof Uint8Array) || K.length !== 32) throw new Error('bad instance or key');
        sikrMappe();
        const sti = join(dir, `${instans}.json`);
        // En fil fra en nyere version overskrives ikke.
        const eksisterende = laesTekstSikkert(sti);
        if (eksisterende.tekst) {
          let v = null; try { v = JSON.parse(eksisterende.tekst)?.version; } catch {}
          if (typeof v === 'number' && v > FORMAT_VERSION) throw new Error('the existing key file was written by a newer version');
        }
        const tmp = lavTmpNavn(instans + '.json');
        try {
          skrivNyFil(tmp, JSON.stringify({ version: FORMAT_VERSION, instance: instans, k: P.tilB64u(K), via, created: new Date().toISOString() }) + '\n');
          fs.renameSync(tmp, sti);
        } catch (e) {
          try { fs.unlinkSync(tmp); } catch {}
          throw e;
        }
        // Flaget foerst nu, og kun her: en hilsen, en afvist kode eller en halv parring saetter det aldrig.
        const flag = join(dir, FLAGFIL);
        try { skrivNyFil(flag, '1\n'); } catch (e) { if (e?.code !== 'EEXIST') throw e; }
        return { ok: true };
      } catch (e) {
        return { ok: false, aarsag: String(e?.message || e) };
      }
    },

    /**
     * Har maskinen fuldfoert en parring? Laeses ved HVERT kald (liveConnections), saa en gammel forbindelse, der allerede er valgt,
     * falder ud, i det oejeblik en parring er fuldfoert. En flagfil, der ikke er til at stole paa, tæller som sat (den sikre retning).
     */
    maskinenHarParret() {
      const r = laesTekstSikkert(join(dir, FLAGFIL));
      if (r.tekst !== undefined) return true;
      if (r.afvist) { log(`The pairing flag file was not trusted (${r.afvist}); the machine is treated as paired.`); return true; }
      // Ingen flagfil: en gyldig noeglefil er ogsaa bevis (et nedbrud mellem noegle og flag).
      try { return fs.readdirSync(dir).some((n) => NOEGLEFIL.test(n)); } catch { return false; }
    },
  };
}

// ── Engangskoden ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export const KODE_LEVETID_MS = 600000;

/**
 * Én kode ad gangen: den gaelder i 10 minutter og kun én gang, og hvert kald, mens den lever, faar den SAMME. Foerst naar den er
 * brugt eller udloebet, laves en ny ved naeste kald (N4: en agent, der proever igen, maa ikke skifte den kode, brugeren indsaetter).
 */
export function lavKodeudsteder({ nu = Date.now, levetid = KODE_LEVETID_MS } = {}) {
  let kode = null, udloeb = 0;
  const levende = () => (kode !== null && nu() < udloeb ? kode : null);
  return {
    /** Den levende kode (kanonisk) eller null. */
    aktuel: levende,
    /** Den levende kode, eller en ny. */
    udsted() {
      if (!levende()) { kode = P.lavParringskode(); udloeb = nu() + levetid; }
      return { kode, udloebMs: udloeb };
    },
    /** Bruger koden: sand for den levende kode (én gang), ellers falsk. Synkron, saa to forsoeg aldrig begge faar den. */
    brug(k) {
      if (!k || levende() !== k) return false;
      kode = null; udloeb = 0;
      return true;
    },
  };
}

// ── Haandtrykket ────────────────────────────────────────────────────────────────────────────────────────────────────────────

// Raekke 188 (port-hilsen, 2/12): saa laenge venter serveren paa en ny forbindelses hilsen, foer den regnes for en udvidelse fra foer 1.28
// (den hilser aldrig). 1.28-1.34 hilser straks i onopen; 1.35 hilser, naar protokolmodulet er hentet. Samme 3 s som R117 i index.js.
export const HILSEN_FRIST_MS = 3000;
const AUTH_FRIST_MS = 10000;          // en forbindelse, der har faaet en udfordring, skal svare inden for 10 s
const PARRING_FRIST_MS = 10 * 60000;  // en forbindelse, der venter paa en kode, lukkes efter 10 min uden en besked (udvidelsen forbinder igen)
const MAKS_PARRINGSTILBUD = 32;       // hoejst saa mange forbindelser staar med et aabent parringstilbud ad gangen (R1)

// Den lokale vej (1.35.1): saa laenge venter et agentkald paa den, regnet fra forbindelsens foerste tilbud, og saa mange gange laeses
// udvidelsens lager for én forbindelse. Et bevis, der ikke er bekraeftet efter LOKAL_BEVIS_MS, gaelder ikke mere.
// Samme tid som udvidelsens loft over sine forsoeg (LOKAL_LOFT_MS i extension/offscreen.js), og mindre end LOKAL_IGEN_MS.
export const LOKAL_VENT_MS = 20000;
const MAKS_LOKALE_FORSOEG = 3;
const LOKAL_BEVIS_MS = 60000;
// S7: et mislykket lokalt forsoeg proeves igen af sig selv. En forbindelse, der har lovet et lokalt forsoeg (`pair_pub.local`) og ikke er bevist
// inden denne frist, lukkes med 1013: udvidelsen forbinder igen og proever med nye engangstal. Fristen fordobles pr. instans for hver gang i
// traek, hoejst til PARRING_FRIST_MS, og saa mange instanser huskes (den, der loeb ud for laengst tid siden, glemmes foerst).
export const LOKAL_IGEN_MS = 30000;
const MAKS_GENFORSOEG = 64;

const TILSTANDE_UPARRET_KLAR = new Set(['tilbudt', 'pub', 'bevis-sendt']);

/**
 * Haandtrykkets tilstand pr. forbindelse bor paa `conn.parring` (null = en forbindelse, der ikke har sagt `pairing: 1`: en gammel
 * udvidelse eller en, der ikke har hilst endnu - erGammel skelner dem). Tilstande:
 *   ny -> auth-sendt (serveren kender K) -> bevist
 *   ny / auth-sendt (no_key) -> tilbudt -> pub (udvidelsens nogle er kommet) -> bevis-sendt (koden er brugt til et bevis) -> bevist
 *   ny / auth-sendt (no_key) -> uden-tilbud (7.3: `nyParring: false`, en Remote-session: hverken kode eller lokal vej)
 *
 * Den lokale vej (1.35.1) er de samme tilstande med udvidelsens hemmelighed paa kodens plads. `erTilladt(extensionId)` afgoer, om den
 * tilbydes (S1: kun vores egne udvidelser), og `lokalLaeser` finder hemmeligheden (lokal-hemmelighed.js). Uden en laeser er den slaaet fra.
 */
export function lavParring({ log = () => {}, lager = lavLager({ log }), nu = Date.now, kodeLevetid = KODE_LEVETID_MS,
  lokalLaeser = null, erTilladt = async () => false, lokalIgen = LOKAL_IGEN_MS,
  authFrist = AUTH_FRIST_MS, parringFrist = PARRING_FRIST_MS, maksTilbud = MAKS_PARRINGSTILBUD, nyParring = true } = {}) {
  const udsteder = lavKodeudsteder({ nu, levetid: kodeLevetid });
  const ventende = new Set();   // forbindelser, der er i gang med et haandtryk eller venter paa en kode (alle baner i denne proces)
  let tilbudTaeller = 0;        // raekkefoelgen, tilbuddene blev givet i: det aeldste lukkes foerst, naar loftet er naaet (R1)
  let sidsteLagerFejl = null;
  const brugteLokale = new Map();   // hemmelighed -> tid: en hemmelighed giver hoejst ét bevis i denne proces
  const genforsoeg = new Map();     // instans -> saa mange korte frister er loebet ud i traek (S7)

  const tilstand = (c) => c.parring?.tilstand ?? null;
  const erBevist = (c) => tilstand(c) === 'bevist';
  // Har forbindelsen meldt sig: hilst, eller tavs i HILSEN_FRIST_MS siden aabningen (`since`)? En hilsen med `pairing` saetter `parring`
  // straks (modtag), alle andre saetter `harHilst` (index.js), saa en forbindelse uden nogen af dem har ikke hilst endnu.
  const harMeldtSig = (c) => Boolean(c.harHilst) || nu() - c.since > HILSEN_FRIST_MS;
  // Raekke 188 (port-hilsen): `parring` er ogsaa null for en NY forbindelse, hvis hilsen ikke er laest endnu. Den er ikke gammel, foer den
  // har meldt sig: foer da faar den ingen kommando (filtrer), og den meldes ikke som for gammel (afviste). Kaldet venter i sine genforsoeg.
  const erGammel = (c) => !c.parring && harMeldtSig(c);
  const erUparretKlar = (c) => TILSTANDE_UPARRET_KLAR.has(tilstand(c));
  // S6: parret med kode, dvs. brugeren har selv valgt profilen. En forbindelse, der parrede sig selv, er bevist, men ikke valgt.
  const erKodeparret = (c) => erBevist(c) && c.parring.via !== 'local';
  // P18: et lokalt forsoeg er i gang. Forbindelsen er stadig uparret og parringsklar (filtrer, afviste, skafPlads); kun pairing-needed venter.
  const lokaltIGang = (c) => erUparretKlar(c) && Boolean(c.parring.lokal) && !c.parring.lokalSlut && nu() - c.parring.lokalStart < LOKAL_VENT_MS;

  function send(conn, o) { try { conn.ws.send(JSON.stringify(o)); } catch {} }
  function luk(conn, grund, kode = 1008) {
    log(`Pairing connection closed: ${grund}`);
    // #159 (fund 4): grunden og lukkekoden bliver paa forbindelsen. Naar en afvist udvidelse forbinder igen og igen, er den ikke aaben, naar
    // et kald leder efter den; index.js laeser dem, naar soklen er lukket, og kan sige, at en udvidelse VAR der og blev afvist.
    conn.afvist = { grund, kode };
    ryd(conn);
    try { conn.ws.close(kode, grund.slice(0, 100)); } catch {}
  }
  function stopFrist(p) { if (p?.timer) { clearTimeout(p.timer); p.timer = null; } }
  function ryd(conn) {
    stopFrist(conn.parring);
    ventende.delete(conn);
  }
  function saetFrist(conn, ms, grund, kode = 1008, foerst = null) {
    const p = conn.parring;
    stopFrist(p);
    p.timer = setTimeout(() => { foerst?.(); luk(conn, grund, kode); }, ms);
    p.timer.unref?.();
  }
  // De 10 minutter, et menneske har til koden.
  const saetKodeFrist = (conn) => saetFrist(conn, parringFrist, 'no message for 10 minutes while waiting for a pairing code');
  // S7: den korte frist. Den saettes kun, naar `pair_pub` flytter forbindelsen ud af 'tilbudt', saa en gentaget `pair_pub` forlaenger intet.
  function saetLokalFrist(conn) {
    const p = conn.parring;
    p.lokalFrist = Math.min(lokalIgen * 2 ** (genforsoeg.get(p.instans) || 0), parringFrist);
    p.lokalFristTil = nu() + p.lokalFrist;
    saetFrist(conn, p.lokalFrist, 'the pairing without a code did not finish: connect again', 1013, () => {
      const antal = (genforsoeg.get(p.instans) || 0) + 1;
      genforsoeg.delete(p.instans);   // den nyeste staar bagest
      genforsoeg.set(p.instans, antal);
      if (genforsoeg.size > MAKS_GENFORSOEG) genforsoeg.delete(genforsoeg.keys().next().value);
    });
  }
  const haandtrykFelter = (p) => ({ serverId: p.serverId, port: p.port, instans: p.instans, nonceE: p.nonceE, nonceS: p.nonceS });

  /**
   * Loftet paa aabne parringstilbud (R1). Det gaelder KUN et nyt tilbud: en udvidelse, der har en noegle, naar aldrig hertil (den
   * faar en udfordring) og kan derfor ikke holdes ude af, at andre staar og venter paa en kode. Er loftet naaet, lukkes det
   * AELDSTE tilbud, der ikke har bedt om et bevis (1013: forbind igen), og det nye faar pladsen; er alle ved at faa et bevis, er det
   * den nye forbindelse, der lukkes. Et tilbud, hvis noeglepar lige er ved at blive lavet (`tilbyder`), taeller med, saa mange
   * samtidige hilsner ikke alle kan slippe forbi loftet. Synkron: tjek og pladsen er et enkelt trin.
   */
  function skafPlads(conn) {
    const taeller = () => [...ventende].filter((c) => c !== conn && (erUparretKlar(c) || c.parring.tilbyder));
    while (taeller().length >= maksTilbud) {
      const aeldst = taeller().filter((c) => !c.parring.tilbyder && tilstand(c) !== 'bevis-sendt')
        .sort((a, b) => a.parring.tilbudSeq - b.parring.tilbudSeq)[0];
      if (!aeldst) return false;
      luk(aeldst, 'a newer pairing offer took the place of this one', 1013);
    }
    return true;
  }

  // Tilbyder en parring: friske nonce og nogle, serverens offentlige noegle med. Bruges af en ukendt instans og efter no_key.
  async function tilbyd(conn) {
    const p = conn.parring;
    // 7.3: en server, der ikke maa lave nye parringer (Remote), tilbyder ingen: ingen noeglepar, ingen kode, intet pair_offer. Intet af
    // det, der allerede er gemt, roeres. Forbindelsen venter uden tilbud, indtil et menneske har parret fra en lokal server.
    if (!nyParring) {
      p.tilstand = 'uden-tilbud';
      saetFrist(conn, parringFrist, 'this server cannot pair: pair this Chrome profile from a local Browser MCP session');
      return;
    }
    if (!skafPlads(conn)) return luk(conn, 'too many connections are waiting to pair', 1013);
    p.tilbyder = true; p.tilbudSeq = ++tilbudTaeller;
    p.nonceS = P.lavNonce();
    try { p.noeglepar = await P.lavNoeglepar(); } finally { p.tilbyder = false; }
    p.kHs = null; p.kKey = null; p.pubE = null; p.forslag = null;
    p.tilstand = 'tilbudt';
    saetKodeFrist(conn);
    p.lokalStart ??= nu();
    send(conn, { type: 'pair_offer', v: P.PROTOKOL_VERSION, server_id: p.serverId, nonce_s: P.tilB64u(p.nonceS), pub_s: P.tilB64u(p.noeglepar.offentlig),
      ...(p.lokal ? { local: 1 } : {}) });
  }

  async function start(conn, msg, port) {
    const p = conn.parring;
    const instans = msg.instance, nonceE = P.fraB64u(msg.nonce_e, 16);
    if (!P.gyldigInstans(instans) || !nonceE) return luk(conn, 'the first message is not a valid pairing hello');
    const sid = lager.serverId();
    if (sid.fejl) {
      sidsteLagerFejl = { tekst: sid.fejl, tid: nu() };
      return luk(conn, sid.fejl, 1011);
    }
    sidsteLagerFejl = null;
    Object.assign(p, { serverId: sid.id, port, instans, nonceE });
    ventende.add(conn);
    // 7.3: en server, der ikke maa parre (Remote), gaar heller ikke den lokale vej: `erTilladt` og `lokalLaeser` kaldes aldrig.
    p.lokal = nyParring && msg.local === 1 && Boolean(lokalLaeser) && await erTilladt(conn.extensionId).catch(() => false);
    const n = lager.noegle(instans);
    p.kendtNoegle = n.K ? P.tilB64u(n.K) : null;   // the key at hello: a different one later is news (genaabnParrede)
    if (n.K) {
      p.via = n.via;
      p.nonceS = P.lavNonce();
      p.kKey = await P.importerK(n.K);   // 1.37 (row 9.5): kept until the extension has proven the key; the session key is derived from it then
      p.kHs = await P.afledHaandtryksnoegle(p.kKey);
      const macS = await P.serverBevis(p.kHs, haandtrykFelter(p));
      p.tilstand = 'auth-sendt';
      saetFrist(conn, authFrist, 'no answer to the challenge');
      send(conn, { type: 'auth', v: P.PROTOKOL_VERSION, server_id: p.serverId, nonce_s: P.tilB64u(p.nonceS), mac_s: P.tilB64u(macS) });
      return;
    }
    // Ingen noegle (eller en fil, der ikke er til at stole paa): en parring tilbydes. En gammel noegle bliver, til en ny er fuldfoert.
    await tilbyd(conn);
  }

  async function tjekAuth(conn, msg) {
    const p = conn.parring;
    const macE = P.fraB64u(msg.mac_e, 32);
    if (!macE) return luk(conn, 'the proof is not valid');
    if (!(await P.tjekUdvidelsesBevis(p.kHs, macE, haandtrykFelter(p)))) return luk(conn, 'the extension did not prove the key');
    // 1.37 (row 9.5): the session key of this connection, derived ONCE (its record of opened values lives as long as the key object does).
    // Only a connection that has proven the key has one: sessionsnoegle() answers null for every other.
    p.sess = await P.afledSessionsnoegle(p.kKey);
    p.kKey = null;
    p.tilstand = 'bevist';
    ryd(conn);
    genforsoeg.delete(p.instans);
    p.kHs = null;
    send(conn, { type: 'auth_ok' });
  }

  async function laegBevis(conn) {
    const p = conn.parring;
    p.lokalSlut = true;   // udvidelsen har faaet en kode: der er intet lokalt forsoeg at vente paa
    if (p.lokalFrist) { p.lokalFrist = null; p.lokalFristTil = 0; saetKodeFrist(conn); }   // S7: et menneske afbrydes ikke midt i koden. Kun én gang pr. forbindelse.
    const kode = udsteder.aktuel();
    if (!kode) { send(conn, { type: 'pair_refused', reason: 'no-code' }); return; }
    return sendBevis(conn, kode, P.MAERKE_PARRING, { kode });
  }

  /**
   * Den lokale vej (1.35.1): udvidelsen siger, at hemmeligheden til netop denne forbindelse ligger i dens lager. Den laeses dér og sendes
   * aldrig paa forbindelsen. `n` er forsoegets nummer og gentages, saa udvidelsen kan se bort fra et sent svar. Koden (udsteder) roeres ikke.
   */
  async function laegLokaltBevis(conn, msg) {
    const p = conn.parring;
    const n = Number.isInteger(msg.n) ? { n: msg.n } : {};
    p.forslag = null; p.tilstand = 'pub';   // et nyt forsoeg goer det forrige bevis vaerdiloest
    const nej = () => send(conn, { type: 'pair_refused', reason: 'local-not-found', ...n });
    if (!p.lokal || p.lokalSlut) return nej();
    p.lokaleForsoeg = (p.lokaleForsoeg || 0) + 1;
    if (p.lokaleForsoeg > MAKS_LOKALE_FORSOEG) { p.lokalSlut = true; return nej(); }   // ogsaa naar de forrige forsoeg blev overhalet
    const svar = await lokalLaeser({ extensionId: conn.extensionId, port: p.port, instans: p.instans,
      nonce: `${P.tilB64u(p.nonceE)}.${P.tilB64u(p.nonceS)}`, nu }).catch(() => null);
    if (conn.ws.readyState !== 1 || p.nyesteLokale !== msg) return;   // lukket, eller udvidelsen er allerede i gang med det naeste forsoeg
    const hemmelighed = svar?.ok ? svar.hemmelighed : null;
    if (!hemmelighed || brugteLokale.has(hemmelighed)) {
      log(`The local pairing attempt found no secret (${svar?.ok ? 'used before' : svar?.grund || 'error'}${svar?.before ? `, before that ${svar.before}` : ''}).`);
      if (p.lokaleForsoeg >= MAKS_LOKALE_FORSOEG) p.lokalSlut = true;
      return nej();
    }
    // Engangsbrugen saettes her, synkront og foer noget bevis findes: to forbindelser kan ikke begge bruge den.
    for (const [h, tid] of brugteLokale) if (nu() - tid > 2 * LOKAL_BEVIS_MS) brugteLokale.delete(h);
    brugteLokale.set(hemmelighed, nu());
    return sendBevis(conn, hemmelighed, P.MAERKE_PARRING_LOKAL, { lokal: true, tid: nu() }, { local: 1, ...n });
  }

  // Serverens bevis: noeglen udledes af `hemmelig` (koden eller den lokale hemmelighed) under vejens eget maerke. Serveren beviser foerst.
  async function sendBevis(conn, hemmelig, maerke, forslag, felterISvaret = {}) {
    const p = conn.parring;
    const felter = { ...haandtrykFelter(p), pubE: p.pubE, pubS: p.noeglepar.offentlig };
    const udskrift = P.parringsUdskrift(felter);
    let ecdh;
    try { ecdh = await P.ecdhHemmelighed(p.noeglepar.privat, p.pubE); } catch { return luk(conn, 'the public key is not valid'); }
    const K = await P.parringsNoegle(ecdh, hemmelig, udskrift, maerke);
    const hs = await P.afledHaandtryksnoegle(await P.importerK(K));
    const macS = await P.parMac(hs, P.ROLLE_PAR_SERVER, udskrift);
    p.forslag = { K, hs, udskrift, macS, ...forslag };
    p.tilstand = 'bevis-sendt';
    send(conn, { type: 'pair_proof', mac_s: P.tilB64u(macS), ...felterISvaret });
  }

  async function bekraeft(conn, msg) {
    const p = conn.parring, f = p.forslag;
    const macE = P.fraB64u(msg.mac_e, 32);
    if (!macE) return luk(conn, 'the proof is not valid');
    if (f.lokal) return bekraeftLokalt(conn, msg, f, macE);
    // Koden skal stadig leve og vaere den, beviset blev lavet med.
    if (udsteder.aktuel() !== f.kode) {
      p.tilstand = 'pub'; p.forslag = null;
      send(conn, { type: 'pair_refused', reason: 'code-expired' });
      return;
    }
    // N4: et forkert bevis lukker kun denne forbindelse. Koden lever videre, og et nyt kald giver den samme.
    if (!(await P.tjekParMac(f.hs, macE, P.ROLLE_PAR_UDVIDELSE, f.udskrift, f.macS))) return luk(conn, 'the pairing proof is wrong');
    // Koden bruges nu, synkront: to forbindelser kan ikke begge faa den.
    if (!udsteder.brug(f.kode)) {
      p.tilstand = 'pub'; p.forslag = null;
      send(conn, { type: 'pair_refused', reason: udsteder.aktuel() ? 'code-expired' : 'code-used' });
      return;
    }
    if (!(await fuldfoer(conn, f, macE, 'code'))) return;
    // N7: koden er brugt. De andre ventende parringer faar besked, og de kan proeve igen med en ny kode. Kun en forbindelse, der har
    // faaet et bevis (bevis-sendt), gaar tilbage til 'pub'; et tilbud, der endnu ingen offentlig noegle har (tilbudt), bliver, hvad
    // det er (R3: ellers ignoreres dets pair_pub, og dets naeste pair_ready ender i «internal error»). Et lokalt forsoeg har intet med
    // koden at goere og fortsaetter, ogsaa naar dets opslag har varet laengere, end et kald venter paa det (nyesteLokale uden lokalSlut).
    for (const c of ventende) {
      if (c === conn || !erUparretKlar(c) || lokaltIGang(c) || c.parring.forslag?.lokal || (c.parring.nyesteLokale && !c.parring.lokalSlut)) continue;
      if (tilstand(c) === 'bevis-sendt') { c.parring.tilstand = 'pub'; c.parring.forslag = null; }
      send(c, { type: 'code_used' });
    }
  }

  // Den lokale vejs egen gren: en levende kode bruges ikke, proeves ikke og udloeses ikke, og de andre forbindelser faar ingen besked.
  async function bekraeftLokalt(conn, msg, f, macE) {
    const p = conn.parring;
    if (nu() - f.tid > LOKAL_BEVIS_MS) {
      p.tilstand = 'pub'; p.forslag = null;
      send(conn, { type: 'pair_refused', reason: 'local-not-found' });
      return;
    }
    stopFrist(p);   // S7: herfra ender forbindelsen bevist eller lukket, saa den korte frist maa ikke lukke den, mens noeglen gemmes
    if (!(await P.tjekParMac(f.hs, macE, P.ROLLE_PAR_UDVIDELSE, f.udskrift, f.macS))) return luk(conn, 'the pairing proof is wrong');
    // S6: erstatter parringen en, brugeren lavede med en kode, er det stadig den profil, brugeren valgte. Har serveren selv mistet
    // noeglen, er det udvidelsen, der husker det (`via` i pair_confirm); den er bevist nu.
    const gammel = lager.noegle(p.instans);
    const via = gammel.K ? gammel.via : msg.via === 'code' ? 'code' : 'local';
    await fuldfoer(conn, f, macE, via);
  }

  async function fuldfoer(conn, f, macE, via) {
    const p = conn.parring;
    const gemt = lager.gemParring(p.instans, f.K, via);
    if (!gemt.ok) {
      log(`The pairing could not be saved: ${gemt.aarsag}`);
      send(conn, { type: 'pair_refused', reason: 'store-failed' });
      luk(conn, 'the pairing could not be saved', 1011);
      return false;
    }
    const macOk = await P.parMac(f.hs, P.ROLLE_PAR_KVITTERING, f.udskrift, f.macS, macE);
    p.sess = await P.afledSessionsnoegle(await P.importerK(f.K));   // 1.37 (row 9.5): as in tjekAuth
    p.tilstand = 'bevist';
    p.via = via;
    p.forslag = null;
    ryd(conn);
    genforsoeg.delete(p.instans);
    send(conn, { type: 'pair_ok', mac_ok: P.tilB64u(macOk) });
    log(`Paired the extension instance ${p.instans}${f.lokal ? ' without a code' : ''}.`);
    return true;
  }

  async function trin(conn, msg, port, videre) {
    const p = conn.parring;
    // Efter beviset er det de gamle beskeder igen (fuld hilsen, aftryk, svar). En fuld hilsen skal baere samme instans.
    // Raekke 188: en BEVIST forbindelses besked, der allerede er modtaget, behandles ogsaa, selv om forbindelsen lukker imens. Beskederne
    // staar i koeen (p.koe), og kommer en besked og klientens lukkeramme i samme stykke, er soklen CLOSING, naar koeen naar beskeden. Det
    // ramte `terminate`: udvidelsen sender den og kalder straks ws.close(), og serveren slap aldrig porten. Beskeden er modtaget fra en
    // forbindelse, der HAR bevist noeglen; at den lukker bagefter, goer den ikke mindre aegte. Her sendes intet til soklen (videre
    // svarer ikke paa den), og haandtrykkets egne trin (nedenfor) er ikke naaet.
    if (p.tilstand === 'bevist') {
      if (msg.type === 'hello' && !conn.harHilst && msg.instance !== p.instans) return luk(conn, 'the full hello names another installation');
      return videre(msg);
    }
    // Alle andre tilstande taber beskeden, naar soklen ikke er aaben. Det er linjens egentlige opgave, og den bliver: et haandtryk, der
    // er halvt lukket, maa ikke fortsaette. pair_confirm fra en forbindelse, der allerede gik, ville bruge den ene kode og skrive en
    // noegle, udvidelsen aldrig faar at vide om (og erstatte en gammel); en hilsen ville starte et haandtryk (noegler, frist, plads i
    // `ventende`) med en sokkel, der ikke kan svare; pair_ready og auth_e ville rykke en doed forbindelse frem. Intet af det er noget
    // at vinde for en forbindelse, der er vaek, og udvidelsen gentager det paa den naeste (den gemmer foerst noeglen efter kvitteringen).
    if (conn.ws.readyState !== 1) return;
    switch (msg.type) {
      case 'hello':
        if (p.tilstand === 'ny') {
          if (msg.pairing !== 1) return luk(conn, 'this pairing version is not supported');
          return start(conn, msg, port);
        }
        return;   // en anden hilsen midt i haandtrykket er ikke en del af det
      case 'auth_e':
        if (p.tilstand === 'auth-sendt') return tjekAuth(conn, msg);
        return;
      case 'no_key':
        // N1: udvidelsen har ingen noegle til dette server-id. Instansen regnes for uparret paa banen og faar et tilbud. Intet slettes.
        if (p.tilstand === 'auth-sendt') return tilbyd(conn);
        return;
      case 'pair_pub': {
        if (p.tilstand !== 'tilbudt') return;
        const pubE = P.fraB64u(msg.pub_e, 65);
        if (!pubE || pubE[0] !== 4) return luk(conn, 'the public key is not valid');
        p.pubE = pubE; p.tilstand = 'pub';
        if (msg.local !== 1) p.lokalSlut = true;   // udvidelsen forsoeger ikke lokalt (fx efter «Remove»): koden gives med det samme
        else if (p.lokal) saetLokalFrist(conn);   // S7
        return;
      }
      case 'pair_ready':
        if (p.tilstand === 'pub' || p.tilstand === 'bevis-sendt') return msg.local === 1 ? laegLokaltBevis(conn, msg) : laegBevis(conn);
        return;
      case 'pair_confirm':
        if (p.tilstand === 'bevis-sendt') return bekraeft(conn, msg);
        return;
      default:
        return;   // intet andet gaar igennem, foer forbindelsen er bevist: ingen kommandosvar, ingen terminate, ingen hilsen
    }
  }

  return {
    lager,
    kodeudsteder: udsteder,
    erBevist, erGammel, erUparretKlar, harMeldtSig, erKodeparret, lokaltIGang,

    /** 1.37 (row 9.5): the session key of a connection that has proven the key, else null. A value is only ever opened with this key. */
    sessionsnoegle(conn) { return conn && conn.parring && conn.parring.tilstand === 'bevist' ? conn.parring.sess || null : null; },

    /** Den gamle besked-vej (videre) eller haandtrykket: alt paa en forbindelse koeres efter hinanden. */
    modtag(conn, msg, port, videre) {
      if (!conn.parring) {
        if (!(msg.type === 'hello' && !conn.harHilst && msg.pairing !== undefined && msg.pairing !== null)) return videre(msg);
        conn.parring = { tilstand: 'ny', koe: Promise.resolve(), timer: null };
      }
      const p = conn.parring;
      if (msg.type === 'pair_ready' && msg.local === 1) p.nyesteLokale = msg;   // laegges foer koeen: et opslag, der er overhalet, kan se det
      p.koe = p.koe.then(() => trin(conn, msg, port, videre)).catch((e) => {
        log(`Pairing error: ${e?.message || e}`);
        luk(conn, 'internal error in the pairing handshake', 1011);
      });
    },

    /** Forbindelsen er lukket. */
    lukket(conn) { ryd(conn); },

    /**
     * Gaten (liveConnections): kun beviste forbindelser, og gamle (uden `pairing`), saa laenge maskinen ikke har fuldfoert en parring
     * OG ingen uparret, parringsklar forbindelse staar paa banen (den gaar forud for en gammel, N3). Flaget laeses ved hvert kald.
     * En forbindelse, der ikke har hilst endnu, kommer ikke igennem (erGammel): den kan vaere en 1.35-udvidelse om et oejeblik.
     */
    filtrer(aabne) {
      const flag = lager.maskinenHarParret();
      const uparret = aabne.some(erUparretKlar);
      return aabne.filter((c) => erBevist(c) || (erGammel(c) && !flag && !uparret));
    },

    /**
     * Gamle forbindelser, der er afvist af gaten, og som en agent derfor ikke kan bruge (efter en fuldfoert parring eller foran en uparret).
     * En forbindelse, der ikke har hilst endnu, er ikke med: den er ikke afvist, den er ukendt (kaldet venter i stedet for at svare
     * extension-too-old-to-pair).
     */
    afviste(aabne) {
      const flag = lager.maskinenHarParret();
      const uparret = aabne.some(erUparretKlar);
      return flag || uparret ? aabne.filter(erGammel) : [];
    },

    uparredeKlare(aabne) { return aabne.filter(erUparretKlar); },

    /** 7.3: uparrede forbindelser, som denne server ikke maa parre (nyParring: false). */
    udenTilbud(aabne) { return aabne.filter((c) => tilstand(c) === 'uden-tilbud'); },

    /**
     * 7.3: en forbindelse uden tilbud, hvis installation en lokal server har parret imens, lukkes med 1013: udvidelsen forbinder igen og
     * beviser noeglen. Kun en ANDEN noegle end ved hilsenen taeller (efter no_key ville kaldene ellers lukke og forbinde i ring). Ikke
     * `luk`: forbindelsen er ikke afvist. Intet parres, ingen kode, og kun vores eget noeglelager laeses.
     */
    genaabnParrede(aabne) {
      for (const c of aabne) {
        if (tilstand(c) !== 'uden-tilbud') continue;
        const { K } = lager.noegle(c.parring.instans);
        if (!K || P.tilB64u(K) === c.parring.kendtNoegle) continue;
        ryd(c);
        try { c.ws.close(1013, 'this installation has been paired: connect again'); } catch {}
      }
    },

    /** S7: om saa mange sekunder forbinder udvidelsen igen og proever selv. 0, naar ingen kort frist loeber (fx efter «Remove»). */
    proeverSelvOm(aabne) {
      const rest = aabne.filter(erUparretKlar).map((c) => (c.parring.lokalFristTil || 0) - nu()).filter((ms) => ms > 0);
      return rest.length ? Math.ceil(Math.min(...rest) / 1000) : 0;
    },

    /** Koden til agentens svar (10 minutter, samme kode, indtil den er brugt). */
    kodeTilKald() {
      if (!nyParring) return null;
      const { kode, udloebMs } = udsteder.udsted();
      return { kode, tekst: P.formaterKode(kode), sekunder: Math.max(1, Math.ceil((udloebMs - nu()) / 1000)) };
    },

    /** Hvorfor et haandtryk ikke kunne gennemfoeres (lageret er ikke til at bruge), hvis det skete inden for det sidste minut. */
    lagerFejl() { return sidsteLagerFejl && nu() - sidsteLagerFejl.tid < 60000 ? sidsteLagerFejl.tekst : null; },
    ventendeAntal() { return ventende.size; },
  };
}
