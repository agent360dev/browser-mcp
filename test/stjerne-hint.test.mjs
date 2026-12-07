/**
 * Én linje paa stderr, første gang serveren koerer paa maskinen. stdout er JSON-RPC-kanalen
 * og skal vaere urørt. Markoeren ligger i config-mappen; naeste start tier.
 * BROWSER_MCP_NO_HINTS=1 og CI slår den fra uden at bruge chancen.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const LINJE = '⭐ Browser MCP is free & open source. If it helps you, a star means a lot: https://github.com/agent360dev/browser-mcp';

function antal(tekst) {
  return tekst.split('\n').filter((l) => l === LINJE).length;
}

function isolation() {
  const base = mkdtempSync(join(tmpdir(), 'stjerne-hint-'));
  const home = join(base, 'home');
  const xdg = join(base, 'xdg');
  const appdata = join(base, 'appdata');
  const env = { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: xdg, APPDATA: appdata };
  delete env.CI;
  delete env.BROWSER_MCP_NO_HINTS;
  const marker = process.platform === 'win32'
    ? join(appdata, 'agent360', 'browser-mcp', '.star-hint')
    : process.platform === 'darwin'
      ? join(home, 'Library', 'Application Support', 'agent360', 'browser-mcp', '.star-hint')
      : join(xdg, 'agent360', 'browser-mcp', '.star-hint');
  return {
    env,
    home,
    xdg,
    appdata,
    marker,
    ryd() { rmSync(base, { recursive: true, force: true }); },
  };
}

function koer(env) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [join(rod, 'mcp-server', 'index.js')], {
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let done = false;
    const ur = setTimeout(() => {
      fail(new Error('serveren blev ikke klar:\n' + stderr.slice(-2000)));
    }, 15000);
    const fail = (err) => {
      if (done) return;
      done = true;
      clearTimeout(ur);
      try { p.kill('SIGKILL'); } catch { /* allerede vaek */ }
      reject(err);
    };
    const stop = () => {
      if (done) return;
      try { p.kill('SIGTERM'); } catch { /* allerede vaek */ }
      setTimeout(() => { try { p.kill('SIGKILL'); } catch { /* allerede vaek */ } }, 2000).unref();
    };
    p.stdout.on('data', (d) => { stdout += d.toString(); });
    p.stderr.on('data', (d) => {
      stderr += d.toString();
      if (stderr.includes('[MCP] Agent360 Browser MCP server running (stdio)')) stop();
    });
    p.once('error', fail);
    p.once('close', () => {
      if (done) return;
      done = true;
      clearTimeout(ur);
      resolve({ stdout, stderr });
    });
  });
}

test('stdout er urørt, og stjerne-hintet kommer kun én gang', async () => {
  const iso = isolation();
  try {
    const foerste = await koer(iso.env);
    const anden = await koer(iso.env);
    assert.equal(foerste.stdout, '', 'foerste koersel skrev paa stdout - det er JSON-RPC-kanalen');
    assert.equal(anden.stdout, '', 'anden koersel skrev paa stdout');
    assert.equal(foerste.stdout.includes(LINJE), false);
    assert.equal(anden.stdout.includes(LINJE), false);
    assert.equal(antal(foerste.stderr), 1, 'hintet manglede paa stderr, eller det blev skrevet mere end én gang:\n' + foerste.stderr);
    assert.equal(antal(anden.stderr), 0, 'hintet blev vist igen ved anden start:\n' + anden.stderr);
    assert.equal(existsSync(iso.marker), true, 'markoerfilen blev ikke skrevet i config-mappen: ' + iso.marker);
    const andre = [
      join(iso.home, '.config', 'agent360', 'browser-mcp', '.star-hint'),
      join(iso.xdg, 'agent360', 'browser-mcp', '.star-hint'),
      join(iso.appdata, 'agent360', 'browser-mcp', '.star-hint'),
      join(iso.home, 'Library', 'Application Support', 'agent360', 'browser-mcp', '.star-hint'),
    ].filter((p) => p !== iso.marker);
    for (const p of andre) assert.equal(existsSync(p), false, 'markoeren blev skrevet et andet sted: ' + p);
  } finally {
    iso.ryd();
  }
});

test('uden XDG_CONFIG_HOME bruges ~/.config (platformens egen mappe paa macOS og Windows)', async () => {
  const iso = isolation();
  delete iso.env.XDG_CONFIG_HOME;
  const ventet = process.platform === 'win32'
    ? join(iso.appdata, 'agent360', 'browser-mcp', '.star-hint')
    : process.platform === 'darwin'
      ? join(iso.home, 'Library', 'Application Support', 'agent360', 'browser-mcp', '.star-hint')
      : join(iso.home, '.config', 'agent360', 'browser-mcp', '.star-hint');
  try {
    const koersel = await koer(iso.env);
    assert.equal(koersel.stdout, '');
    assert.equal(antal(koersel.stderr), 1);
    assert.equal(existsSync(ventet), true, 'markoeren landede ikke i ' + ventet);
  } finally {
    iso.ryd();
  }
});

test('BROWSER_MCP_NO_HINTS=1 og CI viser intet og skriver ingen markoer', async () => {
  const slukket = isolation();
  const ci = isolation();
  try {
    const medFlag = await koer({ ...slukket.env, BROWSER_MCP_NO_HINTS: '1' });
    assert.equal(medFlag.stdout, '', 'opt-out skrev paa stdout');
    assert.equal(antal(medFlag.stderr), 0, 'BROWSER_MCP_NO_HINTS=1 viste alligevel hintet');
    assert.equal(existsSync(slukket.marker), false, 'opt-out brugte den ene chance og skrev markoeren');
    const efter = await koer(slukket.env);
    assert.equal(antal(efter.stderr), 1, 'et slukket foerste kald maa ikke bruge den ene visning');
    assert.equal(efter.stdout.includes(LINJE), false);

    const iCi = await koer({ ...ci.env, CI: 'true' });
    assert.equal(iCi.stdout, '', 'CI skrev paa stdout');
    assert.equal(antal(iCi.stderr), 0, 'CI viste hintet');
    assert.equal(existsSync(ci.marker), false, 'CI skrev markoeren');
  } finally {
    slukket.ryd();
    ci.ryd();
  }
});
