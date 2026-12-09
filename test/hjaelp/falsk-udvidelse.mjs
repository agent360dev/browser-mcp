/**
 * #188 (del 2a): en FALSK udvidelse til serverproeverne. Raa WebSocket med en forfalsket chrome-extension-Origin, der taler
 * parringens protokol med SAMME modul, udvidelsen skal bruge (extension/parring-protokol.js).
 *
 * `auto: true` (standard) goer det, en rigtig udvidelse goer (4.2 og 4.4): tjekker serverens bevis med den port, DEN forbandt til,
 * svarer auth_e, eller no_key, hvis den ingen noegle har; svarer paa et parringstilbud med sin offentlige noegle; og naar koden
 * er indsat (`indsaetKode`), tjekker den serverens bevis og svarer, og gemmer noeglen efter kvitteringen. `auto: false` er en raa
 * sokkel, der kun optager, og som proeven selv kan sende vilkaarlige beskeder paa (`send`).
 *
 * Den ENGELSKE forskerproeve (en udvidelsesside, der afviser en falsk server) bygges i 2b mod den rigtige offscreen.js; her proeves,
 * hvad serveren goer, og at et bevis fra en falsk server eller en mellemmand ikke kan tjekkes af en udvidelse med protokolmodulet.
 */
import { createRequire } from 'node:module';
import { after } from 'node:test';
import * as P from '../../extension/parring-protokol.js';

export const WebSocket = createRequire(new URL('../../mcp-server/package.json', import.meta.url))('ws');
export const WebSocketServer = WebSocket.WebSocketServer;
export const vent = (ms) => new Promise((ok) => setTimeout(ok, ms));

const aabne = new Set();
after(() => { for (const x of aabne) { try { x.terminate?.(); x.close?.(); } catch {} } aabne.clear(); });

// En ventetid er en grænse for at noget SKER (en besked, en lukning): en groen proeve venter ikke laengere, end det tager. 5 s var for lidt, naar den aegte
// server er en egen proces paa en maskine med load 80-150 (MAALT 1/12); proever, der skal se, at noget IKKE sker, venter ikke paa den (de har egne, faste vinduer).
export async function venteTil(f, ms = 30000, trin = 15) {
  const t0 = Date.now();
  for (;;) {
    const v = f();
    if (v) return v;
    if (Date.now() - t0 > ms) return v;
    await vent(trin);
  }
}

export class FalskUdvidelse {
  constructor({ port, instans = '0123456789abcdef', id = 'a'.repeat(32), noegler = new Map(), auto = true, profil = null, version = '1.35.0',
    fuldHilsen = true, afbrydEfterConfirm = false, portSomJeg = null, origin = undefined, svar = () => ({ ok: true }) } = {}) {
    Object.assign(this, { port, instans, id, noegler, auto, profil, version, fuldHilsen, afbrydEfterConfirm, svarKommando: svar });
    this.portSomJeg = portSomJeg ?? port;   // den port, SIDEN SELV mener at have forbundet til (en videresendt port er en anden)
    this.origin = origin === undefined ? `chrome-extension://${id}` : origin;
    this.mod = [];            // alt, serveren har sendt (JSON)
    this.kommandoer = [];     // de beskeder, der var kommandoer (har `method`)
    this.lukketMed = null;
    this.bevist = false;      // serveren har bevist sig og beviset er godkendt af serveren: auth_ok eller pair_ok
    this.parret = false;      // en parring er fuldfoert hos begge sider
    this.afvistServer = null; // grunden, hvis udvidelsen afviste serverens bevis
    this.forkertBevis = false;
    this.kode = null;
    this._kae = Promise.resolve();
  }

  async forbind() {
    const ws = this.ws = new WebSocket(`ws://127.0.0.1:${this.port}`, this.origin === null ? {} : { origin: this.origin });
    aabne.add(ws);
    ws.on('error', () => {});
    ws.on('close', (kode, grund) => { this.lukketMed = { kode, grund: String(grund) }; });
    ws.on('message', (d) => {
      let m; try { m = JSON.parse(String(d)); } catch { return; }
      this.mod.push(m);
      if (m && m.method) {
        this.kommandoer.push(m);
        // 4.4: en kommando, der kommer foer serveren har bevist sig (og er bevist), udfoeres aldrig. Den noteres, men besvares ikke.
        if (this.auto && this.bevist) { try { ws.send(JSON.stringify({ id: m.id, result: this.svarKommando(m) })); } catch {} }
        return;
      }
      if (this.auto) this._kae = this._kae.then(() => this.haandter(m)).catch((e) => { this.fejl = e; });
    });
    await new Promise((ok, fejl) => {
      const t = setTimeout(() => fejl(new Error(`port ${this.port} aabnede ikke inden for 5 s`)), 5000);
      ws.once('open', () => { clearTimeout(t); ok(); });
      ws.once('error', (e) => { clearTimeout(t); fejl(e); });
      ws.once('unexpected-response', (_q, r) => { clearTimeout(t); fejl(new Error(`afvist med ${r.statusCode}`)); });
    });
    return this;
  }

  send(o) { this.ws.send(typeof o === 'string' ? o : JSON.stringify(o)); }
  get aaben() { return this.ws?.readyState === 1; }
  luk() { try { this.ws.terminate(); } catch {} }

  /** Den foerste hilsen: kun pairing, instance og nonce_e (3.2: og intet andet). */
  hilsen(ekstra = {}, nonceE = null) {
    this.nonceE = nonceE || P.lavNonce();
    this.send({ type: 'hello', pairing: 1, instance: this.instans, nonce_e: P.tilB64u(this.nonceE), ...ekstra });
    return this;
  }
  /** Den fulde hilsen, foerst naar serveren er bevist (og har bevist sig). */
  fuldHello(ekstra = {}) {
    this.send({ type: 'hello', extensionId: this.id, version: this.version, name: null, kode: null, instance: this.instans, profile: this.profil,
      dialog_leave_page: true, batch_safe: true, ...ekstra });
  }

  /** Brugeren indsaetter koden i popuppen: udvidelsen siger pair_ready. */
  indsaetKode(tekst) {
    this.kode = P.normaliserKode(tekst);
    if (!this.kode) throw new Error('not a code');
    this.send({ type: 'pair_ready' });
  }

  async ventPaa(naar, ms = 30000) {
    const pred = typeof naar === 'string' ? (m) => m.type === naar : naar;
    const m = await venteTil(() => this.mod.find(pred), ms);
    if (!m) throw new Error(`ventede forgaeves paa ${typeof naar === 'string' ? naar : 'en besked'}; modtaget: ${this.mod.map((x) => x.type || (x.method && 'cmd:' + x.method)).join(', ') || '(intet)'}`);
    return m;
  }
  antal(type) { return this.mod.filter((m) => m.type === type).length; }

  felter(nonceS, serverId) { return { serverId, port: this.portSomJeg, instans: this.instans, nonceE: this.nonceE, nonceS }; }

  async haandter(m) {
    switch (m.type) {
      case 'auth': {
        const nonceS = P.fraB64u(m.nonce_s, 16), macS = P.fraB64u(m.mac_s, 32);
        const K = this.noegler.get(m.server_id);
        if (!K) { this.send({ type: 'no_key' }); return; }
        const hs = await P.afledHaandtryksnoegle(await P.importerK(K));
        if (!nonceS || !macS || !(await P.tjekServerBevis(hs, macS, this.felter(nonceS, m.server_id)))) {
          this.afvistServer = 'the proof of the server did not hold';
          try { this.ws.close(); } catch {}
          return;
        }
        this.serverId = m.server_id; this.nonceS = nonceS;
        this.send({ type: 'auth_e', mac_e: P.tilB64u(await P.udvidelsesBevis(hs, this.felter(nonceS, m.server_id))) });
        return;
      }
      case 'auth_ok':
        this.bevist = true;
        if (this.fuldHilsen) this.fuldHello();
        return;
      case 'pair_offer': {
        this.tilbud = { serverId: m.server_id, nonceS: P.fraB64u(m.nonce_s, 16), pubS: P.fraB64u(m.pub_s, 65) };
        this.noeglepar = await P.lavNoeglepar();
        this.send({ type: 'pair_pub', pub_e: P.tilB64u(this.noeglepar.offentlig) });
        return;
      }
      case 'pair_proof': {
        if (!this.kode || !this.tilbud) return;
        const t = this.tilbud;
        const udskrift = P.parringsUdskrift({ ...this.felter(t.nonceS, t.serverId), pubE: this.noeglepar.offentlig, pubS: t.pubS });
        const ecdh = await P.ecdhHemmelighed(this.noeglepar.privat, t.pubS);
        const K = await P.parringsNoegle(ecdh, this.kode, udskrift);
        const hs = await P.afledHaandtryksnoegle(await P.importerK(K));
        const macS = P.fraB64u(m.mac_s, 32);
        if (!macS || !(await P.tjekParMac(hs, macS, P.ROLLE_PAR_SERVER, udskrift))) { this.forkertBevis = true; return; }
        const macE = await P.parMac(hs, P.ROLLE_PAR_UDVIDELSE, udskrift, macS);
        this.forslag = { K, hs, udskrift, macS, macE, serverId: t.serverId };
        this.send({ type: 'pair_confirm', mac_e: P.tilB64u(macE) });
        if (this.afbrydEfterConfirm) this.luk();   // dør, foer kvitteringen kan laeses (N1)
        return;
      }
      case 'pair_ok': {
        const f = this.forslag; if (!f) return;
        const macOk = P.fraB64u(m.mac_ok, 32);
        if (!macOk || !(await P.tjekParMac(f.hs, macOk, P.ROLLE_PAR_KVITTERING, f.udskrift, f.macS, f.macE))) { this.forkertBevis = true; return; }
        this.noegler.set(f.serverId, f.K);   // foerst nu, efter kvitteringen
        this.parret = true; this.bevist = true;
        if (this.fuldHilsen) this.fuldHello();
        return;
      }
      default:
    }
  }
}

/** En udvidelse, der er parret og bevist hos en server: forbinder, hilser, og er klar til kommandoer. */
export async function bevistUdvidelse(opts) {
  const u = await new FalskUdvidelse(opts).forbind();
  u.hilsen();
  await u.ventPaa('auth_ok');
  return u;
}

/**
 * En mellemmand: lytter paa en port, og for hver forbindelse aabner den en til maalet. `tilMaal` og `tilKlient` faar hver besked
 * (JSON) og giver den, der skal videre, eller null for «smid den». Uden dem videresendes alt ordret.
 */
export async function lavMellemmand({ lytPort, maalPort, tilMaal = (m) => m, tilKlient = (m) => m, origin = null }) {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: lytPort });
  aabne.add(wss);
  await new Promise((ok, fejl) => { wss.once('listening', ok); wss.once('error', fejl); });
  const set = { fraKlient: [], fraMaal: [], maalSokler: [] };
  wss.on('connection', (klient, req) => {
    const o = origin || req.headers.origin;
    const maal = new WebSocket(`ws://127.0.0.1:${maalPort}`, { origin: o });
    set.maalSokler.push(maal);
    const koe = [];
    maal.on('error', () => { try { klient.close(); } catch {} });
    maal.on('open', () => { for (const m of koe.splice(0)) maal.send(m); });
    klient.on('message', (d) => {
      let m; try { m = JSON.parse(String(d)); } catch { return; }
      set.fraKlient.push(m);
      const ud = tilMaal(m);
      if (ud === null) return;
      const t = JSON.stringify(ud);
      if (maal.readyState === 1) maal.send(t); else koe.push(t);
    });
    maal.on('message', (d) => {
      let m; try { m = JSON.parse(String(d)); } catch { return; }
      set.fraMaal.push(m);
      const ud = tilKlient(m);
      if (ud !== null && klient.readyState === 1) klient.send(JSON.stringify(ud));
    });
    klient.on('close', () => { try { maal.close(); } catch {} });
    maal.on('close', () => { try { klient.close(); } catch {} });
  });
  return { ...set, luk: () => { for (const m of set.maalSokler) { try { m.terminate(); } catch {} } for (const c of wss.clients) { try { c.terminate(); } catch {} } wss.close(); } };
}
