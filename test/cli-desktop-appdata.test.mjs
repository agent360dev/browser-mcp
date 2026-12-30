/**
 * Claude Desktop on Windows gets the expanded %APPDATA% in the server's `env`.
 *
 * MCP's own docs (modelcontextprotocol.io/docs/develop/connect-local-servers, "ENOENT error and `${APPDATA}` in paths on
 * Windows"): if the server fails to load and its log mentions `${APPDATA}` in a path, add the expanded value of %APPDATA% to the
 * `env` key in claude_desktop_config.json. Until now `install` wrote `{ command, args }` and nothing else (fund/4-efterproev-vejen-ind.md V14).
 *
 * Rules the tests hold: the key is written only for Claude Desktop, only on win32, and only when APPDATA is set; an entry that is
 * already ours and lacks it gets that one key and keeps every other key; an entry with its own APPDATA, and a server entry the user
 * wrote themselves, is never changed.
 *
 * The run is the real bin/cli.js with a temporary HOME, an empty PATH and a temporary config file - never the user's own. The
 * platform is faked as win32 with a small --import file (process.platform), so the Windows branch runs on every machine; on a real
 * Windows machine the file changes nothing.
 *
 * SV_MCP_DIR points the test at another copy of mcp-server/ (used to show the test red against the old files).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const mcpDir = process.env.SV_MCP_DIR ? resolve(process.env.SV_MCP_DIR) : join(rod, 'mcp-server');
const cli = join(mcpDir, 'bin', 'cli.js');
const SERVER = { command: 'npx', args: ['@agent360/browser-mcp@latest'] };

/**
 * Runs `install --skip-extension`. Options:
 *   win32       fake the platform as Windows (default true)
 *   appdata     'set' (default): APPDATA = <home>/AppData/Roaming; 'unset': no APPDATA; 'empty': APPDATA=""
 *   indhold     the text of claude_desktop_config.json before the run (none: the folder exists, the file does not)
 * Gives { ud, foer, efter (parsed JSON or null), tekstEfter, appdata, filStaar }.
 */
function kor({ win32 = true, appdata = 'set', indhold } = {}) {
  const hjem = realpathSync.native(mkdtempSync(join(tmpdir(), 'bmcp-appdata-')));
  const tomPath = join(hjem, 'tom-path');
  mkdirSync(tomPath);
  const roaming = join(hjem, 'AppData', 'Roaming');
  try {
    // Where cli.js looks for Claude Desktop's folder: on Windows (real or faked) %APPDATA%, or <home>\AppData\Roaming when it is
    // unset or empty - the same folder here, because APPDATA is set to it - else per platform.
    const mappe = (win32 || process.platform === 'win32') ? join(roaming, 'Claude')
      : process.platform === 'darwin' ? join(hjem, 'Library', 'Application Support', 'Claude') : join(hjem, '.config', 'Claude');
    mkdirSync(mappe, { recursive: true });
    const fil = join(mappe, 'claude_desktop_config.json');
    if (indhold !== undefined) writeFileSync(fil, indhold);
    const foer = indhold === undefined ? null : indhold;
    const preload = join(hjem, 'win32.mjs');
    writeFileSync(preload, "Object.defineProperty(process, 'platform', { value: 'win32' });\n");
    const base = process.platform === 'win32'
      ? { SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec, PATHEXT: process.env.PATHEXT, TEMP: process.env.TEMP, TMP: process.env.TMP,
          Path: tomPath, USERPROFILE: hjem, HOME: hjem, LOCALAPPDATA: join(hjem, 'AppData', 'Local') }
      : { PATH: tomPath, HOME: hjem, USERPROFILE: hjem };
    const env = { ...base };
    if (appdata === 'set') env.APPDATA = roaming;
    if (appdata === 'empty') env.APPDATA = '';
    if (win32) env.NODE_OPTIONS = `--import=${pathToFileURL(preload).href}`;
    const r = spawnSync(process.execPath, [cli, 'install', '--skip-extension'], { encoding: 'utf8', timeout: 60000, cwd: hjem, env });
    assert.equal(r.status, 0, `install failed: ${r.stdout}${r.stderr}`);
    const tekstEfter = existsSync(fil) ? readFileSync(fil, 'utf8') : null;
    return { ud: r.stdout + r.stderr, foer, tekstEfter, efter: tekstEfter === null ? null : JSON.parse(tekstEfter), appdata: roaming };
  } finally {
    if (/[\\/]bmcp-appdata-[A-Za-z0-9]+$/.test(hjem)) rmSync(hjem, { recursive: true, force: true });
  }
}

test('Windows: a new Claude Desktop entry carries env.APPDATA with the expanded value', () => {
  const { ud, efter, appdata } = kor();
  assert.deepEqual(efter?.mcpServers?.['browser-mcp'], { ...SERVER, env: { APPDATA: appdata } });
  assert.match(ud, /Registered with Claude Desktop/);
});

test('Windows: with APPDATA unset or empty, no env is written (nothing to expand)', () => {
  for (const appdata of ['unset', 'empty']) {
    const { efter } = kor({ appdata });
    assert.deepEqual(efter?.mcpServers?.['browser-mcp'], SERVER, `APPDATA ${appdata}: the entry should be the plain one`);
  }
});

test('Windows: an entry that is already ours gets APPDATA added; its other env keys, the other servers and the app\'s settings stay', () => {
  const foer = {
    preferences: { sidebarMode: 'chat' },
    mcpServers: { anden: { command: 'x', args: ['y'], env: { K: 'v' } }, 'browser-mcp': { ...SERVER, env: { FOO: 'bar' } } },
  };
  const { ud, efter, appdata } = kor({ indhold: JSON.stringify(foer) });
  assert.deepEqual(efter.mcpServers['browser-mcp'], { ...SERVER, env: { FOO: 'bar', APPDATA: appdata } });
  assert.deepEqual(efter.mcpServers.anden, foer.mcpServers.anden);
  assert.deepEqual(efter.preferences, foer.preferences);
  assert.match(ud, /Added APPDATA to the browser-mcp entry for Claude Desktop/);
});

test('Windows: an entry of ours without any env gets one with only APPDATA', () => {
  const { efter, appdata } = kor({ indhold: JSON.stringify({ mcpServers: { 'browser-mcp': SERVER } }) });
  assert.deepEqual(efter.mcpServers['browser-mcp'], { ...SERVER, env: { APPDATA: appdata } });
});

test('Windows: an entry that has its own APPDATA, in any letter case, is left byte for byte', () => {
  for (const nogle of ['APPDATA', 'appdata', 'AppData']) {
    const foer = JSON.stringify({ mcpServers: { 'browser-mcp': { ...SERVER, env: { [nogle]: 'D:\\Mine\\Roaming' } } } }, null, 2) + '\n';
    const { ud, tekstEfter } = kor({ indhold: foer });
    assert.equal(tekstEfter, foer, `an APPDATA the user chose (${nogle}) was overwritten`);
    assert.match(ud, /Already registered with Claude Desktop - nothing to do/);
  }
});

test('Windows: a server entry the user wrote themselves (another command or other arguments) is never changed', () => {
  for (const post of [{ command: 'node', args: ['C:\\min\\egen\\sti.js'] }, { command: 'npx', args: ['@agent360/browser-mcp@1.30.0'] }, { command: 'npx' }, 'tekst']) {
    const foer = JSON.stringify({ mcpServers: { 'browser-mcp': post } }, null, 2) + '\n';
    const { ud, tekstEfter } = kor({ indhold: foer });
    assert.equal(tekstEfter, foer, `the user's own entry ${JSON.stringify(post)} was rewritten`);
    assert.match(ud, /Already registered with Claude Desktop - nothing to do/);
  }
});

test('Windows: an env that is not an object is left alone, not turned into one', () => {
  for (const env of ['tekst', ['a'], null, 5]) {
    const foer = JSON.stringify({ mcpServers: { 'browser-mcp': { ...SERVER, env } } }, null, 2) + '\n';
    const { tekstEfter } = kor({ indhold: foer });
    assert.equal(tekstEfter, foer, `an env of ${JSON.stringify(env)} was rewritten`);
  }
});

test('not Windows: no env is written, even when APPDATA happens to be set', { skip: process.platform === 'win32' }, () => {
  const { efter } = kor({ win32: false });
  // On a Mac the entry is the one that gives the server a folder (cli-desktop-mac.test.mjs); it has no env either.
  if (process.platform === 'darwin') assert.deepEqual(efter?.mcpServers?.['browser-mcp'], { command: '/bin/sh',
    args: ['-c', 'mkdir -p "$HOME/browser-mcp-files" && cd "$HOME/browser-mcp-files" && exec npx @agent360/browser-mcp@latest'] });
  else assert.deepEqual(efter?.mcpServers?.['browser-mcp'], SERVER);
});
