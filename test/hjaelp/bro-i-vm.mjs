/**
 * #188 (del 2b): den AEGTE offscreen.js i en VM, med husets falske `chrome`, en falsk IndexedDB og - efter valg - enten den aegte
 * serverside af haandtrykket (mcp-server/parring.js, i processen) eller en aegte WebSocket mod en aegte server.
 *
 * Intet i udvidelsen er proevet af: scriptet er byte for byte det, der indlaeses i Chrome. Det eneste, selen goer, er at give det de globale
 * navne, et offscreen-dokument har (WebSocket, fetch, indexedDB, navigator.storage, chrome.runtime), og at lade `import()` virke i VM'en, saa
 * parring-protokol.js hentes af det samme sted som i Chrome.
 *
 * Et offscreen-dokument har KUN chrome.runtime. Selen giver ikke mere, ellers maaler den et produkt, der ikke findes (se parring.test.mjs).
 */
import { readFileSync, mkdtempSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createContext, runInContext, constants } from 'node:vm';
import { after } from 'node:test';
import { FalskIDB } from './falsk-idb.mjs';
import { lavParring, lavLager } from '../../mcp-server/parring.js';
import { WebSocket as RaaWebSocket, vent, venteTil } from './falsk-udvidelse.mjs';
import * as P from '../../extension/parring-protokol.js';

export { vent, venteTil, FalskIDB, P };
export const ROD = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const UDV_ID = 'a'.repeat(32);
export const INSTANS = '0123456789abcdef';
const BRO_VERSION = '1.35.0';   // `?v=` i dokumentets adresse
export const ADRESSE = `?v=${BRO_VERSION}&i=${INSTANS}&p=arbejde`;
// Baggrundens og popuppens afsendere, som Chrome giver dem til en lytter i broen.
export const BAGGRUND = Object.freeze({ id: UDV_ID, url: `chrome-extension://${UDV_ID}/background.js` });
export const POPUP = Object.freeze({ id: UDV_ID, url: `chrome-extension://${UDV_ID}/popup.html` });
export const ADRESSE_PORTE = `?v=${BRO_VERSION}&i=${INSTANS}&p=arbejde&porte=19001-19005`;

// Det, scriptet laver (objekter, lister), har VM'ens egne prototyper. En kopi gennem JSON giver almindelige objekter, som deepEqual kan sammenligne.
const normaliser = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

const mapper = [];
after(() => {
  // Kun mapper, denne fil selv har lavet, og kun efter et tjek af mappens eget navn: aldrig en forfader, aldrig en faelles mappe.
  for (const d of mapper) if (/\/bmcp-2b-[A-Za-z0-9]+$/.test(d)) { try { rmSync(d, { recursive: true, force: true }); } catch {} }
});
export function nyMappe() {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), 'bmcp-2b-')));
  mapper.push(d);
  return d;
}

// ── En server i processen: den aegte serverside af haandtrykket, med en egen noeglemappe ──────────────────────────────────────────

/**
 * En aegte `lavParring` (mcp-server/parring.js) med en egen midlertidig noeglemappe, tilsluttet udvidelsens sokler. Det er serverens
 * kode, ikke en efterligning: auth, pair_offer, pair_proof, pair_ok og code_used kommer fra den.
 */
export function lavServerProces({ mappe = nyMappe(), parring = null } = {}) {
  const lager = lavLager({ mappe: join(mappe, '.browser-mcp') });
  const par = parring || lavParring({ lager });
  const forbindelser = [];
  const proces = {
    mappe, lager, parring: par, forbindelser, udgaaende: null,
    /** Koden til agentens svar, som `pairing-needed` giver den. */
    kode: () => par.kodeTilKald(),
    serverId: () => lager.serverId().id,
    /** Tilslutter en udvidelses-sokkel til denne server. `port` er den, serveren lytter paa (staar i dens beviser). */
    tilslut(sokkel, port = sokkel.port) {
      const conn = { ws: null, harHilst: false, parring: null, hilsner: [], fik: [], svar: [], kode: null };
      conn.ws = {
        get readyState() { return sokkel.readyState === 1 ? 1 : 3; },
        send: (t) => {
          let m = JSON.parse(t);
          // En proeve kan roere ved det, serveren sender (en forkert kvittering, et aendret bevis), eller smide det vaek.
          if (proces.udgaaende) { m = proces.udgaaende(conn, m); if (m === null || m === undefined) return; }
          sokkel.fraServer(m);
        },
        close: () => sokkel.lukFraServer(),
      };
      const videre = (msg) => {
        conn.fik.push(msg);
        if (msg.type === 'hello') { conn.hilsner.push(msg); conn.harHilst = true; }
        else if (msg.type === 'kode') conn.kode = msg.kode;
        else if (msg.id !== undefined) conn.svar.push(msg);
      };
      conn.modtag = (msg) => par.modtag(conn, msg, port, videre);
      forbindelser.push(conn);
      sokkel.server = conn;
      return conn;
    },
    lukket: (conn) => par.lukket(conn),
    /** Serveren sender en kommando til en forbindelse. */
    sendKommando: (conn, o) => conn.ws.send(JSON.stringify(o)),
  };
  return proces;
}

// ── Sokkelen, som udvidelsen ser den ──────────────────────────────────────────────────────────────────────────────────────────

export class Sokkel {
  constructor(url) {
    this.url = url;
    this.port = Number(url.split(':').pop());
    this.readyState = 0;
    this.sendt = [];       // alt udvidelsen har sendt (JSON)
    this.mod = [];         // alt serveren har sendt
    this.server = null;    // serverens forbindelse, hvis en er tilsluttet
    this.proces = null;
    this.kae = Promise.resolve();
  }
  send(d) {
    const m = JSON.parse(d);
    this.sendt.push(m);
    if (this.server) this.proces.leverTilServer(this, m);
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    if (this.proces) this.proces.lukket(this.server);
    this.onclose?.();
  }
  // Serveren sender en besked: den naar udvidelsen asynkront og i orden, som over en rigtig forbindelse.
  fraServer(msg) {
    this.mod.push(msg);
    this.kae = this.kae.then(() => new Promise((ok) => setTimeout(ok, 0))).then(() => (this.readyState === 1 ? this.onmessage?.({ data: JSON.stringify(msg) }) : null));
    return this.kae;
  }
  lukFraServer() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.();
  }
}
Sokkel.CONNECTING = 0; Sokkel.OPEN = 1; Sokkel.CLOSING = 2; Sokkel.CLOSED = 3;

// ── En aegte WebSocket med browserens overflade (til proeven mod en aegte server) ─────────────────────────────────────────────

export function aegteWebSocket(udvidelsesId = UDV_ID) {
  return class BrowserWebSocket {
    constructor(url) {
      this.ws = new RaaWebSocket(url, { origin: `chrome-extension://${udvidelsesId}` });
      this.ws.on('open', () => this.onopen?.());
      this.ws.on('message', (d) => this.onmessage?.({ data: String(d) }));
      this.ws.on('close', () => this.onclose?.());
      this.ws.on('error', () => this.onerror?.());
    }
    get readyState() { return this.ws.readyState; }
    send(d) { this.ws.send(d); }
    close() { try { this.ws.close(); } catch {} }
    terminate() { try { this.ws.terminate(); } catch {} }
  };
}

// ── Broen ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * @param {object} [o]
 * @param {string} [o.search]   dokumentets adresse (?v=...&i=...&p=...&porte=...)
 * @param {FalskIDB} [o.idb]    udvidelsens lager; to broer kan dele det (et genskabt dokument beholder sine noegler)
 * @param {boolean} [o.aegte]   en aegte WebSocket, aegte fetch og aegte timere (mod en aegte server)
 * @param {Function} [o.kommandoSvar]  hvad baggrunden svarer paa en mcp_command
 * @param {Function} [o.identitetSvar]  hvad baggrunden svarer paa bmcp_identitet, som broen selv spoerger om ved opstart (1.35.1). Som standard
 *        svarer den med broens egen version: en baggrund, der er lige saa ny som broen, og broen genindlaeser ikke udvidelsen
 * @param {boolean|null} [o.persist]   svaret fra navigator.storage.persist() (null: kaster)
 * @param {Function} [o.probe]  svar paa en probe: (port) => status eller kast
 * @param {object} [o.filForsinkelse]  { 'parring-protokol.js': ms | loefte }: hvor laenge hentningen af en kodefil (aftrykket) tager, eller et loefte, den venter paa
 * @param {string[]} [o.filFejler]     kodefiler, hvis hentning fejler (aftrykket kan saa aldrig regnes)
 * @param {object} [o.globale]   flere globale navne til dokumentet (#133: WebCodecs, performance, laerred), som en proeve selv efterligner
 */
export function lavBro({ search = ADRESSE, id = UDV_ID, idb = new FalskIDB(), aegte = false, kommandoSvar = () => ({ ok: true, via: 'proeve' }),
  identitetSvar = () => ({ ok: true, instance: INSTANS, profile: 'arbejde', kode: new URLSearchParams(search).get('v') || undefined }),
  persist = true, probe = null, filForsinkelse = {}, filFejler = [], globale = {} } = {}) {
  const sokler = [];
  const lyttere = [];
  const tilBaggrund = [];
  const logs = [];
  const intervaller = [];
  const proceser = new Map();      // port -> serverproces, som en ny sokkel paa porten tilsluttes automatisk
  const persistKald = [];
  const b = { sokler, lyttere, tilBaggrund, logs, idb, persistKald, proceser, probeAktiv: false };

  const aabnSokkel = async (s) => {
    if (s.proces) s.proces.tilslut(s, s.port);
    s.readyState = 1;
    await s.onopen();
  };
  const WS = aegte ? aegteWebSocket(id) : function (url) {
    const s = new Sokkel(url);
    sokler.push(s);
    const p = proceser.get(s.port);
    if (p) { s.proces = p; }
    // En sokkel, scanneren selv opretter (scanPorts -> tryConnect), aabnes af selen, naar `autoAabn` er sat.
    if (b.autoAabn) setTimeout(() => { aabnSokkel(s).catch(() => {}); }, 0);
    return s;
  };
  WS.CONNECTING = 0; WS.OPEN = 1; WS.CLOSING = 2; WS.CLOSED = 3;

  const stille = { log() {}, warn(...a) { logs.push(['warn', a.join(' ')]); }, error() {}, debug() {} };
  const hentFil = async (u) => {
    const m = /^chrome-extension:\/\/[^/]+\/(.+)$/.exec(String(u));
    if (m) return { arrayBuffer: async () => { if (filFejler.includes(m[1])) throw new Error('the file could not be fetched'); const f = filForsinkelse[m[1]]; if (f) await (typeof f === 'number' ? new Promise((ok) => setTimeout(ok, f)) : f); const bytes = readFileSync(join(ROD, 'extension', m[1])); return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); } };
    throw new Error('ingen server');
  };
  const ctx = {
    console: aegte ? { log() {}, warn: stille.warn, error() {}, debug() {} } : stille,
    setTimeout: (f, ms, ...a) => { const t = setTimeout(f, ms, ...a); t.unref?.(); return t; },
    clearTimeout,
    setInterval: aegte ? (f, ms) => { const t = setInterval(f, ms); t.unref?.(); intervaller.push(t); return t; } : () => 0,
    clearInterval,
    URL, URLSearchParams, JSON, Promise, Uint8Array, Array, Error, String, Boolean, WeakSet, WeakMap, Map, Set, Object, Number, Date, Math, AbortSignal,
    location: { search },
    WebSocket: WS,
    fetch: async (u, opt) => {
      if (/^chrome-extension:/.test(String(u))) return hentFil(u);
      const m = /^http:\/\/127\.0\.0\.1:(\d+)\//.exec(String(u));
      if (m && probe && b.probeAktiv) return { status: await probe(Number(m[1])) };
      if (aegte) return fetch(u, opt);
      throw new Error('ingen server');
    },
    crypto: globalThis.crypto,
    indexedDB: idb,
    navigator: { storage: { persist: async () => { persistKald.push(Date.now()); if (persist === null) throw new Error('no persist'); return persist; } } },
    chrome: {
      // ⛔ KUN runtime: et offscreen-dokument har ikke andet (se parring.test.mjs).
      runtime: {
        id, getURL: (f) => `chrome-extension://${id}/${f}`,
        sendMessage: async (m) => {
          tilBaggrund.push(normaliser(m));
          if (m && m.type === 'mcp_command') return kommandoSvar(m);
          if (m && m.type === 'bmcp_identitet') return identitetSvar(m);
          return { ok: true };
        },
        onMessage: { addListener: (f) => lyttere.push(f) },
      },
    },
  };
  Object.assign(ctx, globale);
  ctx.globalThis = ctx;
  createContext(ctx);
  const fil = join(ROD, 'extension', 'offscreen.js');
  runInContext(readFileSync(fil, 'utf8'), ctx, { filename: fil, importModuleDynamically: constants.USE_MAIN_CONTEXT_DEFAULT_LOADER });
  Object.assign(b, { ctx });
  // Scriptets egen scanning ved indlaesning goer sine probes SYNKRONT (foer denne linje), og de faar intet svar: en proeve, der vil have
  // scanneren i gang, faar den, naar den selv kalder scanPorts (eller broen goer det). Ellers lavede indlaesningen sokler paa alle portene,
  // som proeven ikke selv havde aabnet.
  b.probeAktiv = true;

  // Interne navne, som scriptet selv har (const paa topniveau er synlige for et senere script i samme kontekst).
  const indre = (navn) => runInContext(navn, ctx);
  Object.assign(b, {
    kort: () => indre('connections'),
    forb: (ws) => indre('forb').get(ws),
    stop() { for (const t of intervaller) clearInterval(t); },

    /** Binder en server-proces til en port: en sokkel paa den port tilsluttes den. */
    server(port, proces) { proces.leverTilServer = (sokkel, msg) => { sokkel.server.modtag(msg); }; proceser.set(port, proces); return proces; },

    /** Aabner en forbindelse til porten, som scanneren goer: tryConnect, aaben sokkel, og onopen koerer. Giver sokkelen. */
    async aabn(port, proces = null) {
      if (proces) { proces.leverTilServer = (sokkel, msg) => { sokkel.server.modtag(msg); }; proceser.set(port, proces); }
      ctx.tryConnect(port);
      const s = sokler.at(-1);
      await aabnSokkel(s);
      return s;
    },
    /** En besked til lytterne, fra en bestemt afsender. Giver det foerste svar (eller undefined, hvis ingen svarer inden for `ms`). */
    svar(msg, afsender, ms = 400) {
      return new Promise((ok) => {
        let faerdig = false;
        const slut = (r) => { if (!faerdig) { faerdig = true; ok(normaliser(r)); } };
        for (const fn of lyttere) { try { fn(msg, afsender, slut); } catch (e) { slut({ kast: String(e?.message || e) }); } }
        setTimeout(() => slut(undefined), ms);   // ikke unref: et svar, der udebliver, skal ikke lade processen gaa ned midt i en proeve
      });
    },
    /** Det, popuppen faar at vide: en bmcp_bro_parring-besked fra baggrunden. */
    // Fra baggrunden venter den paa SVARET (op til 30 s; den giver det foerste svar, saa en hurtig maskine ikke venter): paa en travl maskine tog et
    // status-svar over 400 ms, og proeven fik `undefined` («Cannot read properties of undefined (reading 'venter')»). En afsender, der IKKE er baggrunden,
    // skal slet ikke svares: der er 400 ms nok til at se, at der intet kommer.
    op(op, ekstra = {}, afsender = BAGGRUND, ms = afsender === BAGGRUND ? 30000 : 400) { return b.svar({ type: 'bmcp_bro_parring', op, ...ekstra }, afsender, ms); },
    status: () => b.op('status'),
    /** Hvad der blev sendt til baggrunden af en bestemt slags. */
    sendt(type) { return tilBaggrund.filter((m) => m?.type === type); },
  });
  return b;
}

/** En installations noegle til et server-id, lagt i lageret som udvidelsen selv lagger den: en ikke-udtraekkelig HKDF-grundnoegle. */
export async function saetNoegle(idb, serverId, K = P.tilfaeldige(32), { senest = Date.now(), oprettet = senest } = {}) {
  const k = await P.importerK(K);
  idb.saet('bmcp-parring', 'noegler', 'serverId', { serverId, k, oprettet, senest });
  return K;
}

/** Den fulde vej: serveren parrer med en udvidelse (koden indtastes), og forbindelsen er bevist. Giver { b, proces, s, conn }. */
export async function parretBro({ port = 19001, bro = null, proces = null } = {}) {
  const b = bro || lavBro();
  const pr = proces || lavServerProces();
  const s = await b.aabn(port, pr);
  await venteTil(() => s.mod.some((m) => m.type === 'pair_offer'));
  await venteTil(() => s.sendt.some((m) => m.type === 'pair_pub'));
  const kode = pr.kode();
  const r = await b.op('kode', { kode: kode.tekst });
  if (!r?.ok) throw new Error('koden blev ikke modtaget: ' + JSON.stringify(r));
  await venteTil(() => b.forb(s)?.tilstand === 'bevist', 5000);
  return { b, proces: pr, s, conn: s.server, kode };
}
