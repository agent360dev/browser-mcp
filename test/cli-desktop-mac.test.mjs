/**
 * Claude Desktop paa Mac starter serveren i «/», og en rod begraenser intet: hvert filkald afvises (1.36.1, K9).
 * `install` skriver derfor selv den opsaetning, vejledningen beder om: /bin/sh, der gaar ind i ~/browser-mcp-files.
 *
 * Koeres med den rigtige bin/cli.js, et midlertidigt HOME, tom PATH og process.platform sat til darwin af en --import-fil.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const cli = join(rod, 'mcp-server/bin/cli.js');
const GAMMEL = { command: 'npx', args: ['@agent360/browser-mcp@latest'] };
const NY = { command: '/bin/sh', args: ['-c', 'mkdir -p "$HOME/browser-mcp-files" && cd "$HOME/browser-mcp-files" && exec npx @agent360/browser-mcp@latest'] };
const win = { skip: process.platform === 'win32' };   // /bin/sh

function medHjem(navn, fn) {
  const hjem = realpathSync.native(mkdtempSync(join(tmpdir(), navn)));
  const ryd = () => rmSync(hjem, { recursive: true, force: true });
  return Promise.resolve().then(() => fn(hjem)).finally(ryd);
}

/** Koerer install `gange` gange; giver filens tekst efter hver koersel og den sidste udskrift. */
function install(hjem, indhold, gange = 1) {
  const mappe = join(hjem, 'Library', 'Application Support', 'Claude');
  mkdirSync(mappe, { recursive: true });
  const fil = join(mappe, 'claude_desktop_config.json');
  if (indhold !== undefined) writeFileSync(fil, indhold);
  mkdirSync(join(hjem, 'tom-path'));
  const preload = join(hjem, 'darwin.mjs');
  writeFileSync(preload, "Object.defineProperty(process, 'platform', { value: 'darwin' });\n");
  const tekster = [];
  let ud = '';
  for (let i = 0; i < gange; i++) {
    const r = spawnSync(process.execPath, [cli, 'install', '--skip-extension'], { encoding: 'utf8', timeout: 60000, cwd: hjem,
      env: { PATH: join(hjem, 'tom-path'), HOME: hjem, NODE_OPTIONS: `--import=${pathToFileURL(preload).href}` } });
    assert.equal(r.status, 0, `install failed: ${r.stdout}${r.stderr}`);
    ud = r.stdout + r.stderr;
    tekster.push(readFileSync(fil, 'utf8'));
  }
  const efter = JSON.parse(tekster.at(-1));
  return { ud, tekster, efter, post: efter.mcpServers['browser-mcp'] };
}

test('Mac: en ny opsaetning til Claude Desktop giver serveren en mappe', win, () => medHjem('bmcp-mac-', (hjem) => {
  assert.deepEqual(install(hjem).post, NY);
}));

test('Mac: en opsaetning, brugeren selv har lavet eller aendret, roeres ikke', win, async () => {
  for (const post of [
    GAMMEL, null, false, 0, '',
    { command: 'node', args: ['/min/egen/sti.js'] },
    { command: '/usr/local/bin/npx', args: GAMMEL.args },
    { command: 'npx', args: ['@agent360/browser-mcp@1.30.0'] },
    { ...GAMMEL, env: { PATH: '/opt/homebrew/bin' } },
    { ...GAMMEL, cwd: '/Users/x/filer' },
    { command: '/bin/sh', args: ['-c', 'cd /et/andet/sted && exec npx @agent360/browser-mcp@latest'] },
    'tekst',
  ]) {
    await medHjem('bmcp-mac-', (hjem) => {
      const foer = JSON.stringify({ mcpServers: { 'browser-mcp': post } });
      const { tekster } = install(hjem, foer);
      assert.equal(tekster[0], foer, `brugerens egen opsaetning ${JSON.stringify(post)} blev skrevet om`);
    });
  }
});

test('Mac: den almindelige npx-post bliver staaende, og install siger, at filer kraever en mappe', win, () => medHjem('bmcp-mac-', (hjem) => {
  const foer = JSON.stringify({ preferences: { a: 1 }, mcpServers: { anden: { command: 'x' }, 'browser-mcp': GAMMEL } });
  const { ud, tekster } = install(hjem, foer);
  assert.equal(tekster[0], foer);
  assert.match(ud, /Already registered with Claude Desktop\. On a Mac, saving and uploading files needs a folder: https:\/\/browsermcp\.dev\/docs\/install-claude-desktop\/#saving-and-uploading-files-on-a-mac/);
}));

test('Mac: anden koersel genkender den nye opsaetning og roerer den ikke', win, () => medHjem('bmcp-mac-', (hjem) => {
  const { ud, tekster, post } = install(hjem, undefined, 2);
  assert.deepEqual(post, NY);
  assert.equal(tekster[1], tekster[0]);
  assert.match(ud, /Already registered with Claude Desktop - nothing to do/);
  assert.doesNotMatch(ud, /needs a folder/);
}));

/** Et upload-kald til serveren, startet praecis som Claude Desktop goer det: opsaetningens kommando, i «/». */
function filkald(post, hjem) {
  const bin = join(hjem, 'bin');
  mkdirSync(bin);
  // npx-attrap: starter repoets server i den mappe, kommandoen har valgt
  writeFileSync(join(bin, 'npx'), `#!/bin/sh\nexec "${process.execPath}" "${join(rod, 'mcp-server/index.js')}"\n`);
  chmodSync(join(bin, 'npx'), 0o755);
  const p = spawn(post.command, post.args, { cwd: '/', stdio: ['pipe', 'pipe', 'ignore'],
    env: { HOME: hjem, PATH: `${bin}:/usr/bin:/bin`, BROWSER_MCP_BASE_PORT: '19970', BROWSER_MCP_MAX_PORT: '19974' } });
  let buf = '';
  return new Promise((res) => {
    const ur = setTimeout(() => res('TIMEOUT'), 30000);
    p.stdout.on('data', (d) => {
      buf += d;
      for (const l of buf.split('\n')) { let m; try { m = JSON.parse(l); } catch { continue; }
        if (m.id === 2) { clearTimeout(ur); res(m.result.content[0].text); } }
    });
    const send = (m) => p.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
    send({ id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
    send({ method: 'notifications/initialized' });
    // En sti uden for arbejdsmappen: svaret navngiver den mappe, serveren bruger, og ingen browser behoeves.
    send({ id: 2, method: 'tools/call', params: { name: 'browser_upload_file', arguments: { selector: 'input', files: ['/etc/hosts'] } } });
  }).finally(() => new Promise((ok) => { if (p.exitCode !== null) return ok(); p.once('exit', ok); p.kill('SIGKILL'); }));
}

for (const navn of ['bmcp-mac-', 'bmcp mac hjem ']) {
  test(`Mac: et filkald fra «/» med den skrevne opsaetning faar en mappe (HOME «${navn}…»)`, { ...win, timeout: 90000 }, () => medHjem(navn, async (hjem) => {
    const svar = await filkald(install(hjem).post, hjem);
    assert.doesNotMatch(svar, /file system root/);
    assert.ok(svar.includes(`inside the working directory (${join(hjem, 'browser-mcp-files')})`), svar.slice(0, 300));
  }));
}
