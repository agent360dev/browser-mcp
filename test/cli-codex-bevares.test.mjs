/**
 * `install` and Codex: an existing browser-mcp entry stays exactly as it is, and a new one gets the two waiting times.
 *
 * Measured 28/12 with codex-cli 0.164.0 in an empty CODEX_HOME: `codex mcp add browser-mcp -- npx …` REPLACES an entry that is already
 * there. tool_timeout_sec, startup_timeout_sec, enabled = false and the env table are gone, without a word. `install` calls it every time,
 * so whoever wrote the two lines our own page asks for lost them at the next `install`, and a question to the person died after 60 s again.
 *
 * The stand-in for codex below does what the real one was measured to do. Run: node --test test/cli-codex-bevares.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const cli = join(dirname(dirname(fileURLToPath(import.meta.url))), 'mcp-server/bin/cli.js');
const WIN = process.platform === 'win32';

const CODEX = `import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
const a = process.argv.slice(2);
appendFileSync(process.env.PROEVE_LOG, 'codex ' + a.join(' ') + '\\n');
if (process.env.PROEVE_FEJL) { console.error('Error: failed'); process.exit(1); }
if (a[0] !== 'mcp' || a[1] !== 'add') process.exit(0);
const fil = join(process.env.CODEX_HOME || join(process.env.HOME || process.env.USERPROFILE, '.codex'), 'config.toml');
const tekst = existsSync(fil) ? readFileSync(fil, 'utf8') : '';
const ny = ['[mcp_servers.browser-mcp]', 'command = "npx"', 'args = ["@agent360/browser-mcp@latest"]'];
const ud = []; let ude = true, sat = false;
for (const l of tekst.split('\\n')) {
  const t = /^\\[([^\\]]+)\\]/.exec(l);
  if (t) { ude = !/^mcp_servers\\.browser-mcp(\\.|$)/.test(t[1]); if (!ude && !sat) { ud.push(...ny, ''); sat = true; } }
  if (ude) ud.push(l);
}
let efter = ud.join('\\n');
if (!sat) efter = (efter.trim() ? efter.replace(/\\n*$/, '\\n\\n') : '') + ny.join('\\n') + '\\n';
mkdirSync(dirname(fil), { recursive: true });
writeFileSync(fil, efter);
console.log("Added global MCP server 'browser-mcp'.");
`;

function installer({ indhold, codex = true, fejl = false, gange = 1, attrap = CODEX, roer = false } = {}) {
  const hjem = mkdtempSync(join(tmpdir(), 'cli-codex-hjem-')), bin = mkdtempSync(join(tmpdir(), 'cli-codex-bin-'));
  const log = join(hjem, 'kald.log'), mappe = join(hjem, '.codex'), fil = join(mappe, 'config.toml');
  try {
    mkdirSync(mappe);
    if (indhold !== undefined) writeFileSync(fil, indhold);
    if (roer) assert.equal(spawnSync('mkfifo', [fil]).status, 0);
    if (codex) {
      const js = join(bin, 'codex-proeve.mjs');
      writeFileSync(js, attrap);
      if (WIN) writeFileSync(join(bin, 'codex.cmd'), `@"${process.execPath}" "${js}" %*\r\n`);
      else { writeFileSync(join(bin, 'codex'), `#!/bin/sh\nexec "${process.execPath}" "${js}" "$@"\n`); chmodSync(join(bin, 'codex'), 0o755); }
    }
    if (!WIN) symlinkSync(process.execPath, join(bin, 'node'));
    const faelles = { HOME: hjem, USERPROFILE: hjem, PROEVE_LOG: log, ...(fejl ? { PROEVE_FEJL: '1' } : {}) };
    const env = WIN
      ? { SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec, PATHEXT: process.env.PATHEXT, TEMP: process.env.TEMP, TMP: process.env.TMP,
        Path: `${bin};${process.env.SystemRoot}\\System32;${process.env.SystemRoot}`, APPDATA: join(hjem, 'AppData', 'Roaming'), LOCALAPPDATA: join(hjem, 'AppData', 'Local'), ...faelles }
      : { PATH: bin, ...faelles };
    let ud = '', status = 0;
    for (let i = 0; i < gange; i++) {
      const r = spawnSync(process.execPath, [cli, 'install', '--skip-extension'], { encoding: 'utf8', timeout: roer ? 8000 : 30000, env });
      ud += r.stdout + r.stderr; status = status || r.status;
    }
    return { status, ud, kald: existsSync(log) ? readFileSync(log, 'utf8') : '', efter: !roer && existsSync(fil) ? readFileSync(fil, 'utf8') : null };
  } finally { rmSync(bin, { recursive: true, force: true }); rmSync(hjem, { recursive: true, force: true }); }
}

// the lines of our own table, up to the next table
const vores = (tekst) => {
  const l = tekst.split(/\r?\n/), i = l.indexOf('[mcp_servers.browser-mcp]');
  assert.notEqual(i, -1, `no browser-mcp table:\n${tekst}`);
  assert.equal(l.lastIndexOf('[mcp_servers.browser-mcp]'), i, `two tables:\n${tekst}`);
  const n = l.findIndex((x, k) => k > i && x.startsWith('['));
  return l.slice(i + 1, n === -1 ? undefined : n).filter((x) => x.trim());
};
const NY = ['command = "npx"', 'args = ["@agent360/browser-mcp@latest"]', 'tool_timeout_sec = 180', 'startup_timeout_sec = 60'];

const EGEN = `model = "o3" # mine

[mcp_servers.browser-mcp]
# my own note
command = "npx"
args = ["@agent360/browser-mcp@latest"]
enabled = false
tool_timeout_sec = 300

[mcp_servers.browser-mcp.env]
BROWSER_MCP_FILE_ROOTS = "/tmp/x"

[mcp_servers.other]
command = "sleep"
args = ["1"]
`;

test('1 · an existing Codex entry is not changed by install, and codex mcp add is not called', () => {
  const { status, ud, kald, efter } = installer({ indhold: EGEN });
  assert.equal(status, 0, ud);
  assert.equal(efter, EGEN, 'install changed an entry that was already there');
  assert.doesNotMatch(kald, /mcp add browser-mcp/, 'codex mcp add replaces the whole entry, so it must not be called');
  assert.match(ud, /already/i);
});

test('2 · a new Codex entry gets the two waiting times, inside its own table', () => {
  const foer = 'model = "o3"\n\n[mcp_servers.other]\ncommand = "sleep"\nargs = ["1"]\n';
  const { status, ud, kald, efter } = installer({ indhold: foer });
  assert.equal(status, 0, ud);
  assert.match(kald, /^codex mcp add browser-mcp -- npx @agent360\/browser-mcp@latest$/m, 'Codex\' own command still makes the entry');
  assert.deepEqual(vores(efter), NY);
  assert.ok(efter.startsWith(foer.trimEnd()), `something else in the file changed:\n${efter}`);
});

test('3 · the ChatGPT desktop app without the codex command gets the same table', () => {
  const { status, ud, efter } = installer({ indhold: 'model = "o3"\n', codex: false });
  assert.equal(status, 0, ud);
  assert.deepEqual(vores(efter), NY);
  assert.ok(efter.startsWith('model = "o3"\n'));
});

test('4 · install twice leaves exactly the same file as install once', () => {
  assert.equal(installer({ gange: 2 }).efter, installer().efter);
  assert.deepEqual(vores(installer({ gange: 2 }).efter), NY);
});

test('5 · an existing entry without waiting times is left alone, and the person is told which two lines to add', () => {
  const foer = '[mcp_servers.browser-mcp]\ncommand = "npx"\nargs = ["@agent360/browser-mcp@latest"]\n';
  const { ud, efter } = installer({ indhold: foer });
  assert.equal(efter, foer);
  assert.match(ud, /tool_timeout_sec = 180/);
  assert.match(ud, /startup_timeout_sec = 60/);
});

test('6 · a codex that fails is still Codex\' own matter: nothing is written around it', () => {
  const foer = 'model = "o3"\n';
  const { status, ud, efter } = installer({ indhold: foer, fejl: true });
  assert.equal(status, 0, ud);
  assert.equal(efter, foer);
  assert.match(ud, /registration failed/);
});

// A stand-in that leaves the given file behind, whatever codex mcp add would have written.
const efterlader = (fil) => `import { mkdirSync, writeFileSync } from 'node:fs';
mkdirSync(process.env.HOME + '/.codex', { recursive: true });
writeFileSync(process.env.HOME + '/.codex/config.toml', ${JSON.stringify(fil)});
`;
const TABEL = '[mcp_servers.browser-mcp]\ncommand = "npx"\nargs = ["@agent360/browser-mcp@latest"]\n';

test('a config.toml that is a pipe does not hang install, with or without Codex', { skip: WIN }, () => {
  for (const codex of [true, false]) {
    const { status, kald } = installer({ roer: true, codex });
    assert.equal(status, 0, 'install hung or failed');
    assert.doesNotMatch(kald, /mcp add/);
  }
});

test('a table header inside a multiline string is not taken for the new entry', { skip: WIN }, () => {
  const fil = `note = """\n${TABEL}[x]\n"""\n\n${TABEL.replace('browser-mcp]', '"browser-mcp"]')}`;
  const { status, ud, efter } = installer({ attrap: efterlader(fil) });
  assert.equal(status, 0, ud);
  assert.equal(efter, fil);
  assert.match(ud, /not added/);
});

test('a new entry with a table of its own below it is not edited', { skip: WIN }, () => {
  const fil = `${TABEL}\n[mcp_servers.browser-mcp.env]\nKEEP = "mine"\n`;
  const { status, ud, efter } = installer({ attrap: efterlader(fil) });
  assert.equal(status, 0, ud);
  assert.equal(efter, fil);
  assert.match(ud, /not added/);
});

test('an inline entry that has a timeout gets no advice about it', () => {
  const fil = '[mcp_servers]\nbrowser-mcp = { command = "npx", env = { A = "}," }, tool_timeout_sec = 300 }\n';
  const { status, ud, efter } = installer({ indhold: fil });
  assert.equal(status, 0, ud);
  assert.equal(efter, fil);
  assert.doesNotMatch(ud, /tool_timeout_sec/);
});

test('an entry without a table of its own is not told to add one', () => {
  // the nested env key and the text in the string are not the entry's own timeout
  const fil = '[mcp_servers]\nbrowser-mcp = { command = "npx", env = { tool_timeout_sec = "1" }, note = ", tool_timeout_sec = 2" }\n';
  const { status, ud, efter } = installer({ indhold: fil });
  assert.equal(status, 0, ud);
  assert.equal(efter, fil);
  assert.match(ud, /tool_timeout_sec = 180, startup_timeout_sec = 60/);
  assert.match(ud, /do not add a \[mcp_servers\.browser-mcp\] table/);
});

test('a timeout in the first inline key gets no advice about it', () => {
  const fil = '[mcp_servers]\nbrowser-mcp = { tool_timeout_sec = 300, command = "npx" }\n';
  const { status, ud, efter } = installer({ indhold: fil });
  assert.equal(status, 0, ud);
  assert.equal(efter, fil);
  assert.doesNotMatch(ud, /tool_timeout_sec/);
});

for (const [form, fil] of [
  ['an inline entry', '[mcp_servers]\nbrowser-mcp = { command = "npx", startup_timeout_sec = 15 }\n'],
  ['a table', '[mcp_servers.browser-mcp]\ncommand = "npx"\nstartup_timeout_sec = 15\n'],
]) {
  test(`${form} that sets its start time is only told about the missing waiting time`, () => {
    const { status, ud, efter } = installer({ indhold: fil });
    assert.equal(status, 0, ud);
    assert.equal(efter, fil);
    assert.match(ud, /tool_timeout_sec = 180/);
    assert.doesNotMatch(ud, /startup_timeout_sec/);   // following that advice would set the key twice, and Codex would refuse the file
  });
}
