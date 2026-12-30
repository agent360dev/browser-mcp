/**
 * 7.3: den lokale parring maa aldrig kunne udloeses gennem Remote. En Remote-session (BROWSER_MCP_REMOTE_SESSION) styres af en klient, der
 * ikke sidder ved computeren: den maa hverken faa en parringskode, faa serveren til at tilbyde en parring eller gemme en noegle.
 * Kontrakten for selv-parringen (lokal vej) forudsaetter et menneske paa computeren; denne proeve bliver roed, hvis Remote kan parre.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync, realpathSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir, networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { connect } from 'node:net';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { FalskUdvidelse, bevistUdvidelse, venteTil, vent } from './hjaelp/falsk-udvidelse.mjs';

const SRV = fileURLToPath(new URL('../mcp-server/index.js', import.meta.url));
const CLI = fileURLToPath(new URL('../mcp-server/bin/cli.js', import.meta.url));
const BASE = 29876;
const MAX = 29895;
const INSTANS = 'a73a73a73a73a73a';
const PROFIL = 'Arbejde';
const FIXTUR = (m) => (m.method === 'list_tabs' ? { tabs: [], session: 'fixture-73', color: 'blue' } : { ok: true });
const nyNoegle = () => randomBytes(32).toString('base64url');   // 43 tegn, som adapteren laver dem
const listTabs = (u) => u.kommandoer.filter((m) => m.method === 'list_tabs');

const boern = new Set();
const mapper = [];
after(() => {
  for (const b of boern) { try { b.kill('SIGKILL'); } catch {} }
  boern.clear();
  for (const d of mapper) if (/\/bmcp-73c-[A-Za-z0-9]+$/.test(d)) { try { rmSync(d, { recursive: true, force: true }); } catch {} }
});

function nytHjem() {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), 'bmcp-73c-')));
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

/** En ægte server (index.js, eller bin/cli.js uden argumenter) som MCP-klient over stdio. Svarer, når initialize er besvaret. */
async function startServer({ hjem = nytHjem(), env = {}, fil = SRV } = {}) {
  const p = spawn(process.execPath, [fil], { cwd: join(hjem, 'arbejde'), stdio: ['pipe', 'pipe', 'pipe'], env: miljoe(hjem, env) });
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
    await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'proeve-73a', version: '0' } }, 120000);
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


const KODE_MOENSTER = /\b[0-9A-HJKMNP-TV-Z]{4}[- ][0-9A-HJKMNP-TV-Z]{4}\b/;
const noeglefiler = (hjem) => {
  try {
    const d = join(hjem, '.browser-mcp', 'pairing');
    return Object.fromEntries(readdirSync(d).filter((f) => f !== 'server-id').sort().map((f) => [f, readFileSync(join(d, f), 'utf8')]));
  } catch { return {}; }
};
const antalLukket = (log) => (log.match(/Extension disconnected/g) || []).length;

/** Paa en raa, uparret udvidelse: proev alle parringsbeskeder, ogsaa dem serveren ikke har bedt om, og den lokale vej. */
async function proevAtParre(u) {
  u.send({ type: 'pair_pub', pub_e: 'B'.repeat(87), local: 1 });
  u.send({ type: 'pair_ready', local: 1 });
  u.send({ type: 'pair_ready' });
  u.send({ type: 'pair_confirm', mac_e: 'A'.repeat(43), local: 1 });
  await vent(1500);
}

test('kontrol: en LOKAL server tilbyder parring og giver en kode (ellers kan proeven nedenfor ikke blive roed)', async () => {
  const s = await startServer();
  try {
    const { port, foerste } = await s.bind();
    const u = await new FalskUdvidelse({ port, instans: INSTANS, profil: PROFIL, svar: FIXTUR }).forbind();
    u.hilsen();
    await u.ventPaa('pair_offer');
    await foerste.catch(() => null);
    const svar = await s.kald('browser_list_tabs');
    assert.equal(svar.json?.error, 'pairing-needed');
    assert.match(svar.tekst, KODE_MOENSTER);
    u.luk();
  } finally { await s.stop(); }
});

test('Remote: en uparret udvidelse faar intet tilbud, ingen noegle gemmes, og svaret til klienten har ingen kode', async () => {
  const s = await startServer({ env: { BROWSER_MCP_REMOTE_SESSION: nyNoegle() } });
  try {
    const { port, foerste } = await s.bind();
    const u = await new FalskUdvidelse({ port, instans: INSTANS, profil: PROFIL, svar: FIXTUR }).forbind();
    u.hilsen({ local: 1 });
    await vent(1500);
    await proevAtParre(u);
    assert.equal(u.antal('pair_offer'), 0, 'Remote-serveren tilboed en parring');
    assert.equal(u.antal('pair_proof'), 0);
    assert.equal(u.antal('pair_ok'), 0);
    await foerste.catch(() => null);
    const svar = await s.kald('browser_list_tabs');
    assert.equal(svar.json?.error, 'pairing-needed', svar.tekst);
    assert.equal(svar.json.sent, false);
    assert.equal(svar.json.code, undefined, 'koden blev sendt til Remote-klienten');
    assert.doesNotMatch(svar.tekst, KODE_MOENSTER);
    assert.match(svar.tekst, /Remote session cannot pair/);
    assert.deepEqual(noeglefiler(s.hjem), {});
    assert.equal(u.kommandoer.length, 0, 'en kommando naaede en uparret udvidelse');
    const om = await s.kald('browser_about');
    assert.doesNotMatch(om.tekst, KODE_MOENSTER);
    u.luk();
  } finally { await s.stop(); }
});

test('Remote: «no_key» fra en tidligere parret installation giver intet tilbud og erstatter ikke noeglen', async () => {
  const hjem = nytHjem();
  const lokal = await startServer({ hjem });
  try {
    const { port, foerste } = await lokal.bind();
    const u = await new FalskUdvidelse({ port, instans: INSTANS, profil: PROFIL, svar: FIXTUR }).forbind();
    u.hilsen();
    await u.ventPaa('pair_offer');
    await venteTil(() => u.noeglepar, 30000);
    await foerste.catch(() => null);
    const svar = await lokal.kald('browser_list_tabs');
    u.indsaetKode(svar.json.code);
    await u.ventPaa('pair_ok');
    await vent(80);
    u.luk();
    await venteTil(() => antalLukket(lokal.log()) > 0, 10000);
  } finally { await lokal.stop(); }
  const foer = noeglefiler(hjem);
  assert.ok(Object.keys(foer).length > 0, 'opsaetningen gav ingen noeglefil');

  const s = await startServer({ hjem, env: { BROWSER_MCP_REMOTE_SESSION: nyNoegle() } });
  try {
    const { port, foerste } = await s.bind();
    const u = await new FalskUdvidelse({ port, instans: INSTANS, profil: PROFIL, svar: FIXTUR }).forbind();   // tom noeglering: svarer no_key
    u.hilsen();
    await u.ventPaa('auth');
    await vent(2000);
    await proevAtParre(u);
    assert.equal(u.antal('pair_offer'), 0, 'Remote-serveren tilboed en ny parring efter no_key');
    await foerste.catch(() => null);
    const svar = await s.kald('browser_list_tabs');
    assert.doesNotMatch(svar.tekst, KODE_MOENSTER);
    assert.deepEqual(noeglefiler(hjem), foer, 'den gemte noegle blev aendret af Remote');
    // Noeglefilen er den samme, som da udvidelsen svarede no_key: at forbinde igen aendrer intet, saa forbindelsen bliver staaende.
    assert.equal(svar.json?.error, 'pairing-needed', svar.tekst);
    assert.equal(u.lukketMed, null, 'Remote lukkede en forbindelse, hvis noegle ikke er ny');
    u.luk();
  } finally { await s.stop(); }
});

/** En uparret udvidelse staar hos en Remote-server, og profilen parres DEREFTER fra en lokal server. Udvidelsen forbinder igen til Remote,
 * naar Remote lukker (som den aegte: den scanner portene hvert 2. s). */
async function parretLokaltEfterRemote() {
  const hjem = nytHjem();
  const noegler = new Map();
  const udvidelse = (port) => new FalskUdvidelse({ port, instans: INSTANS, profil: PROFIL, noegler, svar: FIXTUR }).forbind();
  const s = await startServer({ hjem, env: { BROWSER_MCP_REMOTE_SESSION: nyNoegle(), BROWSER_MCP_PROFILE: PROFIL } });
  const { port, foerste } = await s.bind();
  const gammel = await udvidelse(port);
  gammel.hilsen();
  await foerste.catch(() => null);
  const foer = await s.kald('browser_list_tabs');
  assert.equal(foer.json?.error, 'pairing-needed', foer.tekst);   // kontrol: foer parringen er svaret rigtigt
  assert.equal(gammel.lukketMed, null);

  const lokal = await startServer({ hjem });
  try {
    const l = await lokal.bind();
    const u = await udvidelse(l.port);
    u.hilsen();
    await u.ventPaa('pair_offer');
    await venteTil(() => u.noeglepar, 30000);
    await l.foerste.catch(() => null);
    u.indsaetKode((await lokal.kald('browser_list_tabs')).json.code);
    await u.ventPaa('pair_ok');
    await vent(80);
    u.luk();
  } finally { await lokal.stop(); }

  const nye = [];
  gammel.ws.once('close', () => setTimeout(async () => {
    const u = await udvidelse(port);
    nye.push(u);
    u.hilsen();
  }, 2000));
  return { s, gammel, nye };
}

test('Remote: parret lokalt, mens forbindelsen ventede uden tilbud: naeste kald lukker den (1013) og gaar igennem paa den nye', async () => {
  const { s, gammel, nye } = await parretLokaltEfterRemote();
  try {
    const start = Date.now();
    const svar = await s.kald('browser_list_tabs');
    assert.equal(svar.json?.session, 'fixture-73', svar.tekst);
    assert.equal(svar.isError, false, svar.tekst);
    assert.ok(Date.now() - start < 15000, `kaldet hang i ${Date.now() - start} ms`);
    assert.equal(gammel.lukketMed?.kode, 1013);
    assert.equal(gammel.antal('pair_offer'), 0);
    assert.equal(nye[0].antal('pair_offer'), 0, 'Remote-serveren tilboed en parring');
    assert.equal(listTabs(nye[0]).length, 1);
    nye[0].luk();
  } finally { gammel.luk(); await s.stop(); }
});

test('Remote: browser_about siger heller ikke «cannot pair», naar profilen er parret lokalt imens', async () => {
  const { s, gammel, nye } = await parretLokaltEfterRemote();
  try {
    const om = await s.kald('browser_about');
    assert.doesNotMatch(om.tekst, /Remote session cannot pair|not paired with this computer/);
    await venteTil(() => nye[0]?.bevist, 10000);
    nye[0]?.luk();
  } finally { gammel.luk(); await s.stop(); }
});

test('adgang: en server uden Remote slaaet til (og en Remote-session) lytter kun paa loopback og afviser en webside', async () => {
  const lan = Object.values(networkInterfaces()).flat().filter((a) => a && !a.internal && a.family === 'IPv4').map((a) => a.address);
  for (const env of [{}, { BROWSER_MCP_REMOTE_SESSION: nyNoegle() }]) {
    const s = await startServer({ env });
    try {
      const { port } = await s.bind();
      for (const adresse of lan) {
        const kom = await new Promise((ok) => {
          const c = connect({ host: adresse, port });
          const slut = (v) => { c.destroy(); ok(v); };
          c.setTimeout(3000, () => slut(false));
          c.once('connect', () => slut(true));
          c.once('error', () => slut(false));
        });
        assert.equal(kom, false, `porten svarede paa netvaerksadressen ${adresse}`);
      }
      for (const origin of ['https://fremmed.example', 'http://127.0.0.1', null]) {
        const u = new FalskUdvidelse({ port, origin, svar: FIXTUR });
        await assert.rejects(u.forbind(), /afvist med 401/, `origin ${origin} blev ikke afvist`);
      }
    } finally { await s.stop(); }
  }
  if (!lan.length) console.log('# ingen netvaerksadresse paa denne maskine: netvaerksproeven blev ikke koert');
  else console.log(`# netvaerksadresser proevet: ${lan.length}`);
});
