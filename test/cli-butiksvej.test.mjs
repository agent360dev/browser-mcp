/**
 * `npx @agent360/browser-mcp install` puts the Chrome Web Store first and the unpacked copy second.
 *
 * Before: eight steps, five of them "Load unpacked" (Developer mode, a folder, a puzzle icon), and the store came last as
 * "Prefer a one-click, auto-updating extension instead of loading unpacked?". Step 6 said the extension "appears with a puzzle
 * icon"; the puzzle piece is Chrome's Extensions menu, not our icon. Plan 7.7 point 5; fund/4-udvid-produktet.md row 6.
 *
 * install cannot see the store's version without a network call, and there is none in the package, so the output always shows
 * the store first, and the unpacked copy as "If the store version is older than this package" with the extension version the
 * package carries. The run is the real bin/cli.js with a temporary HOME and an empty PATH, so no client is found or touched.
 *
 * SV_MCP_DIR points the test at another copy of mcp-server/ (used to show the test red against the old files).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const mcpDir = process.env.SV_MCP_DIR ? resolve(process.env.SV_MCP_DIR) : join(rod, 'mcp-server');
const cli = join(mcpDir, 'bin', 'cli.js');
const STORE = 'https://chromewebstore.google.com/detail/agent360-browser-mcp/jdehgalffmffhfhmmhaokfbfnafnmgcl';
const extensionVersion = JSON.parse(readFileSync(join(mcpDir, 'extension', 'manifest.json'), 'utf8')).version;

function kor(...args) {
  const hjem = realpathSync.native(mkdtempSync(join(tmpdir(), 'bmcp-butiksvej-')));
  const tomPath = realpathSync.native(mkdtempSync(join(tmpdir(), 'bmcp-butiksvej-bin-')));
  try {
    const win = process.platform === 'win32';
    const r = spawnSync(process.execPath, [cli, 'install', ...args], {
      encoding: 'utf8', timeout: 60000, cwd: hjem,
      env: win
        ? { SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec, PATHEXT: process.env.PATHEXT, TEMP: process.env.TEMP, TMP: process.env.TMP,
            Path: tomPath, HOME: hjem, USERPROFILE: hjem, APPDATA: join(hjem, 'AppData', 'Roaming'), LOCALAPPDATA: join(hjem, 'AppData', 'Local') }
        : { PATH: tomPath, HOME: hjem, USERPROFILE: hjem },
    });
    assert.equal(r.status, 0, `install failed: ${r.stdout}${r.stderr}`);
    return { ud: r.stdout + r.stderr, hjem };
  } finally {
    for (const d of [hjem, tomPath]) if (/\/bmcp-butiksvej-(bin-)?[A-Za-z0-9]+$|\\bmcp-butiksvej-(bin-)?[A-Za-z0-9]+$/.test(d)) rmSync(d, { recursive: true, force: true });
  }
}

test('install shows the Chrome Web Store before anything about loading unpacked', () => {
  const { ud } = kor();
  const butik = ud.indexOf(STORE);
  const unpacked = ud.indexOf('Load unpacked');
  assert.ok(butik >= 0, 'the store link is not in the output');
  assert.ok(unpacked >= 0, 'the unpacked way is gone from the output; it must stay as the second way');
  assert.ok(butik < unpacked, 'the store link comes after "Load unpacked": the store must be the way, unpacked the second');
  assert.ok(ud.indexOf('Developer mode') > butik, '"Developer mode" is shown before the store');
});

test('the unpacked way is introduced as "If the store version is older than this package", with the version the package carries', () => {
  const { ud } = kor();
  const m = ud.match(/If the store version is older than this package\s*\(extension (\d+\.\d+\.\d+)/);
  assert.ok(m, `the unpacked way has no "If the store version is older than this package (extension x.y.z" lead-in:\n${ud}`);
  assert.equal(m[1], extensionVersion, 'the version named is not the one in the package\'s extension/manifest.json');
  assert.ok(ud.indexOf(m[0]) < ud.indexOf('Load unpacked'), 'the lead-in must come before the Load unpacked steps');
});

test('the output names the folder to load, with the files put there', () => {
  const { ud, hjem } = kor();
  assert.ok(ud.includes(join(hjem, '.browser-mcp', 'extension')), 'the folder to load is not named');
});

test('the puzzle piece is Chrome\'s Extensions menu - the extension does not "appear with a puzzle icon"', () => {
  const { ud } = kor();
  assert.doesNotMatch(ud, /appears with a puzzle icon/);
  assert.match(ud, /Chrome's Extensions menu \(the puzzle-piece\s+button/);
});

test('it warns against adding both copies of the extension', () => {
  const { ud } = kor();
  assert.match(ud, /Do not add both/);
});

test('with --skip-extension nothing about loading unpacked is printed (unchanged)', () => {
  const { ud } = kor('--skip-extension');
  assert.doesNotMatch(ud, /Load unpacked|Developer mode|If the store version is older/);
  assert.match(ud, /Skipping extension files/);
});
