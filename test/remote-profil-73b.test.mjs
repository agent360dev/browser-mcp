/**
 * 7.3 (BMCP-R2 del 2, D73b): en Remote-session styrer kun den valgte, parrede Chrome-profil - ingen fallback.
 *
 * Kontrakten CMCP-7.BMCP73 binder Remote-sessionen til «entydig lokalt valgt og parret profil» og udelukker «profilfallback».
 * «BMCP's normale lokale session kan ved bortfald af sin profillås vælge profil igen. Remote-bindingen afbrydes i samme situation.»
 * Prøven viser det, en Remote-session (BROWSER_MCP_REMOTE_SESSION sat, se D73a) får:
 *   B1  uden BROWSER_MCP_PROFILE: profile-not-chosen, sent:false, intet sendt - også med kun én installation forbundet;
 *   B2  kun en parret udvidelse: en udvidelse fra før parringen får extension-too-old-to-pair, sent:false, også på en maskine,
 *       der aldrig har parret (lokalt godtages den dér stadig);
 *   B3  efter ét profile-disconnected svarer hvert senere kald profile-disconnected, sent:false, og intet sendes - også når samme
 *       installation kommer tilbage. Kontrol: den lokale session (uden Remote) vælger den stadig igen, som før.
 *
 * Mangler på 52658ba6: Remote-reglerne i mcp-server/index.js (på 52658ba6 ignoreres BROWSER_MCP_REMOTE_SESSION, så alle tre kald
 * når udvidelsen). Prøven bruger ingen ny funktion, kun serverens svar og det, udvidelsen modtager.
 *
 * Ingen Chrome, intet net: ægte serverprocesser med en midlertidig HOME, udvidelsen er test/hjaelp/falsk-udvidelse.mjs, og alle porte
 * er 29876-29895 på 127.0.0.1 (serveren tager den første ledige og siger hvilken i sin log). Serverne kører én ad gangen.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { FalskUdvidelse, bevistUdvidelse, venteTil, vent } from './hjaelp/falsk-udvidelse.mjs';

const SRV = fileURLToPath(new URL('../mcp-server/index.js', import.meta.url));
const BASE = 29876;
const MAX = 29895;
const INSTANS = 'b73b73b73b73b73b';
const PROFIL = 'Arbejde';
const FIXTUR = (m) => (m.method === 'list_tabs' ? { tabs: [], session: 'fixture-73', color: 'blue' } : { ok: true });
const nyNoegle = () => randomBytes(32).toString('base64url');   // 43 tegn, som adapteren laver dem
const listTabs = (u) => u.kommandoer.filter((m) => m.method === 'list_tabs');

const boern = new Set();
const mapper = [];
after(() => {
  for (const b of boern) { try { b.kill('SIGKILL'); } catch {} }
  boern.clear();
  for (const d of mapper) if (/\/bmcp-73b-[A-Za-z0-9]+$/.test(d)) { try { rmSync(d, { recursive: true, force: true }); } catch {} }
});

function nytHjem() {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), 'bmcp-73b-')));
  mapper.push(d);
  mkdirSync(join(d, 'arbejde'));
  return d;
}

/** Miljøet for en prøveserver: egen HOME, ingen Chrome-start, portene i 29876-29895, og hverken KEEP_TABS eller Remote, medmindre givet. */
function miljoe(hjem, env) {
  const e = { ...process.env, HOME: hjem, USERPROFILE: hjem, BROWSER_MCP_TOKEN: '', BROWSER_MCP_PROFILE: '', BROWSER_MCP_EXTENSION_ID: '',
    BROWSER_MCP_START_CHROME: '', BROWSER_MCP_CHROME_PROFILE_DIR: '', BROWSER_MCP_BASE_PORT: String(BASE), BROWSER_MCP_MAX_PORT: String(MAX) };
  delete e.BROWSER_MCP_KEEP_TABS;
  delete e.BROWSER_MCP_REMOTE_SESSION;
  return { ...e, ...env };
}

/** En ægte server (mcp-server/index.js) som MCP-klient over stdio. Svarer, når initialize er besvaret. */
async function startServer({ hjem = nytHjem(), env = {} } = {}) {
  const p = spawn(process.execPath, [SRV], { cwd: join(hjem, 'arbejde'), stdio: ['pipe', 'pipe', 'pipe'], env: miljoe(hjem, env) });
  boern.add(p);
  let log = '';
  let doed = null;
  const ventende = new Map();
  p.stderr.on('data', (d) => { log += d.toString(); });
  p.stdin.on('error', () => {});
  p.on('error', (e) => { doed = `kunne ikke køre: ${e.message}`; for (const f of [...ventende.values()]) f({ doed }); ventende.clear(); });
  p.on('exit', (kode, signal) => {
    doed = signal ? `døde af ${signal}` : `sluttede med kode ${kode}`;
    for (const f of [...ventende.values()]) f({ doed });
    ventende.clear();
  });
  let buf = '';
  let nr = 0;
  p.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const l = buf.slice(0, i); buf = buf.slice(i + 1);
      let m; try { m = JSON.parse(l); } catch { continue; }
      if (m.id !== undefined && ventende.has(m.id)) { const f = ventende.get(m.id); ventende.delete(m.id); f(m); }
    }
  });
  const send = (o) => p.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n');
  const rpc = (method, params, frist = 60000) => new Promise((ok, fejl) => {
    if (doed) return fejl(new Error(`intet svar på ${method}: serveren ${doed}; log:\n${log || '(tom)'}`));
    const id = ++nr;
    const ur = setTimeout(() => { ventende.delete(id); fejl(new Error(`intet svar på ${method} efter ${frist} ms; log:\n${log || '(tom)'}`)); }, frist);
    ur.unref?.();
    ventende.set(id, (m) => {
      clearTimeout(ur);
      if (m.doed) fejl(new Error(`intet svar på ${method}: serveren ${m.doed}; log:\n${log || '(tom)'}`)); else ok(m);
    });
    send({ id, method, params });
  });
  try {
    await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'proeve-73b', version: '0' } }, 120000);
  } catch (e) { try { p.kill('SIGKILL'); } catch {} throw e; }
  send({ method: 'notifications/initialized' });

  const kald = (name, args = {}, frist = 120000) => rpc('tools/call', { name, arguments: args }, frist).then((m) => {
    if (m.error) throw new Error(JSON.stringify(m.error));
    const dele = (m.result.content || []).filter((c) => c.type === 'text').map((c) => c.text);
    let json = null; try { json = JSON.parse(dele[0]); } catch {}
    return { isError: m.result.isError === true, tekst: dele.join('\n'), json };
  });
  /** Det første værktøjskald binder porten. Giver porten (fra serverens log) og det første kalds svar (et løfte). */
  async function bind() {
    const foerste = kald('browser_list_tabs', {}, 120000);
    foerste.catch(() => {});
    for (let i = 0; i < 750; i++) {
      const m = log.match(/listening on ws:\/\/127\.0\.0\.1:(\d+)/);
      if (m) {
        const port = Number(m[1]);
        assert.ok(port >= BASE && port <= MAX, `serveren lyttede uden for 29876-29895: ${port}`);
        return { port, foerste };
      }
      if (doed) break;
      await vent(40);
    }
    throw new Error('serveren bandt aldrig en port: ' + log);
  }
  const stop = () => new Promise((ok) => { if (p.exitCode !== null || p.signalCode !== null) return ok(); p.once('exit', ok); p.kill('SIGKILL'); });
  return { proces: p, hjem, kald, bind, log: () => log, stop };
}

/**
 * Et hjem, hvor udvidelsen er parret én gang - med en almindelig, lokal server (parringen er lokal og uændret). Nøgler og server-id
 * bor i HOME, så en senere server i samme hjem godtager udvidelsen med samme nøgler (bevistUdvidelse).
 */
async function parretHjem() {
  const hjem = nytHjem();
  const s = await startServer({ hjem });
  try {
    const { port, foerste } = await s.bind();
    const u = await new FalskUdvidelse({ port, instans: INSTANS, profil: PROFIL, svar: FIXTUR }).forbind();
    u.hilsen();
    await u.ventPaa('pair_offer');
    await venteTil(() => u.noeglepar, 30000);
    await foerste.catch(() => null);
    const svar = await s.kald('browser_list_tabs');
    assert.equal(svar.json?.error, 'pairing-needed', `opsætningen: parringen gav ikke en kode: ${svar.tekst}`);
    u.indsaetKode(svar.json.code);
    await u.ventPaa('pair_ok');
    await venteTil(() => u.parret);
    assert.equal(u.parret, true, 'opsætningen: udvidelsen blev ikke parret');
    await vent(80);
    u.luk();
    return { hjem, noegler: u.noegler };
  } finally { await s.stop(); }
}

// ── B1: ingen valgt profil ─────────────────────────────────────────────────────────────────────────────────────────────────
test('B1 Remote uden BROWSER_MCP_PROFILE: profile-not-chosen, sent:false og intet sendt - også med én parret installation',
  { timeout: 240000 }, async () => {
    const { hjem, noegler } = await parretHjem();
    const s = await startServer({ hjem, env: { BROWSER_MCP_REMOTE_SESSION: nyNoegle() } });
    try {
      const { port, foerste } = await s.bind();
      const u = await bevistUdvidelse({ port, noegler, instans: INSTANS, profil: PROFIL, svar: FIXTUR });
      await vent(200);   // den fulde hilsen skal nå serveren
      const r0 = await foerste.catch(() => null);
      const r = await s.kald('browser_list_tabs');
      assert.equal(r.json?.error, 'profile-not-chosen', `en Remote-session uden valgt profil skal ikke vælge selv: ${r.tekst}`);
      assert.equal(r.json?.sent, false);
      assert.match(r.json?.note || '', /Remote/, 'noten skal sige, at en Remote-session aldrig vælger profil selv (ikke «flere er forbundet»)');
      for (const x of [r0, r]) if (x) assert.doesNotMatch(x.tekst, /fixture-73/, 'et kald nåede udvidelsen');
      assert.equal(listTabs(u).length, 0, 'list_tabs nåede udvidelsen uden en valgt profil');
      u.luk();
    } finally { await s.stop(); }
  });

// ── B2: kun parret ─────────────────────────────────────────────────────────────────────────────────────────────────────────
test('B2 Remote godtager kun en parret udvidelse: en fra før parringen får extension-too-old-to-pair, også på en maskine, der aldrig har parret',
  { timeout: 240000 }, async () => {
    const hjem = nytHjem();   // aldrig parret: lokalt ville den gamle udvidelse blive godtaget her
    const s = await startServer({ hjem, env: { BROWSER_MCP_REMOTE_SESSION: nyNoegle(), BROWSER_MCP_PROFILE: PROFIL } });
    try {
      const { port, foerste } = await s.bind();
      const u = await new FalskUdvidelse({ port, auto: false, instans: INSTANS }).forbind();
      u.ws.on('message', (d) => { let m; try { m = JSON.parse(String(d)); } catch { return; } if (m.method) u.send({ id: m.id, result: FIXTUR(m) }); });
      u.send({ type: 'hello', extensionId: u.id, version: '1.34.0', name: null, instance: INSTANS, profile: PROFIL });
      await vent(200);
      const r0 = await foerste.catch(() => null);
      const r = await s.kald('browser_list_tabs');
      assert.equal(r.json?.error, 'extension-too-old-to-pair', `en uparret udvidelse må ikke styres af en Remote-session: ${r.tekst}`);
      assert.equal(r.json?.sent, false);
      for (const x of [r0, r]) if (x) assert.doesNotMatch(x.tekst, /fixture-73/, 'et kald nåede den uparrede udvidelse');
      assert.equal(listTabs(u).length, 0, 'list_tabs nåede den uparrede udvidelse');
      u.luk();
    } finally { await s.stop(); }
  });

// ── B3: tab af profilbindingen ─────────────────────────────────────────────────────────────────────────────────────────────
/** Kald 1 når installationen; den forsvinder (kald 2); samme installation kommer tilbage (kald 3 og 4). */
async function tabOgGenkomst(env) {
  const { hjem, noegler } = await parretHjem();
  const s = await startServer({ hjem, env: { BROWSER_MCP_PROFILE: PROFIL, ...env } });
  try {
    const { port, foerste } = await s.bind();
    const e1 = await bevistUdvidelse({ port, noegler, instans: INSTANS, profil: PROFIL, svar: FIXTUR });
    await vent(200);
    await foerste.catch(() => null);
    const r1 = await s.kald('browser_list_tabs');
    e1.luk();
    // Kald 2 prøver, hvad der sker EFTER tabet. Når det frem, før serveren har set lukningen, er det sendt til en død forbindelse, og så
    // svarer serveren rigtigt nok noget andet (GitHubs Mac 27/12). Derfor ventes der på serverens egen linje om lukningen.
    for (let i = 0; i < 750 && !s.log().includes('Chrome extension disconnected'); i++) await vent(40);
    assert.match(s.log(), /Chrome extension disconnected/, 'serveren opdagede aldrig, at udvidelsen lukkede');
    const r2 = await s.kald('browser_list_tabs');   // genforsøgene løber ud, så låsen erklæres mistet
    const e2 = await bevistUdvidelse({ port, noegler, instans: INSTANS, profil: PROFIL, svar: FIXTUR });
    await vent(300);
    const r3 = await s.kald('browser_list_tabs');
    const r4 = await s.kald('browser_list_tabs');
    const tilE2 = listTabs(e2).length;
    e2.luk();
    return { r1, r2, r3, r4, tilE2 };
  } finally { await s.stop(); }
}

test('B3 Remote: efter tab af profilbindingen svarer hvert senere kald profile-disconnected, også når samme installation kommer tilbage',
  { timeout: 300000 }, async () => {
    const { r1, r2, r3, r4, tilE2 } = await tabOgGenkomst({ BROWSER_MCP_REMOTE_SESSION: nyNoegle() });
    assert.equal(r1.isError, false, `kald 1 skulle nå den valgte, parrede profil: ${r1.tekst}`);
    assert.match(r1.tekst, /fixture-73/);
    assert.equal(r2.json?.error, 'profile-disconnected', r2.tekst);
    assert.equal(r2.json?.sent, false);
    for (const [navn, r] of [['kald 3', r3], ['kald 4', r4]]) {
      assert.equal(r.json?.error, 'profile-disconnected', `${navn}: Remote-bindingen skulle være afbrudt, ikke valgt igen: ${r.tekst}`);
      assert.equal(r.json?.sent, false, navn);
      assert.doesNotMatch(r.tekst, /fixture-73/, `${navn} nåede udvidelsen`);
    }
    for (const r of [r2, r3]) assert.doesNotMatch(r.json?.note || '', /picks an installation anew/, 'noten lover et nyt valg, som en Remote-session ikke får');
    assert.equal(tilE2, 0, 'den genforbundne installation fik en kommando fra den afbrudte Remote-session');
  });

test('B3 kontrol: den lokale session (uden Remote) vælger stadig samme installation igen efter profile-disconnected', { timeout: 300000 }, async () => {
  const { r1, r2, r3, r4, tilE2 } = await tabOgGenkomst({});
  assert.equal(r1.isError, false, r1.tekst);
  assert.equal(r2.json?.error, 'profile-disconnected', r2.tekst);
  assert.equal(r3.isError, false, `lokalt skal kaldet efter profile-disconnected vælge igen: ${r3.tekst}`);
  assert.match(r3.tekst, /fixture-73/);
  assert.equal(r4.isError, false, r4.tekst);
  assert.ok(tilE2 >= 2, `den genforbundne installation fik ${tilE2} kommandoer, ventede 2`);
});
