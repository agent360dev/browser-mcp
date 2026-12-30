/**
 * Tab guard (1.37, row 8.1, MAC-M24): Browser MCP closes one of its own tabs when that tab grows out of hand.
 *
 * Why it lives here and not in the extension: MEASURED 14/12 through a real extension, `Runtime.getHeapUsage` is refused for an
 * extension ("not allowed for untrusted clients"), and `Performance.getMetrics` sees the JavaScript heap only. Pictures, canvas, video
 * and even ArrayBuffer data are invisible to it (a tab at 1177 MB showed 380 MB), which is exactly the Instagram tab of 11/12 (8.75 GB).
 * So the server reads the renderer process's own footprint on the Mac, and the extension only says which tabs the session has and the
 * CPU time of each tab's renderer.
 *
 * How, once a minute and only while the session has tabs:
 *   1. `tab_metrics` (the extension) -> for every tab that is the session's OWN as Chrome shows it now (in the session's tab group, or in
 *      a window the session opened itself with `eget_vindue`, which has no group; the group and the window are read from Chrome for
 *      each tab, not taken from the session's list of tab ids): tab_id, ProcessTime, JSHeapUsedSize, title, url. A tab the person
 *      dragged out (of the group, or to another window) is never in the answer. The close asks the extension to check this once more
 *      (`require_group`), right before the tab is removed. A tab where the person cancelled Chrome's debugger bar is left out too.
 *   2. The tab's renderer is found by its CPU time: `ps -A -o pid=,time=,comm=` before and after the question to the extension
 *      (ProcessTime is the renderer's cumulative CPU time; measured to agree with `ps` within 0.002 s). Exactly one browser renderer
 *      must fit. Two that fit = not sure which is the tab's = nothing is done, only a line on stderr.
 *   3. `footprint -p <pid>` gives the renderer's memory. NEVER `ps -o rss`: MEASURED 71-190 MB for a renderer at 659-1177 MB (macOS
 *      compresses memory, and rss does not count it). It gets FOOTPRINT_TIMEOUT_MS (30 s: under swap a renderer of several GB can take
 *      longer than 8 s, and that is just when this guard is needed), one reading at a time over all sessions: while one is under way
 *      the next tab waits for the next look, and after one has timed out the rest of that look waits as well.
 *   4. Over the limit: the tab is closed through the extension's ordinary `close_tab`, and the NEXT answer to the agent says which tab,
 *      how much and why, on one line (see `withNote`). If that renderer is still over the limit at the next look, no more tabs are
 *      closed in it: its memory may belong to another tab, and the note says so.
 * The one-way rule: on a Mac that has `footprint`, a renderer that is not known, a footprint that does not answer, or two renderers
 * that fit mean NO action, only a line on stderr. The JavaScript heap (a lower limit) is the gauge only where there is no `footprint`
 * at all (Linux, Windows).
 *
 * The module has no side effects when imported, and every outside thing (the process list, footprint, the extension, the clock) is
 * handed in, so test/fane-loft.test.mjs can run it with stand-ins.
 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const MB = 1024 * 1024;
const GB = 1024 * MB;

// 4 GB of footprint per tab renderer: half of the Mac-drift guard's 8 GB (so this one acts first and that stays the last guard), and
// more than three times what a page with 1.1 GB allocated and six videos reached when measured (1.2 GB). A guess for ordinary heavy tabs
// (Gmail, Docs, Maps were not measured): README states the number.
export const TAB_LIMIT_BYTES = 4 * GB;
// Where the Mac cannot be read, the heap is the only gauge. V8 stops a tab itself at about 4 GB of heap, so the same 4 GB would never be
// reached; 2 GB of JavaScript heap is far beyond any ordinary page.
export const JS_HEAP_LIMIT_BYTES = 2 * GB;
export const CHECK_INTERVAL_MS = 60000;
// `footprint -p` on a renderer of several GB under swap can take more than 8 s (the collector's report of 14/12; not measured here). If it
// does not answer in time, nothing is done on a Mac (the one-way rule), which is just the case the guard exists for; so it is given 30 s.
export const FOOTPRINT_TIMEOUT_MS = 30000;
// ps shows centiseconds, and the extension's number is rounded as well: two readings of the same process can differ by a hundredth.
const CPU_TOLERANCE_S = 0.02;

// ── Reading the process list and the footprint ─────────────────────────────────────────────────────────────────────────────────

/** `ps` TIME as seconds: "0:57.31", "628:52.03", "1:02:03" and "2-01:02:03" (days). NaN when it is none of those. */
export function parseCpuTime(text) {
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/.exec(String(text).trim());
  if (!m) return NaN;
  // With one colon the first number is minutes (macOS prints minutes above 59 as they are); with two it is hours:minutes:seconds.
  const [, dage, a, b, c] = m;
  if (a === undefined) return Number(b) * 60 + Number(c);
  return Number(dage || 0) * 86400 + Number(a) * 3600 + Number(b) * 60 + Number(c);
}

// The renderer helper of a Chromium browser. MEASURED 14/12 on Gustav's Mac: Chrome 159.0.8154.58 runs ALL of its renderers as
// "Google Chrome Helper (Aperitif Renderer)" (52 of 52 in the real process list); older Chrome and Chrome for Testing say
// "Google Chrome Helper (Renderer)". The word before "Renderer" inside the brackets is free, so both are taken. The helpers that are
// not renderers ("Google Chrome Helper (Aperitif)", "(GPU)") have no "Renderer" in the brackets and stay out. Other programs'
// renderers (Electron apps) are left out: they could only add pids that cannot be the tab's.
const BROWSERS = '(?:Google Chrome|Chromium|Microsoft Edge|Brave Browser|Vivaldi|Opera|Arc)';
const BROWSER_RENDERER = new RegExp(`^${BROWSERS}\\b.* Helper \\((?:[^()]* )?Renderer\\)$`);
const BROWSER_PROCESS = new RegExp(`^${BROWSERS}\\b`);

function eachProcess(psText, fn) {
  for (const line of String(psText || '').split('\n')) {
    const m = /^\s*(\d+)\s+(\S+)\s+(.+?)\s*$/.exec(line);
    if (m) fn(Number(m[1]), m[2], m[3].slice(m[3].lastIndexOf('/') + 1));
  }
}

/** The text of `ps -A -o pid=,time=,comm=` as [{ pid, seconds }] for the browser renderers only. */
export function parseRenderers(psText) {
  const out = [];
  eachProcess(psText, (pid, time, navn) => {
    if (!BROWSER_RENDERER.test(navn)) return;
    const seconds = parseCpuTime(time);
    if (Number.isFinite(seconds)) out.push({ pid, seconds });
  });
  return out;
}

/** How many processes of a Chromium browser (the browser itself or any helper) the process list shows. */
export function countBrowserProcesses(psText) {
  let n = 0;
  eachProcess(psText, (_pid, _time, navn) => { if (BROWSER_PROCESS.test(navn)) n++; });
  return n;
}

const FOOTPRINT_UNITS = { B: 1, KB: 1024, MB, GB, TB: 1024 * GB };
function footprintBytes(tal, enhed) {
  const n = Number(String(tal).replace(',', '.'));
  const unit = FOOTPRINT_UNITS[String(enhed).toUpperCase()];
  return Number.isFinite(n) && unit ? Math.round(n * unit) : null;
}

/**
 * The head line of `footprint -p <pid>` ("Google Chrome Helper (Aperitif Renderer) [45652]: 64-bit    Footprint: 169 MB (16384 bytes per
 * page)") as bytes, or null. With `pid` the head line must carry exactly that pid in brackets: footprint also reads `-p` as a process NAME,
 * so a dead pid could otherwise be answered with the numbers of another process. Without `pid` the first Footprint figure is taken.
 */
export function parseFootprint(text, pid = null) {
  const s = String(text || '');
  if (pid == null) {
    const m = /Footprint:\s*([\d.,]+)\s*(B|KB|MB|GB|TB)\b/i.exec(s);
    return m ? footprintBytes(m[1], m[2]) : null;
  }
  for (const m of s.matchAll(/\[(\d+)\]:[^\n]*?Footprint:\s*([\d.,]+)\s*(B|KB|MB|GB|TB)\b/gi)) {
    if (Number(m[1]) === Number(pid)) return footprintBytes(m[2], m[3]);
  }
  return null;
}

/**
 * Which renderer is the tab's? `before` and `after` are the process lists read just before and just after the extension read the tab's
 * ProcessTime, so a renderer that was busy in between still fits: its CPU time at that moment lay between its two readings.
 * { pid } for exactly one that fits, { ambiguous: [pids] } for two or more, {} for none.
 */
export function matchRenderer(before, after, processTime, tolerance = CPU_TOLERANCE_S) {
  if (!Number.isFinite(processTime)) return {};
  const span = new Map();
  for (const p of [...before, ...after]) {
    const s = span.get(p.pid);
    if (!s) span.set(p.pid, { lo: p.seconds, hi: p.seconds });
    else { s.lo = Math.min(s.lo, p.seconds); s.hi = Math.max(s.hi, p.seconds); }
  }
  const fits = [...span].filter(([, s]) => processTime >= s.lo - tolerance && processTime <= s.hi + tolerance).map(([pid]) => pid);
  if (fits.length === 1) return { pid: fits[0] };
  return fits.length ? { ambiguous: fits.sort((a, b) => a - b) } : {};
}

/** { out, timedOut }: `out` is the program's text, or null when it failed; `timedOut` is true when it was stopped for taking too long. */
function run(file, args, ms) {
  return new Promise((done) => {
    try {
      execFile(file, args, { encoding: 'utf8', timeout: ms, maxBuffer: 8 * MB, windowsHide: true },
        (error, out) => done({ out: error ? null : String(out), timedOut: Boolean(error && error.killed && error.code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') }));
    } catch { done({ out: null, timedOut: false }); }
  });
}

/**
 * The real `ps` and `footprint`. Only macOS has `footprint`; elsewhere `hasFootprint` is false and the heap is the gauge.
 * `bin` (tests only) is a folder holding stand-ins named `ps` and `footprint`; `footprintMs` (tests only) shortens the footprint limit.
 */
export function makeSystem({ platform = process.platform, bin = null, footprintMs = FOOTPRINT_TIMEOUT_MS } = {}) {
  const first = (list) => list.find((p) => existsSync(p)) || null;
  const ps = platform === 'darwin' ? first(bin ? [join(bin, 'ps')] : ['/bin/ps', '/usr/bin/ps']) : null;
  const footprint = platform === 'darwin' ? first(bin ? [join(bin, 'footprint')] : ['/usr/bin/footprint']) : null;
  return {
    hasFootprint: Boolean(ps && footprint),
    /** Every process as "<pid> <cpu time> <command>", or null. Never `-o rss`. */
    readProcesses: async () => (ps ? (await run(ps, ['-A', '-o', 'pid=,time=,comm='], 5000)).out : null),
    /** The renderer's footprint in bytes, or null. Throws an error with `timedOut: true` when it did not answer within FOOTPRINT_TIMEOUT_MS. */
    readFootprint: async (pid) => {
      if (!footprint) return null;
      const r = await run(footprint, ['-p', String(Math.trunc(pid))], footprintMs);
      if (r.timedOut) throw Object.assign(new Error('footprint timed out'), { timedOut: true, ms: footprintMs });
      return parseFootprint(r.out, Math.trunc(pid));
    },
  };
}

// ── The guard ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

// Page text is free text from a stranger: one line, no quotes or control characters, cut short. The address loses its query and
// fragment (a token can sit there), and the agent has the whole address from browser_list_tabs if it wants it.
function oneLine(text, max) {
  const t = String(text ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/"/g, "'").replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max - 1) + '…' : t;
}
// A path segment that looks like a key is shown as [hidden]. The house forms, copied (this module stands alone): the word before the
// segment is one the extension's network log treats as a one-time link (NET_STI_NOEGLEORD in extension/background.js, 12 or more
// characters, no dot), or the segment is 20 or more letters, digits, - and _ that mix letters and digits (rensFritekst in index.js), or
// it is a JWT. Everything after a ";" in a segment (";jsessionid=...") goes.
const LINK_WORD = /^(reset|reset-password|password-reset|verify|verification|confirm|confirmation|activate|activation|invite|invitation|magic|magic-link|token|unsubscribe|recover|recovery)$/i;
function hideSegments(path) {
  const parts = String(path).split('/');
  return parts.map((raw, i) => {
    const seg = raw.split(';')[0];
    const key = (i > 0 && LINK_WORD.test(parts[i - 1].split(';')[0]) && seg.length >= 12 && !seg.includes('.'))
      || (/^[A-Za-z0-9_-]{20,}$/.test(seg) && /[A-Za-z]/.test(seg) && /\d/.test(seg))
      || /^eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/.test(seg);
    return key ? '[hidden]' : seg;
  }).join('/');
}
// Of a data:, blob: or javascript: address only the scheme is shown: the rest is the page's own content or a code.
function plainAddress(url) {
  try {
    const u = new URL(String(url));
    if (/^(data|blob|javascript|vbscript):$/i.test(u.protocol)) return u.protocol.toLowerCase();
    return oneLine(u.origin !== 'null' ? u.origin + hideSegments(u.pathname) : u.protocol + '//' + hideSegments(u.pathname), 150);
  } catch { return /^\s*(data|blob|javascript|vbscript):/i.test(String(url)) ? String(url).trim().split(':')[0].toLowerCase() + ':' : '(address not shown)'; }
}
function hostOnly(url) { try { return new URL(String(url)).host || '(none)'; } catch { return '(none)'; } }
// A number that is over the limit never shows as the limit: 4.04 GB over 4 GB reads "4.04", not "4" (one decimal where that is enough).
function gb(bytes, limit = null) {
  const g = bytes / GB;
  let t = g.toFixed(1);
  if (limit != null && bytes > limit) {
    for (const d of [1, 2, 3]) { t = g.toFixed(d); if (Number(t) > limit / GB) break; }
    if (!(Number(t) > limit / GB)) t = String(Math.ceil(g * 1000) / 1000);
  }
  return t.includes('.') ? t.replace(/0+$/, '').replace(/\.$/, '') : t;
}

function describe(post) {
  const what = `tab ${post.tabId} ("${post.title}", ${post.address})`;
  const how = post.source === 'footprint'
    ? `about ${gb(post.bytes, post.limit)} GB of memory`
    : `about ${gb(post.bytes, post.limit)} GB of JavaScript heap (this system cannot report the tab's whole memory)`;
  const over = `over the ${gb(post.limit)} GB limit for one tab`;
  if (post.state === 'closing') return `⚠️ Browser MCP is closing ${what}: it used ${how}, ${over}.`;
  if (post.state === 'left') return `Browser MCP did not close ${what}: it is no longer among this session's own tabs (it may have been dragged out).`;
  if (post.state === 'stayed') {
    return `⚠️ ${what[0].toUpperCase()}${what.slice(1)} uses ${how}, ${over}. Browser MCP tried to close it and Chrome did not ` +
      '(the page may be asking "Leave site?"). Ask the user to look at it (browser_ask_user).';
  }
  if (post.state === 'shared') {
    return `⚠️ ${what[0].toUpperCase()}${what.slice(1)} is in a Chrome process that still uses ${how}, ${over}, after Browser MCP closed ` +
      `tab ${post.closedTab} in the same process. The memory may belong to another tab, so nothing more is closed. ` +
      'If the page is slow, ask the user to look at it (browser_ask_user).';
  }
  return `⚠️ Browser MCP closed ${what} because it used ${how}, ${over}. Only this tab was closed; nothing outside this session was ` +
    'touched. If you were working in it, call browser_navigate with new_tab: true to open the page again.';
}

/**
 * @param lanes    () => the lanes (one per session) to look after
 * @param ready    (lane) => true when the lane has a live, chosen extension connection (nothing is asked of a lane that has none)
 * @param send     (lane, method, params, timeoutMs) => the extension's answer; rejects on an error or a timeout
 * @param system   { hasFootprint, readProcesses(), readFootprint(pid) } - see makeSystem
 * @param log      (line) => void, one line, no page text
 */
export function makeTabGuard({ lanes, ready, send, system, log = () => {}, intervalMs = CHECK_INTERVAL_MS,
  setTimer = setInterval, clearTimer = clearInterval }) {
  const states = new WeakMap();
  const stateOf = (lane) => {
    let s = states.get(lane);
    if (!s) {
      s = { active: false, busy: false, unsupported: false, gaveUp: new Set(), notes: [], failing: false,
        closedPids: new Map(),    // renderer pid -> the tab closed in it; that renderer is not closed in again while it stays over
        sharedSaid: new Set(),    // tabs that have been told "may belong to another tab" (once)
        logged: new Map() };      // tab id -> the last line logged for it (a line is not repeated every minute)
      states.set(lane, s);
    }
    return s;
  };
  let timer = null;
  let noRendererLogged = false;
  // One footprint reading at a time, over all sessions: a reading in a Mac under swap can take many seconds, and a second one on top of it
  // would only make that worse. While one is under way the asker gets { busy: true } and tries again at the next look.
  let footprintBusy = false;
  async function readFp(pid) {
    if (footprintBusy) return { busy: true };
    footprintBusy = true;
    try { return { bytes: await system.readFootprint(pid) }; }
    catch (e) { return { bytes: null, timedOut: e?.timedOut === true, ms: Number.isFinite(e?.ms) ? e.ms : FOOTPRINT_TIMEOUT_MS }; }
    finally { footprintBusy = false; }
  }

  const logOnce = (s, tabId, line) => { if (s.logged.get(tabId) !== line) { s.logged.set(tabId, line); log(line); } };

  async function closeTab(lane, s, v) {
    const post = { tabId: v.tab.tab_id, title: oneLine(v.tab.title, 80), address: plainAddress(v.tab.url), bytes: v.bytes, limit: v.limit,
      source: v.source, state: 'closing' };
    // Said at once: an answer built while the close is under way (a call that was working in the tab) carries it too.
    s.notes.push(post);
    let state = 'closed', udeAfGruppen = false;
    try {
      // require_group: the extension looks at the tab's group once more, right before it removes the tab (a tab the person has dragged
      // out of the session's group in the last minute is not ours any more).
      const r = await send(lane, 'close_tab', { tab_id: post.tabId, require_group: true }, 8000);
      if (!(r && r.ok === true)) {
        state = r && r.error === 'tab-not-closed' ? 'stayed' : null;
        udeAfGruppen = r?.error === 'tab-not-in-group';
        if (udeAfGruppen) log(`tab guard: tab ${post.tabId} is not in the session's tab group any more - not closed`);
      }
    } catch (e) {
      // The agent closed it itself a moment ago, or it is not the session's any more: nothing to explain.
      state = /does not belong|No tab with id/i.test(String(e?.message)) ? null : 'stayed';
    }
    // An answer has said «is closing», and the tab stays open: the next answer says so. When nothing was said, there is nothing to take back.
    if (!state && udeAfGruppen && post.told) { post.state = 'left'; return; }
    if (!state) { s.notes.splice(s.notes.indexOf(post), 1); return; }
    post.state = state;
    if (state === 'stayed') s.gaveUp.add(post.tabId);
    else if (v.pid) s.closedPids.set(v.pid, post.tabId);
    log(`tab guard: tab ${post.tabId} (${hostOnly(v.tab.url)}) used about ${gb(v.bytes, v.limit)} GB by ${v.source}, over ${gb(v.limit)} GB - ` +
      (state === 'closed' ? 'closed' : 'Chrome did not close it'));
  }

  /**
   * What one tab uses, or null when that cannot be said. On a Mac with footprint only the renderer's footprint counts: a renderer that
   * is not known, a footprint that does not answer or two renderers that fit mean no action (a line is logged), and the JavaScript
   * heap is never the gauge there. Where there is no footprint at all (Linux, Windows) the heap is, at its own limit.
   * `round` is the look this belongs to: after a footprint reading has timed out in it, the tabs after that one wait for the next look.
   */
  async function gauge(s, tab, known, round) {
    const heap = Number.isFinite(tab.js_heap_used) ? tab.js_heap_used : null;
    if (!system.hasFootprint) return heap == null ? null : { tab, heap, pid: null, source: 'js-heap', bytes: heap, limit: JS_HEAP_LIMIT_BYTES };
    if (!known) { logOnce(s, tab.tab_id, `tab guard: tab ${tab.tab_id}: the process list could not be read - nothing done`); return null; }
    if (!Number.isFinite(tab.process_time)) { logOnce(s, tab.tab_id, `tab guard: tab ${tab.tab_id}: no CPU time from the extension - nothing done`); return null; }
    const m = matchRenderer(known.before, known.after, tab.process_time);
    if (m.ambiguous) { logOnce(s, tab.tab_id, `tab guard: tab ${tab.tab_id} fits ${m.ambiguous.length} renderers (${m.ambiguous.join(', ')}) - nothing done`); return null; }
    if (!m.pid) { logOnce(s, tab.tab_id, `tab guard: tab ${tab.tab_id} fits no known renderer - nothing done`); return null; }
    if (round.slow) { logOnce(s, tab.tab_id, `tab guard: tab ${tab.tab_id} waits until the next look (a footprint reading before it timed out)`); return null; }
    const r = await readFp(m.pid);
    if (r.busy) { logOnce(s, tab.tab_id, `tab guard: tab ${tab.tab_id} waits until the next look (a footprint reading is still under way)`); return null; }
    if (r.timedOut) {
      round.slow = true;
      logOnce(s, tab.tab_id, `tab guard: the footprint of renderer ${m.pid} (tab ${tab.tab_id}) did not answer within ${r.ms / 1000} s - nothing done`);
      return null;
    }
    if (r.bytes == null) { logOnce(s, tab.tab_id, `tab guard: the footprint of renderer ${m.pid} (tab ${tab.tab_id}) could not be read - nothing done`); return null; }
    s.logged.delete(tab.tab_id);
    return { tab, heap, pid: m.pid, source: 'footprint', bytes: r.bytes, limit: TAB_LIMIT_BYTES };
  }

  /** One look at one lane. Resolves when done; never rejects. */
  async function check(lane) {
    const s = stateOf(lane);
    if (!s.active || s.busy || s.unsupported || !ready(lane)) return;
    s.busy = true;
    try {
      const before = system.hasFootprint ? await system.readProcesses() : null;
      let answer;
      try { answer = await send(lane, 'tab_metrics', {}, 12000); } catch (e) {
        // An older extension has no such method; any other failure is tried again at the next look (one line per run of failures).
        if (/Unknown method/i.test(String(e?.message || e?.svar?.error || ''))) { s.unsupported = true; log('tab guard: this extension does not know tab_metrics - off for this session'); }
        else if (!s.failing) log(`tab guard: the extension did not answer (${oneLine(e?.message, 80)})`);
        s.failing = true;
        return;
      }
      s.failing = false;
      if (!answer || !Array.isArray(answer.tabs)) return;
      const tabs = answer.tabs.filter((t) => t && Number.isInteger(t.tab_id));
      if (!tabs.length) { s.active = false; return; }   // no tabs: nothing to look at until the next call
      const after = system.hasFootprint ? await system.readProcesses() : null;
      const known = before != null && after != null ? { before: parseRenderers(before), after: parseRenderers(after) } : null;
      // Chrome runs and no process of it is recognised as a renderer: the name rule is out of date, and nothing is closed on memory.
      if (known && !known.after.length && countBrowserProcesses(after) > 0) {
        if (!noRendererLogged) { noRendererLogged = true; log('tab guard: a Chromium browser is running, but no renderer process is recognised in the process list - nothing is closed on memory'); }
      } else if (known && known.after.length) noRendererLogged = false;

      // One tab after the other (never all at once): the footprint readings are one at a time (readFp).
      const round = { slow: false };
      const gauged = [];
      for (const tab of tabs) { const v = await gauge(s, tab, known, round); if (v) gauged.push(v); }

      let over = gauged.filter((v) => v.bytes > v.limit);
      // Two tabs of the session in one renderer: the renderer is over, and the one with the most JavaScript heap is closed first
      // (the next look sees whether that was enough).
      over = over.filter((v) => !v.pid || !over.some((w) => w !== v && w.pid === v.pid &&
        ((w.heap ?? 0) > (v.heap ?? 0) || ((w.heap ?? 0) === (v.heap ?? 0) && w.tab.tab_id < v.tab.tab_id))));
      // A tab that could not be gauged this look is not known this look: what is known about it stays (else a "Leave site?" tab whose
      // metrics stall every other look is tried and noted again every second look). Forgotten: gauged and not over, or gone.
      const forget = (id) => !over.some((v) => v.tab.tab_id === id) &&
        (gauged.some((v) => v.tab.tab_id === id) || !tabs.some((t) => t.tab_id === id));
      for (const id of [...s.gaveUp]) if (forget(id)) s.gaveUp.delete(id);
      for (const id of [...s.sharedSaid]) if (forget(id)) s.sharedSaid.delete(id);
      // A renderer where a tab was closed earlier: forgotten when it is gone or has fallen under the limit; while it stays over, no
      // more tabs are closed in it (the memory may belong to another tab - one that is not ours - and ours would be closed for it).
      if (s.closedPids.size) {
        const overPids = new Set(over.map((v) => v.pid).filter(Boolean));
        for (const pid of [...s.closedPids.keys()]) {
          if (!known) continue;   // the process list could not be read this time: what is known stays
          if (!known.after.some((r) => r.pid === pid)) { s.closedPids.delete(pid); continue; }
          if (overPids.has(pid) || round.slow) continue;
          const r = await readFp(pid);
          if (r.busy || r.timedOut) continue;   // not known this time: what is known stays
          if (r.bytes == null || r.bytes <= TAB_LIMIT_BYTES) s.closedPids.delete(pid);
        }
      }
      for (const v of over) {
        if (v.pid && s.closedPids.has(v.pid)) {
          if (!s.sharedSaid.has(v.tab.tab_id)) {
            s.sharedSaid.add(v.tab.tab_id);
            s.notes.push({ tabId: v.tab.tab_id, title: oneLine(v.tab.title, 80), address: plainAddress(v.tab.url), bytes: v.bytes, limit: v.limit,
              source: v.source, state: 'shared', closedTab: s.closedPids.get(v.pid) });
            log(`tab guard: tab ${v.tab.tab_id} (${hostOnly(v.tab.url)}) is in renderer ${v.pid}, still over ${gb(v.limit)} GB after tab ${s.closedPids.get(v.pid)} was closed in it - not closed`);
          }
          continue;
        }
        if (!s.gaveUp.has(v.tab.tab_id)) await closeTab(lane, s, v);
      }
    } catch (e) {
      log(`tab guard: ${oneLine(e?.message, 120)}`);
    } finally {
      s.busy = false;
    }
  }

  async function checkAll() { for (const lane of lanes()) await check(lane); }

  return {
    check,
    checkAll,
    /** A tool call has run on the lane: the session has tabs, so from now on it is looked at (the timer starts with the first call). */
    noteCall(lane) {
      stateOf(lane).active = true;
      if (!timer) {
        timer = setTimer(() => { checkAll().catch(() => {}); }, intervalMs);
        timer.unref?.();
      }
    },
    /** Puts what the guard did on the answer the agent gets next. A close under way is repeated until it has ended; the end is said once. */
    withNote(lane, answer) {
      const s = states.get(lane);
      if (!s || !s.notes.length) return answer;
      if (!Array.isArray(answer.content)) answer.content = [];
      for (const post of [...s.notes]) {
        answer.content.push({ type: 'text', text: '\n' + describe(post) });
        if (post.state === 'closing') post.told = true;
        else s.notes.splice(s.notes.indexOf(post), 1);
      }
      return answer;
    },
    stop() { if (timer) { clearTimer(timer); timer = null; } },
  };
}
