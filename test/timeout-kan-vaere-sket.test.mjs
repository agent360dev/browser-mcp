/**
 * 1.36.1 (#100, #159, fund 3): et kald, som udvidelsen ikke besvarer inden fristen, siger «kan være sket».
 *
 * MAALT (to eksterne rapporter): agenten fik «Command timed out after 30000ms: click» - uden kode og uden besked om, at klikket kan
 * have ramt siden. Den gentog klikket, og en formular blev sendt to gange. Kun execute_script og select_frame (AGENTKODE_SERVER) havde
 * en kode (no-answer, sent: 'unknown'). Nu har HVERT andet kald en fast kode: `timeout`, `sent: 'unknown'` og én linje, der siger,
 * at siden skal tjekkes (browser_screenshot) før kaldet gentages, og at en dialog kan være åben (browser_handle_dialog).
 *
 * Proven starter den AEGTE server med en falsk udvidelse, der IKKE svarer paa det maalte kald, og korter fristen med miljoeet
 * (1200 ms i stedet for 30 s). De to agentkode-vaerktoejer er proevet i agentkode-server-frist.test.mjs og er uaendrede.
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { tomtHjem } from './hjaelp/tomt-hjem.mjs';
import { ledigtSpaend } from './hjaelp/ledigt-spaend.mjs';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const WebSocket = createRequire(join(rod, 'mcp-server', 'index.js'))('ws');
const VERSION = JSON.parse(readFileSync(join(rod, 'mcp-server', 'package.json'), 'utf8')).version;
const FRIST_MS = 1200;
const vent = (ms) => new Promise((ok) => setTimeout(ok, ms));

async function startServer() {
  const spaend = await ledigtSpaend();
  const p = spawn(process.execPath, [join(rod, 'mcp-server', 'index.js')], {
    env: { ...process.env, ...tomtHjem(), BROWSER_MCP_TOKEN: '', BROWSER_MCP_PROFILE: '', BROWSER_MCP_EXTENSION_ID: '',
      BROWSER_MCP_BASE_PORT: String(spaend), BROWSER_MCP_MAX_PORT: String(spaend + 4), BROWSER_MCP_TEST_CALL_TIMEOUT_MS: String(FRIST_MS) },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let fejl = ''; const ud = []; let rest = '';
  p.stderr.on('data', (d) => { fejl += d.toString(); });
  p.stdout.on('data', (d) => {
    rest += d.toString();
    let i;
    while ((i = rest.indexOf('\n')) > -1) { const l = rest.slice(0, i); rest = rest.slice(i + 1); try { ud.push(JSON.parse(l)); } catch { /* ikke json */ } }
  });
  const skriv = (o) => p.stdin.write(JSON.stringify(o) + '\n');
  skriv({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'proeve', version: '0' } } });
  for (let i = 0; i < 300 && !ud.find((m) => m.id === 1); i++) await vent(50);
  skriv({ jsonrpc: '2.0', method: 'notifications/initialized' });
  skriv({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'browser_list_tabs', arguments: {} } });   // binder porten
  for (let i = 0; i < 600; i++) {   // 30 s: en travl maskine (andre byggere) kan vente laenge paa serverens start
    const m = fejl.match(/listening on ws:\/\/127\.0\.0\.1:(\d+)/);
    if (m) return { proces: p, port: Number(m[1]), ud, skriv };
    await vent(50);
  }
  p.kill();
  throw new Error('serveren bandt aldrig en port: ' + fejl);
}

/** Falsk udvidelse: besvarer alt straks undtagen metoden `tavs` (hvis den er sat), som aldrig besvares. */
async function udvidelse(port, tavs) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, { origin: `chrome-extension://${'a'.repeat(32)}` });
  const fik = [];
  ws.on('error', () => {});
  ws.on('message', (d) => {
    let m; try { m = JSON.parse(d.toString()); } catch { return; }
    if (!m || typeof m.method !== 'string') return;
    fik.push(m);
    if (m.method !== tavs) ws.send(JSON.stringify({ id: m.id, result: { ok: true, tabs: [] } }));
  });
  await new Promise((ok, nej) => { ws.once('open', ok); ws.once('error', nej); });
  ws.send(JSON.stringify({ type: 'hello', extensionId: 'a'.repeat(32), version: VERSION, kode: 'abcdef012345' }));
  return { ws, fik };
}

async function kald(navn, metode, args, tavs = metode) {
  const s = await startServer();
  try {
    const u = await udvidelse(s.port, tavs);
    for (let i = 0; i < 160 && !s.ud.find((m) => m.id === 2); i++) await vent(50);
    assert.ok(s.ud.find((m) => m.id === 2), 'det bindende kald blev aldrig besvaret - proeven kan ikke maale noget');
    const t0 = Date.now();
    s.skriv({ jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: navn, arguments: args } });
    let res = null;
    for (let i = 0; i < 300 && !res; i++) { res = s.ud.find((m) => m.id === 10)?.result || null; if (!res) await vent(50); }
    assert.ok(res, `${navn} gav intet resultat inden for 15 s`);
    const ms = Date.now() - t0;
    await vent(FRIST_MS + 400);   // ventetid: en gentagelse (som aldrig maa ske af sig selv) ville vise sig her
    const antal = u.fik.filter((m) => m.method === metode).length;
    u.ws.close();
    return { res, ms, antal };
  } finally { s.proces.kill(); }
}

const KALD = [
  ['browser_click', 'click', { selector: 'a' }],
  ['browser_get_page_content', 'get_page_content', {}],
  ['browser_switch_tab', 'switch_tab', { tab_id: 1 }],
  ['browser_navigate', 'navigate', { url: 'https://example.com/' }],
];

describe('timeout siger «kan være sket»', { concurrency: 2 }, () => {
  for (const [navn, metode, args] of KALD) {
    test(`${navn}: fast kode timeout, sent:'unknown' og en linje om at tjekke siden først`, { timeout: 40000 }, async () => {
      const { res, ms, antal } = await kald(navn, metode, args);
      assert.equal(res.isError, true, 'et kald uden svar er en fejl for klienten');
      let svar;
      try { svar = JSON.parse(res.content[0].text); } catch { assert.fail(`resultatet er ikke struktureret: ${res.content[0].text}`); }
      assert.equal(svar.ok, false);
      assert.equal(svar.error, 'timeout');
      assert.equal(svar.sent, 'unknown');
      assert.match(svar.note, new RegExp(`Command timed out after ${FRIST_MS}ms: ${metode}`), 'den gamle tekst skal kunne findes endnu');
      assert.match(svar.note, /may have happened/);
      assert.match(svar.note, /Check the page \(browser_screenshot\) before you repeat it/);
      assert.match(svar.note, /a dialog may be open \(browser_handle_dialog\)/);
      assert.ok(ms >= FRIST_MS - 100, `svaret kom efter ${ms} ms, foer fristen`);
      assert.equal(antal, 1, `serveren sendte ${metode} ${antal} gange - et kald maa aldrig gentages af sig selv`);
    });
  }

  test('positiv kontrol: et kald, der bliver besvaret, faar ingen timeout-kode', { timeout: 40000 }, async () => {
    const { res } = await kald('browser_click', 'click', { selector: 'a' }, null);
    const tekst = res.content.map((c) => c.text).join('\n');
    assert.doesNotMatch(tekst, /"error": "timeout"/);
    assert.doesNotMatch(tekst, /Command timed out/);
  });
});
