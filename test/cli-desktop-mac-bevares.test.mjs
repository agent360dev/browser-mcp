/**
 * An entry that is already in Claude Desktop's file is never rewritten, also not one that is exactly what an earlier install wrote:
 * nothing in the file says who wrote it. On a Mac, install then says that files need a folder and where to read how.
 * Runs the real bin/cli.js with a temporary HOME, an empty PATH and process.platform set to darwin.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const cli = join(dirname(dirname(fileURLToPath(import.meta.url))), 'mcp-server/bin/cli.js');
const win = { skip: process.platform === 'win32' };

function install(t, tekst) {
  const hjem = realpathSync.native(mkdtempSync(join(tmpdir(), 'bmcp-bevares-')));
  t.after(() => rmSync(hjem, { recursive: true, force: true }));
  const mappe = join(hjem, 'Library', 'Application Support', 'Claude');
  mkdirSync(mappe, { recursive: true }); mkdirSync(join(hjem, 'tom-path'));
  const fil = join(mappe, 'claude_desktop_config.json');
  writeFileSync(fil, tekst);
  writeFileSync(join(hjem, 'darwin.mjs'), "Object.defineProperty(process, 'platform', { value: 'darwin' });\n");
  const r = spawnSync(process.execPath, ['--import', pathToFileURL(join(hjem, 'darwin.mjs')).href, cli, 'install', '--skip-extension'],
    { encoding: 'utf8', timeout: 60000, env: { HOME: hjem, PATH: join(hjem, 'tom-path') } });
  return { ud: r.stdout + r.stderr, efter: readFileSync(fil, 'utf8') };
}

test('Mac: the plain npx entry is kept byte for byte, whoever wrote it', win, (t) => {
  const foer = JSON.stringify({ preferences: { a: 1 }, mcpServers: { 'browser-mcp': { command: 'npx', args: ['@agent360/browser-mcp@latest'] } } });
  assert.equal(install(t, foer).efter, foer);
});

test('Mac: install then says that files need a folder, and links to the page that shows how', win, (t) => {
  const { ud } = install(t, JSON.stringify({ mcpServers: { 'browser-mcp': { command: 'npx', args: ['@agent360/browser-mcp@latest'] } } }));
  assert.match(ud, /Already registered with Claude Desktop/);
  assert.match(ud, /browsermcp\.dev\/docs\/install-claude-desktop\/#saving-and-uploading-files-on-a-mac/);
});
