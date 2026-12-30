/**
 * Test-sele for extension/background.js
 *
 * Hvorfor den findes: 3.858 linjer udvidelseskode havde NUL automatisk daekning.
 * Hver eneste fejl vi har jagtet manuelt - dialog-deadlocken, `fill` der tilfoejer i
 * stedet for at erstatte, klik der ikke lander, switch_tab der glemte vinduet - laa
 * her. De blev alle fundet ved at snuble over dem.
 *
 * Grunden til at det aldrig er sket foer: filen ER en service worker. Den kan ikke
 * importeres, for den kalder chrome.* ved indlaesning.
 *
 * MAALT 31/8: der er praecis 8 bivirkninger paa topniveau, og de er ALLE
 * `chrome.*.addListener` eller `chrome.alarms`. Giver man filen et chrome-stub, kan
 * hele den evalueres i en VM - uden at flytte en eneste linje kode. Ingen refaktor,
 * ingen ny arkitektur. Bare en sele.
 *
 * Selen giver:
 *   - alle top-niveau funktioner, kaldbare direkte
 *   - et chrome-stub hvor hvert kald optages, saa man kan se HVAD der blev sendt
 *   - lytterne der blev registreret, saa haendelser kan fyres ind
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const her = dirname(fileURLToPath(import.meta.url));
export const ROD = join(her, '..', '..');

// R70 (Astra): et bundet klik sendes kun med en armeret vagt. En sele, der svarer det samme paa hvert Runtime.evaluate,
// armerede aldrig vagten og maalte derfor en vej, der ikke findes laengere. medVagt svarer «armeret» paa armeringen og
// giver alle andre kald videre uaendret.
export const ARMERING = 'window.__bmcpVagt = v';
export const medVagt = (send) => (m, metode, p) => (metode === 'Runtime.evaluate' && String(p?.expression || '').includes(ARMERING)
  ? { result: { value: { armet: true } } } : send(m, metode, p));

// 1.35 (#188, F8): baggrunden udfoerer kun `mcp_command` fra udvidelsens eget offscreen-dokument uden fane. Selens getURL og
// runtime.id er ens i alle proever, saa afsenderen er det ogsaa. url baerer forespoergslen, som den aegte gor (?v=...&i=...).
export const UDVIDELSES_ID = 'test-udvidelse-id';
export const OFFSCREEN_AFSENDER = Object.freeze({ id: UDVIDELSES_ID, url: 'chrome-extension://test/offscreen.html?v=1.35.0&i=0123456789abcdef' });
// Baggrundens egen afsender (service workeren) af en besked til broen (ping, terminate, profil): udvidelsens id, ingen fane.
export const BAGGRUND_AFSENDER = Object.freeze({ id: UDVIDELSES_ID, url: 'chrome-extension://test/background.js' });

/** Optager hvad udvidelsen sendte til Chrome. */
class Optager {
  constructor() { this.kald = []; }
  til(sti) { return this.kald.filter((k) => k.sti === sti); }
  sidste(sti) { return this.til(sti).at(-1); }
  antal(sti) { return this.til(sti).length; }
  ryd() { this.kald.length = 0; }
}

/**
 * Byg et chrome-stub.
 *
 * `svar` giver faste svar pr. sti, fx { 'tabs.get': {id: 1, url: 'https://x'} }.
 * En funktion kaldes med argumenterne og kan svare dynamisk. En Error afvises,
 * saa fejlstier kan afproeves.
 */
// 1.38: before a key is sent, the extension asks the tab whether it has focus (its own isolated world), and if not, sends one silent event
// (TAST_PROEVE) and asks again. The stub answers as Chrome does: the tab gets focus from that event. `svar.tasterNaar` is the browser's side of it:
// { fokus: false, efterProeve: false } is Vivaldi with the tab in the background. The questions are kept in chrome.tastSpoergsmaal, not among the calls.
export const TAST_VERDEN = 987654;
export function byggChrome(svar = {}, optager = new Optager()) {
  const lyttere = new Map();
  const tast = { fokus: true, efterProeve: true, ...(svar.tasterNaar || {}) };
  const spoergsmaal = [];
  const tastSvar = (metode, p) => {
    if (metode === 'Page.createIsolatedWorld' && p?.worldName === 'bmcpTast') return { executionContextId: TAST_VERDEN };
    if (metode === 'Runtime.evaluate' && p?.contextId === TAST_VERDEN) { spoergsmaal.push('fokus'); return { result: { value: tast.fokus } }; }
    if (metode === 'Input.dispatchKeyEvent' && p?.type === 'char' && p.isSystemKey === true) { spoergsmaal.push('proeve'); tast.fokus = tast.efterProeve; return {}; }
    return null;
  };

  const kald = (sti) => (...args) => {
    optager.kald.push({ sti, args });
    const s = svar[sti];
    if (typeof s === 'function') {
      try { return Promise.resolve(s(...args)); } catch (e) { return Promise.reject(e); }
    }
    if (s instanceof Error) return Promise.reject(s);
    return Promise.resolve(s);
  };

  const haendelse = (sti) => ({
    addListener: (fn) => {
      if (!lyttere.has(sti)) lyttere.set(sti, []);
      lyttere.get(sti).push(fn);
    },
    removeListener: (fn) => {
      const l = lyttere.get(sti) || [];
      const i = l.indexOf(fn);
      if (i >= 0) l.splice(i, 1);
    },
    hasListener: (fn) => (lyttere.get(sti) || []).includes(fn),
  });

  let send = kald('debugger.sendCommand');
  const chrome = {
    runtime: {
      id: UDVIDELSES_ID,
      lastError: null,
      getManifest: (...a) => { optager.kald.push({ sti: 'runtime.getManifest', args: a }); return svar['runtime.getManifest'] ?? { version: '1.28.1' }; },
      sendMessage: kald('runtime.sendMessage'),
      // R143/R144: broenErVaek spoerger ogsaa Chromes kontekster. Uden svar i proeven findes broens offscreen-kontekst (som i Chrome,
      // naar en bro sender kommandoer); en proeve, der vil vise en LUKKET bro, angiver den tomme liste selv.
      getContexts: async (...a) => { optager.kald.push({ sti: 'runtime.getContexts', args: a }); const v = svar['runtime.getContexts']; return typeof v === 'function' ? v(...a) : (v ?? [{ contextType: 'OFFSCREEN_DOCUMENT' }]); },
      reload: kald('runtime.reload'),
      getURL: (p) => 'chrome-extension://test/' + p,
      onMessage: haendelse('runtime.onMessage'),
      onStartup: haendelse('runtime.onStartup'),
      onInstalled: haendelse('runtime.onInstalled'),
      onUpdateAvailable: haendelse('runtime.onUpdateAvailable'),
    },
    tabs: {
      get: kald('tabs.get'), update: kald('tabs.update'), create: kald('tabs.create'),
      remove: kald('tabs.remove'), query: kald('tabs.query'), group: kald('tabs.group'),
      captureVisibleTab: kald('tabs.captureVisibleTab'), sendMessage: kald('tabs.sendMessage'),
      onRemoved: haendelse('tabs.onRemoved'), onReplaced: haendelse('tabs.onReplaced'), onCreated: haendelse('tabs.onCreated'),
      onUpdated: haendelse('tabs.onUpdated'), onActivated: haendelse('tabs.onActivated'),
    },
    tabGroups: { update: kald('tabGroups.update'), query: kald('tabGroups.query') },
    windows: { update: kald('windows.update'), get: kald('windows.get'), getLastFocused: kald('windows.getLastFocused'), create: kald('windows.create'), getAll: kald('windows.getAll') },
    debugger: {
      attach: kald('debugger.attach'), detach: kald('debugger.detach'),
      // An accessor, so that a test that puts its own sendCommand in keeps the browser's answer to the question about keys.
      get sendCommand() { const nu = send; return (maal, metode, p) => { const t = tastSvar(metode, p); return t ? Promise.resolve(t) : nu(maal, metode, p); }; },
      set sendCommand(fn) { send = fn; }, getTargets: kald('debugger.getTargets'),
      onEvent: haendelse('debugger.onEvent'), onDetach: haendelse('debugger.onDetach'),
    },
    scripting: { executeScript: kald('scripting.executeScript') },
    // storage.local.get destruktureres af kalderen ({ sessions } = await get(...)),
    // saa den skal svare et OBJEKT som standard. Svarer den undefined, kaster
    // udvidelsen med "Cannot destructure property 'sessions'" - og fejlen ligner en
    // produktfejl, selvom det er selen der er for tynd. Kaldes get med et objekt af
    // standardvaerdier (Chromes egen konvention), gives de tilbage.
    storage: {
      local: {
        get: (arg, ...r) => {
          optager.kald.push({ sti: 'storage.local.get', args: [arg, ...r] });
          const s = svar['storage.local.get'];
          if (typeof s === 'function') return Promise.resolve(s(arg, ...r));
          if (s !== undefined) return Promise.resolve(s);
          return Promise.resolve(arg && typeof arg === 'object' && !Array.isArray(arg) ? { ...arg } : {});
        },
        set: kald('storage.local.set'),
        remove: kald('storage.local.remove'),
      },
      session: { get: kald('storage.session.get'), set: kald('storage.session.set') },
      // Chrome har ALTID storage.onChanged. Selen manglede den, og da background.js fik en
      // lytter der videresender noegle-aendringer til offscreen, kastede hele filen ved
      // indlaesning - 300 proever roede paa én gang. En sele der er FATTIGERE end Chrome er
      // lige saa forkert som en der er rundhaandet: begge maaler et produkt der ikke findes.
      onChanged: haendelse('storage.onChanged'),
    },
    offscreen: {
      hasDocument: kald('offscreen.hasDocument'), createDocument: kald('offscreen.createDocument'),
      closeDocument: kald('offscreen.closeDocument'),
    },
    action: { setBadgeText: kald('action.setBadgeText'), setBadgeBackgroundColor: kald('action.setBadgeBackgroundColor'), setTitle: kald('action.setTitle') },
    alarms: {
      create: kald('alarms.create'), clear: kald('alarms.clear'),
      get: (navn, cb) => { optager.kald.push({ sti: 'alarms.get', args: [navn] }); if (cb) cb(svar['alarms.get']); },
      onAlarm: haendelse('alarms.onAlarm'),
    },
    webNavigation: { getAllFrames: kald('webNavigation.getAllFrames'), getFrame: kald('webNavigation.getFrame'), onDOMContentLoaded: haendelse('webNavigation.onDOMContentLoaded'), onCompleted: haendelse('webNavigation.onCompleted'),
      // 1.37 round 4 (R1x-k): the window link between tabs. Chrome has the event; a stub without it makes background.js throw when it is loaded.
      onCommitted: haendelse('webNavigation.onCommitted'), onCreatedNavigationTarget: haendelse('webNavigation.onCreatedNavigationTarget'), onErrorOccurred: haendelse('webNavigation.onErrorOccurred') },
    notifications: { create: kald('notifications.create'), clear: kald('notifications.clear'), getAll: kald('notifications.getAll') },
    cookies: { getAll: kald('cookies.getAll'), set: kald('cookies.set'), getAllCookieStores: kald('cookies.getAllCookieStores') },
    permissions: { contains: kald('permissions.contains'), request: kald('permissions.request') },
  };

  chrome.tast = tast; chrome.tastSpoergsmaal = spoergsmaal;
  return { chrome, optager, lyttere };
}

/**
 * Indlaes background.js i en VM og giv adgang til alt indeni.
 *
 *   const u = indlaesUdvidelse();
 *   u.hent('debuggerClick')             -> funktionen selv
 *   u.optager.sidste('tabs.update')     -> hvad der blev sendt til Chrome
 *   u.fyr('tabs.onRemoved', 42)         -> fyr en registreret lytter
 */
// ur (R133): en funktion, der giver «nu» i ms. Saa bruger udvidelsens Date.now et virtuelt ur, og en proeve kan lade et
// kald tage 1 s uden at vente 1 s. setTimeout er stadig det rigtige.
export function indlaesUdvidelse({ svar = {}, kilde = 'extension/background.js', ur = null } = {}) {
  const { chrome, optager, lyttere } = byggChrome(svar);
  const src = readFileSync(join(ROD, kilde), 'utf8');

  const ctx = vm.createContext({
    chrome,
    console: { log() {}, warn() {}, error() {}, debug() {} },
    setTimeout, clearTimeout, setInterval, clearInterval, queueMicrotask,
    fetch: (...a) => {
      optager.kald.push({ sti: 'fetch', args: a });
      return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(''), json: () => Promise.resolve({}) });
    },
    URL, TextEncoder, TextDecoder, atob, btoa, structuredClone,
    // 1.31: installationens id laves med crypto.getRandomValues, som en service worker har.
    crypto: globalThis.crypto,
    // background.js laeser navigator.userAgent ved indlaesning (linje 14) for at
    // afgoere om "vaelg alt" er Cmd eller Ctrl. Uden den kaster hele filen.
    navigator: { userAgent: svar['navigator.userAgent'] ?? 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' },
  });
  ctx.globalThis = ctx;
  ctx.self = ctx;

  // `const`/`let` paa topniveau bliver IKKE egenskaber paa globalThis - kun `var` og
  // funktions-erklaeringer goer. Udvidelsens tilstand (armeredeDialoger, sessions,
  // debuggerAttached ...) ligger i const'er, saa uden det her kan en test se
  // funktionerne men ikke det de arbejder paa.
  //
  // Loesningen roerer ikke produktionskoden: vi haefter en linje BAGEFTER kilden, i
  // samme scope, der loefter de navne vi kender frem. Findes et navn ikke, springes
  // det over - saa selen ikke gaar i stykker naar filen aendrer sig.
  const loeft = [
    'armeredeDialoger', 'dialogLoefter', 'sessions', 'debuggerAttached',
    'agentLukkedeFaner', 'SELECT_ALL_MODS', 'CDP_CHAR_CODES', 'RETRYABLE_CDP_METHODS',
    'pendingAsks', 'NAV_FRISTER', 'dialogFaner', 'agentKodeDok', 'AGENTKODE_FRIST', 'LUK_FANE', 'netOptagelser', 'netVenter', 'PDF_LOFT', 'emulering', 'EMU_LOFT',
    'OPT_FRISTER',   // #133: optagerens tider (proeverne korter dem ned)
  ];
  const hale = '\n;' + loeft.map((n) => `try { globalThis.__t_${n} = ${n}; } catch (e) {}`).join('\n');

  if (ur) { ctx.__ur = ur; vm.runInContext('Date.now = () => __ur();', ctx); }
  vm.runInContext(src + hale, ctx, { filename: kilde });

  for (const n of loeft) {
    if (ctx['__t_' + n] !== undefined && ctx[n] === undefined) ctx[n] = ctx['__t_' + n];
  }

  return {
    ctx, chrome, optager, lyttere,
    hent: (navn) => ctx[navn],
    // MAALT 13/10: en lytter, der fjerner sig selv under haendelsen (handle_dialog's armering), fik den NAESTE lytter sprunget
    // over, fordi listen blev gennemloebet levende. Chrome kalder alle lyttere, der var registreret, da haendelsen kom - en kopi.
    fyr: (sti, ...args) => Promise.all([...(lyttere.get(sti) || [])].map((fn) => fn(...args))),
  };
}
