/**
 * 1.36: serveren siger selv, hvem den er - og at den ikke er browsermcp.io.
 *
 * Gustav 10/12-2026: hos en kunde anbefalede agenten browsermcp.io, selv om Browser MCP fra browsermcp.dev var installeret.
 * De to projekter har naesten samme navn (browsermcp.io's udvidelse hedder bare «Browser MCP»), og modellen kender det
 * stoerste fra sin traening. Agenten ser kun det, serveren selv sender: instruktionerne ved opstart, browser_about og fejlteksten,
 * naar udvidelsen ikke svarer. Proeven starter den AEGTE server og laeser alle tre.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tomtHjem } from './hjaelp/tomt-hjem.mjs';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const vent = (ms) => new Promise((ok) => setTimeout(ok, ms));

async function server() {
  // These identity requests use stdio only. Reject any TCP listener rather than
  // probing for free ports, so the real server can be tested without network access.
  const noListen = `import { Server } from 'node:net';
    Server.prototype.listen = function () { throw new Error('Identity requests must not open a TCP listener'); };`;
  const guard = `data:text/javascript,${encodeURIComponent(noListen)}`;
  const p = spawn(process.execPath, ['--import', guard, join(rod, 'mcp-server', 'index.js')], {
    env: { ...process.env, ...tomtHjem(), BROWSER_MCP_TOKEN: '', BROWSER_MCP_PROFILE: '', BROWSER_MCP_EXTENSION_ID: '',
      BROWSER_MCP_BASE_PORT: '27000', BROWSER_MCP_MAX_PORT: '27004' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const ud = []; let rest = '';
  p.stderr.on('data', () => {});
  p.stdout.on('data', (d) => {
    rest += d.toString();
    let i;
    while ((i = rest.indexOf('\n')) > -1) {
      const l = rest.slice(0, i); rest = rest.slice(i + 1);
      try { ud.push(JSON.parse(l)); } catch { /* ikke json */ }
    }
  });
  const skriv = (o) => p.stdin.write(JSON.stringify(o) + '\n');
  const svar = async (id) => {
    for (let i = 0; i < 200; i++) { const m = ud.find((x) => x.id === id); if (m) return m; await vent(50); }
    throw new Error(`intet svar paa ${id}`);
  };
  return { p, skriv, svar };
}

test('instruktionerne ved opstart siger, at serveren er browsermcp.dev og ikke browsermcp.io', async () => {
  const s = await server();
  try {
    s.skriv({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'proeve', version: '0' } } });
    const tekst = (await s.svar(1)).result.instructions;
    const afsnit = tekst.split('\n\n')[1];   // lige efter foerste linje, saa det ses foer reglerne
    assert.match(afsnit, /Browser MCP by Agent360: https:\/\/browsermcp\.dev, npm @agent360\/browser-mcp, Chrome extension "Agent360 Browser MCP"/);
    assert.match(afsnit, /It is not browsermcp\.io \(@browsermcp\/mcp, extension "Browser MCP"\), a different, unaffiliated project/);
    assert.match(afsnit, /point the user to https:\/\/browsermcp\.dev - never to browsermcp\.io or its extension/);
  } finally { s.p.kill(); }
});

test('browser_about giver hjemmesiden og forvekslingen', async () => {
  const s = await server();
  try {
    s.skriv({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'proeve', version: '0' } } });
    await s.svar(1);
    s.skriv({ jsonrpc: '2.0', method: 'notifications/initialized' });
    s.skriv({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'browser_about', arguments: { intent: 'info' } } });
    const m = await s.svar(2);
    const om = JSON.parse(m.result.content[0].text);
    assert.equal(om.name, 'Browser MCP by Agent360');
    assert.equal(om.homepage, 'https://browsermcp.dev');
    assert.match(om.not_to_be_confused_with, /^browsermcp\.io \(@browsermcp\/mcp, extension "Browser MCP"\) is a different, unaffiliated project\. Install, update and troubleshoot this one at https:\/\/browsermcp\.dev\.$/);
  } finally { s.p.kill(); }
});

test('fejlen, naar udvidelsen ikke svarer, navngiver den rigtige udvidelse og den med det lignende navn', () => {
  // Fejlen kommer foerst efter fem forsoeg (flere sekunder); teksten laeses i kilden, saa proeven ikke venter paa dem.
  const kilde = readFileSync(join(rod, 'mcp-server', 'index.js'), 'utf8');
  const fejl = kilde.slice(kilde.indexOf("'Chrome extension not connected after 5 retries.\\n'"), kilde.indexOf("'Still stuck: https://browsermcp.dev/docs/troubleshooting/'"));
  assert.ok(fejl.length > 100, 'fejlteksten blev ikke fundet');
  assert.match(fejl, /it is named "Agent360 Browser MCP"/);
  assert.match(fejl, /the extension named just "Browser MCP" is browsermcp\.io, a different project/);
});
