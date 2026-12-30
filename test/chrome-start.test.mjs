/**
 * 9.3: Browser MCP can start Chrome for you when it is closed (BROWSER_MCP_START_CHROME=1, off by default).
 *
 * No process is started and no Chrome is touched by these tests: the process lists are fixed texts, `spawn` is a counter, and the
 * one real server that runs has the setting off, so it never reaches `open`. The rule they hold in place: a new window is never
 * opened in a Chrome that is already running, and nothing at all happens while the setting is off (not even a `ps`).
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startServer, nytHjem } from './hjaelp/aegte-server.mjs';
import {
  chromeKoerer, chromeStartKommando, maaskeStartChrome, startChromeTilbud, START_CHROME_TILBUD, START_CHROME_VINDUE_MS,
} from '../mcp-server/chrome-start.js';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const laes = (sti) => readFileSync(join(rod, sti), 'utf8');
const FALSK = pathToFileURL(join(rod, 'test', 'hjaelp', 'falsk-chrome-start.mjs')).href;

// `ps -axo pid=,command=` texts (fixed). The first line is the user's own Chrome, as measured on 14/12 (pid 666); the second a
// helper of it; the headless one is a copy another program started (pid 63839: same binary, so `pgrep -x` cannot tell them apart).
const GUSTAV = '  666 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome\n';
const HELPER = '  701 /Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Framework.framework/Versions/159.0.8154.59/Helpers/Google Chrome Helper (Renderer).app/Contents/MacOS/Google Chrome Helper (Renderer) --type=renderer --lang=da\n';
const HEADLESS = '63839 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome --headless=new --remote-debugging-port=0 --user-data-dir=/tmp/x about:blank\n';
const HEADLESS_HELPER = '63900 /Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Framework.framework/Versions/159.0.8154.59/Helpers/Google Chrome Helper.app/Contents/MacOS/Google Chrome Helper --type=utility --headless\n';
const CFT = ' 900 /tmp/cft/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing --user-data-dir=/tmp/y\n';
const ANDET = '    1 /sbin/launchd\n 4242 /usr/local/bin/node /Users/x/browser-mcp/mcp-server/index.js\n';

// A fake `spawn`: it only counts. The child it returns is an EventEmitter with unref, like the real one.
function falskSpawn({ kast = null } = {}) {
  const kald = [];
  const f = (cmd, args, opts) => {
    kald.push({ cmd, args, opts });
    if (kast) throw kast;
    const barn = new EventEmitter();
    barn.unref = () => { barn.afkoblet = true; };
    f.boern.push(barn);
    return barn;
  };
  f.kald = kald;
  f.boern = [];
  return f;
}
function taelPs(tekst) {
  const f = () => { f.antal++; return tekst; };
  f.antal = 0;
  return f;
}
const ny = () => ({ sidsteForsoeg: null });

describe('chromeKoerer: is Chrome\'s own main process running?', () => {
  test('a line like the user\'s own Chrome: true', () => {
    assert.equal(chromeKoerer(ANDET + GUSTAV + HELPER), true);
    assert.equal(chromeKoerer('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'), true, 'also without a pid, and at the end of the text');
    assert.equal(chromeKoerer('  12 /Users/x/Applications/Google Chrome.app/Contents/MacOS/Google Chrome --profile-directory=Profile 1 https://example.com\n'), true, 'with flags, also from ~/Applications');
  });

  test('only a headless copy: false (--headless, --headless=new and the headless copy\'s own Helper)', () => {
    assert.equal(chromeKoerer(HEADLESS), false);
    assert.equal(chromeKoerer(HEADLESS + HEADLESS_HELPER), false);
    assert.equal(chromeKoerer('  5 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome --headless --disable-gpu\n'), false);
    assert.equal(chromeKoerer('  5 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome --remote-debugging-port=0 --headless=old\n'), false);
  });

  test('a headless copy next to the user\'s own Chrome: true', () => {
    assert.equal(chromeKoerer(HEADLESS + GUSTAV), true);
  });

  test('only a Helper: false', () => {
    assert.equal(chromeKoerer(HELPER), false);
    assert.equal(chromeKoerer(HELPER + ANDET), false);
  });

  test('only "Google Chrome for Testing": false', () => {
    assert.equal(chromeKoerer(CFT), false);
    assert.equal(chromeKoerer(CFT + ANDET), false);
  });

  test('empty, other programs, and a value that is not text: false', () => {
    assert.equal(chromeKoerer(''), false);
    assert.equal(chromeKoerer(ANDET), false);
    assert.equal(chromeKoerer(undefined), false);
    assert.equal(chromeKoerer(null), false);
  });
});

describe('chromeStartKommando: the one command, or nothing', () => {
  test('koerer: true gives null for every profile folder, also none (a new window is never opened in a running Chrome)', () => {
    for (const profilMappe of ['Default', 'Profile 1', undefined, '', 'Whatever']) {
      assert.equal(chromeStartKommando({ koerer: true, profilMappe, platform: 'darwin' }), null, `profilMappe ${JSON.stringify(profilMappe)}`);
    }
  });

  test('koerer: false on darwin gives one command with --profile-directory', () => {
    assert.deepEqual(chromeStartKommando({ koerer: false, profilMappe: 'Profile 1', platform: 'darwin' }),
      { cmd: '/usr/bin/open', args: ['-g', '-a', 'Google Chrome', '--args', '--profile-directory=Profile 1'] });
    assert.deepEqual(chromeStartKommando({ koerer: false, profilMappe: 'Default', platform: 'darwin' }).args.slice(-1), ['--profile-directory=Default']);
  });

  test('without a profile folder: the same command without --args (Chrome opens its last used profile)', () => {
    for (const profilMappe of [undefined, null, '']) {
      assert.deepEqual(chromeStartKommando({ koerer: false, profilMappe, platform: 'darwin' }), { cmd: '/usr/bin/open', args: ['-g', '-a', 'Google Chrome'] });
    }
  });

  test('an invalid profile folder gives null', () => {
    for (const profilMappe of ['../x', 'a/b', '..', '.', '/etc', 'x/..', 'Profile 1; rm -rf ~', '$(id)', 'a'.repeat(65), ' ', 'Profile\n1', 42, {}]) {
      assert.equal(chromeStartKommando({ koerer: false, profilMappe, platform: 'darwin' }), null, `profilMappe ${JSON.stringify(profilMappe)}`);
    }
    for (const profilMappe of ['a'.repeat(64), 'Profile 12', 'Guest Profile', 'my_profile-2.0']) {
      assert.ok(chromeStartKommando({ koerer: false, profilMappe, platform: 'darwin' }), `profilMappe ${JSON.stringify(profilMappe)} is valid`);
    }
  });

  test('linux, win32 and no platform give null (not measured)', () => {
    for (const platform of ['linux', 'win32', undefined]) {
      assert.equal(chromeStartKommando({ koerer: false, profilMappe: 'Profile 1', platform }), null, `platform ${platform}`);
    }
  });
});

describe('maaskeStartChrome: the wiring', () => {
  test('setting off (unset, empty, 0, true, yes, " 1"): no spawn, and ps is not even read', () => {
    for (const v of [undefined, '', '0', 'true', 'yes', ' 1', '1 ', 'on']) {
      const spawn = falskSpawn();
      const psUd = taelPs(HEADLESS);
      const r = maaskeStartChrome({ miljoe: { BROWSER_MCP_START_CHROME: v }, platform: 'darwin', psUd, spawn, nu: 1000, tilstand: ny() });
      assert.deepEqual([r.startet, r.grund], [false, 'fra'], `value ${JSON.stringify(v)}`);
      assert.equal(spawn.kald.length, 0, `value ${JSON.stringify(v)}`);
      assert.equal(psUd.antal, 0, `ps must not be read while the setting is off (value ${JSON.stringify(v)})`);
    }
    const spawn = falskSpawn();
    const psUd = taelPs('');
    maaskeStartChrome({ miljoe: {}, platform: 'darwin', psUd, spawn, nu: 1000, tilstand: ny() });
    assert.deepEqual([spawn.kald.length, psUd.antal], [0, 0], 'no variables at all');
  });

  test('on and Chrome runs: no spawn (also with a helper and a headless copy beside it)', () => {
    for (const ps of [GUSTAV, GUSTAV + HELPER + HEADLESS, HEADLESS + GUSTAV]) {
      const spawn = falskSpawn();
      const psUd = taelPs(ps);
      const r = maaskeStartChrome({ miljoe: { BROWSER_MCP_START_CHROME: '1', BROWSER_MCP_CHROME_PROFILE_DIR: 'Profile 1' }, platform: 'darwin', psUd, spawn, nu: 1000, tilstand: ny() });
      assert.deepEqual([r.startet, r.grund], [false, 'koerer']);
      assert.equal(spawn.kald.length, 0);
      assert.equal(psUd.antal, 1);
    }
  });

  test('on and only a headless copy, a Helper or Chrome for Testing runs: exactly one spawn, with the right arguments and no shell', () => {
    for (const ps of [HEADLESS, HELPER, CFT + HEADLESS_HELPER, '']) {
      const spawn = falskSpawn();
      const r = maaskeStartChrome({ miljoe: { BROWSER_MCP_START_CHROME: '1', BROWSER_MCP_CHROME_PROFILE_DIR: 'Profile 1' }, platform: 'darwin', psUd: taelPs(ps), spawn, nu: 1000, tilstand: ny() });
      assert.deepEqual([r.startet, r.grund], [true, 'startet']);
      assert.equal(spawn.kald.length, 1);
      assert.deepEqual(spawn.kald[0], {
        cmd: '/usr/bin/open',
        args: ['-g', '-a', 'Google Chrome', '--args', '--profile-directory=Profile 1'],
        opts: { stdio: 'ignore', detached: true },
      });
      assert.equal(spawn.kald[0].opts.shell, undefined, 'never a shell');
      assert.equal(spawn.boern[0].afkoblet, true, 'the child is unref\'d: it must not keep the server alive');
      assert.equal(spawn.boern[0].listenerCount('error'), 1, 'a missing `open` is an "error" event on the child; without a listener it would end the server');
      spawn.boern[0].emit('error', new Error('spawn open ENOENT'));   // must not throw
    }
  });

  test('on, no profile folder set: Chrome opens its last used profile (no --args)', () => {
    const spawn = falskSpawn();
    maaskeStartChrome({ miljoe: { BROWSER_MCP_START_CHROME: '1' }, platform: 'darwin', psUd: taelPs(ANDET), spawn, nu: 1000, tilstand: ny() });
    assert.deepEqual(spawn.kald.map((k) => k.args), [['-g', '-a', 'Google Chrome']]);
  });

  test('on, an invalid profile folder: no spawn, and a line says why', () => {
    for (const mappe of ['../x', 'a/b', '$(id)']) {
      const spawn = falskSpawn();
      const linjer = [];
      const r = maaskeStartChrome({ miljoe: { BROWSER_MCP_START_CHROME: '1', BROWSER_MCP_CHROME_PROFILE_DIR: mappe }, platform: 'darwin', psUd: taelPs(ANDET), spawn, nu: 1000, tilstand: ny(), logg: (m) => linjer.push(m) });
      assert.deepEqual([r.startet, r.grund], [false, 'ugyldig-mappe'], mappe);
      assert.equal(spawn.kald.length, 0, mappe);
      assert.equal(linjer.length, 1, mappe);
      assert.match(linjer[0], /BROWSER_MCP_CHROME_PROFILE_DIR/);
    }
  });

  test('two calls within 60 s: still one spawn; after the minute, one more', () => {
    const spawn = falskSpawn();
    const tilstand = ny();
    const alt = { miljoe: { BROWSER_MCP_START_CHROME: '1' }, platform: 'darwin', psUd: taelPs(ANDET), spawn, tilstand };
    assert.equal(maaskeStartChrome({ ...alt, nu: 1000 }).startet, true);
    const andet = maaskeStartChrome({ ...alt, nu: 1000 + 30000 });
    assert.deepEqual([andet.startet, andet.grund], [false, 'for-nylig']);
    assert.equal(maaskeStartChrome({ ...alt, nu: 1000 + START_CHROME_VINDUE_MS - 1 }).startet, false);
    assert.equal(spawn.kald.length, 1);
    assert.equal(maaskeStartChrome({ ...alt, nu: 1000 + START_CHROME_VINDUE_MS }).startet, true, 'at most one attempt per 60 s, not one per process for ever');
    assert.equal(spawn.kald.length, 2);
  });

  test('a call that found Chrome running does not use up the minute', () => {
    const spawn = falskSpawn();
    const tilstand = ny();
    const miljoe = { BROWSER_MCP_START_CHROME: '1' };
    assert.equal(maaskeStartChrome({ miljoe, platform: 'darwin', psUd: taelPs(GUSTAV), spawn, nu: 1000, tilstand }).grund, 'koerer');
    assert.equal(maaskeStartChrome({ miljoe, platform: 'darwin', psUd: taelPs(ANDET), spawn, nu: 2000, tilstand }).startet, true);
    assert.equal(spawn.kald.length, 1);
  });

  test('linux and win32: no spawn and no ps, also with the setting on', () => {
    for (const platform of ['linux', 'win32']) {
      const spawn = falskSpawn();
      const psUd = taelPs(ANDET);
      const r = maaskeStartChrome({ miljoe: { BROWSER_MCP_START_CHROME: '1' }, platform, psUd, spawn, nu: 1000, tilstand: ny() });
      assert.deepEqual([r.startet, r.grund], [false, 'platform']);
      assert.deepEqual([spawn.kald.length, psUd.antal], [0, 0]);
    }
  });

  test('ps cannot be read: Chrome might be running, so nothing is started', () => {
    const spawn = falskSpawn();
    const linjer = [];
    const r = maaskeStartChrome({ miljoe: { BROWSER_MCP_START_CHROME: '1' }, platform: 'darwin', psUd: () => { throw new Error('ps not found'); }, spawn, nu: 1000, tilstand: ny(), logg: (m) => linjer.push(m) });
    assert.deepEqual([r.startet, r.grund], [false, 'ps-fejlede']);
    assert.equal(spawn.kald.length, 0);
    assert.equal(linjer.length, 1, 'one line on stderr: a silent failure looks like a setting that does nothing');
    assert.match(linjer[0], /process list \(ps\)/);
  });

  test('spawn throws: the call is not lost (it answers as before), and the attempt counts', () => {
    const spawn = falskSpawn({ kast: new Error('EACCES') });
    const tilstand = ny();
    const r = maaskeStartChrome({ miljoe: { BROWSER_MCP_START_CHROME: '1' }, platform: 'darwin', psUd: taelPs(ANDET), spawn, nu: 1000, tilstand });
    assert.deepEqual([r.startet, r.grund], [false, 'spawn-fejlede']);
    assert.equal(maaskeStartChrome({ miljoe: { BROWSER_MCP_START_CHROME: '1' }, platform: 'darwin', psUd: taelPs(ANDET), spawn, nu: 2000, tilstand }).grund, 'for-nylig');
  });

  test('spaces around the profile folder in the environment are trimmed: "  Profile 1 " opens Profile 1, not a new folder', () => {
    const spawn = falskSpawn();
    maaskeStartChrome({ miljoe: { BROWSER_MCP_START_CHROME: '1', BROWSER_MCP_CHROME_PROFILE_DIR: '  Profile 1 ' }, platform: 'darwin', psUd: taelPs(ANDET), spawn, nu: 1000, tilstand: ny() });
    assert.deepEqual(spawn.kald.map((k) => k.args), [['-g', '-a', 'Google Chrome', '--args', '--profile-directory=Profile 1']]);
    const blank = falskSpawn();
    maaskeStartChrome({ miljoe: { BROWSER_MCP_START_CHROME: '1', BROWSER_MCP_CHROME_PROFILE_DIR: '   ' }, platform: 'darwin', psUd: taelPs(ANDET), spawn: blank, nu: 1000, tilstand: ny() });
    assert.deepEqual(blank.kald.map((k) => k.args), [['-g', '-a', 'Google Chrome']], 'only spaces means no folder, not an invalid one');
  });

  test('the module\'s own state (the server passes none): a second call within a minute is "for-nylig", so a failed start can never loop', async () => {
    // A fresh copy of the module (?n=) has its own state, so no other test's attempt counts here.
    const frisk = await import(`../mcp-server/chrome-start.js?n=${Math.random()}`);
    const spawn = falskSpawn();
    const alt = { miljoe: { BROWSER_MCP_START_CHROME: '1' }, platform: 'darwin', psUd: taelPs(ANDET), spawn };   // no `tilstand`
    assert.equal(frisk.maaskeStartChrome({ ...alt, nu: 5000 }).startet, true);
    const igen = frisk.maaskeStartChrome({ ...alt, nu: 5000 + 8000 });
    assert.deepEqual([igen.startet, igen.grund], [false, 'for-nylig']);
    assert.equal(spawn.kald.length, 1);
    assert.equal(frisk.maaskeStartChrome({ ...alt, nu: 5000 + START_CHROME_VINDUE_MS }).startet, true, 'and after the minute, one more');
  });

  test('the start is reported on stderr in one line', () => {
    const linjer = [];
    maaskeStartChrome({ miljoe: { BROWSER_MCP_START_CHROME: '1', BROWSER_MCP_CHROME_PROFILE_DIR: 'Profile 1' }, platform: 'darwin', psUd: taelPs(ANDET), spawn: falskSpawn(), nu: 1000, tilstand: ny(), logg: (m) => linjer.push(m) });
    assert.equal(linjer.length, 1);
    assert.match(linjer[0], /Profile 1/);
  });
});

describe('the error text', () => {
  test('the line is shown while the setting is off on macOS, and not when it is on, and never on Linux or Windows (the setting does nothing there)', () => {
    assert.equal(startChromeTilbud({}, 'darwin'), START_CHROME_TILBUD);
    assert.equal(startChromeTilbud({ BROWSER_MCP_START_CHROME: '0' }, 'darwin'), START_CHROME_TILBUD);
    assert.equal(startChromeTilbud({ BROWSER_MCP_START_CHROME: '1' }, 'darwin'), '');
    for (const platform of ['linux', 'win32', 'freebsd']) {
      assert.equal(startChromeTilbud({}, platform), '', platform);
      assert.equal(startChromeTilbud({ BROWSER_MCP_START_CHROME: '0' }, platform), '', platform);
    }
    assert.equal(START_CHROME_TILBUD,
      'Browser MCP can start Chrome for you when it is closed: set BROWSER_MCP_START_CHROME=1 ' +
      '(and BROWSER_MCP_CHROME_PROFILE_DIR to the profile folder, e.g. "Profile 1").\n');
  });

  test('a real server (setting off) with no extension: the not-connected answer carries the line once on macOS (after step 4, before the link) and not elsewhere; nothing is started', { timeout: 180000 }, async () => {
    // The setting is switched off explicitly, so a variable in the shell running this test cannot make the server start a Chrome.
    const s = await startServer({ env: { BROWSER_MCP_START_CHROME: '' } });
    try {
      const { foerste } = await s.bind();
      await foerste;   // the port is new: this call answers "the extension has not connected yet". The next one is the ordinary way.
      const svar = await s.kald('browser_list_tabs');
      assert.equal(svar.isError, true, svar.tekst);
      assert.match(svar.tekst, /Chrome extension not connected after 5 retries/, svar.tekst);
      const i = svar.tekst.indexOf(START_CHROME_TILBUD.trim());
      if (process.platform === 'darwin') {
        assert.ok(i > -1, `the line is missing:\n${svar.tekst}`);
        assert.equal(svar.tekst.split(START_CHROME_TILBUD.trim()).length - 1, 1, 'once');
        assert.ok(svar.tekst.indexOf('  4. Chrome Web Store says installed') < i, 'after step 4');
        assert.ok(i < svar.tekst.indexOf('Still stuck: https://browsermcp.dev/docs/troubleshooting/'), 'before the link');
      } else {
        assert.equal(i, -1, `the setting does nothing off macOS, so the answer must not offer it:\n${svar.tekst}`);
      }
      assert.doesNotMatch(s.log(), /started it/, 'nothing was started');
    } finally { await s.stop(); }
  });
});

// A REAL server with the setting ON, but with ps and spawn swapped for fakes by a preload (test/hjaelp/falsk-chrome-start.mjs): `ps`
// returns a fixed text, and `spawn` appends what it was asked to a log file and starts nothing. No Chrome, no `open`, no net.
async function serverMedFalskChrome({ ps, env = {} }) {
  const hjem = nytHjem();
  const psFil = join(hjem, 'ps.txt');
  const logFil = join(hjem, 'spawn.log');
  writeFileSync(psFil, ps);
  writeFileSync(logFil, '');
  const s = await startServer({ hjem, env: {
    BROWSER_MCP_START_CHROME: '1', BROWSER_MCP_CHROME_PROFILE_DIR: 'Profile 1',
    FALSK_PS_FIL: psFil, FALSK_SPAWN_LOG: logFil, NODE_OPTIONS: `--import=${FALSK}`, ...env } });
  const startede = () => readFileSync(logFil, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return { s, startede };
}

// macOS only: off macOS `maaskeStartChrome` never starts anything (the setting does nothing on Linux and Windows), so a start cannot be
// expected there. The ubuntu CI job runs this file; these three would be red on it.
describe('a real server with the setting on (fake ps, fake spawn: nothing is started)', { concurrency: 3, skip: process.platform !== 'darwin' && 'macOS only' }, () => {
  test('the FIRST call after a new port starts Chrome once (B1), and no later call inside the minute starts it again', { timeout: 240000 }, async () => {
    const { s, startede } = await serverMedFalskChrome({ ps: ANDET });
    try {
      const { foerste } = await s.bind();
      const f = await foerste;   // the port is new: this call used to end in "Port N was opened ..." without ever reaching the start
      assert.equal(f.isError, true, f.tekst);
      assert.match(f.tekst, /was opened \d+ seconds ago, and the extension has not connected yet/, f.tekst);
      assert.deepEqual(startede(), [{
        cmd: '/usr/bin/open',
        args: ['-g', '-a', 'Google Chrome', '--args', '--profile-directory=Profile 1'],
        opts: { stdio: 'ignore', detached: true },
      }], 'exactly one start, for the first call');
      assert.match(s.log(), /Chrome was not running; started it \(profile folder "Profile 1"\)/);
      const andet = await s.kald('browser_list_tabs');   // the port is older than 10 s now: the ordinary way
      assert.equal(andet.isError, true, andet.tekst);
      assert.match(andet.tekst, /Chrome extension not connected after 5 retries/, andet.tekst);
      assert.ok(!andet.tekst.includes(START_CHROME_TILBUD.trim()), 'the setting is on: no line about it');
      assert.equal(startede().length, 1, 'still one start: at most one a minute for this server process');
    } finally { await s.stop(); }
  });

  test('Chrome\'s own process is in the list: the first call starts nothing', { timeout: 240000 }, async () => {
    const { s, startede } = await serverMedFalskChrome({ ps: GUSTAV + HELPER });
    try {
      const { foerste } = await s.bind();
      const f = await foerste;
      assert.match(f.tekst, /was opened \d+ seconds ago, and the extension has not connected yet/, f.tekst);
      assert.deepEqual(startede(), [], 'a new window is never opened in a Chrome that runs');
      assert.doesNotMatch(s.log(), /started it/);
    } finally { await s.stop(); }
  });

  test('BROWSER_MCP_PROFILE is set and no profile matches: profile-not-connected, and nothing is started', { timeout: 240000 }, async () => {
    const { s, startede } = await serverMedFalskChrome({ ps: ANDET, env: { BROWSER_MCP_PROFILE: 'work' } });
    try {
      const { foerste } = await s.bind();
      const f = await foerste;
      assert.equal(f.json?.error, 'profile-not-connected', f.tekst);
      assert.deepEqual(startede(), [], 'a profile answer never starts Chrome');
    } finally { await s.stop(); }
  });
});

describe('the source: the wiring is where the error is built, and starts nothing else', () => {
  const kilder = () => ({ index: laes('mcp-server/index.js'), chromeStart: laes('mcp-server/chrome-start.js') });

  test('index.js calls maaskeStartChrome in ONE place (a helper), with no state of its own passed in; the helper is used at the two places a "not connected" answer is built', () => {
    const { index } = kilder();
    assert.equal(index.split('maaskeStartChrome(').length - 1, 1, 'one call site');
    const hjaelper = index.slice(index.indexOf('function forsoegChromeStart() {'), index.indexOf('// 9.3: every process, one line each'));
    assert.ok(hjaelper.includes('maaskeStartChrome('), 'the call is inside the helper');
    assert.match(hjaelper, /miljoe: chromeStartMiljoe\(\), platform: process\.platform, psUd: laesProcesliste, spawn, nu: Date\.now\(\)/);
    assert.doesNotMatch(hjaelper, /tilstand/, 'the state of the minute is the module\'s own; a caller that passed its own would reset it');
    assert.equal(index.split('forsoegChromeStart()').length - 1, 3, 'the declaration and exactly two uses');
  });

  test('the generic answer: the start sits after the bind-error and all-ports-taken answers, right before the error, and re-enters the retries', () => {
    const { index } = kilder();
    const fra = index.indexOf('if (bane.alleePorteOptaget) {');
    const til = index.indexOf("'Chrome extension not connected after 5 retries.\\n'");
    assert.ok(fra > -1 && til > fra, 'the block is found');
    const blok = index.slice(fra, til);
    assert.match(blok, /if \(forsoegChromeStart\(\)\) \{\s*return sendTilBane\(bane, method, params, timeoutMs, 5, true, doerAabnetNu, gen, false, _udenKode, lokalVent\);\s*\}/,
      'the existing 5 retries are used again (the extra round), with the same call and what is left of the wait for pairing without a code');
    assert.ok(index.indexOf('if (forsoegChromeStart()) {') > index.indexOf('async function sendTilBane('));
  });

  test('B1: the first call after a new port (the "Port N was opened" way) also tries the start, before the extra round, and only when the answer would be a general one', () => {
    const { index } = kilder();
    const fra = index.indexOf('if (doerAabnetNu && !_ekstraRunde) {');
    const til = index.indexOf('// Budgettet er brugt.');
    assert.ok(fra > -1 && til > fra, 'the block is found');
    const blok = index.slice(fra, til);
    assert.match(blok, /if \(!valg\.mistet && !valg\.vaelger && !afvistNu && !bane\.bindFejl && !bane\.alleePorteOptaget\) forsoegChromeStart\(\);\s*return sendTilBane\(bane, method, params, timeoutMs, 5, true, doerAabnetNu/);
    assert.ok(index.indexOf("`Port ${bane.activePort} was opened") > til, 'the "Port N was opened" answer comes after the extra round');
  });

  test('profile-not-connected and the other answers are built before the generic start, and none of them starts anything', () => {
    const { index } = kilder();
    const til = index.indexOf('if (forsoegChromeStart()) {');
    for (const kode of ['throw mistetFejl(bane)', 'throw ingenProfilFejl(bane)', "error: 'extension-refused'", 'has not connected yet', 'could not open a port', 'All ports ${BASE_PORT}']) {
      const k = index.indexOf(kode);
      assert.ok(k > -1 && k < til, `${kode} comes before the start`);
    }
  });

  test('the process list is read with ps, the spawn is the plain child_process spawn handed in, and index.js spawns nothing itself', () => {
    const { index, chromeStart } = kilder();
    assert.match(index, /import \{ execFileSync, execFile, spawn \} from 'child_process';/);
    assert.match(index, /import \{ maaskeStartChrome, startChromeTilbud \} from '\.\/chrome-start\.js';/);
    assert.match(index, /startChromeTilbud\(chromeStartMiljoe\(\), process\.platform\) \+/, 'the offer line is given the platform');
    assert.match(index, /\['-axo', 'pid=,command='\]/);
    assert.equal(/(^|[^.\w])spawn\(/.test(index), false, 'index.js hands `spawn` over and never calls it');
    assert.equal(/shell\s*:\s*true|\bexec\(|\bexecSync\(/.test(chromeStart), false, 'chrome-start.js never uses a shell');
    assert.match(chromeStart, /spawn\(kommando\.cmd, kommando\.args, \{ stdio: 'ignore', detached: true \}\)/);
  });

  test('the settings are read as environment variables only, by name, and the module reads no file (not ~/.browser-mcp, not Local State)', () => {
    const { chromeStart } = kilder();
    assert.equal(/readFileSync|readFile|createReadStream|\bfs\b|from 'fs'|from 'node:fs'/.test(chromeStart), false);
    assert.equal(/\.browser-mcp|Local State/.test(chromeStart.replace(/^ \*.*$/gm, '').replace(/\/\/.*$/gm, '')), false);
    assert.deepEqual([...new Set([...chromeStart.matchAll(/miljoe\.([A-Z_]+)/g)].map((m) => m[1]))].sort(), ['BROWSER_MCP_CHROME_PROFILE_DIR', 'BROWSER_MCP_START_CHROME']);
  });

  test('the npm package ships the new file', () => {
    assert.ok(JSON.parse(laes('mcp-server/package.json')).files.includes('chrome-start.js'));
  });
});

describe('the documentation says the same on every surface', () => {
  const ORD = ['BROWSER_MCP_START_CHROME=1', 'BROWSER_MCP_CHROME_PROFILE_DIR'];
  for (const sti of ['README.md', 'mcp-server/README.md', 'content/browsermcp-docs-troubleshooting.md', 'content/browsermcp-faq.md',
    'docs/docs/troubleshooting/index.html', 'docs/faq/index.html', 'CHANGELOG.md']) {
    test(`${sti} names both variables`, () => {
      const t = laes(sti);
      for (const o of ORD) assert.ok(t.includes(o), `${sti} lacks ${o}`);
    });
  }

  for (const sti of ['README.md', 'mcp-server/README.md', 'content/browsermcp-docs-troubleshooting.md', 'content/browsermcp-faq.md',
    'docs/docs/troubleshooting/index.html', 'docs/faq/index.html', 'CHANGELOG.md']) {
    test(`${sti} says in one sentence that nothing starts while BROWSER_MCP_PROFILE is set (the profile guard)`, () => {
      const t = laes(sti).replace(/<\/?code[^>]*>/g, '').replace(/`/g, '');
      // The generated FAQ page carries each answer twice: as text and in its FAQPage JSON-LD.
      const antal = sti === 'docs/faq/index.html' ? 2 : 1;
      assert.equal(t.split('It does not start Chrome while BROWSER_MCP_PROFILE is set.').length - 1, antal, sti);
    });
  }

  test('the two READMEs hold the same environment-variable table rows, and the table count matches', () => {
    const rad = (t) => t.split('\n').filter((l) => /^\| `BROWSER_MCP_(START_CHROME|CHROME_PROFILE_DIR)/.test(l));
    assert.equal(rad(laes('README.md')).length, 2);
    assert.deepEqual(rad(laes('mcp-server/README.md')), rad(laes('README.md')));
    const tabel = laes('README.md').split('### Environment variables')[1].split('\n## ')[0];
    const raekker = tabel.split('\n').filter((l) => /^\| `BROWSER_MCP_/.test(l)).length;
    const ord = { 7: 'seven', 8: 'eight', 9: 'nine', 10: 'ten', 11: 'eleven' }[raekker];
    assert.ok(ord, `rows: ${raekker}`);
    assert.ok(tabel.includes(`All ${ord} are optional.`), `the sentence above the table must say "All ${ord} are optional" (${raekker} rows)`);
  });

  test('the documentation says it is off by default, that nothing starts while Chrome runs, and that focus is not promised', () => {
    const md = laes('content/browsermcp-docs-troubleshooting.md');
    const del = md.slice(md.indexOf('## "Chrome extension not connected after 5 retries"'), md.indexOf('## `profile-not-connected`'));
    assert.match(del, /off by default/i);
    assert.match(del, /never[^.]*Chrome[^.]*(is already running|already running|running)/i);
    assert.match(del, /macOS/);
    assert.doesNotMatch(del, /without (taking|stealing) (the )?focus|keeps? (your|the) focus/i, 'focus was not measured; the page must not promise it');
  });
});
