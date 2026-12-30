/**
 * 7.3 (BMCP-R2 del 2, D73a): Browser MCP gennem vores egen Remote - BMCP-siden af den fælles kontrakt CMCP-7.BMCP73.
 *
 * CMCP's adapter starter mcp-server/index.js direkte og giver hver Remote-session sin egen, serverstyrede klientnøgle i
 * miljøvariablen BROWSER_MCP_REMOTE_SESSION (en ny for hver initialize). Prøven viser det, udvidelsen og brugeren får:
 *   - kommandoens pid-felt bærer sessionens EGEN identitet, aldrig en proces-id eller et KEEP_TABS-tal (ingen adoption af en andens
 *     faner), og keepTabs er false;
 *   - en ugyldig nøgle lukker serveren, før den lytter (lukket opstart), og nøglen står aldrig i loggen;
 *   - Chrome startes aldrig af en Remote-session, og bin/cli.js opdaterer ikke extension-filerne på disken i en Remote-session;
 *   - ingen ny lytter: WebSocket'en er stadig kun på 127.0.0.1, og vagt.js åbner intet.
 *
 * Mangler på 52658ba6 - det, byggeren laver:
 *   mcp-server/vagt.js:   export function remoteTilstand(raa: string | undefined):
 *                           { aktiv: boolean, noegle: number | null, fejl: 'remote-session-invalid' | null }
 *   mcp-server/index.js:  const REMOTE = remoteTilstand(process.env.BROWSER_MCP_REMOTE_SESSION);  + lukket opstart, pid/keepTabs, Chrome
 *   mcp-server/bin/cli.js: ingen autoUpdateExtension(), når BROWSER_MCP_REMOTE_SESSION er sat.
 *
 * Ingen Chrome, intet net: serverne er ægte processer med en midlertidig HOME, udvidelsen er test/hjaelp/falsk-udvidelse.mjs, og
 * alle porte er 29876-29895 på 127.0.0.1 (serveren tager den første ledige og siger hvilken i sin log). Serverne kører én ad gangen.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, realpathSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as vagt from '../mcp-server/vagt.js';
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
  for (const d of mapper) if (/\/bmcp-73a-[A-Za-z0-9]+$/.test(d)) { try { rmSync(d, { recursive: true, force: true }); } catch {} }
});

function nytHjem() {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), 'bmcp-73a-')));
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

const remoteTilstand = () => {
  assert.equal(typeof vagt.remoteTilstand, 'function',
    'mcp-server/vagt.js mangler export function remoteTilstand(raa: string | undefined): { aktiv, noegle, fejl }');
  return vagt.remoteTilstand;
};

// ── A1: nøglen og identiteten (ren funktion i vagt.js) ──────────────────────────────────────────────────────────────────────
test('A1 remoteTilstand: uden nøgle er Remote slået fra, og intet ændrer sig', () => {
  const f = remoteTilstand();
  assert.deepEqual(f(undefined), { aktiv: false, noegle: null, fejl: null });
  assert.deepEqual(f(''), { aktiv: false, noegle: null, fejl: null });
});

test('A1 remoteTilstand: en ugyldig nøgle er aktiv, uden identitet og med fejlen remote-session-invalid', () => {
  const f = remoteTilstand();
  const ugyldige = ['kort', 'a'.repeat(31), 'a'.repeat(129), 'æ'.repeat(40), `${'a'.repeat(20)} ${'a'.repeat(20)}`, ` ${'a'.repeat(40)}`,
    `${'a'.repeat(40)}\n`, `${'a'.repeat(30)}/+=`];
  for (const raa of ugyldige) {
    assert.deepEqual(f(raa), { aktiv: true, noegle: null, fejl: 'remote-session-invalid' }, `${JSON.stringify(raa)} skal give remote-session-invalid`);
  }
});

test('A1 remoteTilstand: hver gyldig nøgle giver sin egen faste identitet, uden for proces-id\'ernes og KEEP_TABS-navnenes tal', () => {
  const f = remoteTilstand();
  const set = new Set();
  for (let i = 0; i < 1000; i++) {
    const k = nyNoegle();
    const a = f(k);
    assert.equal(a.aktiv, true);
    assert.equal(a.fejl, null, `en gyldig nøgle blev afvist: ${k.length} tegn`);
    assert.ok(Number.isSafeInteger(a.noegle), `identiteten er ikke et sikkert heltal: ${a.noegle}`);
    // En rigtig pid er > 0, og et KEEP_TABS-navn (navnTilNoegle) er i [-2147483647, -1]: Remote-identiteten må ikke kunne ramme nogen af dem.
    assert.ok(a.noegle < -2147483647, `identiteten ${a.noegle} kan forveksles med en pid eller et KEEP_TABS-navn`);
    assert.equal(f(k).noegle, a.noegle, 'samme nøgle skal give samme identitet');
    set.add(a.noegle);
  }
  assert.equal(set.size, 1000, 'to Remote-sessioner fik samme identitet');
  assert.equal(f('A'.repeat(32)).fejl, null, '32 tegn er gyldigt');
  assert.equal(f('_-'.repeat(64)).fejl, null, '128 tegn er gyldigt');
  assert.notEqual(f('A'.repeat(32)).noegle, f('A'.repeat(33)).noegle);
});

// ── A2: kilden (Chrome-start kan ikke prøves i en ægte server uden at kunne starte den rigtige Chrome på 52658ba6) ────────────
test('A2 kilden: nøglen læses i index.js, en Remote-session starter aldrig Chrome, og der er ingen ny lytter', () => {
  const srv = readFileSync(new URL('../mcp-server/index.js', import.meta.url), 'utf8');
  const vagtKilde = readFileSync(new URL('../mcp-server/vagt.js', import.meta.url), 'utf8');
  const cli = readFileSync(new URL('../mcp-server/bin/cli.js', import.meta.url), 'utf8');
  assert.match(srv, /const REMOTE = remoteTilstand\(process\.env\.BROWSER_MCP_REMOTE_SESSION\);/, 'index.js læser ikke Remote-nøglen');
  assert.match(srv, /function forsoegChromeStart\(\) \{\s*if \(REMOTE\.aktiv\) return false;/, 'en Remote-session kan starte Chrome');
  assert.equal((srv.match(/\bmaaskeStartChrome\(/g) || []).length, 1, 'maaskeStartChrome kaldes andre steder end i forsoegChromeStart');
  assert.match(cli, /process\.env\.BROWSER_MCP_REMOTE_SESSION/, 'bin/cli.js kender ikke Remote-nøglen');
  // Ingen ny lytter og ingen bearer: WebSocket'en er kun på 127.0.0.1, vagt.js åbner intet og læser intet miljø, og BMCP læser ingen Remote-bearer.
  assert.match(srv, /host: '127\.0\.0\.1'/);
  assert.doesNotMatch(srv, /host: '0\.0\.0\.0'|host: '::'/);
  assert.doesNotMatch(vagtKilde, /from '(node:)?(http|https|http2|net|tls|dgram)'|\.listen\(/, 'vagt.js må ikke åbne noget');
  assert.doesNotMatch(vagtKilde, /process\.env/, 'vagt.js er ren: miljøet læses kun i index.js og bin/cli.js (F13)');
  assert.doesNotMatch(srv + cli, /process\.env\.[A-Za-z0-9_]*(BEARER|AUTHORIZATION|OAUTH)/i, 'Remote-bearer passerer ikke adaptergrænsen');
  // Broens blok (fra `const BASE_PORT = ` til `// ── MCP Server`) køres uændret i en VM af test/hjaelp/bro-model.mjs, hvis kontekst kun
  // har de navne, den selv giver. Et REMOTE- eller remoteTilstand-opslag inde i blokken giver ReferenceError i alle model-prøverne,
  // og funktioner derfra (liveConnections, vaelgerIkkeSelv, lavBane …) køres også alene i new Function. Remote-tilstanden når derfor
  // broen som et felt på standardbanen, sat uden for blokken.
  const fra = srv.indexOf('const BASE_PORT = ');
  const til = srv.indexOf('// ── MCP Server');
  assert.ok(fra > 0 && til > fra, 'broens grænser (const BASE_PORT / // ── MCP Server) findes ikke i index.js');
  const bro = srv.slice(fra, til);
  assert.doesNotMatch(bro, /\bREMOTE\b|remoteTilstand/, 'broens blok slår REMOTE op - bro-modellens VM og kildeudtrækkene kaster ReferenceError');
  assert.ok(srv.indexOf('const REMOTE = ') >= 0 && srv.indexOf('const REMOTE = ') < fra, 'REMOTE skal læses før broens blok, så en ugyldig nøgle stopper før alt andet');
  const flag = srv.search(/^if \(REMOTE\.aktiv\) standardBane\.remote = REMOTE;$/m);
  assert.ok(flag > til, 'standardbanen får ikke Remote-feltet uden for broens blok (efter // ── MCP Server)');
  assert.match(bro, /\bbane\.remote\b/, 'broen læser ikke Remote-feltet på banen');
});

// ── A3: ægte server i Remote: kommandoen, udvidelsen får ────────────────────────────────────────────────────────────────────
async function remoteKommando(ekstraEnv) {
  const K = nyNoegle();
  const { hjem, noegler } = await parretHjem();
  const s = await startServer({ hjem, env: { BROWSER_MCP_REMOTE_SESSION: K, BROWSER_MCP_PROFILE: PROFIL, ...ekstraEnv } });
  try {
    const { port, foerste } = await s.bind();
    const u = await bevistUdvidelse({ port, noegler, instans: INSTANS, profil: PROFIL, svar: FIXTUR });
    await vent(200);   // den fulde hilsen skal nå serveren
    await foerste.catch(() => null);
    const r = await s.kald('browser_list_tabs');
    const kommandoer = listTabs(u);
    u.luk();
    return { K, r, kommandoer, log: s.log() };
  } finally { await s.stop(); }
}

test('A3 ægte server i Remote: kommandoen bærer sessionens egen identitet - ikke klientens pid, ikke KEEP_TABS-navnet - og keepTabs er false',
  { timeout: 300000 }, async () => {
    for (const ekstra of [{}, { BROWSER_MCP_KEEP_TABS: 'lmstudio' }]) {
      const hvad = ekstra.BROWSER_MCP_KEEP_TABS ? 'med BROWSER_MCP_KEEP_TABS=lmstudio' : 'uden KEEP_TABS';
      const { K, r, kommandoer, log } = await remoteKommando(ekstra);
      assert.equal(r.isError, false, `${hvad}: ${r.tekst}`);
      assert.match(r.tekst, /fixture-73/, `${hvad}: svaret er ikke udvidelsens`);
      assert.ok(kommandoer.length >= 1, `${hvad}: list_tabs nåede ikke udvidelsen`);
      for (const c of kommandoer) {
        assert.equal(c.keepTabs, false, `${hvad}: keepTabs er ${c.keepTabs} - fanerne kan tages op af en senere session`);
        assert.ok(Number.isSafeInteger(c.pid) && c.pid < -2147483647,
          `${hvad}: pid ${c.pid} er en proces-id eller et KEEP_TABS-tal, så Remote-sessionen kan adoptere en andens faner`);
        assert.notEqual(c.pid, vagt.navnTilNoegle('lmstudio'));
      }
      assert.ok(!log.includes(K), `${hvad}: Remote-nøglen står i serverens log`);
      assert.equal(kommandoer[0].pid, remoteTilstand()(K).noegle, `${hvad}: pid er ikke identiteten fra denne sessions nøgle`);
    }
  });

// ── A4: lukket opstart ─────────────────────────────────────────────────────────────────────────────────────────────────────
test('A4 en ugyldig Remote-nøgle: serveren lukker, før den lytter, og værdien står ikke i loggen', { timeout: 60000 }, async () => {
  const hjem = nytHjem();
  const UGYLDIG = 'ugyldig noegle med mellemrum 73a';
  const p = spawn(process.execPath, [SRV], { cwd: join(hjem, 'arbejde'), stdio: ['pipe', 'pipe', 'pipe'],
    env: miljoe(hjem, { BROWSER_MCP_REMOTE_SESSION: UGYLDIG }) });
  boern.add(p);
  let log = '';
  p.stderr.on('data', (d) => { log += d.toString(); });
  p.stdin.on('error', () => {});
  const slut = await new Promise((ok) => {
    const ur = setTimeout(() => ok(null), 20000);
    p.once('exit', (kode, signal) => { clearTimeout(ur); const t = setTimeout(() => ok({ kode, signal }), 1000); p.once('close', () => { clearTimeout(t); ok({ kode, signal }); }); });
  });
  try {
    assert.ok(slut, `serveren kørte videre i 20 s med en ugyldig Remote-nøgle (åben opstart); log:\n${log || '(tom)'}`);
    assert.equal(slut.signal, null);
    assert.notEqual(slut.kode, 0, 'en lukket opstart slutter med en fejlkode');
    assert.match(log, /remote-session-invalid/);
    assert.doesNotMatch(log, /listening on/);
    assert.ok(!log.includes(UGYLDIG) && !log.includes('mellemrum'), 'den ugyldige værdi står i loggen');
  } finally { if (!slut) { try { p.kill('SIGKILL'); } catch {} } }
});

// ── A5: bin/cli.js opdaterer ikke extension-filerne i en Remote-session ──────────────────────────────────────────────────────
test('A5 bin/cli.js i Remote: ingen automatisk extension-opdatering (uden Remote kopierer den stadig)', { timeout: 180000 }, async () => {
  const hjem = nytHjem();
  const ext = join(hjem, '.browser-mcp', 'extension');
  mkdirSync(ext, { recursive: true });
  const manifest = join(ext, 'manifest.json');
  const version = () => JSON.parse(readFileSync(manifest, 'utf8')).version;
  writeFileSync(manifest, JSON.stringify({ manifest_version: 3, name: 'proeve-73a', version: '0.0.1' }));

  const r = await startServer({ hjem, fil: CLI, env: { BROWSER_MCP_REMOTE_SESSION: nyNoegle() } });
  try {
    // initialize er besvaret: cli.js er forbi opstarten og har indlæst index.js.
    assert.equal(version(), '0.0.1', 'bin/cli.js kopierede extension-filerne i en Remote-session');
    assert.doesNotMatch(r.log(), /Extension files copied/);
  } finally { await r.stop(); }

  // Kontrol: uden Remote er det lokale forløb uændret, og opsætningen kan faktisk udløse kopieringen.
  const l = await startServer({ hjem, fil: CLI });
  try {
    assert.notEqual(version(), '0.0.1', 'kontrollen: uden Remote skulle bin/cli.js have kopieret de nyere filer');
    assert.match(l.log(), /Extension files copied: 0\.0\.1 →/);
  } finally { await l.stop(); }
});
