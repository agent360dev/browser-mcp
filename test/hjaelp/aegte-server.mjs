/**
 * #188 (del 2a): en AEGTE server (mcp-server/index.js) i en proces med en midlertidig HOME, som en MCP-klient over stdio.
 *
 * Intet i serveren er proevet af: hverken miljoevariabel eller kontakt springer parringen over. HOME peger paa en tom mappe, saa
 * proeven hverken laeser eller skriver Gustavs egen ~/.browser-mcp/pairing, og noeglemappen er proevens egen.
 * Porten bindes foerst ved det foerste vaerktoejskald; `bind()` goer det og giver porten fra serverens egen log.
 *
 * Ingen ventetid her er uden graense, og en server, der er vaek, meldes straks (proevet i aegte-server-hjaelper.test.mjs). MAALT 3-4/12
 * paa 0e8dec8d: parring-server.test.mjs (normalt 100-160 s) stod 42 minutter med ~0,5 s CPU under gentaget hukommelsestryk 4, til
 * jobporten stoppede den. Her var ventetiderne uden graense: `await init` blev aldrig afvist, hvis barnet doede foer svaret paa
 * initialize, saa proeven hang, saa laenge noget andet holdt loekken i live (fx tidligere proevers servere, der foerst lukkes i
 * after()); ventende kald ventede hele deres ur (60-120 s); og stop() svarede aldrig for et barn, der allerede var draebt af et
 * signal (exitCode null, signalCode sat, 'exit' allerede sendt).
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, realpathSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after } from 'node:test';
import { ledigtSpaend } from './ledigt-spaend.mjs';

const SRV = fileURLToPath(new URL('../../mcp-server/index.js', import.meta.url));
// Svaret paa initialize faar samme graense som det foerste vaerktoejskald i bind(). Foer var der ingen.
const FOERSTE_FRIST = 120000;
const boern = new Set();
const mapper = [];
after(() => {
  for (const b of boern) { try { b.kill('SIGKILL'); } catch {} }
  boern.clear();
  // Kun mapper, denne fil selv har lavet (navnet tjekkes, foer noget slettes).
  for (const d of mapper) if (/\/bmcp-aegte-[A-Za-z0-9]+$/.test(d)) { try { rmSync(d, { recursive: true, force: true }); } catch {} }
});

/** En tom hjemmemappe til en proeve. `hjem/arbejde` er arbejdsmappen, hvis proeven vil have en. */
export function nytHjem() {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), 'bmcp-aegte-')));
  mapper.push(d);
  mkdirSync(join(d, 'arbejde'));
  return d;
}

// `klientNavn` er det, programmet siger i MCP-haandtrykket (clientInfo.name); serveren goer det til ét ord, som udvidelsen saetter foran gruppens nummer (1.36).
export async function startServer({ hjem = nytHjem(), env = {}, cwd = null, bredde = 5, klientNavn = 'proeve' } = {}) {
  const base = await ledigtSpaend(bredde);
  const p = spawn(process.execPath, [SRV], {
    cwd: cwd || join(hjem, 'arbejde'), stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, HOME: hjem, USERPROFILE: hjem, BROWSER_MCP_TOKEN: '', BROWSER_MCP_PROFILE: '', BROWSER_MCP_EXTENSION_ID: '',
      // 9.3: a test server never starts Chrome, whatever the shell has set.
      BROWSER_MCP_START_CHROME: '', BROWSER_MCP_CHROME_PROFILE_DIR: '',
      BROWSER_MCP_BASE_PORT: String(base), BROWSER_MCP_MAX_PORT: String(base + bredde - 1), ...env },
  });
  boern.add(p);
  let log = '';
  p.stderr.on('data', (d) => { log += d.toString(); });
  const ventende = new Map();   // id -> svaret
  const afvis = new Map();      // id -> fejlen, for hvert kald, der venter paa svar
  let initDoed = null;          // initialize's egen afvisning, til svaret er kommet
  let doed = null;              // hvorfor barnet er vaek (med serverens log), naar det er
  const doe = (grund) => {
    if (doed) return;
    doed = `serveren (pid ${p.pid ?? 'ingen'}) ${grund}; serverens log:\n${log || '(tom)'}`;
    initDoed?.(doed);
    for (const f of [...afvis.values()]) f(doed);
  };
  // Et barn, der ikke kunne startes (fx en arbejdsmappe, der ikke findes), sender 'error' og ingen 'exit'.
  p.on('error', (e) => doe(`kunne ikke koere: ${e.message}`));
  // Resten af stderr kan staa i roeret, naar 'exit' kommer; 'close' kommer, naar roerene er tomme. Hoejst 1 s: et barnebarn kan holde et roer.
  p.on('exit', (kode, signal) => {
    const grund = signal ? `doede af ${signal}` : `sluttede med kode ${kode}`;
    const ur = setTimeout(() => doe(grund), 1000);
    p.once('close', () => { clearTimeout(ur); doe(grund); });
  });
  // En skrivning til et doedt barn giver EPIPE her; doedsfaldet meldes af 'exit' ovenfor, med kode og log.
  p.stdin.on('error', () => {});
  let buf = '', nr = 1;
  p.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const l = buf.slice(0, i); buf = buf.slice(i + 1);
      let m; try { m = JSON.parse(l); } catch { continue; }
      if (m.id !== undefined && ventende.has(m.id)) { ventende.get(m.id)(m); ventende.delete(m.id); }
    }
  });
  const send = (o) => p.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n');
  const rpc = (method, params, frist = 60000) => new Promise((ok, fejl) => {
    if (doed) return fejl(new Error(`intet svar paa ${method}: ${doed}`));
    const id = ++nr;
    const ur = setTimeout(() => { ventende.delete(id); afvis.delete(id); fejl(new Error(`intet svar paa ${method} efter ${frist} ms`)); }, frist);
    ur.unref?.();
    ventende.set(id, (m) => { clearTimeout(ur); afvis.delete(id); ok(m); });
    afvis.set(id, (grund) => { clearTimeout(ur); ventende.delete(id); afvis.delete(id); fejl(new Error(`intet svar paa ${method}: ${grund}`)); });
    send({ id, method, params });
  });
  const init = new Promise((ok, fejl) => {
    const ur = setTimeout(() => { ventende.delete(1); initDoed = null; fejl(new Error(`intet svar paa initialize efter ${FOERSTE_FRIST} ms; serverens log:\n${log || '(tom)'}`)); }, FOERSTE_FRIST);
    ventende.set(1, (m) => { clearTimeout(ur); initDoed = null; ok(m); });
    initDoed = (grund) => { clearTimeout(ur); ventende.delete(1); initDoed = null; fejl(new Error(`intet svar paa initialize: ${grund}`)); };
  });
  send({ id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: klientNavn, version: '0' } } });
  try { await init; } catch (e) { try { p.kill('SIGKILL'); } catch {} throw e; }   // en tavs server lever ikke videre efter graensen
  send({ method: 'notifications/initialized' });

  /** Et vaerktoejskald. Giver { isError, tekst, json (hvis teksten er JSON), dele (alle tekstdele) }. */
  const kald = (name, args = {}, frist = 60000) => rpc('tools/call', { name, arguments: args }, frist).then((m) => {
    if (m.error) throw new Error(JSON.stringify(m.error));
    const dele = (m.result.content || []).filter((c) => c.type === 'text').map((c) => c.text);
    let json = null; try { json = JSON.parse(dele[0]); } catch {}
    return { isError: m.result.isError === true, tekst: dele.join('\n'), dele, json, raa: m.result };
  });

  /** Bind porten: det foerste vaerktoejskald goer det. Giver porten og det foerste kalds svar (et loefte). */
  async function bind() {
    const foerste = kald('browser_list_tabs', {}, 120000);
    foerste.catch(() => {});
    for (let i = 0; i < 300; i++) {
      const m = log.match(/listening on ws:\/\/127\.0\.0\.1:(\d+)/);
      if (m) return { port: Number(m[1]), foerste };
      await new Promise((ok) => setTimeout(ok, 40));
    }
    throw new Error('serveren bandt aldrig en port: ' + log);
  }
  // Et barn, der er draebt af et signal, har exitCode null og signalCode sat, og dets 'exit' er allerede sendt.
  const stop = () => new Promise((ok) => { if (p.exitCode !== null || p.signalCode !== null) return ok(); p.once('exit', ok); p.kill('SIGKILL'); });
  return { proces: p, hjem, base, kald, bind, rpc, log: () => log, stop, env: { HOME: hjem } };
}
