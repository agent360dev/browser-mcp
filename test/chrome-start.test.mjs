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
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './hjaelp/aegte-server.mjs';
import {
  chromeKoerer, chromeStartKommando, maaskeStartChrome, startChromeTilbud, START_CHROME_TILBUD, START_CHROME_VINDUE_MS,
} from '../mcp-server/chrome-start.js';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const laes = (sti) => readFileSync(join(rod, sti), 'utf8');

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
      { cmd: 'open', args: ['-g', '-a', 'Google Chrome', '--args', '--profile-directory=Profile 1'] });
    assert.deepEqual(chromeStartKommando({ koerer: false, profilMappe: 'Default', platform: 'darwin' }).args.slice(-1), ['--profile-directory=Default']);
  });

  test('without a profile folder: the same command without --args (Chrome opens its last used profile)', () => {
    for (const profilMappe of [undefined, null, '']) {
      assert.deepEqual(chromeStartKommando({ koerer: false, profilMappe, platform: 'darwin' }), { cmd: 'open', args: ['-g', '-a', 'Google Chrome'] });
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
        cmd: 'open',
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
    const r = maaskeStartChrome({ miljoe: { BROWSER_MCP_START_CHROME: '1' }, platform: 'darwin', psUd: () => { throw new Error('ps not found'); }, spawn, nu: 1000, tilstand: ny() });
    assert.deepEqual([r.startet, r.grund], [false, 'ps-fejlede']);
    assert.equal(spawn.kald.length, 0);
  });

  test('spawn throws: the call is not lost (it answers as before), and the attempt counts', () => {
    const spawn = falskSpawn({ kast: new Error('EACCES') });
    const tilstand = ny();
    const r = maaskeStartChrome({ miljoe: { BROWSER_MCP_START_CHROME: '1' }, platform: 'darwin', psUd: taelPs(ANDET), spawn, nu: 1000, tilstand });
    assert.deepEqual([r.startet, r.grund], [false, 'spawn-fejlede']);
    assert.equal(maaskeStartChrome({ miljoe: { BROWSER_MCP_START_CHROME: '1' }, platform: 'darwin', psUd: taelPs(ANDET), spawn, nu: 2000, tilstand }).grund, 'for-nylig');
  });

  test('the start is reported on stderr in one line', () => {
    const linjer = [];
    maaskeStartChrome({ miljoe: { BROWSER_MCP_START_CHROME: '1', BROWSER_MCP_CHROME_PROFILE_DIR: 'Profile 1' }, platform: 'darwin', psUd: taelPs(ANDET), spawn: falskSpawn(), nu: 1000, tilstand: ny(), logg: (m) => linjer.push(m) });
    assert.equal(linjer.length, 1);
    assert.match(linjer[0], /Profile 1/);
  });
});

describe('the error text', () => {
  test('the line is shown while the setting is off, and not when it is on', () => {
    assert.equal(startChromeTilbud({}), START_CHROME_TILBUD);
    assert.equal(startChromeTilbud({ BROWSER_MCP_START_CHROME: '0' }), START_CHROME_TILBUD);
    assert.equal(startChromeTilbud({ BROWSER_MCP_START_CHROME: '1' }), '');
    assert.equal(START_CHROME_TILBUD,
      'Browser MCP can start Chrome for you when it is closed: set BROWSER_MCP_START_CHROME=1 ' +
      '(and BROWSER_MCP_CHROME_PROFILE_DIR to the profile folder, e.g. "Profile 1").\n');
  });

  test('a real server (setting off) with no extension: the not-connected answer carries the line once, after step 4 and before the link; nothing is started', { timeout: 180000 }, async () => {
    // The setting is switched off explicitly, so a variable in the shell running this test cannot make the server start a Chrome.
    const s = await startServer({ env: { BROWSER_MCP_START_CHROME: '' } });
    try {
      const { foerste } = await s.bind();
      await foerste;   // the port is new: this call answers "the extension has not connected yet". The next one is the ordinary way.
      const svar = await s.kald('browser_list_tabs');
      assert.equal(svar.isError, true, svar.tekst);
      assert.match(svar.tekst, /Chrome extension not connected after 5 retries/, svar.tekst);
      const i = svar.tekst.indexOf(START_CHROME_TILBUD.trim());
      assert.ok(i > -1, `the line is missing:\n${svar.tekst}`);
      assert.equal(svar.tekst.split(START_CHROME_TILBUD.trim()).length - 1, 1, 'once');
      assert.ok(svar.tekst.indexOf('  4. Chrome Web Store says installed') < i, 'after step 4');
      assert.ok(i < svar.tekst.indexOf('Still stuck: https://browsermcp.dev/docs/troubleshooting/'), 'before the link');
      assert.doesNotMatch(s.log(), /started it/, 'nothing was started');
    } finally { await s.stop(); }
  });
});

describe('the source: the wiring is where the error is built, and starts nothing else', () => {
  const kilder = () => ({ index: laes('mcp-server/index.js'), chromeStart: laes('mcp-server/chrome-start.js') });

  test('index.js calls maaskeStartChrome once, right before the not-connected error, and re-enters the retries when it started Chrome', () => {
    const { index } = kilder();
    assert.equal(index.split('maaskeStartChrome(').length - 1, 1, 'one call site');
    const fra = index.indexOf('if (bane.alleePorteOptaget) {');
    const til = index.indexOf("'Chrome extension not connected after 5 retries.\\n'");
    assert.ok(fra > -1 && til > fra, 'the block is found');
    const blok = index.slice(fra, til);
    assert.ok(blok.includes('maaskeStartChrome('), 'the call sits after the bind-error and all-ports-taken answers, right before the error');
    assert.match(blok, /miljoe: process\.env, platform: process\.platform, psUd: laesProcesliste, spawn, nu: Date\.now\(\)/);
    assert.match(blok, /\.startet\) \{\s*return sendTilBane\(bane, method, params, timeoutMs, 5, true, doerAabnetNu, gen, false, _udenKode\);\s*\}/,
      'the existing 5 retries are used again (the extra round), with the same call');
    assert.equal(index.indexOf('maaskeStartChrome(') > index.indexOf('async function sendTilBane('), true);
  });

  test('profile-not-connected and the other answers before it are untouched: no start in front of them', () => {
    const { index } = kilder();
    const til = index.indexOf('maaskeStartChrome(');
    for (const kode of ['throw mistetFejl(bane)', 'throw ingenProfilFejl(bane)', "error: 'extension-refused'", 'has not connected yet', 'could not open a port', 'All ports ${BASE_PORT}']) {
      const k = index.indexOf(kode);
      assert.ok(k > -1 && k < til, `${kode} comes before the start`);
    }
  });

  test('the process list is read with ps, the spawn is the plain child_process spawn handed in, and index.js spawns nothing itself', () => {
    const { index, chromeStart } = kilder();
    assert.match(index, /import \{ execFileSync, execFile, spawn \} from 'child_process';/);
    assert.match(index, /import \{ maaskeStartChrome, startChromeTilbud \} from '\.\/chrome-start\.js';/);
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
