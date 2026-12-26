/**
 * The harness of the tests for «Godkend login» (browser_fill_secret, row 2.5b): the real extension/background.js in the house's VM, with a
 * fake page that the real in-page function (hemmeligtFelt) runs against, a session on tab 7, and the popup's and the bridge's ways in.
 * Shared by test/godkend-login.test.mjs and test/godkend-login-feje.test.mjs. The value used is a made-up marker; nothing here is a real secret.
 *
 * Options of lavHarness:
 *  - url, felter   the page's address and its fields (selector -> element made by lavFelt)
 *  - side          an existing page: the same page under a worker that was started again (a restart of the service worker)
 *  - lager         a Map that stands in for chrome.storage.local, for the one key of the lock (round 3, R3: the lock is kept there, so that it outlives a
 *                  restart of the worker AND a reload of the extension). Only that key is kept; everything else the extension writes there is dropped
 *  - lagerHaenger  an object { pa: boolean }: while `pa` is true a read of the lock's key never answers (the store does not respond within the time)
 *  - svar          more chrome.* answers, put over the harness's own (a test that needs a recording to run supplies runtime.sendMessage and the like)
 *  - cdp           (tab, method, params) -> an answer for a debugger command, or undefined to leave it to the page model
 *  - rig           a page that answers what the tools ask of it (a small DOM for Runtime.evaluate and for the injected functions), so that the
 *                  tools run their read-back paths instead of failing on a page that has nothing: the sweep test needs it
 */
import vm from 'node:vm';
import { indlaesUdvidelse, UDVIDELSES_ID, OFFSCREEN_AFSENDER } from './udvidelses-sele.mjs';
import { vent } from './falsk-udvidelse.mjs';

// Chrome passes the arguments of an injected function on as JSON and leaves out every property that is null (measured 25/12 in Chrome 153:
// {type: null, tag: 'CODE'} arrives as {tag: 'CODE'}). A harness that hands the object over as it is hides code that compares with null.
export const somChrome = (args) => (args || []).map((a) => (a && typeof a === 'object' ? JSON.parse(JSON.stringify(a, (_k, v) => (v === null ? undefined : v))) : a));

export const SECRET = 'Zq9!hunter2-MARKER-8841';
export const P = 19881, TAB = 7;
export const POPUP = Object.freeze({ id: UDVIDELSES_ID, url: 'chrome-extension://test/popup.html' });
export const ren = (x) => JSON.parse(JSON.stringify(x ?? null));

export async function ventPaa(f, ms = 5000) {
  const t0 = Date.now();
  for (;;) {
    const v = await f();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`waited ${ms} ms in vain for: ${String(f).slice(0, 120)}`);
    await vent(10);
  }
}

// ── A fake page: the real in-page function (hemmeligtFelt) runs against it, in the extension's own VM ──────────────────────────

export class FaktiskInput {   // the stand-in for HTMLInputElement: `value` is an accessor on the prototype, as in a browser
  get value() { this._l = (this._l || 0) + 1; return this._v ?? ''; }   // _l counts the reads: a test can see that a tool really looked at the field
  set value(v) { this._v = String(v); }
}
export function lavFelt(o = {}) {
  const { type = 'password', label = 'Password', tag = 'INPUT', disabled = false, readOnly = false, synlig = true, skjult = false } = o;
  const el = tag === 'INPUT' ? new FaktiskInput() : {};
  Object.assign(el, { tagName: tag, disabled, readOnly, synlig, skjult, isConnected: true, id: o.id ?? '', name: o.name ?? '', placeholder: '',
    labels: label ? [{ textContent: label }] : [], haendelser: [], fokus: false, paaHaendelse: o.paaHaendelse || null });
  if (tag === 'INPUT') el.type = type;
  el.getAttribute = () => null;
  el.matches = () => false;
  el.getBoundingClientRect = () => (el.synlig ? { x: 100, y: 100, left: 100, top: 100, right: 300, bottom: 124, width: 200, height: 24 } : { x: 0, y: 0, left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 });
  el.focus = () => { el.fokus = true; };
  el.dispatchEvent = (ev) => { el.haendelser.push(ev.type); if (el.paaHaendelse) el.paaHaendelse(ev, el); return true; };
  return el;
}

// What a tool may ask of a page beyond the field itself. Everything is plain data or a function that does nothing: the page holds one thing
// worth finding, the value in the field.
function lavDom(side) {
  const felt = () => side.felter['#pw'];
  const alle = () => Object.values(side.felter);
  const rekt = { x: 0, y: 0, left: 0, top: 0, right: 1024, bottom: 768, width: 1024, height: 768 };
  for (const el of alle()) {
    Object.assign(el, { scrollIntoView() {}, click() { el.haendelser.push('click'); }, blur() {}, select() {}, setSelectionRange() {}, closest: () => null, contains: () => true,
      hasAttribute: () => false, removeAttribute() {}, setAttribute() {}, getClientRects: () => [el.getBoundingClientRect()], parentElement: null, parentNode: null, children: [],
      childNodes: [], textContent: el.textContent ?? '', innerText: el.innerText ?? '', outerHTML: '<input>', innerHTML: '', form: null, className: '', classList: { contains: () => false, add() {}, remove() {} },
      style: {}, offsetParent: {}, offsetWidth: 200, offsetHeight: 24, ownerDocument: null, getRootNode: () => null, querySelector: () => null, querySelectorAll: () => [],
      scrollTop: 0, scrollLeft: 0, scrollHeight: 24, clientHeight: 24, options: [], selectedIndex: -1, checked: false, multiple: false, dataset: {}, attributes: [], addEventListener() {}, removeEventListener() {} });
  }
  const body = { tagName: 'BODY', get innerText() { return 'Sign in' + (side.ekko && felt() ? ' ' + String(felt()._v ?? '') : ''); }, get textContent() { return this.innerText; }, innerHTML: '<input>', children: [], childNodes: [], style: {}, scrollHeight: 768, scrollWidth: 1024, clientHeight: 768, clientWidth: 1024,
    getBoundingClientRect: () => rekt, querySelector: (s) => side.felter[s] || null, querySelectorAll: (s) => (side.felter[s] ? [side.felter[s]] : []), classList: { contains: () => false },
    scrollTop: 0, scrollLeft: 0, getAttribute: () => null, hasAttribute: () => false, addEventListener() {}, removeEventListener() {}, matches: () => false, closest: () => null, contains: () => true };
  const lokation = { get href() { return side.doc.url; }, get origin() { return side.origin; }, get pathname() { return new URL(side.doc.url).pathname; }, get hostname() { return new URL(side.doc.url).hostname; } };
  const vindue = { innerWidth: 1024, innerHeight: 768, outerWidth: 1024, outerHeight: 768, scrollX: 0, scrollY: 0, pageXOffset: 0, pageYOffset: 0, devicePixelRatio: 1, scrollTo() {}, scrollBy() {},
    addEventListener() {}, removeEventListener() {}, getSelection: () => ({ toString: () => '', removeAllRanges() {}, addRange() {} }), location: lokation,
    getComputedStyle: (el) => ({ visibility: el && el.skjult ? 'hidden' : 'visible', display: 'block', pointerEvents: 'auto', opacity: '1', position: 'static', overflow: 'visible', getPropertyValue: () => '' }),
    requestAnimationFrame: (f) => { f(0); return 1; }, matchMedia: () => ({ matches: false }), CSS: { escape: (x) => x }, performance: { now: () => 0 }, parent: null, top: null, frames: [] };
  const dok = { querySelector: (s) => { if (s === '!!!') throw new SyntaxError('not a selector'); return side.felter[s] || null; }, querySelectorAll: (s) => (s === 'input,textarea,select' ? alle() : side.felter[s] ? [side.felter[s]] : []),
    getElementById: (i) => alle().find((e) => e.id === i) || null, getElementsByTagName: () => alle(), getElementsByName: () => [], elementFromPoint: () => felt() || null, elementsFromPoint: () => (felt() ? [felt()] : []),
    get activeElement() { return felt() || body; }, body, documentElement: body, head: body, title: 'Sign in', readyState: 'complete', hasFocus: () => true, visibilityState: 'visible', hidden: false,
    get URL() { return side.doc.url; }, get location() { return lokation; }, referrer: '', cookie: '', characterSet: 'UTF-8', scrollingElement: body, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true,
    execCommand: () => true, createElement: () => ({ style: {}, setAttribute() {}, appendChild() {}, remove() {} }), createRange: () => ({ selectNodeContents() {}, collapse() {} }),
    createTreeWalker: () => ({ nextNode: () => null }), getSelection: vindue.getSelection, evaluate: () => ({ snapshotLength: 0, snapshotItem: () => null }) };
  vindue.document = dok; vindue.window = vindue; vindue.self = vindue;
  for (const el of alle()) el.ownerDocument = dok;
  return { dok, vindue, lokation };
}

/** The extension with a fake page, a session on tab 7, and the popup's and the bridge's ways in. */
export const LAGER_NOEGLE = 'bmcpHemmeligTilstand';
export function lavHarness({ url = 'https://login.example/signin', felter = null, side: givet = null, lager = null, lagerHaenger = null, svar: ekstraSvar = {}, cdp = null, rig = false } = {}) {
  const side = givet || { doc: { documentId: 'doc-1', url }, origin: new URL(url).origin, felter: felter || { '#pw': lavFelt() }, rammer: {}, exec: [], dokUkendt: false };
  const dom = rig ? lavDom(side) : null;
  const evaluer = rig ? (m, metode, p) => {
    // Typing goes at the end of the field, as it does when a click has put the cursor there.
    if (metode === 'Input.insertText' || (metode === 'Input.dispatchKeyEvent' && p.type === 'keyDown' && p.text)) { const f = side.felter['#pw']; if (f) f._v = (f._v ?? '') + String(p.text ?? ''); return {}; }
    if (metode === 'DOM.getDocument') return { root: { nodeId: 1 } };
    if (metode === 'DOM.querySelector') return { nodeId: side.felter[p.selector] ? 2 : 0 };
    if (metode === 'DOM.focus') { const f = side.felter['#pw']; if (f) f.fokus = true; return {}; }
    if (metode !== 'Runtime.evaluate' && metode !== 'Runtime.callFunctionOn') return {};
    if (metode === 'Runtime.callFunctionOn') return { result: { value: null } };
    const udtryk = String(p.expression ?? '');
    const fyldSvar = (x) => ({ result: { type: typeof x, value: x } });
    if (udtryk.includes('window.__bmcpVagt = v')) return fyldSvar({ armet: true });   // the guard of a bound click is armed
    // The element a text selector points to: the field itself (its label is what the text names), in the middle of its box.
    if (udtryk.includes('function klikMaal(')) return fyldSvar({ found: true, x: 200, y: 112, tag: 'INPUT', text: '', hidden: false, covered: null, rullet: false,
      rekt: { x: 100, y: 100, left: 100, top: 100, right: 300, bottom: 124, width: 200, height: 24 } });
    const g = { document: dom.dok, window: dom.vindue, location: dom.lokation, getComputedStyle: dom.vindue.getComputedStyle, innerWidth: 1024, innerHeight: 768, console: { log() {}, warn() {}, error() {}, info() {} },
      setTimeout, clearTimeout, requestAnimationFrame: dom.vindue.requestAnimationFrame, CSS: dom.vindue.CSS, Event: class { constructor(t) { this.type = t; } }, MouseEvent: class { constructor(t) { this.type = t; } },
      KeyboardEvent: class { constructor(t) { this.type = t; } }, HTMLInputElement: FaktiskInput, HTMLTextAreaElement: class {}, HTMLSelectElement: class {} };
    g.globalThis = g;
    try {
      const v = vm.runInNewContext(udtryk, g);
      const fyld = (x) => (x === undefined ? { result: { type: 'undefined' } } : { result: { type: typeof x, value: x === null ? null : JSON.parse(JSON.stringify(x)) } });
      if (v && typeof v.then === 'function') return v.then(fyld, (e) => ({ exceptionDetails: { text: String(e), exception: { description: String(e) } } }));
      return fyld(v);
    } catch (e) { return { exceptionDetails: { text: String(e), exception: { description: String(e) } } }; }
  } : null;
  // Without a rig the page answers one thing: the agent's code `1` runs and gives 1 (it did run, so the document must be marked). Not through an open
  // dialog: behind one that stands the call is not sent at all (#159), and code that never ran leaves no mark.
  const side1 = evaluer || ((m, metode, p) => (metode === 'Runtime.evaluate' && p?.expression === '(1\n)' ? { result: { type: 'number', value: 1 } } : {}));
  // The lock's store (chrome.storage.local, the one key): reads and writes go to the Map. A read can be made to hang, as a store that does not respond.
  const sessionerStandard = { [P]: { tabIds: [TAB], activeTabId: TAB, pid: 4242, gen: 'g1', nummer: 1 } };
  const lokaltLager = lager ? {
    'storage.local.get': (spec) => {
      const ud = spec && typeof spec === 'object' && !Array.isArray(spec) ? { ...spec } : {};
      if ('sessions' in ud) ud.sessions = sessionerStandard;
      if (LAGER_NOEGLE in ud) {
        if (lagerHaenger && lagerHaenger.pa) return new Promise(() => {});
        if (lager.has(LAGER_NOEGLE)) ud[LAGER_NOEGLE] = JSON.parse(JSON.stringify(lager.get(LAGER_NOEGLE)));
      }
      return ud;
    },
    'storage.local.set': (o) => { if (o && LAGER_NOEGLE in o) lager.set(LAGER_NOEGLE, JSON.parse(JSON.stringify(o[LAGER_NOEGLE] ?? null))); },
  } : {};
  let uRef = null;
  const faneNu = () => ({ id: TAB, url: side.doc.url, windowId: 1, active: true, status: 'complete', title: 'Sign in' });
  // A navigation: the tab shows another document a moment after the call, and Chrome says «loading», then «complete».
  const navigation = rig ? { 'tabs.update': (id, props = {}) => {
    if (props && typeof props.url === 'string') {
      side.navNr = (side.navNr || 0) + 1;
      const nr = side.navNr;
      setTimeout(() => {
        side.doc = { documentId: 'doc-nav-' + nr, url: props.url }; side.origin = new URL(props.url).origin;
        if (uRef) { uRef.fyr('tabs.onUpdated', id, { status: 'loading', url: props.url }, faneNu()); setTimeout(() => uRef.fyr('tabs.onUpdated', id, { status: 'complete' }, faneNu()), 10); }
      }, 10);
    }
    return faneNu();
  } } : {};
  const u = indlaesUdvidelse({ svar: {
    ...navigation,
    'storage.local.get': { sessions: sessionerStandard },
    'tabs.get': (id) => { if (id === TAB) return { id: TAB, url: side.doc.url, windowId: 1, active: true, status: 'complete', title: 'Sign in' }; throw new Error('No tab with id ' + id); },
    'tabs.query': () => [{ id: TAB, url: side.doc.url, windowId: 1, active: true, title: 'Sign in' }],
    'webNavigation.getFrame': (q) => (q.tabId === TAB && q.frameId === 0 && !side.dokUkendt
      ? { documentId: side.doc.documentId, url: side.doc.url, frameId: 0, parentFrameId: -1, documentLifecycle: 'active', errorOccurred: false } : null),
    'webNavigation.getAllFrames': [],
    'scripting.executeScript': (o) => {
      side.exec.push({ tabId: o.target?.tabId, frameIds: o.target?.frameIds, world: o.world, handling: o.args?.[0], func: o.func?.name });
      if ((o.target?.frameIds || [0])[0] !== 0) return [];   // a frame other than the top document: nothing of the fake page lives there
      return [{ frameId: 0, result: o.func(...somChrome(o.args)) }];
    },
    'offscreen.hasDocument': true,
    'debugger.attach': undefined, 'debugger.getTargets': [{ tabId: TAB, attached: true }],
    'debugger.sendCommand': cdp ? (m, metode, p) => { const x = cdp(m, metode, p); return x !== undefined ? x : side1(m, metode, p); } : side1,
    ...lokaltLager,
    ...ekstraSvar,
  } });
  uRef = u;
  const konsol = [];
  const skriv = (...a) => konsol.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '));
  u.ctx.console = { log: skriv, warn: skriv, error: skriv, debug: skriv };
  const globaler = rig ? { document: dom.dok, window: dom.vindue, location: dom.lokation } : {
    document: { querySelector(sel) { if (sel === '!!!') throw new SyntaxError('not a selector'); return side.felter[sel] || null; }, getElementById: () => null },
    location: { get origin() { return side.origin; } },
  };
  Object.assign(u.ctx, globaler, {
    getComputedStyle: (el) => ({ visibility: el.skjult ? 'hidden' : 'visible', display: el.display ?? 'block', pointerEvents: 'auto', opacity: '1', getPropertyValue: () => '' }),
    HTMLInputElement: FaktiskInput,
    Event: class { constructor(type) { this.type = type; } },
  });
  if (rig) Object.assign(u.ctx, { HTMLTextAreaElement: class {}, HTMLSelectElement: class {}, MouseEvent: class { constructor(t) { this.type = t; } }, KeyboardEvent: class { constructor(t) { this.type = t; } } });
  const lytter = u.lyttere.get('runtime.onMessage')[0];
  const send = (method, params = {}, o = {}) => new Promise((ok) => {
    lytter({ type: 'mcp_command', port: o.port ?? P, pid: 4242, gen: o.gen ?? 'g1', method, params }, OFFSCREEN_AFSENDER, (x) => ok(ren(x)));
  });
  const popup = (msg, ...hvem) => new Promise((ok) => {
    const afsender = hvem.length ? hvem[0] : POPUP;   // an explicit undefined is «no sender», not «the popup»
    const r = lytter({ type: 'bmcp_hemmelighed', ...msg }, afsender, (x) => ok(ren(x)));
    if (r !== true) ok({ intetSvar: true });
  });
  const kort = () => ventPaa(async () => (await popup({ op: 'status' })).kort);
  const T = u.hent('HEMMELIG') || {};   // without the tool there is no such object, and the tests then fail on what the tool is for
  T.spaerreMs = 0;   // tests that look at the short wait before Fill set it themselves
  return { u, side, send, popup, kort, lytter, konsol, T, felt: side.felter['#pw'], optager: u.optager,
    nytDokument: (id = 'doc-2', adresse = side.doc.url) => { side.doc = { documentId: id, url: adresse }; side.origin = new URL(adresse).origin; } };
}
export const KALD = { selector: '#pw', reason: 'Log in to Example' };
export const FALSK_LAAST = (r) => r.error === 'tab-locked-for-secret';

/** Fill the field through the card, as the person would: the call, the card, the tap in the popup. Returns the call's answer. */
export async function fyldViaKort(h, kald = KALD) {
  const svar = h.send('fill_secret', kald);
  const k = await h.kort();
  const r = await h.popup({ op: 'udfyld', id: k.id, vaerdi: SECRET });
  if (!r || r.ok !== true) throw new Error('the tap in the popup was not taken: ' + JSON.stringify(r));
  return await svar;
}

// ── Round 3 (R1): what is derived from a value ───────────────────────────────────────────────────────────────────────────────
// The extension once answered a click with a fingerprint of the page's fields (FNV-1a, 32 bit, written in base 36). A 6-digit code is
// worked out from such a number in seconds, so «the value is in no answer» is not enough: nothing derived from it may be in one either.
/** FNV-1a, 32 bit, of a string - the hash the click's fingerprint used. */
export const fnv1a = (s) => { let x = 2166136261; for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619); } return x >>> 0; };
/** The ways such a hash is written: as a number, in hex (also padded to 8), and in base 36 (as the click's fingerprint). */
export function afledteFormer(vaerdi) {
  const n = fnv1a(String(vaerdi));
  return { decimal: String(n), hex: n.toString(16), hex8: n.toString(16).padStart(8, '0'), base36: n.toString(36) };
}
const AFLEDT_NAVN = /aftryk|fingerprint|hash|digest|checksum/i;
/**
 * Everything in an answer that looks derived from one of the values: a key that names a fingerprint, hash, digest or checksum (anywhere in the
 * answer), and a text or a number in which one of the hash forms of a value stands as a word of its own (so a timestamp that happens to
 * contain the digits is not mistaken for it). An empty list is what a clean answer gives.
 */
export function afledtI(svar, vaerdier) {
  const former = vaerdier.flatMap((v) => Object.entries(afledteFormer(v)).map(([art, tekst]) => ({ v, art, tekst: tekst.toLowerCase() })));
  const fund = [];
  const gaa = (x, sti) => {
    if (x && typeof x === 'object') {
      for (const [k, v] of Object.entries(x)) {
        if (AFLEDT_NAVN.test(k)) fund.push(`${sti}.${k}: a key that names a fingerprint`);
        gaa(v, `${sti}.${k}`);
      }
      return;
    }
    if (typeof x !== 'string' && typeof x !== 'number') return;
    for (const ord of String(x).toLowerCase().split(/[^0-9a-z]+/).filter(Boolean)) {
      const f = former.find((y) => ord === y.tekst);   // a word that is the hash of a value, however it is written
      if (f) fund.push(`${sti}: the ${f.art} form of the hash of a value (${ord})`);
    }
  };
  gaa(svar, '$');
  return fund;
}
