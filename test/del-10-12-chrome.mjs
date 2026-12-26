// Run with: node scripts/flow-isoleret.mjs --koer test/del-10-12-chrome.mjs   (real Chrome, its own profile; about a minute)
// 10.12 g: the «Remove» mark survives that Chrome clears IndexedDB. 10.12 #8: a live bridge with a PROVEN connection survives a busy thread.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { CdpSession } from './flow/parring-chrome.mjs';
const index = fileURLToPath(new URL('../mcp-server/index.js', import.meta.url));
const WebSocket = createRequire(index)('ws');
const cdp = Number(process.env.FLOW_CDP_PORT), id = process.env.BROWSER_MCP_EXTENSION_ID, root = `chrome-extension://${id}/`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const open = async (page) => {
  for (let n = 0; n < 40; n++, await sleep(250)) {
    const t = (await fetch(`http://127.0.0.1:${cdp}/json/list`).then((r) => r.json())).find((x) => x.url.startsWith(root + page));
    if (t) return CdpSession.aabn(WebSocket, t.webSocketDebuggerUrl);
  }
  throw new Error(`missing extension target ${page}`);
};
let failures = 0;
const check = (ok, text) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${text}`); if (!ok) failures++; };
const home = mkdtempSync(join(tmpdir(), 'del-10-12-chrome-'));
let server = null, off = await open('offscreen.html');
const sw = await open('background.js');
try {
  console.log('REAL CHROME: extension', await sw.evaluer('chrome.runtime.getManifest().version'));
  const serverId = '1234567890abcdef1234567890abcdef';
  await off.evaluer(`fjernNoegle('${serverId}').then(() => true)`);
  assert.equal(await off.evaluer(`erFjernet('${serverId}')`), true, 'the mark was not written');
  await off.evaluer('aabnLager().then((db) => { db.close(); return true; })');
  await off.send('Storage.clearDataForOrigin', { origin: root.slice(0, -1), storageTypes: 'indexeddb' });
  await off.send('Runtime.evaluate', { expression: 'location.reload()' }).catch(() => {});
  off.luk(); await sleep(1500);
  off = await open('offscreen.html');
  assert.equal(await off.evaluer('alleBevist().then((a) => a.length)'), 0, 'IndexedDB was not cleared');
  check(await off.evaluer(`maaProeveLokalt('${serverId}', false, null)`) === false, 'g: a removed server may not pair by itself after IndexedDB was cleared');
  check(await off.evaluer(`maaProeveLokalt('${'f'.repeat(32)}', false, null)`) === true, 'g: another server still may');

  const base = cdp - 9;   // the runner's port range: 22110-22114 with CDP on 22119
  server = spawn(process.execPath, [index], { stdio: ['pipe', 'ignore', 'pipe'], env: { ...process.env, HOME: home, USERPROFILE: home,
    BROWSER_MCP_BASE_PORT: String(base), BROWSER_MCP_MAX_PORT: String(base + 4), BROWSER_MCP_TOKEN: '' } });
  let log = ''; server.stderr.on('data', (d) => { log += d; });
  const write = (o) => server.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n');
  write({ id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'del-10-12', version: '0' } } });
  write({ method: 'notifications/initialized' });
  write({ id: 2, method: 'tools/call', params: { name: 'browser_list_tabs', arguments: {} } });
  const proven = '[...connections.values()].filter(erBevist).map((w) => genAf.get(w)).join()';
  let before = '';
  for (let n = 0; n < 100 && !before; n++, await sleep(200)) before = await off.evaluer(proven);
  assert.ok(before, `no proven connection to a real server; its log:\n${log}`);
  for (const ms of (process.env.BUSY_MS || '4500,8000').split(',').map(Number)) {
    const at = await off.evaluer(proven);
    await off.evaluer(`setTimeout(() => { const end = performance.now() + ${ms}; while (performance.now() < end) {} }, 0); true`);
    await sleep(100);
    const t = Date.now();
    await sw.evaluer('ensureOffscreen().then(() => true)', 60000);
    const took = Date.now() - t;
    off.luk(); await sleep(500);
    off = await open('offscreen.html');
    const now = await off.evaluer(proven);
    check(now === at, `#8: busy for ${ms} ms: the proven connection ${at} is now ${now || 'gone'} (ensureOffscreen took ${took} ms)`);
    for (let n = 0; n < 100 && !(await off.evaluer(proven)); n++) await sleep(200);
  }
} finally { off.luk(); sw.luk(); server?.kill(); rmSync(home, { recursive: true, force: true }); }
console.log(`Failed checks: ${failures}`);
process.exitCode = failures ? 1 : 0;
