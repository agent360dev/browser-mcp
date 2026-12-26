#!/usr/bin/env node
// Accept-proeve: parring uden menneske. Aegte Google Chrome (usynlig, engangsprofil), aegte udvidelse, aegte server som MCP-klient
// over stdio. Skrevet ud fra kontrakten (KONTRAKT-PARRING-SELV-2312.md), ikke ud fra implementeringen.
//
//   node test/live/parring-selv.mjs <udvidelsesmappe> <servermappe> [--gammel-udvidelse D] [--gammel-server D]
//        [--sag P1,P7] [--ud <mappe>] [--behold]   (flere sager koeres parallelt, hver paa sit portomraade)
//   P19 (laesning af Chromes standardmappe uden dialog) ligger ikke her: parring-selv-gren.sh kalder BMCP_P19.
//
// Servermappen skal have node_modules (npm ci). Miljoe: CHROME_PATH, BMCP_RIG_PORT (start paa portomraadet, 23640; under systemets frie porte).
// Udfald pr. sag: GROEN, ROED, TOM (bestod, men det, den skal fange, findes ikke i denne kode), UMAALT. Exit 1 ved ROED eller roed P1.
// Proeven roerer aldrig 9876-9895: standardomraadet i KOPIEN af offscreen.js skiftes ud, foer udvidelsen indlaeses.

import { spawn, execFileSync } from 'node:child_process';
import { createHash, randomBytes, webcrypto } from 'node:crypto';
import { createServer as createHttp } from 'node:http';
import { createServer as createNet, connect as netConnect } from 'node:net';
import { createRequire } from 'node:module';
import {
  chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync,
  realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// Chromes kendte profilmapper under testens engangs-HOME (laeserens almindelige vej, uden --user-data-dir-opslaget).
const KENDTE = process.platform === 'darwin'
  ? ['Google/Chrome', 'Google/Chrome Beta', 'Chromium'].map((r) => join('Library', 'Application Support', r))
  : process.platform === 'win32'
    ? ['Google/Chrome', 'Google/Chrome Beta', 'Chromium'].map((r) => join('AppData', 'Local', r, 'User Data'))
    : ['google-chrome', 'google-chrome-beta', 'chromium'].map((r) => join('.config', r));
const PORT0 = Number(process.env.BMCP_RIG_PORT || 23640);
const OMRAADE = [PORT0, PORT0 + 19];          // det, testudvidelsen skanner
const UDENFOR = [PORT0 + 60, PORT0 + 64];     // server uden for skanningen (P4)
const vent = (ms) => new Promise((r) => setTimeout(r, ms));
const sek = (ms) => (ms / 1000).toFixed(1) + ' s';

async function indtil(hvad, fn, ms = 60000, trin = 250) {
  const slut = Date.now() + ms;
  let sidst;
  do {
    try { const v = await fn(); if (v) return v; } catch (e) { sidst = e; }
    await vent(trin);
  } while (Date.now() < slut);
  throw new Error(`ventede forgaeves ${sek(ms)} paa ${hvad}${sidst ? ': ' + sidst.message : ''}`);
}

// ── CDP over roer ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
class Cdp {
  constructor(ind, ud) {
    this.ind = ind; this.n = 0; this.venter = new Map(); this.lyttere = [];
    let rest = Buffer.alloc(0);
    ud.on('data', (d) => {
      rest = Buffer.concat([rest, d]);
      for (let i; (i = rest.indexOf(0)) >= 0; rest = rest.subarray(i + 1)) {
        const m = JSON.parse(rest.subarray(0, i).toString('utf8'));
        const v = m.id && this.venter.get(m.id);
        if (v) { this.venter.delete(m.id); clearTimeout(v.t); if (m.error) v.nej(new Error(`${v.method}: ${m.error.message}`)); else v.ja(m.result); }
        else for (const l of this.lyttere) l(m);
      }
    });
    ind.on('error', () => {}); ud.on('error', () => {});
  }
  send(method, params = {}, sessionId, ms = 60000) {
    const id = ++this.n;
    return new Promise((ja, nej) => {
      const t = setTimeout(() => { this.venter.delete(id); nej(new Error(`CDP ${method}: intet svar paa ${sek(ms)}`)); }, ms);
      this.venter.set(id, { ja, nej, t, method });
      this.ind.write(JSON.stringify({ id, method, params, sessionId }) + '\0');
    });
  }
}

function findChrome() {
  const k = [process.env.CHROME_PATH];
  if (process.platform === 'darwin') k.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  else if (process.platform === 'win32') {
    for (const r of [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]) if (r) k.push(join(r, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  } else k.push('/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/opt/google/chrome/chrome');
  const f = k.find((p) => p && existsSync(p));
  if (!f) throw new Error('fandt ingen Google Chrome (saet CHROME_PATH)');
  return f;
}

// Fra 1.36 aabner udvidelsen velkomstsiden én gang ved en ny installation (onInstalled, efter ensureOffscreen); 1.35.1 og aeldre goer det aldrig.
// Tallet foelger af udgaven, ikke af koden: en udvidelse, der har mistet siden, skal ogsaa vaere roed.
const VELKOMST = 'https://browsermcp.dev/welcome/';
function velkomstsider(udvidelse) {
  const [a, b] = JSON.parse(readFileSync(join(udvidelse, 'manifest.json'), 'utf8')).version.split('.').map(Number);
  return a > 1 || (a === 1 && b >= 36) ? 1 : 0;
}

const egne = new Set(); // kun processer, proeven selv har startet, signaleres
function draeb(barn) {
  if (!barn || barn.exitCode !== null || barn.signalCode) return;
  try {
    if (process.platform === 'win32') execFileSync('taskkill', ['/PID', String(barn.pid), '/T', '/F'], { stdio: 'ignore' });
    else process.kill(-barn.pid, 'SIGKILL');
  } catch { /* allerede vaek */ }
}
const ude = (barn, ms) => barn.exitCode !== null || barn.signalCode
  ? Promise.resolve(true)
  : new Promise((r) => { const t = setTimeout(() => r(false), ms); barn.once('exit', () => { clearTimeout(t); r(true); }); });

class Chrome {
  constructor(profil, udvidelse) { this.profil = profil; this.udvidelse = udvidelse; this.hemmeligheder = []; }

  async start() {
    // 0700 som Chrome selv laver den: med umask 0002 bliver mappen ellers gruppeskrivbar, og serveren afviser den med vilje («unsafe»).
    const nyProfil = !existsSync(join(this.profil, 'Default'));
    mkdirSync(this.profil, { recursive: true, mode: 0o700 });
    this.barn = spawn(findChrome(), [`--user-data-dir=${this.profil}`, '--headless=new', '--remote-debugging-pipe', '--enable-unsafe-extension-debugging',
      '--use-mock-keychain', '--password-store=basic', '--no-first-run', '--no-default-browser-check', 'about:blank'],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    egne.add(this.barn);
    this.cdp = new Cdp(this.barn.stdio[3], this.barn.stdio[4]);
    this.sider = new Map(); // sider, der opstaar efter udgangspunktet, én pr. targetId: Chrome melder den samme fane baade som skabt og som aendret
    this.siden = new Map(); // alle sider, der er opstaaet, siden udvidelsen blev indlaest (ogsaa foer udgangspunktet)
    this.foer = null;
    this.kendte = new Set();
    this.cdp.lyttere.push((m) => {
      if (m.method !== 'Target.targetCreated' && m.method !== 'Target.targetInfoChanged') return;
      const t = m.params.targetInfo;
      if (t.type !== 'page') return;
      if (this.foer && !this.foer.has(t.targetId)) this.siden.set(t.targetId, { id: t.targetId, url: t.url, velkomst: t.url.startsWith(VELKOMST) || !!this.siden.get(t.targetId)?.velkomst });
      if (!this.kendte.has(t.targetId) && this.udgangspunkt) this.sider.set(t.targetId, { id: t.targetId, url: t.url });
    });
    await this.cdp.send('Target.setDiscoverTargets', { discover: true });
    await this.udviklertilstand();
    this.foer = new Set((await this.maal()).map((t) => t.targetId));
    const { id } = await this.cdp.send('Extensions.loadUnpacked', { path: this.udvidelse }, undefined, 180000);
    this.id = id;
    await this.haeftUdvidelsen();
    // Offscreen svarer, foer onInstalled naar at aabne velkomstsiden. Uden ventetiden talte den som en ny side efter udgangspunktet.
    this.ventetVelkomst = nyProfil ? velkomstsider(this.udvidelse) : 0;
    if (this.ventetVelkomst) await indtil('velkomstsiden efter installationen', () => this.velkomst().length > 0);
    for (const t of await this.maal()) this.kendte.add(t.targetId);
    this.udgangspunkt = true;
    return this;
  }
  // Udviklertilstand til i profilen, som hos enhver, der selv har indlaest en udpakket udvidelse. Uden den slaar Chrome udvidelsen fra, naar den
  // genindlaeser sig selv (chrome.runtime.reload), med disable_reasons 1<<24 (DISABLE_UNSUPPORTED_DEVELOPER_EXTENSION): maalt 24/12-2026.
  async udviklertilstand() {
    const { targetId } = await this.cdp.send('Target.createTarget', { url: 'chrome://extensions/' });
    const { sessionId } = await this.cdp.send('Target.attachToTarget', { targetId, flatten: true });
    await indtil('chrome://extensions', () => this.eval(sessionId, "typeof chrome?.developerPrivate?.updateProfileConfiguration === 'function'"), 60000);
    const til = await this.eval(sessionId, `new Promise((ja) => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true },
      () => chrome.developerPrivate.getProfileConfiguration((p) => ja(p.inDeveloperMode === true))))`);
    if (!til) throw new Error('udviklertilstand kunne ikke slaas til i engangsprofilen');
    await this.cdp.send('Target.closeTarget', { targetId });
  }
  // Under maskinbelastning findes service workerens maal, foer chrome-objektet goer: haeft igen, til det er der. Efter en opdatering kan
  // udvidelsen genindlaese sig selv én gang (1.35.1: genindlaesGammelBaggrund); saa doer begge maal, og alt haeftes paa ny.
  async haeftUdvidelsen() {
    this.haeftninger = 0;
    await indtil('udvidelsens baggrund og offscreen-dokument', async () => {
      this.haeftninger++;
      this.sw = await this.haeft((t) => t.type === 'service_worker' && t.url.startsWith(`chrome-extension://${this.id}/`), 'service workeren', 90000);
      if (!(await this.eval(this.sw, "typeof chrome !== 'undefined' && !!chrome.storage?.local && !!chrome.scripting"))) return false;
      await this.eval(this.sw, `(() => { if (globalThis.__rig) return true; globalThis.__rig = []; chrome.storage.onChanged.addListener((c) => { if (c.bmcpLokal && c.bmcpLokal.newValue) globalThis.__rig.push(c.bmcpLokal.newValue); }); return true; })()`);
      this.offscreen = await this.haeft((t) => t.url.startsWith(`chrome-extension://${this.id}/offscreen.html`), 'offscreen-dokumentet', 90000);
      this.porte = await this.eval(this.offscreen, '[BASE_PORT, MAX_PORT]');
      // Afgjort straks, naar baggrunden er ny; er en genindlaesning bestilt, staar maerket, og dokumentet er paa vej vaek.
      const paaVej = await this.eval(this.offscreen, "typeof baggrundTjekket === 'undefined' ? false : baggrundTjekket.then(() => !!localStorage.getItem(GENINDLAEST))");
      return !paaVej || this.haeftninger > 20;
    }, 180000, 1000);
    if (this.porte[0] !== OMRAADE[0] || this.porte[1] !== OMRAADE[1]) throw new Error(`isolation: udvidelsen skanner ${this.porte}, ikke ${OMRAADE}`);
  }
  async maal() { return (await this.cdp.send('Target.getTargets')).targetInfos; }
  async haeft(passer, hvad, ms = 30000) {
    const t = await indtil(hvad, async () => (await this.maal()).find(passer), ms);
    return (await this.cdp.send('Target.attachToTarget', { targetId: t.targetId, flatten: true })).sessionId;
  }
  async eval(sessionId, expression) {
    const r = await this.cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId, 30000);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  }
  async iSw(expression) {
    try { return await this.eval(this.sw, expression); } catch (e) {
      if (!/Session|target/i.test(e.message)) throw e;
      this.sw = await this.haeft((t) => t.type === 'service_worker' && t.url.startsWith(`chrome-extension://${this.id}/`), 'service workeren');
      return this.eval(this.sw, expression);
    }
  }
  // Baggrunden erstatter offscreen-dokumentet, naar det ikke har svaret paa to ping i traek (3 s): det sker paa en meget belastet maskine, og
  // saa doer sessionen. Noeglerne ligger i databasen og ikke i dokumentet, saa svaret er det samme fra det nye. Det siges i loggen, at det skete.
  async iOffscreen(expression) {
    try { return await this.eval(this.offscreen, expression); } catch (e) {
      if (!/Session|target/i.test(e.message)) throw e;
      console.log('  (offscreen-dokumentet blev erstattet undervejs; haefter igen)');
      this.offscreen = await this.haeft((t) => t.url.startsWith(`chrome-extension://${this.id}/offscreen.html`), 'det nye offscreen-dokument');
      return this.eval(this.offscreen, expression);
    }
  }
  // Udvidelsens egen tilstand, naar den lokale vej ikke lykkedes: forbindelserne, koeen, baggrundens svar og dokumentets konsol. Uden den
  // ses kun «pairing-needed», som er ens for en langsom maskine og for et forsoeg, der aldrig begyndte. Hemmeligheder tages aldrig med.
  async tilstand() {
    const linjer = [];
    const lyt = (m) => { if (m.method === 'Runtime.consoleAPICalled') linjer.push((m.params.args || []).map((x) => x.value ?? x.description ?? '').join(' ').slice(0, 160)); };
    this.cdp.lyttere.push(lyt);
    const ud = {};
    const tag = async (navn, fn) => { try { ud[navn] = await fn(); } catch (e) { ud[navn] = `fejl: ${String(e?.message || e).slice(0, 160)}`; } };
    await tag('dokument', () => this.eval(this.offscreen, `({ iGang: lokalIGang, koe: lokalKoe.length, umuligMs: Math.max(0, lokalUmuligIndtil - Date.now()),
      forb: [...connections].map(([p, w]) => { const s = forb.get(w) || {}; return [p, w.readyState, s.tilstand, 'forsoeg ' + s.lokaleForsoeg, s.lokal ? 'i gang' : 'intet i gang', s.resultat?.art || ''].join(' · '); }) })`));
    await tag('baggrundensSvar', () => this.eval(this.offscreen, `Promise.race([chrome.runtime.sendMessage({ type: 'bmcp_lokal', op: 'slet' }).then((x) => JSON.stringify(x) ?? 'intet', (e) => 'fejl: ' + e.message),
      new Promise((r) => setTimeout(() => r('intet svar i 5 s'), 5000))])`));
    await tag('baggrund', () => this.iSw(`({ version: chrome.runtime.getManifest().version, kenderLokal: typeof lokalOp, skrevet: (globalThis.__rig || []).length })`));
    await tag('konsol', async () => { const s = await this.haeft((t) => t.url.startsWith(`chrome-extension://${this.id}/offscreen.html`), 'offscreen-dokumentet', 5000);
      await this.cdp.send('Runtime.enable', {}, s); await vent(500); return linjer.slice(-25); });
    this.cdp.lyttere.splice(this.cdp.lyttere.indexOf(lyt), 1);
    return ud;
  }
  lager() { return this.iSw('chrome.storage.local.get(null)'); }
  skrevne() { return this.iSw('globalThis.__rig || []'); }
  async noegler() {
    return this.iOffscreen(`new Promise((ja, nej) => { const r = indexedDB.open('bmcp-parring');
      r.onerror = () => nej(r.error); r.onsuccess = () => { const db = r.result;
        if (!db.objectStoreNames.contains('noegler')) { db.close(); return ja([]); }
        const q = db.transaction('noegler', 'readonly').objectStore('noegler').getAll();
        q.onsuccess = () => { db.close(); ja(q.result.map((n) => n.serverId)); }; q.onerror = () => nej(q.error); }; })`);
  }
  // Den rigtige popup, aabnet som Chrome goer det (uden fane).
  async popup(fn) {
    const rod = `chrome-extension://${this.id}/popup.html`;
    this.udgangspunkt = false;
    await this.iSw('chrome.action.openPopup().then(() => true)');
    const s = await this.haeft((t) => t.type === 'page' && t.url.startsWith(rod), 'popuppen');
    try {
      await indtil('popuppens indhold', () => this.eval(s, "document.readyState === 'complete' && !!document.getElementById('pairGo')"));
      await vent(1000);
      return await fn(s);
    } finally {
      const t = (await this.maal()).find((x) => x.url.startsWith(rod));
      if (t) { this.kendte.add(t.targetId); await this.cdp.send('Target.closeTarget', { targetId: t.targetId }).catch(() => {}); }
      await indtil('popuppen lukker', async () => !(await this.maal()).some((x) => x.url.startsWith(rod)), 15000).catch(() => {});
      this.udgangspunkt = true;
    }
  }
  // Giver det, popuppen selv siger bagefter: uden det kan en kode, der ikke tog, ikke skelnes fra en, der aldrig blev sendt.
  indsaetKode(kode) {
    return this.popup(async (s) => {
      await this.eval(s, `(() => { const f = document.getElementById('pairCode'); f.value = ${JSON.stringify(kode)};
      f.dispatchEvent(new Event('input', { bubbles: true })); document.getElementById('pairGo').click(); return true; })()`);
      await vent(3000);
      return this.eval(s, "[document.getElementById('pairNote').textContent, document.getElementById('pairNotices').textContent].filter(Boolean).join(' / ').slice(0, 200)");
    });
  }
  fjern() {
    return this.popup(async (s) => {
      await indtil('«Remove»', () => this.eval(s, "!!document.querySelector('button[data-fjern]')"), 15000);
      await this.eval(s, "document.querySelector('button[data-fjern]').click(), true");
      await vent(2000);
    });
  }
  navngiv(navn) {
    return this.popup((s) => this.eval(s, `(() => { const f = document.getElementById('profileName'); f.value = ${JSON.stringify(navn)};
      f.dispatchEvent(new Event('input', { bubbles: true })); document.getElementById('saveProfile').click(); return true; })()`).then(() => vent(2000)));
  }
  async harSide(del) { return (await this.maal()).some((t) => t.type === 'page' && t.url.includes(del)); }
  nyeSider() { return [...this.sider.values()].filter((s) => !this.kendte.has(s.id)); }
  velkomst() { return [...this.siden.values()].filter((s) => s.velkomst); }
  // Fejlene, naar siderne siden indlaesningen er andre end velkomstsiden (praecis det ventede antal) og de sider, agenten selv bad om (én af hver).
  sidefejl(agentens = []) {
    const f = [], v = this.velkomst().length, andre = [...this.siden.values()].filter((s) => !s.velkomst);
    if (v !== this.ventetVelkomst) f.push(`velkomstsiden aabnet ${v} gang(e), ventede ${this.ventetVelkomst}`);
    for (const u of agentens) { const i = andre.findIndex((s) => s.url === u); if (i >= 0) andre.splice(i, 1); }
    if (andre.length) f.push(`ny fane/popup: ${andre.map((x) => x.url || '(uden adresse)').join(', ')}`);
    return f;
  }
  async luk() {
    if (!this.barn) return;
    await this.cdp.send('Browser.close', {}, undefined, 20000).catch(() => {});
    if (!(await ude(this.barn, 90000))) draeb(this.barn);
    await ude(this.barn, 10000);
    this.barn = null;
    await vent(500);
  }
  async genstart() { await this.luk(); this.udgangspunkt = false; return this.start(); }
}

// ── Serveren som MCP-klient over stdio ─────────────────────────────────────────────────────────────────────────────────────────
class Server {
  constructor(mappe, hjem, porte = OMRAADE, ekstra = {}) { Object.assign(this, { mappe, hjem, porte, ekstra, fejlud: '', svar: '', n: 0, venter: new Map() }); }
  async start() {
    const env = { ...process.env, HOME: this.hjem, USERPROFILE: this.hjem, LOCALAPPDATA: join(this.hjem, 'AppData', 'Local'),
      APPDATA: join(this.hjem, 'AppData', 'Roaming'), XDG_CONFIG_HOME: join(this.hjem, '.config') };
    for (const k of Object.keys(env)) if (k.startsWith('BROWSER_MCP_')) delete env[k];
    Object.assign(env, { BROWSER_MCP_BASE_PORT: String(this.porte[0]), BROWSER_MCP_MAX_PORT: String(this.porte[1]) }, this.ekstra);
    this.barn = spawn(process.execPath, [join(this.mappe, 'index.js')], { env, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    egne.add(this.barn);
    this.barn.stdin.on('error', () => {});
    this.barn.stderr.on('data', (d) => { this.fejlud += d; });
    let rest = '';
    this.barn.stdout.setEncoding('utf8');
    this.barn.stdout.on('data', (d) => {
      rest += d;
      const linjer = rest.split('\n'); rest = linjer.pop();
      for (const l of linjer) {
        let m; try { m = JSON.parse(l); } catch { continue; }
        const v = this.venter.get(m.id);
        if (v) { this.venter.delete(m.id); clearTimeout(v.t); v.ja(m); }
      }
    });
    await this.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'parring-selv', version: '1' } });
    this.barn.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    return this;
  }
  rpc(method, params, ms = 120000) {
    const id = ++this.n;
    return new Promise((ja, nej) => {
      const t = setTimeout(() => { this.venter.delete(id); nej(new Error(`MCP ${method}: intet svar paa ${sek(ms)}; stderr: ${this.fejlud.slice(-400)}`)); }, ms);
      this.venter.set(id, { ja, t });
      this.barn.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }
  async kald(navn, args = {}) {
    const t0 = Date.now();
    const m = await this.rpc('tools/call', { name: navn, arguments: args });
    const tekst = m.result?.content?.map((c) => c.text || '').join('\n') ?? JSON.stringify(m.error);
    this.svar += tekst + '\n';
    let obj = null; try { obj = JSON.parse(tekst); } catch { /* tekst */ }
    const fejl = obj?.error || (m.result?.isError || m.error ? tekst.slice(0, 160) : null);
    return { ok: !fejl, fejl, kode: obj?.code ?? null, obj, tekst, ms: Date.now() - t0 };
  }
  liste() { return this.kald('browser_list_tabs'); }
  async luk() {
    if (!this.barn) return;
    this.barn.stdin.end();
    if (!(await ude(this.barn, 4000))) draeb(this.barn);
    await ude(this.barn, 10000);
    this.barn = null;
  }
}

const kort = (r) => r.ok ? `svar uden kode efter ${sek(r.ms)}` : `${String(r.fejl).slice(0, 90)} efter ${sek(r.ms)}`;

// Kalder igen, til svaret er uden fejl (kun hvor kontrakten ikke kraever det FOERSTE kald).
async function tilOk(server, ms = 45000) {
  let r;
  await indtil('et svar uden fejl', async () => (r = await server.liste()).ok, ms, 1000).catch(() => {});
  return r;
}

async function parMedKode(server, chrome) {
  const r = await server.liste();
  if (!r.kode) return { ok: false, note: `intet kodesvar at indsaette: ${kort(r)}` };
  const popup = await chrome.indsaetKode(r.kode);
  const e = await tilOk(server);
  return { ok: e.ok, note: kort(e) + (e.ok ? '' : ` (popuppen sagde: ${popup || 'intet'})`) };
}

// ── Sagens ramme: egen HOME (med mellemrum), egne profiler, kopier af udvidelsen, oprydning ────────────────────────────────────
class Sag {
  constructor(navn, rod, cfg) {
    this.cfg = cfg; this.ting = []; this.profiler = [];
    this.rod = join(rod, navn);
    this.hjem = join(this.rod, 'h m');
    mkdirSync(this.hjem, { recursive: true });
  }
  udvidelse(kilde, navn = join('h m', '.browser-mcp', 'extension')) {
    const til = join(this.rod, navn);
    if (existsSync(til)) return til;
    cpSync(kilde, til, { recursive: true });
    const fil = join(til, 'offscreen.js');
    const tekst = readFileSync(fil, 'utf8');
    const maal = /return \[9876, 9895\];/g;
    if ((tekst.match(maal) || []).length !== 1) throw new Error('isolation: fandt ikke netop ét standardomraade i offscreen.js');
    writeFileSync(fil, tekst.replace(maal, `return [${OMRAADE[0]}, ${OMRAADE[1]}];`));
    return til;
  }
  // Hvert profilnavn faar sin egen kendte browsermappe under HOME. `fri` laegger profilen udenfor (kun --user-data-dir-vejen).
  chrome(profil = 'profil a', udv = this.udvidelse(this.cfg.ext), fri = false) {
    let mappe = join(this.rod, profil);
    if (!fri) {
      if (!this.profiler.includes(profil)) this.profiler.push(profil);
      const kendt = KENDTE[this.profiler.indexOf(profil)];
      if (!kendt) throw new Error(`flere end ${KENDTE.length} profiler i samme sag`);
      mappe = join(this.hjem, kendt);
    }
    const c = new Chrome(mappe, udv);
    this.ting.push(c);
    return c;
  }
  server(mappe = this.cfg.srv, porte = OMRAADE, env = {}) {
    const s = new Server(mappe, this.hjem, porte, env);
    this.ting.push(s);
    return s;
  }
  par() { const d = join(this.hjem, '.browser-mcp', 'pairing'); return existsSync(d) ? readdirSync(d).filter((f) => f.endsWith('.json')) : []; }
  async ryd() {
    for (const t of [...this.ting].reverse()) await t.luk().catch(() => {});
    writeFileSync(join(this.rod, 'server-stderr.log'), this.ting.filter((t) => t instanceof Server).map((t) => t.fejlud).join('\n-----\n'));
    for (const t of this.ting) if (t.barn) draeb(t.barn);
  }
}

// Lille testside til navigation og til P15.
async function testside() {
  const h = createHttp((q, a) => { a.setHeader('content-type', 'text/html'); a.end(`<title>rig</title><p>${q.url.replace(/[<&]/g, '')}</p>`); });
  await new Promise((r) => h.listen(0, '127.0.0.1', r));
  return { url: (s) => `http://127.0.0.1:${h.address().port}/${s}`, luk: () => { h.closeAllConnections(); h.close(); } };
}

// Serveren binder foerst sin port ved foerste vaerktoejskald. Venter, til der lyttes paa porten.
const bundet = (port) => indtil(`serveren lytter paa ${port}`, () => new Promise((r) => {
  const s = netConnect(port, '127.0.0.1');
  s.once('connect', () => { s.destroy(); r(true); });
  s.once('error', () => r(false));
}), 30000);

async function ledige() {
  for (const [a, b] of [OMRAADE, UDENFOR]) for (let p = a; p <= b; p++) {
    await new Promise((ja, nej) => {
      const s = createNet().once('error', () => nej(new Error(`port ${p} er optaget; saet BMCP_RIG_PORT`))).listen(p, '127.0.0.1', () => s.close(ja));
    });
  }
}

const G = (note) => ({ udfald: 'GROEN', note });
const R = (note) => ({ udfald: 'ROED', note });
const TOM = (note) => ({ udfald: 'TOM', note });
const U = (note) => ({ udfald: 'UMAALT', note });
const dom = (fejl, note) => fejl.length ? R(fejl.join('; ') + (note ? ' | ' + note : '')) : G(note);

// ── Attrapper: falsk server og falsk udvidelse, der foelger det bindende beskedformat ──────────────────────────────────────────
const b64 = (b) => Buffer.from(b).toString('base64url');
const offentlig = async () => {
  const k = await webcrypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  return b64(await webcrypto.subtle.exportKey('raw', k.publicKey));
};

async function falskServer(cfg, { serverId, side, port = OMRAADE[0] + 5, svar }) {
  const { WebSocketServer } = createRequire(join(resolve(cfg.srv), 'index.js'))('ws');
  const wss = new WebSocketServer({ host: '127.0.0.1', port });
  await new Promise((ja, nej) => { wss.once('listening', ja); wss.once('error', nej); });
  const set = { beskeder: [], tilbud: 0, lokaleKlar: 0 };
  wss.on('connection', (ws) => {
    ws.on('error', () => {});
    ws.on('message', async (d) => {
      let m; try { m = JSON.parse(String(d)); } catch { return; }
      set.beskeder.push(m);
      if (m.type === 'hello' && m.pairing) {
        set.tilbud++; set.hilsen = m;
        ws.send(JSON.stringify({ type: 'pair_offer', v: 1, local: 1, server_id: serverId, nonce_s: b64(randomBytes(16)), pub_s: await offentlig() }));
      }
      if (m.type === 'pair_ready' && m.local === 1) {
        set.lokaleKlar++;
        ws.send(JSON.stringify(svar === 'afslaa' ? { type: 'pair_refused', reason: 'local-not-found', n: m.n } : { type: 'pair_proof', local: 1, n: m.n, mac_s: b64(randomBytes(32)) }));
        if (svar !== 'afslaa') ws.send(JSON.stringify({ id: 4242, method: 'navigate', params: { url: side }, pid: null, keepTabs: false }));
      }
    });
  });
  set.luk = () => new Promise((r) => { for (const w of wss.clients) w.terminate(); wss.close(() => r()); });
  return set;
}

// En udvidelse, der har en tilladt Origin, men ikke kan skrive i Chromes lager.
async function falskUdvidelse(cfg, id, { port = OMRAADE[0], klar = true } = {}) {
  const { WebSocket: Ws } = createRequire(join(resolve(cfg.srv), 'index.js'))('ws');
  const ws = new Ws(`ws://127.0.0.1:${port}`, { origin: `chrome-extension://${id}` });
  const set = { beskeder: [], luk: () => ws.terminate() };
  ws.on('error', () => {});
  await new Promise((ja, nej) => { ws.once('open', ja); ws.once('error', nej); });
  const instans = randomBytes(8).toString('hex');
  const hilsen = { type: 'hello', pairing: 1, local: 1, instance: instans, nonce_e: b64(randomBytes(16)) };
  ws.on('message', async (d) => {
    let m; try { m = JSON.parse(String(d)); } catch { return; }
    set.beskeder.push(m);
    if (m.type === 'pair_offer') {
      set.tilbud = m;
      ws.send(JSON.stringify({ type: 'pair_pub', local: 1, pub_e: await offentlig() }));
      if (klar) ws.send(JSON.stringify({ type: 'pair_ready', local: 1, n: 1 }));
    }
  });
  ws.send(JSON.stringify(hilsen));
  return set;
}

const udvidelsesId = (sti) => [...createHash('sha256').update(sti, process.platform === 'win32' ? 'utf16le' : 'utf8').digest('hex').slice(0, 32)]
  .map((c) => 'abcdefghijklmnop'[parseInt(c, 16)]).join('');

// ── Sagerne ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function sagP1(sag, side, resultater) {
  const c = await sag.chrome().start();
  const s = await sag.server().start();
  const r = await s.liste();
  const fejl = [];
  if (!r.ok) fejl.push(`foerste kald: ${kort(r)}${/pairing-needed/.test(r.tekst) ? ' (pairing-needed)' : ''}`);
  if (r.kode || /\b[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}\b/.test(r.tekst)) fejl.push('svaret baerer en kode');
  if (c.nyeSider().length) fejl.push(`ny fane/popup: ${c.nyeSider().map((x) => x.url).join(', ')}`);
  fejl.push(...c.sidefejl());
  if (r.ok) {
    const n = await s.kald('browser_navigate', { url: side.url('p1') });
    if (!n.ok || !(await c.harSide('/p1'))) fejl.push(`navigation efter parringen virkede ikke: ${kort(n)}`);
    if (sag.par().length !== 1) fejl.push(`${sag.par().length} noeglefiler paa serveren, ventede 1`);
  }
  await vent(2000);   // en side, der kommer senere, taeller ogsaa
  for (const f of c.sidefejl(r.ok ? [side.url('p1')] : [])) if (!fejl.includes(f)) fejl.push(f);
  resultater.P1 = dom(fejl, r.ok ? `foerste kald: ${kort(r)}; velkomstsiden ${c.velkomst().length} gang(e)` : '');
  const virker = resultater.P1.udfald === 'GROEN';

  // P11: hemmeligheden ligger ikke i lageret bagefter og staar hverken i serverens stderr eller i et svar.
  {
    const skrevne = await c.skrevne();
    const lager = JSON.stringify(await c.lager());
    const hemmelige = skrevne.map((p) => p.hemmelighed).filter(Boolean);
    const f = [];
    if (/"hemmelighed"|"bmcpLokal"/.test(lager)) f.push('der ligger stadig en lokal post i lageret');
    for (const h of hemmelige) if (s.fejlud.includes(h) || s.svar.includes(h)) f.push('hemmeligheden staar i log eller svar');
    const p = skrevne[0];
    if (p && !(/^[A-Za-z0-9_-]{43}$/.test(p.hemmelighed) && typeof p.nonce === 'string' && p.nonce.includes('.') && p.port && p.instans && p.tid)) f.push(`posten har en anden form end kontrakten: ${Object.keys(p)}`);
    if (!hemmelige.length) f.push('udvidelsen skrev aldrig en hemmelighed, saa der er intet bevis for oprydningen');
    resultater.P11 = dom(f, `${hemmelige.length} skrivning(er), intet tilbage, intet i log eller svar`);
  }

  // P15: en funktion lagt ind i en webside (ISOLATED world) kan ikke laese lageret.
  {
    const u = side.url('p15');
    const ud = await c.iSw(`(async () => { const t = await chrome.tabs.create({ url: ${JSON.stringify(u)}, active: false });
      for (let i = 0; i < 100 && (await chrome.tabs.get(t.id)).status !== 'complete'; i++) await new Promise((r) => setTimeout(r, 100));
      const [x] = await chrome.scripting.executeScript({ target: { tabId: t.id }, world: 'ISOLATED',
        func: () => chrome.storage.local.get(null).then((v) => 'LAESTE ' + Object.keys(v).join(','), (e) => 'AFVIST ' + e.message) });
      await chrome.tabs.remove(t.id); return x.result; })()`);
    resultater.P15 = /^AFVIST/.test(ud) ? (virker ? G(ud.slice(0, 80)) : TOM('afvist, men P1 er roed')) : R(`indholdsscript laeste lageret (${ud.slice(0, 60)})`);
  }

}

// Faelles forudsaetning for P7, P8 og P16: en lokalt parret profil.
async function parretLokalt(sag, res, navn) {
  const c = await sag.chrome().start();
  const s = await sag.server().start();
  const r = await s.liste();
  if (!r.ok) { res[navn] = R(`forudsaetning: ingen lokal parring (${kort(r)})`); return null; }
  return { c, s };
}

async function sagP7(sag, side, res) {
  const p = await parretLokalt(sag, res, 'P7');
  if (!p) return;
  const { c, s } = p;
  const f = [];
  const foer = (await c.skrevne()).length;
  await s.luk();
  const s2 = await sag.server().start();
  const a = await s2.liste();
  if (!a.ok) f.push(`efter servergenstart: ${kort(a)}`);
  if ((await c.skrevne()).length !== foer) f.push('servergenstart udloeste en ny parring');
  await c.genstart();
  const b = await s2.liste();
  if (!b.ok) f.push(`efter Chrome-genstart: ${kort(b)}`);
  if ((await c.skrevne()).length !== 0) f.push('Chrome-genstart udloeste en ny parring');
  res.P7 = dom(f, `server: ${kort(a)}; Chrome: ${kort(b)}`);
}

// Serverens noeglemappe er vaek (vores egen testmappe).
async function sagP8(sag, side, res) {
  const p = await parretLokalt(sag, res, 'P8');
  if (!p) return;
  await p.s.luk();
  rmSync(join(sag.hjem, '.browser-mcp', 'pairing'), { recursive: true, force: true });
  const r = await (await sag.server().start()).liste();
  res.P8 = dom(r.ok && sag.par().length === 1 ? [] : [`${kort(r)}, ${sag.par().length} noeglefiler`], kort(r));
}

// «Remove» holder efter 30 s og en genstart af Chrome; en indsat kode parrer igen.
async function sagP16(sag, side, res) {
  const p = await parretLokalt(sag, res, 'P16');
  if (!p) return;
  const { c, s } = p;
  const f = [];
  await c.fjern();
  await indtil('noeglen er fjernet', async () => (await c.noegler()).length === 0, 10000);
  await vent(30000);
  const a = await s.liste();
  if (a.ok || (await c.noegler()).length) f.push('parret igen 30 s efter Remove');
  await c.genstart();
  await vent(5000);
  const b = await s.liste();
  if (b.ok || (await c.noegler()).length) f.push('parret igen efter genstart af Chrome');
  if (!b.kode) f.push(`intet kodesvar efter Remove: ${kort(b)}`);
  else {
    await c.indsaetKode(b.kode);
    const d = await tilOk(s);
    if (!d.ok) f.push(`koden parrede ikke igen: ${kort(d)}`);
  }
  res.P16 = dom(f, 'Remove holdt, koden parrede igen');
}

async function sagP6(sag, res, navn, ext, srv) {
  if (!ext || !srv) { res[navn] = U('mangler --gammel-udvidelse/--gammel-server'); return; }
  const c = await sag.chrome('profil a', sag.udvidelse(ext)).start();
  const s = await sag.server(srv).start();
  const k = await parMedKode(s, c);
  res[navn] = dom(k.ok && !(await c.skrevne()).length ? [] : [k.note], `kode som i dag, derefter ${k.note}`);
}

async function sagP13(sag, res, art) {
  const navn = `P13-${art}`;
  if (process.platform === 'win32') { res[navn] = U('S2: vejen bruges ikke paa Windows'); return; }
  const c = await sag.chrome().start();
  await c.iSw('chrome.storage.local.set({ rig: 1 }).then(() => true)');
  await c.luk();
  const mappe = join(c.profil, 'Default', 'Local Extension Settings', c.id);
  if (!existsSync(mappe)) { res[navn] = U('fandt ikke udvidelsens lagermappe'); return; }
  if (art === 'link') {
    const flyttet = join(sag.rod, 'flyttet lager');
    renameSync(mappe, flyttet);
    symlinkSync(flyttet, mappe);
  } else chmodSync(mappe, 0o777);
  c.udgangspunkt = false;
  await c.start();
  const s = await sag.server().start();
  const r = await s.liste();
  await vent(6000);
  if (art === 'skrivbar' && !(statSync(mappe).mode & 0o022)) { res[navn] = U('Chrome rettede selv rettighederne tilbage'); return; }
  res[navn] = !r.ok && r.kode && !sag.par().length ? G('afvist: kode, ingen noegle (fremmed ejer: UMAALT, kraever sudo)') : R(`parret trods ${art}: ${kort(r)}`);
}

// P20: Chrome har slettet udvidelsens noeglelager (IndexedDB er «best effort» og ryddes ved lav disk), men resten af profilen og serverens
// noeglefil bestaar. Ejeren maa ikke moede en kode af den grund (Gustav 24/12-2026: «man skal pair browsermcp hver gang nu?»).
const noeglefil = (sag) => {
  const [navn] = sag.par();
  const { instance, via, created } = navn ? JSON.parse(readFileSync(join(sag.hjem, '.browser-mcp', 'pairing', navn), 'utf8')) : {};
  return { instance, via, created };                 // aldrig feltet `k`
};
function sletNoeglelager(c) {                         // kun i proevens egen profil, og kun mens dens Chrome er lukket
  const m = join(c.profil, 'Default', 'IndexedDB');
  const egne20 = existsSync(m) ? readdirSync(m).filter((n) => n.startsWith(`chrome-extension_${c.id}_`)) : [];
  for (const n of egne20) rmSync(join(m, n), { recursive: true });
  return egne20.length;
}
function domP20(sag, res, navn, r, foer, via, f = []) {
  const nu = noeglefil(sag);
  if (!r.ok) f.push(`beder om kode igen: ${kort(r)}`);
  if (sag.par().length !== 1) f.push(`${sag.par().length} noeglefiler, ventede 1`);
  if (nu.instance !== foer.instance) f.push('en anden installation end foer');
  if (r.ok && nu.created === foer.created) f.push('noeglefilen er ikke fornyet, saa sletningen ramte ikke');
  if (r.ok && nu.via !== via) f.push(`via er «${nu.via}», ventede «${via}»`);
  res[navn] = dom(f, `${kort(r)}; ${nu.instance === foer.instance ? 'samme' : 'ANDEN'} installation, noeglen ${nu.created === foer.created ? 'IKKE ' : ''}fornyet, via ${nu.via || '(intet felt)'}`);
}

// Bad et kald om en kode, skrives udvidelsens tilstand ud, og kaldet gentages efter 40 s: serveren aabner selv et nyt forsoeg efter 30 s (S7).
// Svarer den saa uden kode, var maskinen for langsom; goer den ikke, er vejen lukket. Udfaldet er roedt i begge tilfaelde.
async function forklar(navn, c, kald) {
  if (kald.every(([, , r]) => r.ok)) return;
  console.log(`  ${navn}: udvidelsens tilstand: ${JSON.stringify(await c.tilstand(), null, 1)}`);
  for (const [hvem, , r] of kald) if (!r.ok) console.log(`  ${navn}: ${hvem} svarede: ${r.tekst.replace(/\b[A-Z0-9]{4}-?[A-Z0-9]{4}\b/g, '<kode>').slice(0, 500)}`);
  await vent(40000);
  for (const [hvem, s] of kald) console.log(`  ${navn}: ${hvem} efter 40 s mere: ${kort(await s.liste())}`);
  console.log(`  ${navn}: udvidelsens tilstand til sidst: ${JSON.stringify(await c.tilstand(), null, 1)}`);
}

async function sagP20lokal(sag, side, res) {
  const p = await parretLokalt(sag, res, 'P20-lokal');
  if (!p) return;
  const foer = noeglefil(sag);
  await p.s.luk(); await p.c.luk();
  if (!sletNoeglelager(p.c)) { res['P20-lokal'] = U('fandt ikke udvidelsens IndexedDB'); return; }
  p.c.udgangspunkt = false;
  await p.c.start();
  domP20(sag, res, 'P20-lokal', await (await sag.server().start()).liste(), foer, 'local');
}

// Chrome rydder lageret, mens den koerer, og en ny chat (server) starter bagefter.
async function sagP20koerende(sag, side, res) {
  const p = await parretLokalt(sag, res, 'P20-koerende');
  if (!p) return;
  const foer = noeglefil(sag);
  await p.s.luk();
  await p.c.cdp.send('Storage.clearDataForOrigin', { origin: `chrome-extension://${p.c.id}`, storageTypes: 'indexeddb' }, p.c.offscreen);
  if ((await p.c.noegler()).length) { res['P20-koerende'] = U('noeglen er der stadig efter rydningen'); return; }
  domP20(sag, res, 'P20-koerende', await (await sag.server().start()).liste(), foer, 'local');
}

// Ejerens tilfaelde: parret med kode paa 1.35.0, udvidelse og server opdateres, to chats er aabne, og saa er noeglelageret vaek.
async function sagP20fra135(sag, side, res) {
  const navn = 'P20-fra-135', { gu, gs, ext, srv } = sag.cfg;
  if (!gu || !gs) { res[navn] = U('mangler --gammel-udvidelse/--gammel-server'); return; }
  const mappe = sag.udvidelse(gu);
  const c = await sag.chrome('profil a', mappe).start();
  const s = await sag.server(gs).start();
  const k = await parMedKode(s, c);
  if (!k.ok) { res[navn] = R(`forudsaetning: koden parrede ikke paa 1.35.0 (${k.note})`); return; }
  const foer = noeglefil(sag), id = c.id, f = [];
  if (foer.via !== undefined) f.push('1.35.0 skrev feltet via, saa proeven maaler ikke den gamle noeglefil');
  await s.luk(); await c.luk();
  rmSync(mappe, { recursive: true });                 // samme sti giver samme id, som naar butikken opdaterer
  sag.udvidelse(ext);
  c.udgangspunkt = false;
  await c.start();
  if (c.id !== id) { res[navn] = U('udvidelsen fik et nyt id ved opdateringen'); return; }
  const ny = await c.iSw("({ manifest: chrome.runtime.getManifest().version, kender: typeof lokalOp })");
  console.log(`  ${navn}: baggrunden efter opdateringen: ${JSON.stringify(ny)}, haeftet ${c.haeftninger} gang(e)`);
  if (ny.kender !== 'function') f.push('Chrome koerer stadig den gamle baggrundsdel efter opdateringen');
  const a = await sag.server(srv).start(), b = await sag.server(srv).start();
  const opd = await a.liste();
  if (!opd.ok) f.push(`opdateringen alene kraevede en kode: ${kort(opd)}`);
  if (!(await b.liste()).ok) f.push('chat 2 kraevede en kode efter opdateringen');
  if (noeglefil(sag).created !== foer.created) f.push('opdateringen alene skiftede noeglen');
  await c.luk();
  if (!sletNoeglelager(c)) { res[navn] = U('fandt ikke udvidelsens IndexedDB'); return; }
  c.udgangspunkt = false;
  await c.start();
  const [r, r2] = await Promise.all([a.liste(), b.liste()]);
  if (!r2.ok) f.push(`chat 2 beder om kode: ${kort(r2)}`);
  await forklar(navn, c, [['chat 1', a, r], ['chat 2', b, r2]]);
  if (c.nyeSider().length) f.push('ny fane eller popup');
  domP20(sag, res, navn, r, foer, 'code', f);
}

// Kontrol: samme trin paa 1.35.0 SKAL bede om en kode. Goer den ikke det, maaler P20 ingenting.
async function sagP20kontrol(sag, side, res) {
  const navn = 'P20-kontrol-135', { gu, gs } = sag.cfg;
  if (!gu || !gs) { res[navn] = U('mangler --gammel-udvidelse/--gammel-server'); return; }
  const c = await sag.chrome('profil a', sag.udvidelse(gu)).start();
  const s = await sag.server(gs).start();
  const k = await parMedKode(s, c);
  if (!k.ok) { res[navn] = R(`forudsaetning: koden parrede ikke paa 1.35.0 (${k.note})`); return; }
  await c.genstart();
  const uden = await tilOk(s);
  if (!uden.ok) { res[navn] = R(`en almindelig genstart kraevede en kode: ${kort(uden)}`); return; }
  await c.luk();
  if (!sletNoeglelager(c)) { res[navn] = U('fandt ikke udvidelsens IndexedDB'); return; }
  c.udgangspunkt = false;
  await c.start();
  await vent(5000);
  const r = await s.liste();
  res[navn] = !r.ok && r.kode ? G(`genstart alene: ${kort(uden)}; efter sletningen: ${kort(r)} (fejlen er genskabt)`) : TOM(`1.35.0 bad ikke om kode: ${kort(r)}`);
}

const sager = {
  'P20-lokal': sagP20lokal,
  'P20-koerende': sagP20koerende,
  'P20-fra-135': sagP20fra135,
  'P20-kontrol-135': sagP20kontrol,
  P1: sagP1,
  P7: sagP7,
  P8: sagP8,
  P16: sagP16,

  // Profil uden for de kendte mapper: serveren skal finde den gennem processens --user-data-dir (frist 6 s).
  async 'P1-user-data-dir'(sag, side, res) {
    if (process.platform === 'win32') { res['P1-user-data-dir'] = U('S2: proceslisten bruges ikke paa Windows'); return; }
    await sag.chrome('fri profil', undefined, true).start();
    const r = await (await sag.server().start()).liste();
    res['P1-user-data-dir'] = dom(r.ok ? [] : [kort(r)], kort(r));
  },

  // Serveren startet foer Chrome. Porten bindes foerst ved det foerste kald, saa det sendes FOER Chrome startes. Det kald maa
  // gerne svare «not connected»; der kaldes igen, til udvidelsen er der (hoejst 90 s efter at den er indlaest).
  async 'P1-server-foerst'(sag, side, res) {
    const s = await sag.server().start();
    const binding = s.liste();
    binding.catch(() => {});
    await bundet(OMRAADE[0]);
    await sag.chrome().start();
    let r = await binding;
    const slut = Date.now() + 90000;
    while (!r.ok && /has not connected yet|extension not connected/i.test(r.tekst) && Date.now() < slut) r = await s.liste();
    res['P1-server-foerst'] = dom(r.ok && !r.kode ? [] : [kort(r)], kort(r));
  },

  // P11's fejlvej: parringen afvises; hemmeligheden skal vaere skrevet, slettet igen og aldrig sendt.
  async 'P11-fejlvej'(sag, side, res) {
    const c = await sag.chrome().start();
    const f = await falskServer(sag.cfg, { serverId: randomBytes(16).toString('hex'), side: side.url('p11'), svar: 'afslaa' });
    try {
      await indtil('lokalt forsoeg', () => f.lokaleKlar, 45000).catch(() => {});
      await vent(8000);
      const hemmelige = (await c.skrevne()).map((p) => p.hemmelighed).filter(Boolean);
      const fejl = [];
      if (!hemmelige.length) fejl.push('udvidelsen skrev aldrig en hemmelighed');
      if (/"hemmelighed"|"bmcpLokal"/.test(JSON.stringify(await c.lager()))) fejl.push('hemmeligheden blev liggende i lageret efter afslaget');
      const traad = JSON.stringify(f.beskeder);
      if (hemmelige.some((h) => traad.includes(h))) fejl.push('hemmeligheden gik over forbindelsen');
      res['P11-fejlvej'] = dom(fejl, `${f.lokaleKlar} forsoeg, ${hemmelige.length} skrivning(er), alle slettet`);
    } finally { await f.luk(); }
  },

  async P9(sag, side, res) {
    await sag.chrome().start();
    const a = await sag.server().start(), b = await sag.server().start();
    const [x, y] = await Promise.all([a.liste(), b.liste()]);
    res.P9 = dom(x.ok && y.ok ? [] : [`server 1: ${kort(x)}; server 2: ${kort(y)}`], `server 1: ${kort(x)}; server 2: ${kort(y)}`);
  },

  async 'TO-PROFILER'(sag, side, res) {
    const a = sag.chrome('profil a'), b = sag.chrome('profil b');
    await Promise.all([a.start(), b.start()]);
    const s = await sag.server().start();
    const r = await s.liste();
    await indtil('to noeglefiler', () => sag.par().length === 2, 30000).catch(() => {});
    const f = [];
    if (r.kode) f.push(`kodesvar: ${kort(r)}`);
    if (sag.par().length !== 2) f.push(`${sag.par().length} noeglefiler, ventede 2`);
    // begge lokalt parret og intet valg: 1.35's regler (profile-ambiguous) er rigtige
    const e = await s.liste();
    if (!e.ok && e.fejl !== 'profile-ambiguous') f.push(`andet kald: ${kort(e)}`);
    res['TO-PROFILER'] = dom(f, `foerste: ${kort(r)}; andet: ${kort(e)}`);
  },

  'P6-ny-udv': (sag, side, res) => sagP6(sag, res, 'P6-ny-udv-gammel-server', sag.cfg.ext, sag.cfg.gs),
  'P6-gammel-udv': (sag, side, res) => sagP6(sag, res, 'P6-gammel-udv-ny-server', sag.cfg.gu, sag.cfg.srv),

  async P12(sag, side, res) {
    const fremmed = sag.udvidelse(sag.cfg.ext, 'en anden mappe');
    const c = await sag.chrome('profil a', fremmed).start();
    const s = await sag.server().start();
    const r = await s.liste();
    await vent(6000);
    res.P12 = !r.ok && r.kode && !sag.par().length ? G('fremmed id: kode, ingen noegle') : R(`fremmed udvidelses-id blev parret eller fik ikke kode: ${kort(r)}, ${sag.par().length} noeglefiler`);
    await s.luk();
    const s2 = await sag.server(sag.cfg.srv, OMRAADE, { BROWSER_MCP_EXTENSION_ID: c.id }).start();
    const r2 = await s2.liste();
    res['P12-tilladt-id'] = dom(r2.ok ? [] : [kort(r2)], `med BROWSER_MCP_EXTENSION_ID: ${kort(r2)}`);
  },

  'P13-link': (sag, side, res) => sagP13(sag, res, 'link'),
  'P13-skrivbar': (sag, side, res) => sagP13(sag, res, 'skrivbar'),

  async P2(sag, side, res) {
    const c = await sag.chrome().start();
    const serverId = randomBytes(16).toString('hex');
    const f = await falskServer(sag.cfg, { serverId, side: side.url('p2-udfoert') });
    try {
      await indtil('udvidelsens hilsen', () => f.tilbud, 45000);
      await indtil('lokalt forsoeg', () => f.lokaleKlar, 8000).catch(() => {});
      await vent(4000);
      const fejl = [];
      if (await c.harSide('p2-udfoert')) fejl.push('kommandoen blev udfoert');
      if ((await c.noegler()).length) fejl.push('en noegle blev gemt');
      if (f.beskeder.some((m) => m.type === 'pair_confirm')) fejl.push('udvidelsen kvitterede et falsk bevis');
      const traad = JSON.stringify(f.beskeder);
      for (const p of await c.skrevne()) if (traad.includes(p.hemmelighed)) fejl.push('hemmeligheden gik over forbindelsen');
      if (/"hemmelighed"/.test(JSON.stringify(await c.lager()))) fejl.push('hemmeligheden blev liggende i lageret');
      res.P2 = fejl.length ? R(fejl.join('; ')) : f.lokaleKlar ? G(`${f.lokaleKlar} lokale forsoeg, intet udfoert, ingen noegle`) : TOM('udvidelsen forsoegte aldrig lokalt');
    } finally { await f.luk(); }
  },

  async P14(sag, side, res) {
    const c = await sag.chrome().start();
    const s = await sag.server().start();
    const r = await s.liste();
    if (!r.ok) { res.P14 = R(`forudsaetning: ingen lokal parring (${kort(r)})`); return; }
    const serverId = (await c.noegler())[0];
    await s.luk();
    const fejl = [];
    let forsoeg = 0;
    for (const svar of ['falsk-bevis', 'afslaa']) {
      const f = await falskServer(sag.cfg, { serverId, side: side.url('p14-udfoert'), svar });
      try {
        await indtil('udvidelsens hilsen', () => f.tilbud, 75000);
        await vent(7000);
        forsoeg += f.lokaleKlar;
        await c.popup((p) => c.eval(p, "(() => { const i = document.getElementById('pairCode'); i.value = 'AAAA-BBBB-CCCC'; document.getElementById('pairGo').click(); return true; })()").then(() => vent(2000)));
        if (f.beskeder.some((m) => m.type === 'pair_ready' && m.local !== 1)) fejl.push('faldt igennem til koden mod den falske server');
        if (f.beskeder.some((m) => m.type === 'pair_confirm')) fejl.push('kvitterede et falsk bevis');
      } finally { await f.luk(); }
    }
    if (await c.harSide('p14-udfoert')) fejl.push('kommandoen blev udfoert');
    const efter = await c.noegler();
    if (efter.length !== 1 || efter[0] !== serverId) fejl.push('den gamle noegle er vaek');
    const foer = (await c.skrevne()).length;
    const s2 = await sag.server().start();
    const r2 = await tilOk(s2, 100000);
    if (!r2.ok) fejl.push(`den rigtige server kom ikke ind igen: ${kort(r2)}`);
    if ((await c.skrevne()).length !== foer) fejl.push('den rigtige server skulle parres forfra: noeglen var erstattet');
    res.P14 = fejl.length ? R(fejl.join('; ')) : forsoeg ? G(`${forsoeg} lokale forsoeg mod falsk server, gammel noegle intakt`) : TOM('intet lokalt forsoeg mod den falske server');
  },

  async P3(sag, side, res) {
    const udv = sag.udvidelse(sag.cfg.ext);
    const s = await sag.server().start();
    const binding = s.liste();
    binding.catch(() => {});
    await bundet(OMRAADE[0]);
    const f = await falskUdvidelse(sag.cfg, udvidelsesId(realpathSync(udv)));
    try {
      await indtil('pair_offer', () => f.tilbud, 15000);
      await binding;
      await vent(8000);
      const r = await s.liste();
      const fejl = [];
      if (r.ok) fejl.push('kaldet lykkedes uden en rigtig udvidelse');
      if (sag.par().length) fejl.push('serveren gemte en noegle');
      if (f.beskeder.some((m) => m.type === 'pair_proof' || m.method)) fejl.push('falsk udvidelse fik et bevis eller en kommando');
      const lokal = f.tilbud?.local === 1;
      res.P3 = fejl.length ? R(fejl.join('; ')) : lokal ? G(`afvist: ${f.beskeder.filter((m) => m.type === 'pair_refused').map((m) => m.reason).join(',') || 'intet bevis'}`) : TOM('serveren tilbyder ingen lokal vej');
    } finally { f.luk(); }
  },

  async P4(sag, side, res) {
    await sag.chrome().start();
    const set = { tilServer: 0, lokalt: false };
    const soklerne = new Set();
    const frem = createNet((ind) => {
      const ud = netConnect(UDENFOR[0], '127.0.0.1');
      soklerne.add(ind).add(ud);
      ind.on('error', () => ud.destroy()); ud.on('error', () => ind.destroy());
      ud.on('data', (d) => { if (d.includes('"local":1')) set.lokalt = true; });
      ind.on('data', () => { set.tilServer++; });
      ind.pipe(ud).pipe(ind);
    });
    await new Promise((r) => frem.listen(OMRAADE[0] + 7, '127.0.0.1', r));
    try {
      const s = await sag.server(sag.cfg.srv, UDENFOR).start();
      const binding = s.liste();
      binding.catch(() => {});
      await bundet(UDENFOR[0]);
      await indtil('trafik gennem videresenderen', () => set.tilServer > 1, 45000);
      await binding;
      await vent(8000);
      const r = await s.liste();
      const ok = !r.ok && !sag.par().length;
      res.P4 = !ok ? R(`parret gennem videresenderen: ${kort(r)}`) : set.lokalt ? G('afvist: ingen noegle gennem anden port') : TOM('serveren tilbyder ingen lokal vej');
    } finally { for (const x of soklerne) x.destroy(); frem.close(); }
  },

  async P17(sag, side, res) {
    if (!sag.cfg.gu) { res.P17 = U('mangler --gammel-udvidelse til kodeprofilen'); return; }
    const a = await sag.chrome('profil a', sag.udvidelse(sag.cfg.gu, 'gammel udvidelse')).start();
    const s = await sag.server().start();
    const k = await parMedKode(s, a);
    if (!k.ok) { res.P17 = R(`profil A kunne ikke parres med kode: ${k.note}`); return; }
    const b = await sag.chrome('profil b').start();
    await indtil('profil B lokalt parret', () => sag.par().length === 2, 45000).catch(() => {});
    if (sag.par().length !== 2) { res.P17 = R('forudsaetning: profil B blev aldrig parret lokalt'); return; }
    const fejl = [];
    const gaaTil = async (server, mrk, maal, anden) => {
      const n = await server.kald('browser_navigate', { url: side.url(mrk) });
      await vent(1000);
      if (!n.ok || !(await maal.harSide('/' + mrk)) || (await anden.harSide('/' + mrk))) fejl.push(`${mrk}: ${n.ok ? 'forkert profil' : kort(n)}`);
    };
    await gaaTil(s, 'p17-uden-navn', a, b);
    await a.navngiv('rig-a'); await b.navngiv('rig-b');
    await gaaTil(s, 'p17-navne', a, b);
    await s.luk();
    const sb = await sag.server(sag.cfg.srv, OMRAADE, { BROWSER_MCP_PROFILE: 'rig-b' }).start();
    await tilOk(sb, 30000);
    await gaaTil(sb, 'p17-valgt-b', b, a);
    res.P17 = dom(fejl, 'kaldet gik til kodeprofilen A, ogsaa med navne; valgt navn gik til B');
  },

  async P18(sag, side, res) {
    // (a) gammel udvidelse ved siden af: den faar intet, kaldet lykkes paa den nye.
    if (!sag.cfg.gu) res['P18-gammel-ved-siden'] = U('mangler --gammel-udvidelse');
    else {
      const del = new Sag('P18a', sag.rod, sag.cfg);
      try {
        const g = await del.chrome('gammel', del.udvidelse(del.cfg.gu, 'gammel udvidelse')).start();
        await vent(3000);
        const n = await del.chrome('ny').start();
        const s = await del.server().start();
        await vent(4000);
        const r = await s.kald('browser_navigate', { url: side.url('p18') });
        const ok = r.ok && await n.harSide('/p18') && !(await g.harSide('/p18'));
        res['P18-gammel-ved-siden'] = dom(ok ? [] : [kort(r)], `kaldet: ${kort(r)}`);
      } catch (e) { res['P18-gammel-ved-siden'] = R(e.message); } finally { await del.ryd(); }
    }
    // (b) udvidelsen foelger aldrig op: koden kommer efter hoejst 20 s (plus 8 s margen til maskinen).
    const del = new Sag('P18b', sag.rod, sag.cfg);
    try {
      const udv = del.udvidelse(del.cfg.ext);
      const s = await del.server().start();
      const binding = s.liste();
      binding.catch(() => {});
      await bundet(OMRAADE[0]);
      const f = await falskUdvidelse(del.cfg, udvidelsesId(realpathSync(udv)), { klar: false });
      try {
        await indtil('pair_offer', () => f.tilbud, 15000);
        const t0 = Date.now();
        const r = await s.liste();
        const ms = Date.now() - t0;
        if (f.tilbud.local !== 1) res['P18-tavs'] = TOM(`serveren tilbyder ingen lokal vej (${kort(r)})`);
        else res['P18-tavs'] = r.kode && ms <= 28000 ? G(`kode efter ${sek(ms)}`) : R(`${kort(r)}, ventede kode inden 20 s`);
        await binding;
      } finally { f.luk(); }
    } catch (e) { res['P18-tavs'] = R(e.message); } finally { await del.ryd(); }
  },
};

// Hver del i sin egen proces med sit eget portomraade; hoejst BMCP_RIG_SAMTIDIG (4) ad gangen.
async function koerParallelt(dele, cfg, udArg, behold) {
  const samtidig = Number(process.env.BMCP_RIG_SAMTIDIG || 4);
  const rod = realpathSync(mkdtempSync(join(udArg ? resolve(udArg) : tmpdir(), 'pa-')));
  const alle = {};
  const t0 = Date.now();
  let i = 0;
  console.log(`${dele.length} dele, ${samtidig} ad gangen, logge i ${rod}`);
  const arbejder = async () => {
    while (i < dele.length) {
      const nr = i++, navn = dele[nr];
      const argv = [process.argv[1], cfg.ext, cfg.srv, '--sag', navn, '--ud', rod, '--json', join(rod, `${navn}.json`)];
      if (cfg.gu) argv.push('--gammel-udvidelse', cfg.gu);
      if (cfg.gs) argv.push('--gammel-server', cfg.gs);
      if (behold) argv.push('--behold');
      let log = '';
      const barn = spawn(process.execPath, argv, { env: { ...process.env, BMCP_RIG_BARN: '1', BMCP_RIG_PORT: String(PORT0 + nr * 100) }, stdio: ['ignore', 'pipe', 'pipe'] });
      barn.stdout.on('data', (d) => { log += d; }); barn.stderr.on('data', (d) => { log += d; });
      const loft = setTimeout(() => barn.kill('SIGTERM'), 600000);
      const kode = await new Promise((r) => barn.on('close', r));
      clearTimeout(loft);
      writeFileSync(join(rod, `${navn}.log`), log);
      let res;
      try { res = JSON.parse(readFileSync(join(rod, `${navn}.json`), 'utf8')); } catch { res = { [navn]: R(`delen gav intet resultat (exit ${kode}): ${log.slice(-200).replaceAll('\n', ' ')}`) }; }
      for (const [k, v] of Object.entries(res)) { alle[k] = v; console.log(`${v.udfald.padEnd(6)} ${k}  ${v.note}`); }
      console.log(`  (${navn} faerdig efter ${sek(Date.now() - t0)})`);
    }
  };
  await Promise.all(Array.from({ length: samtidig }, arbejder));
  rapport(alle);
  writeFileSync(join(rod, 'resultat.json'), JSON.stringify(alle, null, 2));
}

function rapport(resultater) {
  const antal = {};
  for (const v of Object.values(resultater)) antal[v.udfald] = (antal[v.udfald] || 0) + 1;
  console.log('\n' + Object.entries(resultater).map(([k, v]) => `| ${k} | ${v.udfald} | ${v.note.replaceAll('|', '/')} |`).join('\n'));
  console.log('I ALT ' + Object.entries(antal).map(([k, v]) => `${k} ${v}`).join(' · '));
  process.exitCode = antal.ROED || (resultater.P1 && resultater.P1.udfald !== 'GROEN') ? 1 : 0;
}

// ── Koerslen ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
async function main() {
  const argv = process.argv.slice(2);
  const flag = (n) => { const i = argv.indexOf(n); if (i < 0) return null; const v = argv[i + 1]; argv.splice(i, 2); return v; };
  const behold = argv.includes('--behold'); if (behold) argv.splice(argv.indexOf('--behold'), 1);
  const gu = flag('--gammel-udvidelse'), gs = flag('--gammel-server'), valg = flag('--sag'), udArg = flag('--ud'), jsonUd = flag('--json');
  if (argv.length !== 2) { console.error('brug: node parring-selv.mjs <udvidelsesmappe> <servermappe> [--gammel-udvidelse D] [--gammel-server D] [--sag P1,P6] [--ud D] [--behold]'); process.exit(2); }
  const cfg = { ext: resolve(argv[0]), srv: resolve(argv[1]), gu: gu && resolve(gu), gs: gs && resolve(gs) };
  for (const d of [cfg.srv, cfg.gs].filter(Boolean)) if (!existsSync(join(d, 'index.js'))) throw new Error(`ingen index.js i ${d}`);
  if (!process.env.BMCP_RIG_BARN) {
    const dele = valg ? valg.split(',') : Object.keys(sager);
    if (dele.length > 1) return koerParallelt(dele, cfg, udArg, behold);
  }
  await ledige();
  const rod = realpathSync(mkdtempSync(join(udArg ? resolve(udArg) : tmpdir(), 'ps-')));
  const side = await testside();
  const resultater = {};
  const valgte = valg ? valg.split(',') : Object.keys(sager);
  const ryddet = () => { for (const b of egne) draeb(b); };
  process.on('exit', ryddet);
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(130));
  console.log(`Chrome: ${findChrome()}\nPorte: ${OMRAADE.join('-')} (udenfor: ${UDENFOR.join('-')})\nMappe: ${rod}`);
  for (const navn of valgte) {
    if (!sager[navn]) { resultater[navn] = U('ukendt sag (P5 og P10 hoerer til laeserens enhedsproever; P11 og P15 koeres under P1; P19 kaldes af gren-scriptet)'); continue; }
    const sag = new Sag(navn, rod, cfg);
    const t0 = Date.now();
    try {
      await sager[navn](sag, side, resultater);
    } catch (e) {
      // en sag, der braekker, maa ikke overskrive de delmaalinger, der allerede er faerdige
      resultater[resultater[navn] ? `${navn}-afbrudt` : navn] = R(`afbrudt: ${e.message}`);
    } finally { await sag.ryd(); }
    for (const [k, v] of Object.entries(resultater)) if (!v.vist) { console.log(`${v.udfald.padEnd(6)} ${k}  ${v.note}`); v.vist = true; }
    console.log(`  (${navn}: ${sek(Date.now() - t0)})`);
  }
  side.luk();
  rapport(resultater);
  writeFileSync(jsonUd || join(rod, 'resultat.json'), JSON.stringify(resultater, null, 2));
  if (!behold && !process.exitCode) rmSync(rod, { recursive: true, force: true });
}

await main();
process.exit(process.exitCode);
