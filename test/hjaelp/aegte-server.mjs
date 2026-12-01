/**
 * #188 (del 2a): en AEGTE server (mcp-server/index.js) i en proces med en midlertidig HOME, som en MCP-klient over stdio.
 *
 * Intet i serveren er proevet af: hverken miljoevariabel eller kontakt springer parringen over. HOME peger paa en tom mappe, saa
 * proeven hverken laeser eller skriver Gustavs egen ~/.browser-mcp/pairing, og noeglemappen er proevens egen.
 * Porten bindes foerst ved det foerste vaerktoejskald; `bind()` goer det og giver porten fra serverens egen log.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, realpathSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after } from 'node:test';
import { ledigtSpaend } from './ledigt-spaend.mjs';

const SRV = fileURLToPath(new URL('../../mcp-server/index.js', import.meta.url));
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

export async function startServer({ hjem = nytHjem(), env = {}, cwd = null, bredde = 5 } = {}) {
  const base = await ledigtSpaend(bredde);
  const p = spawn(process.execPath, [SRV], {
    cwd: cwd || join(hjem, 'arbejde'), stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, HOME: hjem, USERPROFILE: hjem, BROWSER_MCP_TOKEN: '', BROWSER_MCP_PROFILE: '', BROWSER_MCP_EXTENSION_ID: '',
      BROWSER_MCP_BASE_PORT: String(base), BROWSER_MCP_MAX_PORT: String(base + bredde - 1), ...env },
  });
  boern.add(p);
  let log = '';
  p.stderr.on('data', (d) => { log += d.toString(); });
  const ventende = new Map();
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
    const id = ++nr;
    const ur = setTimeout(() => { ventende.delete(id); fejl(new Error(`intet svar paa ${method} efter ${frist} ms`)); }, frist);
    ur.unref?.();
    ventende.set(id, (m) => { clearTimeout(ur); ok(m); });
    send({ id, method, params });
  });
  const init = new Promise((ok) => ventende.set(1, ok));
  send({ id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'proeve', version: '0' } } });
  await init;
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
  const stop = () => new Promise((ok) => { if (p.exitCode !== null) return ok(); p.once('exit', ok); p.kill('SIGKILL'); });
  return { proces: p, hjem, base, kald, bind, rpc, log: () => log, stop, env: { HOME: hjem } };
}
