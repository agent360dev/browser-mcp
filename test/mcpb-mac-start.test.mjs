/**
 * The .mcpb bundle in Claude Desktop on a Mac: the app starts the server in «/», a root limits nothing, and every file call is refused.
 * The bundle's own start command must therefore choose a folder before the server is loaded. Assembled from the cp lines of
 * scripts/byg-mcpb.sh and the start command of mcpb-manifest.json, so there is no net and no npm. Nothing is sent to a browser.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROD = dirname(dirname(fileURLToPath(import.meta.url)));
const win = { skip: process.platform === 'win32', timeout: 90000 };

async function filkald(t, platform, foer = () => {}, start = () => '/') {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), 'mcpb-start-')));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  const byg = join(d, 'byg'), hjem = join(d, 'et hjem');
  mkdirSync(join(byg, 'server', 'bin'), { recursive: true }); mkdirSync(hjem);
  foer(hjem);
  const cp = readFileSync(join(ROD, 'scripts/byg-mcpb.sh'), 'utf8').split('\n').filter((l) => /^cp\s/.test(l)).join('\n');
  const k = spawnSync('bash', ['-euc', cp], { encoding: 'utf8', env: { ...process.env, ROD, BYG: byg } });
  assert.equal(k.status, 0, k.stderr);
  writeFileSync(join(byg, 'server/package.json'), readFileSync(join(ROD, 'mcp-server/package.json')));
  symlinkSync(join(ROD, 'mcp-server/node_modules'), join(byg, 'server/node_modules'));
  writeFileSync(join(d, 'platform.mjs'), `Object.defineProperty(process, 'platform', { value: '${platform}' });\n`);
  const { command, args } = JSON.parse(readFileSync(join(ROD, 'mcpb-manifest.json'), 'utf8')).server.mcp_config;
  const ind = (s) => s.replaceAll('${__dirname}', byg).replaceAll('${HOME}', hjem);
  const p = spawn(command === 'node' ? process.execPath : ind(command), args.map(ind), { cwd: start(hjem), stdio: ['pipe', 'pipe', 'pipe'],
    env: { HOME: hjem, PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, NODE_OPTIONS: `--import=${pathToFileURL(join(d, 'platform.mjs')).href}`,
      BROWSER_MCP_BASE_PORT: '19975', BROWSER_MCP_MAX_PORT: '19979' } });
  let ud = '', fejl = '';
  p.stderr.on('data', (x) => { fejl += x; });
  const svar = new Promise((ok, nej) => {
    p.once('exit', (kode) => nej(new Error(`the server ended (${kode}): ${fejl.slice(-400)}`)));
    p.stdout.on('data', (x) => {
      ud += x;
      for (const l of ud.split('\n')) { let m; try { m = JSON.parse(l); } catch { continue; } if (m.id === 2) ok(m.result.content[0].text); }
    });
  });
  t.after(() => p.kill('SIGKILL'));
  const send = (m) => p.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n');
  send({ id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
  send({ method: 'notifications/initialized' });
  // A file outside the folder: the refusal names the folder the server uses, so no browser is needed, and it must stay a refusal.
  send({ id: 2, method: 'tools/call', params: { name: 'browser_upload_file', arguments: { selector: 'input', files: ['/etc/hosts'] } } });
  return { svar: await svar, mappe: join(hjem, 'browser-mcp-files') };
}

test('Mac: the bundle started in «/» works in ~/browser-mcp-files, and a file outside it is still refused', win, async (t) => {
  const { svar, mappe } = await filkald(t, 'darwin');
  assert.doesNotMatch(svar, /file system root/);
  assert.ok(svar.includes(`inside the working directory (${mappe})`), svar.slice(0, 300));
});

test('kept: on Linux the bundle started in «/» still refuses files', win, async (t) => {
  assert.match((await filkald(t, 'linux')).svar, /file system root/);
});

test('Mac: when the folder cannot be created, the server still starts and file calls are refused', win, async (t) => {
  // A plain file where the folder should be: mkdir fails for every user, root included.
  const { svar } = await filkald(t, 'darwin', (hjem) => writeFileSync(join(hjem, 'browser-mcp-files'), ''));
  assert.match(svar, /file system root/);
});

test('kept: on a Mac the bundle started in a folder stays there', win, async (t) => {
  const { svar } = await filkald(t, 'darwin', (hjem) => mkdirSync(join(hjem, 'project')), (hjem) => join(hjem, 'project'));
  assert.match(svar, /inside the working directory \(.*project\)/);
});

test('Mac: restarting from the root reuses the existing files folder', win, async (t) => {
  const { svar, mappe } = await filkald(t, 'darwin', (hjem) => mkdirSync(join(hjem, 'browser-mcp-files')));
  assert.doesNotMatch(svar, /file system root/);
  assert.ok(svar.includes(`inside the working directory (${mappe})`), svar.slice(0, 300));
});
