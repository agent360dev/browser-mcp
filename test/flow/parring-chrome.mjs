/**
 * #188 (flow i rigtig Chrome): parringen, som en bruger goer den - med udvidelsens ROEGTE popup og uden en proevegenvej.
 *
 * ## Hvordan flowet parrer, og hvorfor sadan
 *
 * Med parringen svarer foerste vaerktoejskald `pairing-needed` med en engangskode (serveren laver den, og den staar kun i agentens svar).
 * Koden maa KUN komme fra udvidelsens popup.html UDEN fane: baggrunden afviser `bmcp_parring` fra enhver anden afsender (erFraPopup).
 * Det er en vagt, ikke en fejl - og derfor kan flowet ikke aabne popup.html som en fane, og der er ingen kontakt, miljoevariabel eller
 * besked i udvidelsen eller serveren, der springer parringen over (design 7, F13). Flowet goer det, en bruger goer:
 *
 *   1. kaldet svarer pairing-needed med koden (ægte server, ægte udvidelse i en frisk profil)
 *   2. CDP mod udvidelsens service worker: `chrome.action.openPopup()` aabner den RIGTIGE popup (MAALT 1/12-2026 i Chrome for Testing 153,
 *      headless=new: den dukker op som et `page`-target med adressen .../popup.html og uden fane; alternativerne herunder kom ikke i brug)
 *   3. CDP haeftes paa popup-maalet; feltet faar koden med `Input.insertText` (ægte tekstindsaettelse i det fokuserede felt) og
 *      «Pair»-knappen trykkes med et ægte museklik (`Input.dispatchMouseEvent`) - popuppen sender selv `bmcp_parring` til baggrunden
 *   4. kaldet prøves igen og skal nu lykkes - uden en ny kode
 *
 * ## Alternativer, der er overvejet og fravalgt
 *
 *   - `Target.createTarget` / `/json/new` med popup.html: det er en FANE. Baggrunden afviser koden med rette (sender.tab er sat), og det
 *     ville maale noget andet end det en bruger goer. Bruges kun til den plantede fejl, der skal vise at flowet bliver roedt.
 *   - `chrome.windows.create({ type: 'popup' })`: har ogsaa en fane (sender.tab), samme afvisning.
 *   - At sende `bmcp_parring` fra service workeren eller offscreen-dokumentet: det er netop de afsendere vagten afviser, og det ville vaere
 *     en genvej uden om popuppen.
 *
 * ## Fra 1.35.1: parringen uden kode proeves FOERST, koden bagefter
 *
 * Koerer udvidelsen og serveren paa samme computer, parrer de selv, og det foerste kald lykkes uden en kode. `#parring-selv` kraever det af
 * kandidaten (en kode dér er en FEJL), viser at det er en rigtig parring og ikke en aaben doer (serveren staar i popuppen, forbundet, uden felt til
 * koden), og trykker saa «Remove» paa hver server i listen. Derefter SKAL der bruges en kode, og alle kodens proever herunder koerer uaendret mod den.
 *
 * Plantede fejl (FLOW_PLANTET_FEJL, kun i flowet - de kan goere en koersel roed, aldrig groen): kode-ikke-indsat, popup-som-fane, remove-trykkes-ikke
 * (her), og m1-fjernet og andet-hjem (i run.mjs). Hver af dem er proevet roed i en delkoersel (--kun-parring).
 *
 * Ingen af maalingerne (CDP mod service worker, popup og offscreen-dokument) aendrer noget i udvidelsen: der laeses, der klikkes i popuppen
 * som en bruger, og der haenges en lytter paa, der intet svarer, for at se hvilken afsender en besked har.
 */
import { spawn } from 'node:child_process';

const vent = (ms) => new Promise((r) => setTimeout(r, ms));
const KODE_FORM = /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;   // Crockford-base32 (uden I, L, O, U), 12 tegn

// ── CDP ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** En CDP-forbindelse til ET maal, der holdes aaben, saa fokus og indtastning hoerer sammen. */
export class CdpSession {
  constructor(ws) {
    this.ws = ws; this.n = 0; this.venter = new Map();
    ws.on('message', (m) => {
      let r; try { r = JSON.parse(m.toString()); } catch { return; }
      const p = r.id != null ? this.venter.get(r.id) : null;
      if (!p) return;
      this.venter.delete(r.id); clearTimeout(p.t);
      r.error ? p.fejl(new Error(r.error.message)) : p.ok(r.result);
    });
    ws.on('close', () => { for (const p of this.venter.values()) { clearTimeout(p.t); p.fejl(new Error('CDP-forbindelsen lukkede')); } this.venter.clear(); });
  }
  static aabn(WebSocket, url, ms = 10000) {
    return new Promise((ok, fejl) => {
      const ws = new WebSocket(url);
      const t = setTimeout(() => { try { ws.close(); } catch {} fejl(new Error('CDP: kunne ikke forbinde')); }, ms);
      ws.on('open', () => { clearTimeout(t); ok(new CdpSession(ws)); });
      ws.on('error', (e) => { clearTimeout(t); fejl(e); });
    });
  }
  send(metode, params = {}, ms = 15000) {
    return new Promise((ok, fejl) => {
      const id = ++this.n;
      const t = setTimeout(() => { this.venter.delete(id); fejl(new Error(`${metode}: ingen svar paa ${ms} ms`)); }, ms);
      this.venter.set(id, { ok, fejl, t });
      try { this.ws.send(JSON.stringify({ id, method: metode, params })); } catch (e) { clearTimeout(t); this.venter.delete(id); fejl(e); }
    });
  }
  /** Runtime.evaluate, og vaerdien tilbage. En exception i det udtryk, der koeres, er en fejl her. */
  async evaluer(udtryk, ms = 15000) {
    const r = await this.send('Runtime.evaluate', { expression: udtryk, awaitPromise: true, returnByValue: true }, ms);
    if (r.exceptionDetails) throw new Error(`i maalet: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`.slice(0, 400));
    return r.result.value;
  }
  luk() { try { this.ws.close(); } catch { /* allerede lukket */ } }
}

/** Seleen: alt, der taler med Chrome. `plantet` er til de plantede fejl i prøven af prøven (se bunden) - tom i en ægte kørsel. */
export function lavChromeSele({ cdpPort, udvidelsesId, WebSocket, plantet = '' }) {
  const rod = `chrome-extension://${udvidelsesId}/`;
  const maal = async () => (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
  const aabn = (t) => CdpSession.aabn(WebSocket, t.webSocketDebuggerUrl);

  async function offscreenMaal() {
    for (let i = 0; i < 40; i++) {
      const t = (await maal()).find((x) => x.url.startsWith(rod + 'offscreen.html'));
      if (t) return t;
      await vent(500);
    }
    throw new Error('offscreen-dokumentet (broen) findes ikke');
  }
  /** Service workeren sover efter en tid uden arbejde og staar saa ikke paa listen: den vaekkes med en besked, der ikke betyder noget. */
  async function tjenestenMaal() {
    for (let i = 0; i < 40; i++) {
      const t = (await maal()).find((x) => x.type === 'service_worker' && x.url === rod + 'background.js');
      if (t) return t;
      if (i % 4 === 3) {
        try { const o = await aabn(await offscreenMaal()); await o.evaluer("chrome.runtime.sendMessage({ type: 'flow-vaek' }).then(() => 1, () => 0)", 4000).catch(() => 0); o.luk(); } catch { /* proever igen */ }
      }
      await vent(500);
    }
    throw new Error('udvidelsens service worker findes ikke paa maallisten');
  }
  const popupMaal = async () => (await maal()).filter((x) => x.type === 'page' && x.url.startsWith(rod + 'popup.html'));

  async function medTjenesten(fn) {
    const s = await aabn(await tjenestenMaal());
    try { return await fn(s); } finally { s.luk(); }
  }
  async function medBroen(fn) {
    const s = await aabn(await offscreenMaal());
    try { return await fn(s); } finally { s.luk(); }
  }

  /** Aabner popuppen, som Chrome goer det, naar en bruger trykker paa ikonet: chrome.action.openPopup() fra baggrunden. */
  async function aabnPopup() {
    // En popup, der staar aaben i forvejen, lukkes foerst: openPopup() afviser en dobbelt, og et forsoeg maa ikke ramme en gammel popup.
    await lukAllePopups();
    if (plantet === 'popup-som-fane') {
      // PLANTET FEJL: popup.html aabnes som en FANE (det en bruger aldrig gor). Baggrunden skal afvise koden (sender.tab er sat).
      const r = await fetch(`http://127.0.0.1:${cdpPort}/json/new?${encodeURIComponent(rod + 'popup.html')}`, { method: 'PUT' });
      if (!r.ok) throw new Error(`kunne ikke aabne popup.html som fane: ${r.status}`);
    } else {
      const svar = await medTjenesten((s) => s.evaluer("chrome.action.openPopup().then(() => 'ok', (e) => 'FEJL: ' + (e && e.message))"));
      if (svar !== 'ok') throw new Error(`chrome.action.openPopup() svarede ${svar}`);
    }
    let t = null;
    for (let i = 0; i < 40 && !t; i++) { t = (await popupMaal())[0]; if (!t) await vent(250); }
    if (!t) throw new Error('popuppen dukkede ikke op paa maallisten');
    const s = await aabn(t);
    // Vent til siden har sat sine lyttere (popup.js er koert): knappen findes, og siden er faerdig.
    for (let i = 0; i < 40; i++) {
      if (await s.evaluer("document.readyState === 'complete' && !!document.getElementById('pairGo')").catch(() => false)) return s;
      await vent(250);
    }
    s.luk();
    throw new Error('popup.html blev aldrig faerdig med at indlaese');
  }
  async function lukAllePopups() {
    for (const t of await popupMaal()) {
      try { const s = await aabn(t); await s.send('Runtime.evaluate', { expression: 'window.close()' }, 3000).catch(() => {}); s.luk(); } catch { /* lukket imens */ }
    }
    for (let i = 0; i < 40 && (await popupMaal()).length; i++) await vent(250);
    // En popup, der ikke vil lukke sig selv (eller en fane, i den plantede fejl), lukkes af browseren via sit maal-id.
    for (const t of await popupMaal()) { try { await fetch(`http://127.0.0.1:${cdpPort}/json/close/${t.id}`); } catch { /* ok */ } }
    for (let i = 0; i < 20 && (await popupMaal()).length; i++) await vent(250);
  }
  /** Er popup.html en FANE nu? Browserens egen faneliste, set fra baggrunden. Skal vaere falsk: baggrunden afviser koden fra en fane. */
  const erPopupenEnFane = () => medTjenesten((s) => s.evaluer(
    `chrome.tabs.query({}).then((t) => t.some((x) => String(x.url || '').includes('popup.html') || String(x.pendingUrl || '').includes('popup.html')))`));

  const popupSyn = (s) => s.evaluer(`JSON.stringify({
    label: document.getElementById('label').textContent,
    formSynlig: !document.getElementById('pairForm').hidden,
    noter: document.getElementById('pairNotices').textContent.replace(/\\s+/g, ' ').trim(),
    note: document.getElementById('pairNote').textContent.trim(),
    liste: document.getElementById('pairedList').textContent.replace(/\\s+/g, ' ').trim(),
    antalFjern: document.querySelectorAll('#pairedList button[data-fjern]').length,
  })`).then(JSON.parse);

  async function ventPaaForm(s, ms = 60000) {
    const frist = Date.now() + ms;
    let sidste = null;
    while (Date.now() < frist) {
      sidste = await popupSyn(s).catch(() => null);
      if (sidste?.formSynlig) return sidste;
      await vent(400);
    }
    throw new Error(`popuppen viste aldrig feltet til koden (sidst: ${JSON.stringify(sidste)})`);
  }

  /** Et ægte museklik midt paa et element, som en bruger ville goere det. */
  async function klik(s, vaelger) {
    const r = await s.evaluer(`(() => { const e = document.querySelector(${JSON.stringify(vaelger)}); if (!e) return null; e.scrollIntoView({ block: 'center' });
      const b = e.getBoundingClientRect(); return JSON.stringify({ x: b.left + b.width / 2, y: b.top + b.height / 2, w: b.width, h: b.height }); })()`);
    if (!r) throw new Error(`fandt ikke ${vaelger} i popuppen`);
    const { x, y, w, h } = JSON.parse(r);
    if (!(w > 0 && h > 0)) throw new Error(`${vaelger} har ingen stoerrelse i popuppen`);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
      await s.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    }
  }

  /** Koden ind i feltet, som en bruger indsaetter den, og «Pair». */
  async function indsaetKodeOgTryk(s, kode) {
    await s.evaluer(`(() => { const f = document.getElementById('pairCode'); f.value = ''; f.focus(); return document.activeElement === f; })()`)
      .then((ok) => { if (!ok) throw new Error('feltet til koden kunne ikke faa fokus'); });
    if (plantet !== 'kode-ikke-indsat') await s.send('Input.insertText', { text: kode });   // PLANTET FEJL: koden indsaettes ikke
    const staar = await s.evaluer(`document.getElementById('pairCode').value`);
    await klik(s, '#pairGo');
    return staar;
  }

  async function lukPopup(s) {
    try { await s.send('Runtime.evaluate', { expression: 'window.close()' }, 3000); } catch { /* lukker */ }
    s.luk();
    for (let i = 0; i < 40 && (await popupMaal()).length; i++) await vent(250);
    await lukAllePopups();   // rydder ogsaa, hvis vinduet ikke ville lukke sig selv
  }

  /** «Remove» paa den parrede server, som en bruger trykker den i popuppens liste. */
  async function trykFjern(s) {
    // En frisk popup tegner listen over parrede servere, naar broens status er kommet (popuppen spoerger ved aabning): vent paa den.
    let n = 0;
    for (const frist = Date.now() + 20000; Date.now() < frist;) {
      n = await s.evaluer(`document.querySelectorAll('#pairedList button[data-fjern]').length`);
      if (n === 1) break;
      await vent(300);
    }
    if (n !== 1) throw new Error(`forventede praecis én «Remove»-knap i popuppen, fandt ${n}`);
    if (plantet === 'remove-trykkes-ikke') return;   // PLANTET FEJL: der trykkes ikke paa «Remove»
    await klik(s, '#pairedList button[data-fjern]');
  }

  /** «Remove» paa hver parret server i listen, én ad gangen, til listen er tom. Svarer, hvor mange der blev fjernet. */
  async function trykFjernAlle(s) {
    const antal = () => s.evaluer(`document.querySelectorAll('#pairedList button[data-fjern]').length`);
    let n = 0, fjernet = 0;
    for (const frist = Date.now() + 20000; Date.now() < frist && !(n = await antal());) await vent(300);
    if (!n) throw new Error('popuppen viser ingen parret server at fjerne');
    if (plantet === 'remove-trykkes-ikke') return 0;   // PLANTET FEJL: der trykkes ikke paa «Remove»
    for (const frist = Date.now() + 30000; n > 0;) {
      await klik(s, '#pairedList button[data-fjern]');
      const foer = n;
      while ((n = await antal()) >= foer) {
        if (Date.now() > frist) throw new Error(`«Remove» fjernede ikke serveren fra listen (${n} tilbage)`);
        await vent(300);
      }
      fjernet++;
    }
    return fjernet;
  }

  // ── de fire maalinger fra reviewet af 2b (§ nederst i REVIEW-DEL2B-OPUS.md), der kun var proevet i en VM ──────────────────────────
  async function maalFire(popup) {
    const ud = {};
    // 3 · hvilken sender.url ser broen paa en besked fra service workeren? En lytter, der intet svarer, noterer afsenderen; i baggrunden
    // noteres popuppens afsender paa samme maade. Beskeden er popuppens egen status-foresporgsel (popup -> baggrund -> bro).
    await medBroen((o) => o.evaluer(`(() => { globalThis.__senderMaal = []; chrome.runtime.onMessage.addListener((m, s) => {
      if (m && m.type === 'bmcp_bro_parring') globalThis.__senderMaal.push({ url: s.url === undefined ? null : String(s.url), id: s.id, tab: Boolean(s.tab), origin: s.origin === undefined ? null : s.origin }); }); return 1; })()`));
    await medTjenesten((s) => s.evaluer(`(() => { globalThis.__popupMaal = []; chrome.runtime.onMessage.addListener((m, s) => {
      if (m && m.type === 'bmcp_parring') globalThis.__popupMaal.push({ url: s.url === undefined ? null : String(s.url), tab: Boolean(s.tab) }); }); return 1; })()`));
    const status = await popup.evaluer(`chrome.runtime.sendMessage({ type: 'bmcp_parring', op: 'status' }).then((r) => JSON.stringify(r), (e) => 'FEJL ' + e.message)`);
    ud.status = status;
    for (let i = 0; i < 20; i++) {
      const fra = await medBroen((o) => o.evaluer('JSON.stringify(globalThis.__senderMaal)')).then(JSON.parse);
      if (fra.length) { ud.senderFraBaggrund = fra[0]; break; }
      await vent(250);
    }
    ud.senderFraPopup = (await medTjenesten((s) => s.evaluer('JSON.stringify(globalThis.__popupMaal)')).then(JSON.parse))[0] ?? null;
    // 1 · import() i et klassisk offscreen-script: broens egen indlaesning (protokolLoefte) og en frisk import fra siden.
    ud.importMaal = await medBroen((o) => o.evaluer(`(async () => {
      const egen = typeof protokolLoefte !== 'undefined' && protokolLoefte ? await protokolLoefte : null;
      const frisk = await import('./parring-protokol.js');
      return JSON.stringify({ egenNavne: egen ? Object.keys(egen).length : null, friskNavne: Object.keys(frisk).length, importerK: typeof frisk.importerK });
    })()`)).then(JSON.parse);
    // 2 · en CryptoKey i broens IndexedDB (structured clone), og at exportKey afvises dér.
    ud.nogler = await medBroen((o) => o.evaluer(`(async () => {
      const db = await new Promise((ok, fejl) => { const r = indexedDB.open('bmcp-parring'); r.onsuccess = () => ok(r.result); r.onerror = () => fejl(r.error); });
      const poster = await new Promise((ok, fejl) => { const q = db.transaction('noegler', 'readonly').objectStore('noegler').getAll(); q.onsuccess = () => ok(q.result); q.onerror = () => fejl(q.error); });
      db.close();
      const ud = [];
      for (const p of poster) {
        const k = p.k; let udtraek = 'eksporterede';
        try { await crypto.subtle.exportKey('raw', k); } catch (e) { udtraek = e && e.name; }
        ud.push({ erCryptoKey: k instanceof CryptoKey, type: k && k.type, extractable: k && k.extractable, algoritme: k && k.algorithm && k.algorithm.name, brug: k && k.usages, exportKey: udtraek, felter: Object.keys(p).sort().join(',') });
      }
      return JSON.stringify(ud);
    })()`)).then(JSON.parse);
    // 4 · hvad svarer navigator.storage.persist() i et offscreen-dokument, og hvad ved broen selv (den, popuppen viser advarslen efter)?
    ud.persist = await medBroen((o) => o.evaluer(`(async () => JSON.stringify({
      persist: await navigator.storage.persist().then((v) => v, (e) => 'FEJL ' + e.message),
      persisted: await navigator.storage.persisted().then((v) => v, (e) => 'FEJL ' + e.message),
      broen: typeof vedvarendeLager === 'undefined' ? 'ukendt' : String(vedvarendeLager) }))()`)).then(JSON.parse);
    return ud;
  }

  return { maal, aabnPopup, lukPopup, lukAllePopups, erPopupenEnFane, popupSyn, ventPaaForm, indsaetKodeOgTryk, trykFjern, trykFjernAlle, maalFire, klik, medTjenesten, medBroen };
}

// ── en ekstra server paa samme maskine (samme HOME) ──────────────────────────────────────────────────────────────────────────────

/** En rigtig MCP-server som underproces, med et lille JSON-RPC-skel over stdio. Stoppes paa sit eget pid. */
export function startMcpServer({ index, cwd, env }) {
  const proc = spawn(process.execPath, [index], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '', n = 0, log = '';
  const venter = new Map();
  proc.stdout.on('data', (d) => {
    buf += d; let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!l) continue;
      let m; try { m = JSON.parse(l); } catch { continue; }
      if (m.id != null && venter.has(m.id)) { venter.get(m.id)(m); venter.delete(m.id); }
    }
  });
  proc.stderr.on('data', (d) => { log += d; });
  const rpc = (method, params, ms = 60000) => new Promise((res, rej) => {
    const id = ++n; venter.set(id, res);
    setTimeout(() => { if (venter.delete(id)) rej(new Error('timeout')); }, ms);
    proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  const klar = rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'flow-server-2', version: '0' } })
    .then(() => proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n'));
  return {
    proc,
    get log() { return log; },
    async kald(navn, args = {}, ms = 60000) {
      await klar;
      const r = await rpc('tools/call', { name: navn, arguments: args }, ms);
      const tekst = r.result?.content?.map((c) => c.text ?? `<${c.type}>`).join('\n') ?? '';
      let data = null; try { data = JSON.parse(tekst); } catch { /* ikke json */ }
      return { data, tekst, isError: Boolean(r.result?.isError) };
    },
    async stop() {
      const pid = proc.pid;
      if (proc.exitCode !== null || proc.signalCode) return;
      const slut = new Promise((ok) => proc.once('exit', ok));
      try { process.kill(pid, 'SIGTERM'); } catch { /* er allerede vaek */ }
      await Promise.race([slut, vent(3000)]);
      if (proc.exitCode === null && !proc.signalCode) { try { process.kill(pid, 'SIGKILL'); } catch { /* vaek */ } await Promise.race([slut, vent(2000)]); }
    },
  };
}

// ── fælles for ALLE prøveværktøjer, der starter en rigtig server ──────────────────────────────────────────────────────────────────

/** Svarer et vaerktoejskald `pairing-needed`? Tager baade { data, tekst } og en raa tekst. */
export function ikkeParret(svar) {
  if (!svar) return false;
  if (typeof svar === 'object' && svar.data && svar.data.error === 'pairing-needed') return true;
  const t = typeof svar === 'string' ? svar : String(svar.tekst ?? '');
  return /"error"\s*:\s*"pairing-needed"/.test(t);
}
/** Beskeden et proeveinstrument skriver, naar dets server ikke er parret: det er ikke en maaling, og det er aldrig groent. */
export const IKKE_PARRET_BESKED = (hvem) => `${hvem}: serveren svarede pairing-needed - udvidelsen er ikke parret med den. Instrumentet koerer via scripts/flow-isoleret.mjs --koer, ` +
  'som parrer udvidelsen gennem popuppen foer instrumentet starter (test/flow/parring-chrome.mjs). Et instrument uden parring har ikke maalt noget.';

/** Exitkoden for «serveren er ikke parret»: en egen kode, saa den aldrig forveksles med en dom om vaerktoejet selv. */
export const EXIT_IKKE_PARRET = 8;
export class IkkeParretFejl extends Error {
  constructor(hvem) { super(IKKE_PARRET_BESKED(hvem)); this.ikkeParret = true; }
}
/** Kaster IkkeParretFejl, hvis svaret er pairing-needed; ellers giver det svaret tilbage. Et proeveinstrument kalder den paa sit foerste kald. */
export function kraevParret(hvem, svar) {
  if (ikkeParret(svar)) throw new IkkeParretFejl(hvem);
  return svar;
}

/** Et JSON-RPC-skel over en servers stdio: `raaKald(navn, args, ms)` -> { data, tekst, isError }. Laegger sig ved siden af andre lyttere paa stdout. */
export function lavRaaKald(proc, foerstId = 1000) {
  let buf = '', n = foerstId;
  const venter = new Map();
  proc.stdout.on('data', (d) => {
    buf += d; let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!l) continue;
      let m; try { m = JSON.parse(l); } catch { continue; }
      if (m.id != null && venter.has(m.id)) { venter.get(m.id)(m); venter.delete(m.id); }
    }
  });
  proc.stdout.resume();   // en tidligere laeser (readline.close) efterlader stroemmen sat paa pause, og saa kom der aldrig et svar
  return async (navn, args = {}, ms = 60000) => {
    const r = await new Promise((ok, fejl) => {
      const id = ++n; venter.set(id, ok);
      setTimeout(() => { if (venter.delete(id)) fejl(new Error(`${navn}: timeout efter ${ms} ms`)); }, ms);
      proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: navn, arguments: args } }) + '\n');
    });
    const tekst = r.result?.content?.map((c) => c.text ?? `<${c.type}>`).join('\n') ?? '';
    let data = null; try { data = JSON.parse(tekst); } catch { /* ikke json */ }
    return { data, tekst, isError: Boolean(r.result?.isError) };
  };
}

/**
 * Koden ind i udvidelsens ægte popup, som en bruger goer det: popuppen aabnes uden fane (chrome.action.openPopup), feltet faar koden
 * (Input.insertText), «Pair» trykkes (et ægte museklik), og popuppen skal sige «Paired.» og vise den parrede server med «Remove».
 * `luk: false` lader popuppen staa aaben (maalingerne bruger den bagefter). Kaster med en klar besked, hvis noget af det ikke holder.
 */
export async function parViaPopup(sele, kode, { luk = true } = {}) {
  const p = await sele.aabnPopup();
  try {
    if (await sele.erPopupenEnFane()) throw new Error('popup.html staar som en FANE i browseren - baggrunden afviser en kode fra en fane, og det er ikke det en bruger goer');
    await sele.ventPaaForm(p);
    const staar = await sele.indsaetKodeOgTryk(p, kode);
    if (staar !== kode) throw new Error(`feltet i popuppen staar paa ${JSON.stringify(staar)} i stedet for koden ${kode}`);
    let syn = null;
    for (const frist = Date.now() + 45000; Date.now() < frist;) {
      syn = await sele.popupSyn(p).catch(() => null);
      // «Paired.» fra en tidligere parring kan staa der endnu, lige efter «Remove»: serveren skal ogsaa staa i listen.
      if (syn && /Paired\./.test(syn.noter) && syn.antalFjern > 0) break;
      if (syn && /did not|refused|does not look|not accept|not running/i.test(syn.note + ' ' + syn.noter)) break;
      await vent(500);
    }
    if (!(syn && /Paired\./.test(syn.noter))) throw new Error(`popuppen siger ikke «Paired.»: ${JSON.stringify(syn)}`);
    if (syn.antalFjern !== 1) throw new Error(`popuppen viser ikke den parrede server med «Remove»: ${JSON.stringify(syn)}`);
    if (luk) await sele.lukPopup(p).catch(() => {});
    return { popup: luk ? null : p, syn };
  } catch (e) { await sele.lukPopup(p).catch(() => {}); throw e; }
}

/**
 * Parrer en frisk installation med den server, `raaKald` taler med: foerste kald giver pairing-needed og en kode, koden gaar gennem popuppen,
 * og kaldet lykkes bagefter uden en ny kode. Bruges af scripts/flow-isoleret.mjs foer et prøveinstrument (ikke selve spaerren, der parrer
 * som en del af sine egne proever). Returnerer { kode } - eller { allerede: true }, hvis kaldet lykkedes uden parring.
 */
export async function parSomBruger({ raaKald, sele, log = () => {} }) {
  let svar = null;
  for (const frist = Date.now() + 90000; Date.now() < frist;) {
    svar = await raaKald('browser_list_tabs', {}, 70000);
    if (ikkeParret(svar)) break;
    if (svar.data && svar.data.ok !== false) return { allerede: true };   // lykkedes uden en parring
    await vent(1500);
  }
  if (!ikkeParret(svar)) throw new Error(`foerste kald svarede hverken pairing-needed eller ok: ${String(svar?.tekst).replace(/\s+/g, ' ').slice(0, 200)}`);
  const kode = svar.data?.code;
  if (!KODE_FORM.test(String(kode))) throw new Error(`koden har ikke formen XXXX-XXXX-XXXX: ${JSON.stringify(kode)}`);
  log(`kode ${kode} (${svar.data.expires_in_seconds} s) - indsaettes i popuppen`);
  await parViaPopup(sele, kode);
  for (const frist = Date.now() + 40000; Date.now() < frist;) {
    const r = await raaKald('browser_list_tabs', {}, 40000);
    if (r.data && r.data.ok !== false) { log('parret: kaldet lykkes uden en ny kode'); return { kode }; }
    if (ikkeParret(r) && r.data.code !== kode) throw new Error(`efter parringen blev der udstedt en NY kode (${r.data.code}) - noeglen blev ikke genkendt`);
    await vent(1000);
  }
  throw new Error('kaldet lykkedes ikke efter parringen');
}

// ── prøverne ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Har udvidelsen og serveren parret selv? Svarer null, hvis det foerste kald beder om en kode, eller popuppen ikke viser en parret server
 * (en aeldre udvidelse eller server); ellers popuppens syn. Trykker paa intet.
 */
export async function parrerSelv({ raaKald, sele }) {
  let sidste = null;
  for (const frist = Date.now() + 90000; Date.now() < frist;) {
    sidste = await raaKald('browser_list_tabs', {}, 70000);
    if (ikkeParret(sidste)) return null;
    if (sidste.data && sidste.data.ok !== false) break;
    await vent(1500);
  }
  if (!(sidste?.data && sidste.data.ok !== false)) return null;
  let p = null, syn = null;
  try {
    p = await sele.aabnPopup();
    for (const frist = Date.now() + 20000; Date.now() < frist;) {
      syn = await sele.popupSyn(p).catch(() => null);
      if (syn && syn.antalFjern > 0 && /^Connected/.test(syn.label)) break;
      await vent(400);
    }
  } catch { return null; }   // en aeldre popup uden parring
  finally { if (p) await sele.lukPopup(p).catch(() => {}); }
  if (!(syn && syn.antalFjern > 0)) return null;
  return { syn };
}

/**
 * Registrerer parringens proever i flowet. `c`:
 *   proev, spring, skalVaere  flowets egne
 *   raaKald(navn, args, ms)   et vaerktoejskald UDEN at kaste paa ok:false: { data, tekst }
 *   sele                      lavChromeSele(...) - eller null, naar der ingen CDP-port er (haandkoersel)
 *   startServer2()            en ny server med SAMME HOME som flowets egen; hovedServerPid er flowets egen servers pid
 *   ikkeKraevet(navn, grund)  registrerer en proeve som «ikke paakraevet her» (hverken OK eller sprunget)
 *   strikt                    kandidatens egen udvidelse og server i en frisk profil: de SKAL parre selv, og efter «Remove» SKAL der bruges en kode
 * Returnerer { kraevet } - false naar parringen ikke var paakraevet i denne kombination (en aeldre udvidelse eller server).
 */
export async function parringsProever(c) {
  const { proev, spring, skalVaere, raaKald, sele } = c;
  const ikkeKraevet_ = c.ikkeKraevet;
  const log = (t) => console.log(`    ${t}`);

  // 0 · 1.35.1: de to parrer selv, uden en kode. Derefter «Remove», saa resten af proeverne gaar vejen med koden.
  const selv = sele ? await parrerSelv(c) : null;
  if (selv || c.strikt) {
    await proev('#parring-selv', 'det foerste kald lykkes uden en kode, popuppen viser den parrede server, og efter «Remove» skal der bruges en kode', async () => {
      skalVaere(selv, 'kandidatens egen udvidelse og server i en frisk profil paa samme computer SKAL parre selv: det foerste kald maa ikke bede om en kode, og popuppen skal vise den parrede server');
      skalVaere(/^Connected/.test(selv.syn.label), `statuslinjen viser ikke forbindelsen: ${JSON.stringify(selv.syn.label)}`);
      skalVaere(selv.syn.formSynlig === false, `popuppen beder stadig om en kode, selv om de to har parret: ${JSON.stringify(selv.syn)}`);
      for (let i = 0; i < 2; i++) {
        const igen = await raaKald('browser_list_tabs', {}, 30000);
        skalVaere(igen.data && igen.data.ok !== false, `kald nr. ${i + 2} lykkes ikke uden en kode: ${String(igen.tekst).replace(/\s+/g, ' ').slice(0, 160)}`);
      }
      // Riggens kontrol-server har ogsaa parret selv, saa der staar to; alle fjernes, og kodens proever begynder med en tom liste.
      const p = await sele.aabnPopup();
      let fjernet = 0;
      try { fjernet = await sele.trykFjernAlle(p); } finally { await sele.lukPopup(p).catch(() => {}); }
      log(`parret uden en kode, og ${fjernet} parrede servere fjernet i popuppen`);
      let kode = null;
      for (const frist = Date.now() + 60000; Date.now() < frist && !kode;) {
        const r = await raaKald('browser_list_tabs', {}, 40000);
        if (r.data?.error === 'pairing-needed') kode = r.data.code; else await vent(1000);
      }
      skalVaere(kode, 'efter «Remove» parrede de to selv igen: en fjernet server skal have en ny kode');
    });
  } else {
    ikkeKraevet_('#parring-selv', 'de to parrer ikke selv i denne kombination (en aeldre udvidelse eller server)');
  }

  // 1 · foerste kald
  let foerste = null;       // { kode, sekunder }
  let ikkeKraevet = null;   // svaret, hvis det foerste kald lykkedes uden parring
  await proev('#parring-foerste-kald', 'uden en parring svarer kaldet pairing-needed med en engangskode', async () => {
    let sidste = null;
    for (const frist = Date.now() + 90000; Date.now() < frist;) {
      sidste = await raaKald('browser_list_tabs', {}, 70000);
      if (sidste.data?.error === 'pairing-needed') break;
      if (sidste.data && sidste.data.ok !== false) { ikkeKraevet = sidste; break; }   // lykkedes uden en parring
      await vent(1500);
    }
    if (ikkeKraevet) {
      skalVaere(!c.strikt && !selv, `kaldet lykkedes uden en parring, selv om serveren er fjernet i popuppen: ${ikkeKraevet.tekst.replace(/\s+/g, ' ').slice(0, 160)}`);
      log('(parringen er ikke paakraevet i denne kombination - en aeldre udvidelse eller server, eller en profil der allerede er parret)');
      return;
    }
    const d = sidste?.data;
    skalVaere(d?.error === 'pairing-needed', `forventede pairing-needed, fik: ${String(sidste?.tekst).replace(/\s+/g, ' ').slice(0, 200)}`);
    skalVaere(d.ok === false && d.sent === false, `et pairing-needed-svar skal sige at intet er sendt: ${JSON.stringify(d).slice(0, 160)}`);
    skalVaere(typeof d.code === 'string' && KODE_FORM.test(d.code), `koden har ikke formen XXXX-XXXX-XXXX: ${JSON.stringify(d.code)}`);
    skalVaere(Number.isFinite(d.expires_in_seconds) && d.expires_in_seconds > 120 && d.expires_in_seconds <= 600, `koden gaelder ikke i 10 minutter: ${d.expires_in_seconds}`);
    // Samme kode ved hvert kald, saa laenge den lever: en agent, der proever igen, maa ikke skifte den kode, brugeren er ved at indsaette.
    const igen = await raaKald('browser_list_tabs', {}, 30000);
    skalVaere(igen.data?.error === 'pairing-needed' && igen.data.code === d.code, `et nyt kald gav en ANDEN kode (${igen.data?.code} mod ${d.code})`);
    foerste = { kode: d.code, sekunder: d.expires_in_seconds };
    log(`koden: ${d.code} (${d.expires_in_seconds} s)`);
  });
  if (ikkeKraevet && (c.strikt || selv)) return { kraevet: true, afbrudt: true };   // allerede en FEJL ovenfor; resten maales ikke
  if (ikkeKraevet) {
    for (const navn of ['#parring-popup', '#parring-nyt-kald', '#parring-maalt-i-chrome', '#parring-ny-server', '#parring-remove']) {
      ikkeKraevet_(navn, 'parringen er ikke paakraevet i denne kombination (en aeldre udvidelse eller server)');
    }
    return { kraevet: false };
  }
  if (!foerste) {   // det foerste tjek fejlede og staar som FEJL; resten kan ikke proeves uden koden
    return { kraevet: true, afbrudt: true };
  }
  if (!sele) {
    // Haandkoersel mod brugerens egen Chrome: der er ingen CDP-port. Brugeren indsaetter koden selv; flowet venter paa det.
    console.log(`\n  ⏳ Parringen skal goeres i udvidelsens popup: aabn Browser MCP-ikonet i Chrome og indsaet koden ${foerste.kode} (den gaelder i 10 minutter).`);
    let faerdig = false;
    for (const frist = Date.now() + 150000; Date.now() < frist && !faerdig;) {
      await vent(3000);
      const r = await raaKald('browser_list_tabs', {}, 30000).catch(() => null);
      faerdig = Boolean(r?.data && r.data.ok !== false);
    }
    await proev('#parring-popup', 'brugeren indsatte koden i popuppen', async () => { skalVaere(faerdig, 'koden blev ikke indsat inden for 150 s'); });
    for (const navn of ['#parring-nyt-kald', '#parring-maalt-i-chrome', '#parring-ny-server', '#parring-remove']) {
      spring(navn, 'kraever en CDP-port (koer via scripts/flow-isoleret.mjs)');
    }
    return { kraevet: true };
  }

  // 2 · popuppen, uden fane
  await proev('#parring-popup', 'koden indsaettes i udvidelsens popup (uden fane), «Pair» trykkes, og parringen gennemfoeres', async () => {
    const r = await parViaPopup(sele, foerste.kode, { luk: false });
    c.popup = r.popup;   // holdes aaben til maalingerne
    // 5/12-2026 (kandidat-6): statuslinjen oeverst skal vise forbindelsen efter parringen, ikke blive staaende paa «Waiting for a pairing code».
    let linje = null;
    for (const frist = Date.now() + 10000; Date.now() < frist;) {
      linje = (await sele.popupSyn(c.popup).catch(() => null))?.label ?? null;
      if (/^Connected/.test(String(linje))) break;
      await vent(500);
    }
    skalVaere(/^Connected/.test(String(linje)), `statuslinjen oeverst viser ikke forbindelsen 10 s efter «Paired.»: ${JSON.stringify(linje)}`);
    log(`popuppen: «${r.syn.noter.slice(0, 80)}» · ${r.syn.liste.slice(0, 70)}`);
  });

  // 3 · et nyt kald uden ny kode
  await proev('#parring-nyt-kald', 'kaldet lykkes nu, og ingen ny kode udstedes', async () => {
    let r = null, mellem = null;
    for (const frist = Date.now() + 40000; Date.now() < frist;) {
      r = await raaKald('browser_list_tabs', {}, 40000);
      if (r.data && r.data.ok !== false) break;
      mellem = r.data?.error === 'pairing-needed' ? r.data.code : mellem;
      await vent(1000);
    }
    skalVaere(r?.data && r.data.ok !== false, `kaldet lykkes ikke efter parringen: ${String(r?.tekst).replace(/\s+/g, ' ').slice(0, 200)}`);
    skalVaere(mellem === null || mellem === foerste.kode, `efter parringen blev der udstedt en ny kode: ${mellem}`);
    for (let i = 0; i < 2; i++) {
      const igen = await raaKald('browser_list_tabs', {}, 30000);
      skalVaere(igen.data && igen.data.ok !== false && igen.data.error !== 'pairing-needed', `kald nr. ${i + 2} efter parringen kraever en ny parring: ${String(igen.tekst).replace(/\s+/g, ' ').slice(0, 160)}`);
    }
  });

  // 4 · de fire maalinger (review af 2b)
  const maalt = { fire: null };
  await proev('#parring-maalt-i-chrome', 'import(), en CryptoKey i IndexedDB, afsenderens url og persist() maalt i rigtig Chrome', async () => {
    if (!c.popup) throw new Error('popuppen er ikke aaben, saa afsenderen kan ikke maales');
    const m = await sele.maalFire(c.popup);
    maalt.fire = m;
    const k = m.nogler[0];
    skalVaere(m.importMaal.friskNavne > 0 && m.importMaal.importerK === 'function' && m.importMaal.egenNavne > 0, `import() af parring-protokol.js virker ikke i offscreen-dokumentet: ${JSON.stringify(m.importMaal)}`);
    skalVaere(m.nogler.length === 1 && k.erCryptoKey === true && k.type === 'secret' && k.algoritme === 'HKDF', `noeglen i IndexedDB er ikke en HKDF-CryptoKey: ${JSON.stringify(m.nogler)}`);
    skalVaere(k.extractable === false && k.exportKey !== 'eksporterede', `noeglen kan tages ud af lageret (extractable=${k.extractable}, exportKey: ${k.exportKey})`);
    skalVaere(k.felter === 'k,oprettet,senest,serverId', `posten i lageret har andre felter end k, serverId, oprettet og senest: ${k.felter}`);
    skalVaere(m.senderFraBaggrund, `broen modtog aldrig statusbeskeden fra baggrunden: ${m.status}`);
    skalVaere(m.senderFraBaggrund.tab === false && m.senderFraBaggrund.id === c.udvidelsesId, `afsenderen er ikke udvidelsens egen service worker uden fane: ${JSON.stringify(m.senderFraBaggrund)}`);
    skalVaere(m.senderFraBaggrund.url === null || m.senderFraBaggrund.url === `chrome-extension://${c.udvidelsesId}/background.js`, `afsenderens url er hverken tom eller background.js: ${m.senderFraBaggrund.url}`);
    skalVaere(m.senderFraPopup && m.senderFraPopup.tab === false && String(m.senderFraPopup.url).endsWith('/popup.html'), `baggrunden saa popuppen med en fane eller en anden adresse: ${JSON.stringify(m.senderFraPopup)}`);
    skalVaere(typeof m.persist.persist === 'boolean' && typeof m.persist.persisted === 'boolean', `navigator.storage.persist() svarede ikke ja/nej: ${JSON.stringify(m.persist)}`);
    const linje = `MAALT-CHROME: import()=ok(${m.importMaal.friskNavne} navne i parring-protokol.js) · CryptoKey i IndexedDB=ja(${k.type}, ${k.algoritme}, extractable=${k.extractable}, ` +
      `exportKey afvist med ${k.exportKey}, felter ${k.felter}) · sender.url fra service workeren=${m.senderFraBaggrund.url === null ? 'ingen (undefined)' : m.senderFraBaggrund.url} ` +
      `(id=udvidelsens, tab=${m.senderFraBaggrund.tab}; popuppen set fra baggrunden: ${m.senderFraPopup.url}, tab=${m.senderFraPopup.tab}) · ` +
      `navigator.storage.persist()=${m.persist.persist} (persisted=${m.persist.persisted}, broens vedvarendeLager=${m.persist.broen})`;
    console.log(linje);
  });
  if (c.popup) { await sele.lukPopup(c.popup).catch(() => {}); c.popup = null; }

  // 5 · en ny server paa samme maskine, samme udvidelse, samme HOME: ingen ny kode
  await proev('#parring-ny-server', 'en ny server (samme HOME) bruges af den parrede udvidelse uden ny kode', async () => {
    const s2 = c.startServer2();
    try {
      let r = null;
      for (const frist = Date.now() + 90000; Date.now() < frist;) {
        r = await s2.kald('browser_list_tabs', {}, 75000);
        if (r.data && r.data.ok !== false) break;
        skalVaere(r.data?.error !== 'pairing-needed', `den nye server kraever en ny parring (koden ${r.data?.code}) - noeglen i HOME blev ikke genkendt: ${r.tekst.replace(/\s+/g, ' ').slice(0, 160)}`);
        await vent(1500);
      }
      skalVaere(r?.data && r.data.ok !== false, `den nye server fik intet svar fra udvidelsen: ${String(r?.tekst).replace(/\s+/g, ' ').slice(0, 200)}`);
      const port2 = (s2.log.match(/listening on ws:\/\/127\.0\.0\.1:(\d+)/) || [])[1];
      const connected2 = (s2.log.match(/Chrome extension connected on port (\d+)/) || [])[1];
      skalVaere(port2 && connected2 === port2, `den nye servers egen forbindelse er ikke paa dens egen port (lytter ${port2}, forbundet ${connected2})`);
      skalVaere(s2.proc.pid !== c.hovedServerPid, 'den nye server er ikke en ny proces');
      log(`server nr. 2 (pid ${s2.proc.pid}) paa port ${port2} fik svar uden ny kode`);
    } finally { await s2.stop(); }
  });

  // 6 · «Remove» og ny parring (med en forkert kode foerst: indsaettelsen er det, der goer forskellen)
  await proev('#parring-remove', '«Remove» i popuppen giver en ny kode, en brugt kode parrer ikke, og den nye kode parrer', async () => {
    const p = await sele.aabnPopup();
    try {
      await sele.trykFjern(p);
      let ny = null;
      for (const frist = Date.now() + 60000; Date.now() < frist;) {
        const r = await raaKald('browser_list_tabs', {}, 40000);
        if (r.data?.error === 'pairing-needed') { ny = r.data; break; }
        if (r.data && r.data.ok !== false) { ny = null; await vent(1000); continue; }
        await vent(1000);
      }
      skalVaere(ny, 'efter «Remove» svarer kaldet stadig uden en ny parring - noeglen blev ikke fjernet');
      skalVaere(ny.code !== foerste.kode, `«Remove» gav den GAMLE, brugte kode igen: ${ny.code}`);
      log(`ny kode efter «Remove»: ${ny.code}`);
      // Negativ kontrol: den brugte kode parrer ikke. Det er det, der viser, at det er den indsatte kode, der parrer, og ikke at noget bare er aabent.
      await sele.ventPaaForm(p);
      await sele.indsaetKodeOgTryk(p, foerste.kode);
      await vent(4000);
      const efterForkert = await raaKald('browser_list_tabs', {}, 40000);
      skalVaere(efterForkert.data?.error === 'pairing-needed', `den brugte kode parrede alligevel: ${efterForkert.tekst.replace(/\s+/g, ' ').slice(0, 160)}`);
      const sammeKode = efterForkert.data.code;
      skalVaere(sammeKode === ny.code, `en forkert kode aendrede den kode, der gaelder (${sammeKode} mod ${ny.code})`);
      // Den rigtige kode. Efter en forkert kode lukker forbindelsen og aabnes igen (N4), saa feltet kommer frem paany.
      await sele.ventPaaForm(p);
      await sele.indsaetKodeOgTryk(p, ny.code);
      let r = null;
      for (const frist = Date.now() + 45000; Date.now() < frist;) {
        r = await raaKald('browser_list_tabs', {}, 40000);
        if (r.data && r.data.ok !== false) break;
        await vent(1000);
      }
      skalVaere(r?.data && r.data.ok !== false, `den nye parring lykkedes ikke: ${String(r?.tekst).replace(/\s+/g, ' ').slice(0, 200)}`);
      const syn = await sele.popupSyn(p).catch(() => null);
      skalVaere(syn?.antalFjern === 1, `popuppen viser ikke den nye parring: ${JSON.stringify(syn)}`);
    } finally { await sele.lukPopup(p).catch(() => {}); }
  });
  return { kraevet: true, maalt: maalt.fire };
}
