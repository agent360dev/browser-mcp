// The parts of scripts/ren-installation.mjs that decide something, kept apart from the part that starts a browser, so that a
// test can run them without one: where the installed Google Chrome lives, and what counts as an answer from the server.
import { existsSync } from 'node:fs';
import { posix, win32 } from 'node:path';

// ── Chrome ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
//
// The Google Chrome that GitHub's runners already have installed, per operating system. This lookup never downloads anything and
// never returns Chrome for Testing, Chromium or a copy under the repository: the job proves the installation a user has, with
// the Chrome a user has.

/** Every place the installed, Google-branded Chrome is expected, in the order they are tried. */
export function chromeCandidates(platform, env = process.env) {
  if (platform === 'darwin') {
    return ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
  }
  if (platform === 'linux') {
    return ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/opt/google/chrome/chrome'];
  }
  if (platform === 'win32') {
    const roots = [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA,
      'C:\\Program Files', 'C:\\Program Files (x86)'].filter(Boolean);
    return [...new Set(roots.map((root) => win32.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe')))];
  }
  return [];
}

/** The installed Chrome, or an Error that says exactly where it looked. `exists` is a seam for the test. */
export function findChrome(platform, env = process.env, exists = existsSync) {
  const candidates = chromeCandidates(platform, env);
  const found = candidates.find((candidate) => exists(candidate));
  if (found) return found;
  throw new Error(
    `Google Chrome is not installed on this ${platform} machine (looked at: ${candidates.join(', ') || 'no known location for this system'}). ` +
    'This job tests with the Chrome the runner already has and downloads no browser.');
}

// ── where a user has the files ────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Where the extension and Chrome's profile lie under one home, on a user's own computer: the folder `browser-mcp install`
 * unpacks to, and Google Chrome's own user data dir. The server pairs by itself only there (mcp-server/lokal-hemmelighed.js:
 * erTilladtUdvidelse and knownRoots); test/ren-installation.test.mjs holds the extension's folder up against that file.
 */
export function installPaths(platform, home) {
  const { join } = platform === 'win32' ? win32 : posix;
  const localAppData = join(home, 'AppData', 'Local');
  return {
    extensionDir: join(home, '.browser-mcp', 'extension'),
    profileDir: platform === 'win32' ? join(localAppData, 'Google', 'Chrome', 'User Data')
      : platform === 'darwin' ? join(home, 'Library', 'Application Support', 'Google', 'Chrome')
        : join(home, '.config', 'google-chrome'),
    localAppData,
  };
}

// ── loading the extension ─────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * How Chrome is started. Google-branded Chrome ignores --load-extension (see the header of flow-isoleret.mjs). What it does take
 * is the DevTools command Extensions.loadUnpacked, over --remote-debugging-pipe and with --enable-unsafe-extension-debugging.
 * (Chrome 159 on macOS takes the command without the second flag too, measured 24/12; the runners' versions are not known here.)
 * The port stays: the popup steps in test/flow/parring-chrome.mjs talk to it.
 */
export function chromeArgs(profileDir, cdpPort) {
  return [
    '--headless=new', '--remote-debugging-pipe', '--enable-unsafe-extension-debugging', `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${profileDir}`,
    '--no-first-run', '--no-default-browser-check', '--disable-background-timer-throttling',
    '--use-mock-keychain',
    'about:blank',
  ];
}

/**
 * Loads the unpacked extension in `extensionDir` over Chrome's debugging pipe and gives back its id. `toChrome` and `fromChrome` are
 * the child's file descriptors 3 and 4; each message is JSON ended by a zero byte. The pipe is left open: Chrome quits when it closes.
 */
export function loadUnpacked(toChrome, fromChrome, extensionDir, ms = 30000) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const timer = setTimeout(() => finish(new Error(`Chrome did not answer Extensions.loadUnpacked within ${ms / 1000} s`)), ms);
    const onData = (chunk) => {
      chunks.push(chunk);
      if (!chunk.includes(0)) return;
      const messages = Buffer.concat(chunks).toString('utf8').split('\0');
      chunks.splice(0, chunks.length, Buffer.from(messages.pop()));
      for (const text of messages) {
        let m = null;
        try { m = JSON.parse(text); } catch { continue; }
        if (m.id !== 1) continue;
        if (m.error) return finish(new Error(`Chrome refused Extensions.loadUnpacked: ${m.error.message}`));
        if (!m.result?.id) return finish(new Error('Chrome answered Extensions.loadUnpacked without an extension id'));
        return finish(null, m.result.id);
      }
    };
    const onEnd = () => finish(new Error('Chrome closed the debugging pipe before it answered Extensions.loadUnpacked'));
    const onError = (e) => finish(new Error(`the debugging pipe failed: ${e.message}`));
    function finish(err, id) {
      clearTimeout(timer);
      fromChrome.off('data', onData);
      fromChrome.off('end', onEnd);
      fromChrome.resume();   // keep draining, so a later message can never fill the pipe and stall Chrome
      err ? reject(err) : resolve(id);
    }
    fromChrome.on('data', onData);
    fromChrome.on('end', onEnd);
    // These stay on: a broken pipe when Chrome is stopped must not become an uncaught exception.
    fromChrome.on('error', onError);
    toChrome.on('error', onError);
    toChrome.write(`${JSON.stringify({ id: 1, method: 'Extensions.loadUnpacked', params: { path: extensionDir } })}\0`);
  });
}

// ── npx ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The arguments for running the server out of a tarball. `npx <tarball>` does not work: npm 10 takes a positional that is a file
 * on disk for the program to run ("Permission denied", exit 126), so the tarball is named as the package and the bin after it.
 * On Windows the spawn goes through a shell, and the quotes keep a path with spaces in one piece.
 */
export function npxArgs(tarball, win) {
  return ['--yes', '--package', win ? `"${tarball}"` : tarball, 'browser-mcp'];
}

// ── the answers ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A pairing code: twelve Crockford base32 characters in three groups (extension/parring-protokol.js: KODE_ALFABET and formaterKode). */
export const CODE_FORM = /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;
const CODE_ANYWHERE = /\b[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}\b/g;

/** A pairing code is single-use and the profile is thrown away, but a log line never needs it. */
export const redact = (text) => String(text).replace(CODE_ANYWHERE, 'XXXX-XXXX-XXXX');

/**
 * The JSON of a tool answer `r` ({ data, tekst, isError }, as test/flow/parring-chrome.mjs lavRaaKald gives it). The server
 * appends warnings as extra text blocks after the JSON (mcp-server/index.js, medForbindelsesNote; test/flow/svar.mjs measured
 * 3/12 that a reader which parses the whole text then sees no answer at all), so only the part before the first warning is parsed.
 */
export function dataOf(r) {
  if (r.data) return r.data;
  try { return JSON.parse(String(r.tekst).split(/\n\s*\u26A0\uFE0F/u)[0]); } catch { return null; }
}

/** A `browser_list_tabs` answer that worked: no error flag, not `ok: false`, and the tab list the extension returns. */
export function answerOk(r) {
  const d = dataOf(r);
  return !r.isError && Boolean(d) && d.ok !== false && Array.isArray(d.tabs);
}

/**
 * The first call of a clean installation. Asks until `browser_list_tabs` works or `ms` has passed, and gives back the last answer and
 * how many of the answers asked for a code. While the time runs, a request for a code is not final (the extension tries again by
 * itself, mcp-server/index.js `retries_by_itself_in_seconds`); the caller fails when the LAST answer still asks for one.
 * `asksForCode` is ikkeParret in test/flow/parring-chrome.mjs. No code is ever used here.
 */
export async function firstAnswer(call, asksForCode, { ms = 120000, pause = 1500 } = {}) {
  let answer = null;
  let codes = 0;
  for (const deadline = Date.now() + ms; Date.now() < deadline;) {
    answer = await call('browser_list_tabs', {}, 70000).catch((e) => ({ data: null, tekst: e.message, isError: true }));
    if (answerOk(answer)) break;
    if (asksForCode(answer)) codes++;
    await new Promise((r) => setTimeout(r, pause));
  }
  return { answer, codes };
}
