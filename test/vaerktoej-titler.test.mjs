/**
 * Every tool has a short, unique `annotations.title`, and tools/list sends it to the client.
 *
 * Why: Anthropic's Software Directory Policy 5E: «MCP servers must provide all applicable annotations for their tools, in
 * particular readOnlyHint, destructiveHint, and title» (https://support.claude.com/en/articles/13145358). MCP 2025-11-25 reads the
 * display name in the order title, annotations.title, name (schema.ts, interface Tool).
 *
 * SV_MCP_DIR points the test at another copy of mcp-server/ (used to show the test red); it is not set in normal runs.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const mcpDir = process.env.SV_MCP_DIR ? resolve(process.env.SV_MCP_DIR) : join(rod, 'mcp-server');
const { TOOLS } = await import(pathToFileURL(join(mcpDir, 'tools.js')).href);

test('every tool has annotations.title of two to five words', () => {
  const forkerte = TOOLS.filter((t) => {
    const titel = t.annotations?.title;
    if (typeof titel !== 'string' || titel !== titel.trim() || titel.length > 40) return true;
    const ord = titel.split(/\s+/).length;
    return ord < 2 || ord > 5;
  }).map((t) => `${t.name}: ${JSON.stringify(t.annotations?.title)}`);
  assert.deepEqual(forkerte, [], `${forkerte.length} of ${TOOLS.length} tools lack a usable title`);
});

test('no two tools share a title', () => {
  const set = new Map();
  for (const t of TOOLS) {
    const noegle = String(t.annotations?.title).toLowerCase();
    set.set(noegle, [...(set.get(noegle) || []), t.name]);
  }
  assert.deepEqual([...set].filter(([, navne]) => navne.length > 1), []);
});

test('a real server sends every title on tools/list', async () => {
  const hjem = realpathSync.native(mkdtempSync(join(tmpdir(), 'bmcp-titler-')));
  const barn = spawn(process.execPath, [join(mcpDir, 'index.js')], {
    cwd: hjem, stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, HOME: hjem, USERPROFILE: hjem, BROWSER_MCP_TOKEN: '', BROWSER_MCP_PROFILE: '', BROWSER_MCP_EXTENSION_ID: '' },
  });
  let log = '';
  barn.stderr.on('data', (d) => { log += d; });
  try {
    const svar = await new Promise((ok, fejl) => {
      const ur = setTimeout(() => fejl(new Error(`no answer to tools/list within 60 s; server log:\n${log}`)), 60000);
      barn.on('exit', (kode, signal) => { clearTimeout(ur); fejl(new Error(`the server ended (${signal || kode}) before it answered; log:\n${log}`)); });
      barn.on('error', (e) => { clearTimeout(ur); fejl(e); });
      let buf = '';
      barn.stdout.on('data', (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const linje = buf.slice(0, i); buf = buf.slice(i + 1);
          let m; try { m = JSON.parse(linje); } catch { continue; }
          if (m.id === 2) { clearTimeout(ur); ok(m); }
        }
      });
      const send = (o) => barn.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n');
      send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'titler-test', version: '0' } } });
      send({ method: 'notifications/initialized' });
      send({ id: 2, method: 'tools/list', params: {} });
    });
    assert.ok(!svar.error, JSON.stringify(svar.error));
    const paaTraaden = svar.result.tools;
    assert.equal(paaTraaden.length, TOOLS.length);
    const mangler = TOOLS.filter((t) => {
      const titel = paaTraaden.find((x) => x.name === t.name)?.annotations?.title;
      return !titel || titel !== t.annotations?.title;
    }).map((t) => t.name);
    assert.deepEqual(mangler, [], `${mangler.length} tools reach the client without their title`);
  } finally {
    barn.removeAllListeners('exit');
    barn.kill('SIGKILL');
    if (/\/bmcp-titler-[A-Za-z0-9]+$/.test(hjem)) rmSync(hjem, { recursive: true, force: true });
  }
});
