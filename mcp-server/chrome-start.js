/**
 * 9.3: Browser MCP can start Chrome for you when it is closed (a setting, OFF by default).
 *
 * Gustav, 23/10: "vi kan evt også implementerer at den kan åbne chrome selv på den rigtige bruger der har chrome extensionen
 * installeret". This file holds the three decisions, as pure functions that a test can run without starting anything:
 *
 *   chromeKoerer(psUd)           is Chrome's main process running? (headless copies, Helpers and Chrome for Testing are not)
 *   chromeStartKommando({...})   the one command that would start it, or null
 *   maaskeStartChrome({...})     the wiring: setting on + Chrome closed + not tried in the last minute -> one spawn
 *
 * Why the setting is off: the measurement (tilstand/chrome-start-maaling.md) did not show that `open -g` keeps the user's focus,
 * and it showed that the pairing file holds no profile name. So the user switches it on, and names the profile folder.
 *
 * The rule that never bends: a new window is never opened in a Chrome that is already running.
 *
 * Settings, environment variables only (the same form as the other BROWSER_MCP_* ones):
 *   BROWSER_MCP_START_CHROME=1            switches it on (anything else is off)
 *   BROWSER_MCP_CHROME_PROFILE_DIR=<dir>  Chrome's own folder name for the profile ("Default", "Profile 1"), not the popup name
 */

// A line of `ps -axo pid=,command=` is Chrome's main process when the command starts with an absolute path that ends in
// Chrome's own binary, followed by a space or the end of the line. "Google Chrome Helper", "Google Chrome for Testing" and the
// Frameworks/... helper paths do not contain ".app/Contents/MacOS/Google Chrome" right after "Google Chrome".
const HOVEDPROCES = /^\s*(?:\d+\s+)?\/(?:.*?)\/Google Chrome\.app\/Contents\/MacOS\/Google Chrome(?=\s|$)/;
// --headless, --headless=new, --headless=old: a copy started by another program, never the user's Chrome.
const HEADLESS = /(?:^|\s)--headless(?:=\S*)?(?=\s|$)/;

/** @param {string} psUd output of `ps -axo pid=,command=` @returns {boolean} */
export function chromeKoerer(psUd) {
  if (typeof psUd !== 'string' || psUd === '') return false;
  return psUd.split('\n').some((linje) => HOVEDPROCES.test(linje) && !HEADLESS.test(linje));
}

// Chrome's profile folder: "Default", "Profile <number>", or a plain name of at most 64 of these characters. No "/" and no "..".
const MAPPE = /^[A-Za-z0-9 ._-]{1,64}$/;

/** @returns {boolean} true when `mappe` may be put after --profile-directory= */
function mappeGyldig(mappe) {
  if (typeof mappe !== 'string' || !MAPPE.test(mappe)) return false;
  if (mappe.includes('..') || mappe.includes('/')) return false;
  return mappe.trim() !== '' && !/^\.+$/.test(mappe);
}

/**
 * The command that starts Chrome, or null. null means: do not start anything.
 * @param {{koerer: boolean, profilMappe?: string, platform?: string}} p
 * @returns {{cmd: string, args: string[]} | null}
 */
export function chromeStartKommando({ koerer, profilMappe, platform } = {}) {
  if (koerer) return null;                  // never a new window in a Chrome that is running
  if (platform !== 'darwin') return null;   // Windows and Linux are not measured
  const udenMappe = profilMappe === undefined || profilMappe === null || profilMappe === '';
  if (udenMappe) return { cmd: '/usr/bin/open', args: ['-g', '-a', 'Google Chrome'] };   // Chrome opens its last used profile
  if (!mappeGyldig(profilMappe)) return null;
  return { cmd: '/usr/bin/open', args: ['-g', '-a', 'Google Chrome', '--args', `--profile-directory=${profilMappe}`] };
}

export const START_CHROME_VINDUE_MS = 60_000;
const processTilstand = { sidsteForsoeg: null };

/** The setting is on only for the value "1". */
export function startChromeTilsluttet(miljoe) {
  return Boolean(miljoe) && miljoe.BROWSER_MCP_START_CHROME === '1';
}

/**
 * The line the "not connected" error carries while the setting is off, so the agent can tell the user it exists.
 * Empty when the setting is on (then the server has already tried, or found Chrome running), and empty off macOS (the setting
 * does nothing there, so the line would send the user to a switch that does not work).
 */
export const START_CHROME_TILBUD = 'Browser MCP can start Chrome for you when it is closed: set BROWSER_MCP_START_CHROME=1 ' +
  '(and BROWSER_MCP_CHROME_PROFILE_DIR to the profile folder, e.g. "Profile 1").\n';
export function startChromeTilbud(miljoe, platform = process.platform) {
  if (platform !== 'darwin') return '';
  return startChromeTilsluttet(miljoe) ? '' : START_CHROME_TILBUD;
}

/**
 * One attempt to start Chrome, at the moment a call would give up with "Chrome extension not connected".
 * Setting off: nothing happens, not even a `ps`. Setting on: only when Chrome's main process is not running, and at most once
 * a minute for this server process. The caller then waits for the extension with the retries it already has.
 *
 * @param {object} p
 * @param {Record<string, string | undefined>} p.miljoe  the two settings, given by index.js (chromeStartMiljoe)
 * @param {string} p.platform                            process.platform
 * @param {() => string} p.psUd                          returns the output of `ps -axo pid=,command=`; may throw
 * @param {(cmd: string, args: string[], opts: object) => any} p.spawn  child_process.spawn (a test passes a counter)
 * @param {number} p.nu                                  Date.now()
 * @param {{sidsteForsoeg: number | null}} [p.tilstand]  the last attempt's time (a test passes its own)
 * @param {(m: string) => void} [p.logg]                 one line on stderr
 * @returns {{startet: boolean, grund: string}}
 */
export function maaskeStartChrome({ miljoe, platform, psUd, spawn, nu, tilstand = processTilstand, logg = () => {} } = {}) {
  if (!startChromeTilsluttet(miljoe)) return { startet: false, grund: 'fra' };
  if (platform !== 'darwin') return { startet: false, grund: 'platform' };
  if (tilstand.sidsteForsoeg !== null && nu - tilstand.sidsteForsoeg < START_CHROME_VINDUE_MS) return { startet: false, grund: 'for-nylig' };
  let koerer;
  try {
    koerer = chromeKoerer(psUd());
  } catch {
    // Cannot tell whether Chrome runs: start nothing, and say so (a silent failure looks like "the setting does nothing").
    logg('Could not read the process list (ps), so it is not known whether Chrome is running; Chrome was not started.');
    return { startet: false, grund: 'ps-fejlede' };
  }
  if (koerer) return { startet: false, grund: 'koerer' };
  const profilMappe = String(miljoe.BROWSER_MCP_CHROME_PROFILE_DIR || '').trim();
  const kommando = chromeStartKommando({ koerer, profilMappe, platform });
  if (!kommando) {
    logg('BROWSER_MCP_CHROME_PROFILE_DIR is not a valid Chrome profile folder name ("Default", "Profile 1", letters, digits, space, dot, dash, underscore); Chrome was not started.');
    return { startet: false, grund: 'ugyldig-mappe' };
  }
  tilstand.sidsteForsoeg = nu;
  try {
    const barn = spawn(kommando.cmd, kommando.args, { stdio: 'ignore', detached: true });   // never a shell
    // A missing `open` is reported on the child's "error" event; without a listener it would end this server.
    if (barn && typeof barn.on === 'function') barn.on('error', () => {});
    if (barn && typeof barn.unref === 'function') barn.unref();
  } catch {
    return { startet: false, grund: 'spawn-fejlede' };
  }
  logg(`Chrome was not running; started it${profilMappe ? ` (profile folder "${profilMappe}")` : ''}. Waiting for the extension.`);
  return { startet: true, grund: 'startet' };
}
