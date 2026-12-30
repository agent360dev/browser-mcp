/**
 * Codex-review af 9272bf22, fund 12 og 13: Remote-bindingen holder ved forbindelsestab og på alle baner.
 *
 * En Remote-session (BROWSER_MCP_REMOTE_SESSION, se remote-session-73a og remote-profil-73b) er bundet til én parret Chrome-profil.
 *   T1  (fund 12) Den bundne forbindelse lukker, og samme installation forbinder igen, FØR næste kald: næste kald får brud-fejlen
 *       (profile-disconnected, sent:false), og den genforbundne installation får intet. På 9272bf22 sættes bruddet først, når et kald
 *       når mistetFejl(), så næste kald vælger den nye forbindelse.
 *   T2  (fund 13) browser_partition til en anden profil afvises af serveren selv, og der oprettes ingen ny bane (ingen ny port, ingen
 *       partition i browser_about, intet sendt). På 9272bf22 får partitionen en ny bane uden `remote`.
 *   T3  Kontrol: uden Remote virker genforbindelse og browser_partition som før.
 *   T4  (fund 12, rest i Codex' efterprøve af 51b7fc8e) CLOSING-vinduet: den bundne forbindelse har sendt sin lukkeramme, men TCP er
 *       åben, så serveren står i CLOSING og har ikke fået `close`. Samme installation forbinder på en ny forbindelse og beviser sig.
 *       Næste kald får brud-fejlen, og den nye forbindelse får intet - også efter at den gamle sokkel er lukket helt. På 51b7fc8e
 *       flyttede activeConnection låsen til den nye forbindelse, og luk-handleren genkendte derfor ikke den bundne forbindelse.
 *   T5  (Codex' efterprøve af afdab342, ny fejl) CLOSING-vinduet med en ANDEN, uparret og parringsklar installation på porten: næste
 *       kald får brud-fejlen uden parringskode, og den anden installation får intet - også efter at den gamle sokkel er lukket helt. På
 *       afdab342 brød vagten i activeConnection bindingen og slap låsen, og samme kald gik videre til parringsKrav og udstedte en kode.
 *   T6  (samme efterprøve, fund 3) Serverens «not connected»-svar siger, at en udpakket kopi kun har et andet id uden butikkens nøgle.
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
const INSTANS = 'c12c12c12c12c12c';     // den profil, sessionen er bundet til
const PROFIL = 'Arbejde';
const INSTANS_P = 'd13d13d13d13d13d';   // en anden Chrome-profil på samme maskine
const PROFIL_P = 'Privat';
const fixtur = (navn) => (m) => (m.method === 'list_tabs' ? { tabs: [], session: navn, color: 'blue' } : { ok: true });
const FIXTUR = fixtur('fixture-bundet');
const FIXTUR_P = fixtur('fixture-privat');
const nyNoegle = () => randomBytes(32).toString('base64url');   // 43 tegn, som adapteren laver dem

const boern = new Set();
const mapper = [];
after(() => {
  for (const b of boern) { try { b.kill('SIGKILL'); } catch {} }
  boern.clear();
  for (const d of mapper) if (/\/bmcp-codexb-[A-Za-z0-9]+$/.test(d)) { try { rmSync(d, { recursive: true, force: true }); } catch {} }
});

function nytHjem() {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), 'bmcp-codexb-')));
  mapper.push(d);
  mkdirSync(join(d, 'arbejde'));
  return d;
}

/** Miljøet for en prøveserver: egen HOME, ingen Chrome-start, portene i 29876-29895, og hverken KEEP_TABS eller Remote, medmindre givet. */
function miljoe(hjem, env) {
  const e = { ...process.env, HOME: hjem, USERPROFILE: hjem, BROWSER_MCP_TOKEN: '', BROWSER_MCP_PROFILE: '', BROWSER_MCP_EXTENSION_ID: '',
    BROWSER_MCP_START_CHROME: '', BROWSER_MCP_CHROME_PROFILE_DIR: '',
    BROWSER_MCP_BASE_PORT: String(BASE), BROWSER_MCP_MAX_PORT: String(MAX) };
  delete e.BROWSER_MCP_KEEP_TABS;
  delete e.BROWSER_MCP_REMOTE_SESSION;
  return { ...e, ...env };
}

const porte = (log) => [...log.matchAll(/listening on ws:\/\/127\.0\.0\.1:(\d+)/g)].map((m) => Number(m[1]));
const antalLukket = (log) => (log.match(/Chrome extension disconnected/g) || []).length;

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
    await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'proeve-codex-b', version: '0' } }, 120000);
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
      const ps = porte(log);
      if (ps.length) {
        assert.ok(ps[0] >= BASE && ps[0] <= MAX, `serveren lyttede uden for 29876-29895: ${ps[0]}`);
        return { port: ps[0], foerste };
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
 * Et hjem, hvor begge Chrome-profiler (to installationer) er parret - med en almindelig, lokal server. Nøgler og server-id bor i HOME,
 * så en senere server i samme hjem godtager hver udvidelse med dens egne nøgler (bevistUdvidelse).
 */
async function parretHjem() {
  const hjem = nytHjem();
  const s = await startServer({ hjem });
  const noegler = new Map();
  try {
    const { port, foerste } = await s.bind();
    for (const [instans, profil] of [[INSTANS, PROFIL], [INSTANS_P, PROFIL_P]]) {
      const u = await new FalskUdvidelse({ port, instans, profil, svar: FIXTUR }).forbind();
      u.hilsen();
      await u.ventPaa('pair_offer');
      await venteTil(() => u.noeglepar, 30000);
      await foerste.catch(() => null);
      const svar = await s.kald('browser_list_tabs');
      assert.equal(svar.json?.error, 'pairing-needed', `opsætningen: parringen af ${profil} gav ikke en kode: ${svar.tekst}`);
      u.indsaetKode(svar.json.code);
      await u.ventPaa('pair_ok');
      await venteTil(() => u.parret);
      assert.equal(u.parret, true, `opsætningen: ${profil} blev ikke parret`);
      await vent(80);
      noegler.set(instans, u.noegler);
      const foer = antalLukket(s.log());
      u.luk();
      await venteTil(() => antalLukket(s.log()) > foer, 10000);
    }
    return { hjem, noegler };
  } finally { await s.stop(); }
}

/** Den bundne udvidelse lukker (som når Chrome eller udvidelsen genstartes), og serveren har set lukningen. */
async function lukOgVent(s, u) {
  const foer = antalLukket(s.log());
  u.luk();
  const set = await venteTil(() => antalLukket(s.log()) > foer, 10000);
  assert.ok(set, 'serveren så aldrig, at forbindelsen lukkede');
}

/**
 * browser_partition (new) med profilen Privat. Binder serveren en ny port til partitionen, forbinder Privat-udvidelsen dertil, så
 * partitionen KAN blive til (det er det, en Remote-session ikke må få). Giver svaret og de udvidelser, der blev forbundet.
 */
async function partitionMedProfil(s, standardPort, noegler) {
  let afgjort = false;
  const loefte = s.kald('browser_partition', { action: 'new', profile: PROFIL_P, label: 'codex-b' }).finally(() => { afgjort = true; });
  loefte.catch(() => {});
  const andre = [];
  while (!afgjort) {
    const ny = porte(s.log()).find((x) => x !== standardPort);
    if (ny && !andre.length) {
      assert.ok(ny >= BASE && ny <= MAX, `partitionen lyttede uden for 29876-29895: ${ny}`);
      andre.push(await bevistUdvidelse({ port: ny, noegler: noegler.get(INSTANS_P), instans: INSTANS_P, profil: PROFIL_P, svar: FIXTUR_P }));
    }
    await vent(40);
  }
  return { svar: await loefte, andre };
}

/** En Remote- eller lokal server i et parret hjem, hvor kald 1 har nået og bundet profilen Arbejde. */
async function bundetServer(env) {
  const { hjem, noegler } = await parretHjem();
  const s = await startServer({ hjem, env: { BROWSER_MCP_PROFILE: PROFIL, ...env } });
  const { port, foerste } = await s.bind();
  const e1 = await bevistUdvidelse({ port, noegler: noegler.get(INSTANS), instans: INSTANS, profil: PROFIL, svar: FIXTUR });
  await vent(200);   // den fulde hilsen skal nå serveren
  await foerste.catch(() => null);
  const r1 = await s.kald('browser_list_tabs');
  assert.equal(r1.isError, false, `kald 1 skulle nå den valgte, parrede profil: ${r1.tekst}`);
  assert.match(r1.tekst, /fixture-bundet/);
  return { s, port, noegler, e1 };
}

// ── T1 (fund 12): tab af forbindelsen bryder Remote-bindingen med det samme ─────────────────────────────────────────────────────
test('T1 Remote: den bundne forbindelse lukker, samme installation forbinder igen før næste kald - næste kald får brud-fejlen',
  { timeout: 300000 }, async () => {
    const { s, port, noegler, e1 } = await bundetServer({ BROWSER_MCP_REMOTE_SESSION: nyNoegle() });
    try {
      await lukOgVent(s, e1);
      // Chrome er genstartet: samme installation (samme instans, samme nøgle) er tilbage, før agenten kalder igen.
      const e2 = await bevistUdvidelse({ port, noegler: noegler.get(INSTANS), instans: INSTANS, profil: PROFIL, svar: FIXTUR });
      await vent(300);
      const r2 = await s.kald('browser_list_tabs');
      const r3 = await s.kald('browser_list_tabs');
      for (const [navn, r] of [['kaldet efter tabet', r2], ['kaldet derefter', r3]]) {
        assert.equal(r.json?.error, 'profile-disconnected', `${navn}: Remote-bindingen skulle være brudt ved tabet, ikke gå til den nye forbindelse: ${r.tekst}`);
        assert.equal(r.json?.sent, false, navn);
        assert.match(r.json?.note || '', /Remote binding has ended/, `${navn}: ikke brud-fejlen`);
        assert.doesNotMatch(r.tekst, /fixture-bundet/, `${navn} nåede udvidelsen`);
      }
      assert.equal(e2.kommandoer.length, 0, `den genforbundne installation fik ${e2.kommandoer.length} kommando(er) fra den brudte Remote-session`);
      e2.luk();
    } finally { await s.stop(); }
  });

// ── T2 (fund 13): ingen anden bane i en Remote-session ───────────────────────────────────────────────────────────────────────────
test('T2 Remote: browser_partition til en anden profil afvises af serveren selv, og der oprettes ingen ny bane', { timeout: 300000 }, async () => {
  const { s, port, noegler, e1 } = await bundetServer({ BROWSER_MCP_REMOTE_SESSION: nyNoegle() });
  try {
    const { svar: r, andre } = await partitionMedProfil(s, port, noegler);
    assert.equal(r.isError, true, `browser_partition blev ikke afvist i en Remote-session: ${r.tekst}`);
    assert.equal(r.json?.ok, false, r.tekst);
    assert.equal(r.json?.sent, false, r.tekst);
    assert.equal(r.json?.partition_created, false, r.tekst);
    assert.match(r.json?.note || '', /Remote session/, `fejlen skal sige, at det er Remote-sessionen, der afviser: ${r.tekst}`);
    assert.deepEqual(porte(s.log()), [port], 'serveren bandt en ny port til en partition i en Remote-session');
    assert.equal(andre.length, 0, 'en anden profil fik en bane at forbinde til');
    const about = await s.kald('browser_about');
    assert.deepEqual(about.json?.partitions, [], `browser_about viser en partition i en Remote-session: ${JSON.stringify(about.json?.partitions)}`);
    // Ingen anden bane kan bruges: et kald til den partition, der ville være blevet til, sender intet.
    const r4 = await s.kald('browser_list_tabs', { partition: 'p1' });
    assert.equal(r4.isError, true, `et kald til en partition gik igennem i en Remote-session: ${r4.tekst}`);
    assert.equal(r4.json?.sent, false, r4.tekst);
    for (const u of andre) assert.equal(u.kommandoer.length, 0, 'den anden profil fik en kommando');
    // Den bundne bane er uberørt.
    const r5 = await s.kald('browser_list_tabs');
    assert.equal(r5.isError, false, `den bundne profil skulle stadig kunne styres: ${r5.tekst}`);
    assert.match(r5.tekst, /fixture-bundet/);
    for (const u of [e1, ...andre]) u.luk();
  } finally { await s.stop(); }
});

// ── T3: kontrol uden Remote ──────────────────────────────────────────────────────────────────────────────────────────────────────
test('T3 uden Remote: genforbindelse og browser_partition virker som før', { timeout: 300000 }, async () => {
  const { s, port, noegler, e1 } = await bundetServer({});
  try {
    await lukOgVent(s, e1);
    const e2 = await bevistUdvidelse({ port, noegler: noegler.get(INSTANS), instans: INSTANS, profil: PROFIL, svar: FIXTUR });
    await vent(300);
    const r2 = await s.kald('browser_list_tabs');
    assert.equal(r2.isError, false, `lokalt skal samme installation på en ny forbindelse tages op igen: ${r2.tekst}`);
    assert.match(r2.tekst, /fixture-bundet/);
    assert.ok(e2.kommandoer.some((m) => m.method === 'list_tabs'), 'den genforbundne installation fik ikke kaldet');

    const { svar: p, andre } = await partitionMedProfil(s, port, noegler);
    assert.equal(p.isError, false, `browser_partition skal virke uden Remote: ${p.tekst}`);
    assert.equal(p.json?.ok, true, p.tekst);
    assert.equal(p.json?.profile, PROFIL_P, p.tekst);
    assert.match(String(p.json?.partition), /^p\d+$/, p.tekst);
    assert.equal(andre.length, 1, 'partitionen fik ingen egen port');
    const r3 = await s.kald('browser_list_tabs', { partition: p.json.partition });
    assert.equal(r3.isError, false, `et kald til partitionen skal nå profilen ${PROFIL_P}: ${r3.tekst}`);
    assert.match(r3.tekst, /fixture-privat/);
    const luk = await s.kald('browser_partition', { action: 'close', partition: p.json.partition });
    assert.equal(luk.isError, false, luk.tekst);
    for (const u of [e2, ...andre]) u.luk();
  } finally { await s.stop(); }
});

// ── T4 (fund 12, rest): CLOSING-vinduet - Remote-bindingen flytter aldrig til en anden forbindelse ──────────────────────────────────
/**
 * Udvidelsen sender sin lukkeramme (RFC 6455 5.5.1, maskeret som fra en klient) RAAT paa TCP-soklen og holder soklen aaben: ws-klientens
 * egne lyttere tages af soklen, og `allowHalfOpen` saettes, saa serverens FIN ikke lukker vores side. Serverens ws svarer med sin egen
 * lukkeramme og FIN (det goer den kun i CLOSING, naar den har baade faaet og sendt en lukkeramme) og venter saa op til closeTimeout
 * (30 s i ws 8) paa klientens FIN. Imens er forbindelsen CLOSING paa serveren, og `close` er ikke kommet: serverens log har ikke
 * «Chrome extension disconnected». `serverSvarede` og `serverFin` er beviset for CLOSING; antalLukket er beviset for, at `close` mangler.
 */
function lukkerammeUdenTcpLukning(u) {
  const sok = u.ws._socket;
  const fraServer = [];
  let serverFin = false;
  sok.allowHalfOpen = true;
  for (const h of ['data', 'end']) sok.removeAllListeners(h);
  sok.on('data', (d) => fraServer.push(d));
  sok.on('end', () => { serverFin = true; });
  const maske = randomBytes(4);
  sok.write(Buffer.from([0x88, 0x82, ...maske, 0x03 ^ maske[0], 0xe8 ^ maske[1]]));   // FIN + close, maskeret, kode 1000
  const serversRamme = Buffer.from([0x88, 0x02, 0x03, 0xe8]);                          // serverens svar: umaskeret close 1000
  return {
    serverSvarede: () => Buffer.concat(fraServer).includes(serversRamme),
    serverFin: () => serverFin,
    lukHelt: () => sok.destroy(),
  };
}

function tjekBrud(navn, r) {
  assert.equal(r.json?.error, 'profile-disconnected', `${navn}: Remote-bindingen skulle være brudt, ikke flyttet til den nye forbindelse: ${r.tekst}`);
  assert.equal(r.json?.sent, false, `${navn}: ${r.tekst}`);
  assert.match(r.json?.note || '', /Remote binding has ended/, `${navn}: ikke brud-fejlen: ${r.tekst}`);
  assert.doesNotMatch(r.tekst, /fixture-bundet/, `${navn} nåede en udvidelse`);
}

test('T4 Remote: CLOSING-vinduet - den bundne forbindelse har sendt sin lukkeramme med TCP åben, samme installation forbinder igen - næste kald får brud-fejlen, og den nye forbindelse får intet',
  { timeout: 300000 }, async () => {
    const { s, port, noegler, e1 } = await bundetServer({ BROWSER_MCP_REMOTE_SESSION: nyNoegle() });
    let e2 = null;
    try {
      // Trin 2: A sender sin lukkeramme, men holder TCP-soklen aaben.
      const lukket0 = antalLukket(s.log());
      const a = lukkerammeUdenTcpLukning(e1);
      const closing = await venteTil(() => a.serverSvarede() && a.serverFin(), 10000);
      assert.ok(closing, 'opsætningen: serveren svarede aldrig på A\'s lukkeramme med sin egen og FIN (A er ikke CLOSING på serveren)');
      // Trin 3: samme installation (samme instans og noegle) forbinder paa en ny forbindelse og beviser sig.
      e2 = await bevistUdvidelse({ port, noegler: noegler.get(INSTANS), instans: INSTANS, profil: PROFIL, svar: FIXTUR });
      await vent(300);   // den fulde hilsen skal naa serveren
      assert.equal(antalLukket(s.log()), lukket0, 'opsætningen: serveren så A lukke, før kaldet - så er det T1 igen, ikke CLOSING-vinduet');
      // Trin 4: naeste vaerktoejskald, mens A stadig er CLOSING.
      const r2 = await s.kald('browser_list_tabs');
      assert.equal(antalLukket(s.log()), lukket0, 'opsætningen: serveren så A lukke, mens kaldet kørte - så er det T1 igen, ikke CLOSING-vinduet');
      tjekBrud('kaldet i CLOSING-vinduet', r2);
      assert.equal(e2.kommandoer.length, 0, `den nye forbindelse fik ${e2.kommandoer.length} kommando(er) i CLOSING-vinduet`);
      // Trin 5: A's sokkel lukker helt, og serveren ser det.
      a.lukHelt();
      assert.ok(await venteTil(() => antalLukket(s.log()) > lukket0, 10000), 'serveren så aldrig, at A lukkede helt');
      const r3 = await s.kald('browser_list_tabs');
      tjekBrud('kaldet efter at A lukkede helt', r3);
      assert.equal(e2.kommandoer.length, 0, `den nye forbindelse fik ${e2.kommandoer.length} kommando(er), efter at A lukkede helt`);
    } finally {
      e2?.luk();
      e1.luk();
      await s.stop();
    }
  });

// ── T5 (Codex' efterprøve af afdab342): efter bruddet udsteder intet kald en parringskode ───────────────────────────────────────────
const INSTANS_B = 'e15e15e15e15e15e';   // en ANDEN installation (anden instans end A), aldrig parret med denne maskine

function tjekIngenKode(navn, r) {
  assert.equal(Object.hasOwn(r.json || {}, 'code'), false, `${navn}: svaret udstedte en parringskode efter Remote-bruddet: ${r.tekst}`);
  assert.doesNotMatch(r.tekst, /pairing-needed/, `${navn}: svaret bad om en parring efter Remote-bruddet`);
}

test('T5 Remote: CLOSING-vinduet og en anden, uparret installation - næste kald får brud-fejlen uden parringskode, og den anden installation får intet',
  { timeout: 300000 }, async () => {
    const { s, port, e1 } = await bundetServer({ BROWSER_MCP_REMOTE_SESSION: nyNoegle() });
    let b = null;
    try {
      // Trin 2: A sender sin lukkeramme, men holder TCP-soklen aaben (samme sele som T4).
      const lukket0 = antalLukket(s.log());
      const a = lukkerammeUdenTcpLukning(e1);
      const closing = await venteTil(() => a.serverSvarede() && a.serverFin(), 10000);
      assert.ok(closing, 'opsætningen: serveren svarede aldrig på A\'s lukkeramme med sin egen og FIN (A er ikke CLOSING på serveren)');
      // Trin 3: en ANDEN installation B forbinder og hilser. 7.3: en Remote-server tilbyder ingen parring, saa B venter uparret og uden tilbud.
      b = await new FalskUdvidelse({ port, instans: INSTANS_B, profil: 'Anden', svar: fixtur('fixture-anden') }).forbind();
      b.hilsen();
      await vent(1000);   // et tilbud ville vaere kommet her
      assert.equal(b.antal('pair_offer'), 0, 'en Remote-server tilboed en ny parring (7.3)');
      assert.notEqual(INSTANS_B, e1.instans, 'opsætningen: B skal være en anden installation end A');
      assert.equal(b.antal('auth'), 0, 'opsætningen: serveren kendte B (auth) - B skal være uparret');
      assert.equal(b.parret, false, 'opsætningen: B er parret');
      assert.equal(b.bevist, false, 'opsætningen: B er bevist');
      assert.equal(b.aaben, true, `opsætningen: serveren lukkede B (${JSON.stringify(b.lukketMed)}) - B venter ikke paa porten`);
      assert.equal(antalLukket(s.log()), lukket0, 'opsætningen: serveren så A lukke, før kaldet - så er det ikke CLOSING-vinduet');
      // Trin 4: naeste vaerktoejskald, mens A stadig er CLOSING, og B venter uparret.
      const r2 = await s.kald('browser_list_tabs');
      assert.equal(antalLukket(s.log()), lukket0, 'opsætningen: serveren så A lukke, mens kaldet kørte - så er det ikke CLOSING-vinduet');
      tjekBrud('kaldet i CLOSING-vinduet med en uparret installation på porten', r2);
      tjekIngenKode('kaldet i CLOSING-vinduet med en uparret installation på porten', r2);
      assert.equal(b.kommandoer.length, 0, `B fik ${b.kommandoer.length} kommando(er) i CLOSING-vinduet`);
      // Trin 5: A's sokkel lukker helt, og serveren ser det. Et kald mere: samme brud, ingen kode, B faar intet.
      a.lukHelt();
      assert.ok(await venteTil(() => antalLukket(s.log()) > lukket0, 10000), 'serveren så aldrig, at A lukkede helt');
      const r3 = await s.kald('browser_list_tabs');
      tjekBrud('kaldet efter at A lukkede helt', r3);
      tjekIngenKode('kaldet efter at A lukkede helt', r3);
      assert.equal(b.kommandoer.length, 0, `B fik ${b.kommandoer.length} kommando(er), efter at A lukkede helt`);
    } finally {
      b?.luk();
      e1.luk();
      await s.stop();
    }
  });

// ── T6 (Codex' efterprøve af afdab342, fund 3): «not connected»-svaret siger, hvornaar en udpakket kopi har et andet id ─────────────
test('T6 uden udvidelse: «not connected»-svaret siger «loaded unpacked without the store\'s key»', { timeout: 180000 }, async () => {
  const s = await startServer();
  try {
    const { foerste } = await s.bind();
    await foerste.catch(() => null);   // porten er ny: det foerste kald svarer «has not connected yet». Det naeste er den almindelige vej.
    const r = await s.kald('browser_list_tabs');
    assert.equal(r.isError, true, r.tekst);
    assert.match(r.tekst, /Chrome extension not connected after 5 retries/, r.tekst);
    assert.ok(r.tekst.includes('     or loaded unpacked without the store\'s key (Load unpacked; its id is then not the store\'s).\n'),
      `svaret mangler nøgleforbeholdet for en udpakket kopi:\n${r.tekst}`);
  } finally { await s.stop(); }
});
