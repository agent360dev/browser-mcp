/**
 * 1.37 (row 2.5c): browser_download. Measured first (fund/6-2.5c-maaling-2), then built; this file holds the build to what was measured.
 *
 * Three layers, none of which starts a browser:
 *  1. extension/background.js in the house's VM harness with a FAKE Chrome: the rule that takes or continues a response (status, type, attachment, <a download>),
 *     the 1 MB pieces, the order of the commands after the last piece (IO.close, Page.stopLoading, Fetch.disable), the cap, data: and blob: (a blob is never read
 *     whole), the refusals with their own codes, the armed state, the read lock and the hooks (detach, stop all agents, the server's abort).
 *  2. extension/offscreen.js: the piece handed to the socket, and the wait while more than 4 MB sit in the socket's queue.
 *  3. the REAL server (mcp-server/index.js as an MCP server over stdio) with a fake extension over a WebSocket: the file is written by the server,
 *     hashed in arrival order, put at its path only when whole, named safely, and every refusal leaves no file.
 * What none of it can show is a real Chrome. The numbers behind the design (memory flat at 100 MB, what Chrome pauses and what it does not, the hang
 * without Page.stopLoading) were measured in fund/6-2.5c-maaling-2 and are only quoted here.
 */
import { test, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, existsSync, mkdirSync, writeFileSync, symlinkSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, basename, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import * as nodeFs from 'node:fs';
import { startServer, nytHjem } from './hjaelp/aegte-server.mjs';
import { indlaesUdvidelse, OFFSCREEN_AFSENDER, ROD } from './hjaelp/udvidelses-sele.mjs';
import { lavHarness, fyldViaKort } from './hjaelp/hemmelig-sele.mjs';
import { TOOLS } from '../mcp-server/tools.js';
import * as downloadModule from '../mcp-server/download.js';
import { valider, koerTrin, byggSvar } from '../mcp-server/batch.js';

const WebSocket = createRequire(new URL('../mcp-server/package.json', import.meta.url))('ws');
const vent = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (b) => createHash('sha256').update(b).digest('hex');
const ren = (x) => JSON.parse(JSON.stringify(x));
const LAES = (f) => readFileSync(join(ROD, f), 'utf8');

async function venteTil(fn, ms = 5000, hvad = 'betingelsen') {
  const slut = Date.now() + ms;
  for (;;) {
    if (await fn()) return;
    if (Date.now() > slut) throw new Error(`${hvad} blev ikke opfyldt inden for ${ms} ms`);
    await vent(5);
  }
}

// ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
// 1. The service worker (extension/background.js) against a fake Chrome
// ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════

const PORT = 9301;
const ID = 'dl-0123456789ab';
const TAB_ID = 5;
const MB = 1048576;

/** A fake Chrome with one tab. `paused` says what the page does when it is navigated or clicked: the responses Chrome pauses, in order. */
function sele({ url = 'https://x.dk/side', paused = [], stykker = [], sendSvar = null, ekstra = {}, tomAttr = true, klik = 'pauset', hovedRamme = null } = {}) {
  const cdp = [];
  const beskeder = [];
  const faner = new Map([[TAB_ID, { id: TAB_ID, url, title: 'Siden', windowId: 1, active: true }]]);
  let koblet = true;
  let u = null;
  const log = () => cdp.map((c) => c.metode);
  // Chrome pauses the responses one at a time: the next one comes when the extension has answered the one before.
  const afspil = async () => {
    for (let i = 0; i < paused.length; i++) {
      const r = paused[i];
      const rid = r.requestId || `req-${i + 1}`;
      await u.fyr('debugger.onEvent', { tabId: TAB_ID }, 'Fetch.requestPaused', {
        requestId: rid, resourceType: 'Document', request: { url: r.url || 'https://x.dk/fil.bin', method: 'GET' }, ...(r.frameId ? { frameId: r.frameId } : {}),
        ...(r.redirectedRequestId ? { redirectedRequestId: r.redirectedRequestId } : {}),
        responseStatusCode: r.status ?? 200, responseHeaders: r.headers || [],
        ...(r.responseErrorReason ? { responseErrorReason: r.responseErrorReason } : {}) });
      await venteTil(() => cdp.some((c) => c.p?.requestId === rid && /^Fetch\.(continue|take|fail)/.test(c.metode)), 3000, `svar paa pauset svar ${rid}`);
      if (r.efter) await r.efter();
    }
  };
  const svarCdp = (maal, metode, p) => {
    cdp.push({ t: Date.now(), metode, p: ren(p || {}), tabId: maal?.tabId });
    if (ekstra.cdp) { const x = ekstra.cdp(metode, p, maal); if (x !== undefined) return x; }
    if (metode === 'Page.navigate') { afspil().catch(() => {}); return ekstra.navigate ? ekstra.navigate(p) : { frameId: 'f1' }; }
    if (metode === 'Page.getFrameTree') return hovedRamme ? { frameTree: { frame: { id: hovedRamme, url } } } : {};
    if (metode === 'Fetch.takeResponseBodyAsStream') return { stream: 'stream-1' };
    if (metode === 'IO.read') {
      const s = stykker.shift();
      if (typeof s === 'function') return s(p);
      return s || { data: '', base64Encoded: true, eof: true };
    }
    return {};
  };
  u = indlaesUdvidelse({ svar: {
    'debugger.attach': () => { koblet = true; },
    'debugger.detach': () => { koblet = false; },
    'debugger.getTargets': () => [...faner.keys()].map((tabId) => ({ tabId, attached: koblet })),
    'tabs.get': (id) => { const t = faner.get(id); if (!t) throw new Error(`No tab with id: ${id}.`); return t; },
    'tabs.group': 77,
    'debugger.sendCommand': svarCdp,
    'runtime.sendMessage': (m) => { beskeder.push(ren(m)); if (m?.type === 'bmcp_dl_chunk') return sendSvar ? sendSvar(m) : { ok: true }; return undefined; },
  } });
  const live = (udtryk) => vm.runInContext(udtryk, u.ctx);
  u.hent('sessions').set(PORT, { tabIds: new Set([TAB_ID]), activeTabId: TAB_ID, groupId: 11, label: 'Claude 1', color: 'blue', gen: 'g-1', faneGen: new Map() });
  // The element lookup and the click are the click tool's own business (measured elsewhere); here a click is what `klik` says it causes.
  u.ctx.dlAttr = async () => {
    if (typeof tomAttr === 'function') return tomAttr();
    if (typeof tomAttr === 'string') return { navn: tomAttr, href: paused[0]?.url || 'https://x.dk/fil.bin' };
    return tomAttr === true ? null : tomAttr;
  };
  u.ctx.dlKlik = async () => {
    if (typeof klik === 'function') return klik(u, () => afspil().catch(() => {}));
    if (klik === 'pauset') { afspil().catch(() => {}); return { ok: true, landed: true }; }
    return { ok: true, landed: true };
  };
  const s = {
    u, cdp, beskeder, faner, live, log,
    kald: (p = {}) => u.hent('dispatch')(PORT, 'download', { id: ID, timeout_ms: 1000, ...p }).then(ren),
    url: (p = {}) => s.kald({ url: 'https://x.dk/fil.bin', ...p }),
    sel: (p = {}) => s.kald({ selector: 'text=Download', ...p }),
    af: (metode) => cdp.filter((c) => c.metode === metode),
    chunks: () => beskeder.filter((m) => m?.type === 'bmcp_dl_chunk'),
    aktiv: () => live('download !== null'),
  };
  return s;
}

const ATTACH = [{ name: 'Content-Disposition', value: 'attachment; filename="rapport.pdf"' }, { name: 'Content-Type', value: 'application/pdf' }];
const b64 = (t) => Buffer.from(t).toString('base64');

// ── the rule ──

test('the rule: a 2xx response is taken when Chrome saves it itself, or when it is the tab\'s own file; a click that ends in a page, every 3xx, 204 and 205 go on at once', async () => {
  const typ = (t) => [{ name: 'content-type', value: t }];
  const reglen = [
    // [mode, status, headers, attr, tages, hvorfor]   mode: 'url' = «Save link as», 'klik' = a click on the element
    ['url', 200, ATTACH, null, true, 'attachment'],
    ['url', 200, [{ name: 'Content-Disposition', value: 'inline; filename=a.bin' }, ...typ('application/octet-stream')], null, true, 'inline + octet-stream is downloaded by Chrome (measured)'],
    ['url', 200, typ('application/zip'), null, true, 'a type Chrome does not show'],
    ['url', 200, typ('text/csv; charset=utf-8'), null, true, 'csv'],
    ['url', 206, [...typ('application/zip'), { name: 'Content-Range', value: 'bytes 0-0/1' }], null, true, 'a 206 that is the whole file'],
    ['url', 200, typ('application/pdf'), null, true, 'by address a PDF is saved, as «Save link as» saves it'],
    ['url', 200, typ('image/png'), null, true, 'by address an image is saved'],
    ['url', 200, typ('application/json'), null, true, 'by address json is saved'],
    ['url', 200, typ('text/plain'), null, true, 'by address plain text is saved'],
    ['url', 200, typ('text/html; charset=utf-8'), null, true, 'by address a page is saved (the response, as «Save link as» saves it)'],
    ['url', 200, [], null, true, 'by address a response with no type is saved too'],
    ['url', 301, ATTACH, null, false, 'a redirect is never taken, even with a body header'],
    ['url', 302, typ('application/pdf'), null, false, '302'],
    ['url', 303, typ('application/zip'), null, false, '303'],
    ['url', 307, typ('application/pdf'), null, false, '307'],
    ['url', 304, typ('application/zip'), null, false, '304'],
    ['url', 204, typ('application/pdf'), null, false, '204 has no body'],
    ['url', 205, typ('application/pdf'), null, false, '205 has no body'],
    ['url', 404, typ('application/pdf'), null, false, 'an error page is not a file'],
    ['url', 500, ATTACH, null, false, '500'],
    ['klik', 200, ATTACH, null, true, 'attachment'],
    ['klik', 200, [{ name: 'Content-Disposition', value: 'inline; filename=a.bin' }, ...typ('application/octet-stream')], null, true, 'inline + octet-stream'],
    ['klik', 200, typ('application/zip'), null, true, 'a type Chrome does not show'],
    ['klik', 200, typ('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'), null, true, 'xlsx'],
    ['klik', 206, [...typ('application/zip'), { name: 'Content-Range', value: 'bytes 0-0/1' }], null, true, 'a 206 that is the whole file'],
    ['klik', 200, typ('application/pdf'), null, true, 'a click that opens a PDF in the tab saves the PDF, as the person would from the viewer'],
    ['klik', 200, typ('image/png'), null, true, 'a click that opens an image'],
    ['klik', 200, typ('application/json'), null, true, 'a click that opens json'],
    ['klik', 200, typ('text/plain; charset=utf-8'), null, true, 'a click that opens plain text'],
    ['klik', 200, typ('application/xml'), null, true, 'a click that opens xml'],
    ['klik', 200, typ('text/html; charset=utf-8'), null, false, 'a click that ends in a page is a navigation, not a download'],
    ['klik', 200, typ('application/xhtml+xml'), null, false, 'xhtml is a page'],
    ['klik', 200, [], null, false, 'no type: Chrome sniffs, a click that ends there is a page'],
    ['klik', 200, typ('text/html'), '', true, '<a download> takes its matching response whatever the media type (an empty attribute counts)'],
    ['klik', 200, typ('text/html'), 'x.html', true, '<a download="x.html">'],
    ['klik', 301, ATTACH, null, false, 'a redirect is never taken'],
    ['klik', 307, typ('application/pdf'), null, false, '307'],
    ['klik', 204, typ('application/pdf'), null, false, '204 has no body'],
    ['klik', 404, typ('application/pdf'), null, false, 'an error page is not a file'],
  ];
  for (const [mode, status, headers, attr, tages, hvorfor] of reglen) {
    const h = sele({ paused: [{ status, headers }], stykker: [{ data: b64('x'), base64Encoded: true, eof: true }], tomAttr: attr });
    const svar = await (mode === 'url' ? h.url() : h.sel());
    const tog = h.af('Fetch.takeResponseBodyAsStream').length === 1;
    const navn = `${mode} ${status} ${JSON.stringify(headers.map((x) => x.value))} attr=${attr}`;
    assert.equal(tog, tages, `${navn}: ${hvorfor}. Answer: ${JSON.stringify(svar)}`);
    if (!tages) assert.equal(h.af(mode === 'url' && status >= 400 ? 'Fetch.failRequest' : 'Fetch.continueResponse').length, 1, `${navn}: the response must be answered (dropped for an error by url, else continued), not left paused`);
    assert.equal(h.af('Fetch.disable').length, 1, `${navn}: Fetch must be switched off at the end`);
    if (tages) assert.equal(svar.ok, true, `${navn}: ${JSON.stringify(svar)}`);
  }
});

test('by address a PDF, an image and a page are saved whole with their own type; by click a PDF is saved and a page is no-download', async () => {
  const ct = (t) => [{ name: 'content-type', value: t }];
  // url -> PDF
  let h = sele({ paused: [{ status: 200, headers: ct('application/pdf'), url: 'https://x.dk/doc/aarsrapport.pdf' }], stykker: [{ data: b64('%PDF-1.7'), base64Encoded: true, eof: true }] });
  let svar = await h.url({ url: 'https://x.dk/doc/aarsrapport.pdf' });
  assert.deepEqual([svar.ok, svar.filename, svar.content_type, svar.bytes, svar.source], [true, 'aarsrapport.pdf', 'application/pdf', 8, 'response'], JSON.stringify(svar));
  assert.deepEqual(h.chunks().map((x) => [x.data, x.end]), [[b64('%PDF-1.7'), 'eof']]);
  // url -> HTML page
  h = sele({ paused: [{ status: 200, headers: ct('text/html; charset=utf-8'), url: 'https://x.dk/side.html' }], stykker: [{ data: b64('<html>hej</html>'), base64Encoded: true, eof: true }] });
  svar = await h.url({ url: 'https://x.dk/side.html' });
  assert.deepEqual([svar.ok, svar.filename, svar.content_type, svar.bytes], [true, 'side.html', 'text/html', 16], JSON.stringify(svar));
  const l = h.log();
  assert.ok(l.lastIndexOf('IO.close') < l.lastIndexOf('Page.stopLoading') && l.lastIndexOf('Page.stopLoading') < l.lastIndexOf('Fetch.disable'), 'a saved page is cleaned up like any taken response: ' + l.join(' > '));
  // url -> a redirect, and the page at the end
  h = sele({ paused: [{ status: 302, headers: [{ name: 'Location', value: '/ny' }] }, { status: 200, headers: ct('text/html'), url: 'https://x.dk/ny' }], stykker: [{ data: b64('ny'), base64Encoded: true, eof: true }] });
  svar = await h.url();
  assert.deepEqual([svar.ok, svar.bytes, svar.filename], [true, 2, 'ny'], JSON.stringify(svar));
  assert.deepEqual(h.log().filter((m) => /^Fetch\.(continueResponse|take)/.test(m)), ['Fetch.continueResponse', 'Fetch.takeResponseBodyAsStream']);
  // click -> PDF
  h = sele({ paused: [{ status: 200, headers: ct('application/pdf'), url: 'https://x.dk/doc/faktura.pdf' }], stykker: [{ data: b64('%PDF-1.4'), base64Encoded: true, eof: true }] });
  svar = await h.sel();
  assert.deepEqual([svar.ok, svar.filename, svar.content_type, svar.bytes], [true, 'faktura.pdf', 'application/pdf', 8], JSON.stringify(svar));
  // click -> HTML page: a navigation, not a download; the response is let go and nothing is stopped
  h = sele({ paused: [{ status: 200, headers: ct('text/html; charset=utf-8'), url: 'https://x.dk/andensiden' }], stykker: [{ data: b64('x'), base64Encoded: true, eof: true }] });
  svar = await h.sel();
  assert.deepEqual([svar.error, svar.status, svar.content_type], ['no-download', 200, 'text/html'], JSON.stringify(svar));
  assert.match(svar.note, /a click that opens a page is a navigation, not a file/);
  assert.equal(h.chunks().length, 0);
  assert.equal(h.af('Page.stopLoading').length, 0);
});

test('only the tab\'s own navigation counts as a file Chrome would show: a PDF or a page in another frame goes on, an attachment in any frame is still taken', async () => {
  const ct = (t) => [{ name: 'content-type', value: t }];
  const data = [{ data: b64('x'), base64Encoded: true, eof: true }];
  for (const mode of ['url', 'klik']) {
    const kald = (h) => (mode === 'url' ? h.url() : h.sel());
    // another frame answers first with a PDF (an ad, a preview), then the tab's own navigation does
    let h = sele({ hovedRamme: 'main-1', paused: [{ status: 200, headers: ct('application/pdf'), frameId: 'ifr-9' }, { status: 200, headers: ct('application/pdf'), frameId: 'main-1' }], stykker: [...data] });
    let svar = await kald(h);
    assert.equal(svar.ok, true, `${mode}: ${JSON.stringify(svar)}`);
    assert.deepEqual(h.log().filter((m) => /^Fetch\.(continueResponse|take)/.test(m)), ['Fetch.continueResponse', 'Fetch.takeResponseBodyAsStream'], `${mode}: the other frame's file was taken`);
    assert.equal(h.af('Page.getFrameTree').length, 1, `${mode}: the main frame is asked for once`);
    // a page in another frame, then the main frame's attachment
    h = sele({ hovedRamme: 'main-1', paused: [{ status: 200, headers: ct('text/html'), frameId: 'ifr-9' }, { status: 200, headers: ATTACH, frameId: 'main-1' }], stykker: [...data] });
    svar = await kald(h);
    assert.equal(svar.ok, true, `${mode}: ${JSON.stringify(svar)}`);
    assert.deepEqual(h.log().filter((m) => /^Fetch\.(continueResponse|take)/.test(m)), ['Fetch.continueResponse', 'Fetch.takeResponseBodyAsStream'], `${mode}: a page in another frame was taken`);
    // an attachment is what Chrome saves by itself, in any frame (a hidden iframe is a common way to start a download)
    h = sele({ hovedRamme: 'main-1', paused: [{ status: 200, headers: ATTACH, frameId: 'ifr-9' }], stykker: [...data] });
    svar = await kald(h);
    assert.equal(svar.ok, true, `${mode}: an attachment in an iframe: ${JSON.stringify(svar)}`);
    // so is a type Chrome does not show, with no Content-Disposition at all
    h = sele({ hovedRamme: 'main-1', paused: [{ status: 200, headers: ct('application/zip'), frameId: 'ifr-9' }], stykker: [...data] });
    svar = await kald(h);
    assert.equal(svar.ok, true, `${mode}: a zip in an iframe: ${JSON.stringify(svar)}`);
  }
  // the main frame is not known (no answer) or the event carries no frame: nothing is held back for that reason
  let h = sele({ ekstra: { cdp: (m) => { if (m === 'Page.getFrameTree') throw new Error('no answer'); } }, paused: [{ status: 200, headers: ct('application/pdf'), frameId: 'ifr-9' }], stykker: [...data] });
  let svar = await h.url();
  assert.equal(svar.ok, true, JSON.stringify(svar));
  h = sele({ hovedRamme: 'main-1', paused: [{ status: 200, headers: ct('application/pdf') }], stykker: [...data] });
  svar = await h.sel();
  assert.equal(svar.ok, true, JSON.stringify(svar));
});

test('a redirect chain: every hop is its own paused response, each continued, and the file at the end is taken', async () => {
  const h = sele({ paused: [
    { status: 302, headers: [{ name: 'Location', value: '/a' }] },
    { status: 303, headers: [{ name: 'Location', value: '/b' }] },
    { status: 200, headers: ATTACH },
  ], stykker: [{ data: b64('PDF!'), base64Encoded: true, eof: true }] });
  const svar = await h.url();
  assert.equal(svar.ok, true, JSON.stringify(svar));
  assert.deepEqual(h.log().filter((m) => /^Fetch\.(continueResponse|take)/.test(m)), ['Fetch.continueResponse', 'Fetch.continueResponse', 'Fetch.takeResponseBodyAsStream']);
  assert.equal(svar.filename, 'rapport.pdf');
  assert.equal(svar.content_type, 'application/pdf');
});

test('R3-S4: an inline PDF in another frame is not described as an HTML page', async () => {
  const h = sele({ hovedRamme: 'main', paused: [{ frameId: 'side', headers: [{ name: 'Content-Type', value: 'application/pdf' }] }] });
  const result = await h.sel();
  assert.equal(result.error, 'no-download');
  assert.match(result.note, /200 application\/pdf/);
  assert.doesNotMatch(result.note, /a click that opens a page/);
});

test('D5: an anchor download skips an unrelated subframe and follows its own redirect', async () => {
  const href = 'https://x.dk/export';
  const headers = [{ name: 'Content-Type', value: 'text/html' }];
  const h = sele({ hovedRamme: 'main', tomAttr: { navn: 'report.html', href }, paused: [
    { url: 'https://x.dk/preview', frameId: 'side', headers },
    { url: href, frameId: 'download', status: 302, headers: [{ name: 'Location', value: '/report' }] },
    { url: 'https://x.dk/report', frameId: 'download', redirectedRequestId: 'req-2', headers },
  ], stykker: [{ data: b64('report'), base64Encoded: true, eof: true }] });
  const result = await h.sel();
  assert.equal(result.ok, true);
  assert.deepEqual(h.af('Fetch.takeResponseBodyAsStream').map((x) => x.p.requestId), ['req-3']);
  assert.equal(result.filename, 'report.html');
});

test('D7: anchor lookup finishes or reaches the deadline before Fetch is enabled', async () => {
  let resume;
  const h = sele({ tomAttr: () => new Promise((ok) => { resume = ok; }), paused: [{ headers: ATTACH }] });
  const result = h.sel();
  await venteTil(() => resume);
  const armed = h.af('Fetch.enable').length;
  resume(null);
  assert.equal((await result).ok, true);
  assert.equal(armed, 0, 'Fetch was enabled during the anchor lookup');

  const pending = sele({ tomAttr: () => new Promise(() => {}) });
  const timeout = await pending.sel();
  assert.equal(timeout.sent, false);
  assert.equal(pending.af('Fetch.enable').length, 0);
});

test('D12 / M7: an attempted Fetch.enable is undone even when Chrome rejects it or times out', async () => {
  const mock = (answer) => sele({ ekstra: { cdp: (method) => {
    if (method === 'Fetch.enable') return answer();
  } } });
  const cases = [
    () => Promise.reject(new Error('Fetch did not acknowledge enable')),
    () => new Promise(() => {}),
  ];
  const check = async (h) => {
    h.live('DL').pauseFristMs = 35;
    assert.equal((await h.url()).ok, false);
    assert.equal(h.af('Fetch.enable').length, 1);
    assert.equal(h.af('Fetch.disable').length, 1);
  };
  for (const answer of cases) await check(mock(answer));

  const mutant = mock(cases[0]);
  const source = mutant.u.hent('dlKoer').toString();
  const arm = 'd.armeret = true;';
  const mutated = source.replace(arm, '').replace("}, DL.pauseFristMs);", "}, DL.pauseFristMs); " + arm);
  assert.notEqual(mutated, source);
  mutant.u.ctx.dlKoer = vm.runInContext(`(${mutated})`, mutant.u.ctx);
  await assert.rejects(check(mutant), { code: 'ERR_ASSERTION', actual: 0, expected: 1 });
});

test('Fetch is armed for Document responses on THIS tab only, and only while the call waits', async () => {
  const h = sele({ paused: [{ status: 200, headers: ATTACH }], stykker: [{ data: b64('x'), eof: true, base64Encoded: true }] });
  assert.equal(h.af('Fetch.enable').length, 0, 'Fetch is on before any call');
  await h.url();
  const en = h.af('Fetch.enable');
  assert.equal(en.length, 1);
  assert.deepEqual(en[0].p, { patterns: [{ resourceType: 'Document', requestStage: 'Response' }] });
  assert.ok(h.cdp.every((c) => c.tabId === TAB_ID), 'a command went to another tab');
  assert.equal(h.af('Fetch.disable').length, 1);
  assert.ok(h.log().indexOf('Fetch.enable') < h.log().indexOf('Page.navigate'), 'the page was navigated before Fetch was on');
  assert.ok(h.log().lastIndexOf('Fetch.disable') > h.log().indexOf('Fetch.takeResponseBodyAsStream'));
  assert.equal(h.aktiv(), false, 'the download is still registered after the call');
});

// ── the stream ──

test('pieces: IO.read asks for 1 MB, each piece goes to the server before the next is read, and the last one carries eof', async () => {
  const stykker = [
    { data: b64('AAAA'), base64Encoded: true, eof: false },
    { data: b64('BBBB'), base64Encoded: true, eof: false },
    { data: b64('CC'), base64Encoded: true, eof: true },
  ];
  const h = sele({ paused: [{ status: 200, headers: ATTACH }], stykker });
  const raekke = [];
  h.u.chrome.runtime.sendMessage = ((fn) => (m) => { if (m?.type === 'bmcp_dl_chunk') raekke.push(`send${m.seq}`); return fn(m); })(h.u.chrome.runtime.sendMessage);
  const cdpFoer = h.u.chrome.debugger.sendCommand;
  h.u.chrome.debugger.sendCommand = (maal, metode, p) => { if (metode === 'IO.read') raekke.push('read'); return cdpFoer(maal, metode, p); };
  const svar = await h.url();
  assert.equal(svar.ok, true, JSON.stringify(svar));
  assert.ok(h.af('IO.read').every((c) => c.p.size === MB && c.p.handle === 'stream-1'), 'IO.read is not 1 MB at a time');
  assert.deepEqual(raekke, ['read', 'send1', 'read', 'send2', 'read', 'send3'], 'a piece was not on its way to the server before the next one was read');
  const m = h.chunks();
  assert.deepEqual(m.map((x) => [x.seq, x.data, x.end]), [[1, b64('AAAA'), undefined], [2, b64('BBBB'), undefined], [3, b64('CC'), 'eof']]);
  assert.ok(m.every((x) => x.id === ID && x.port === PORT && x.gen === 'g-1'), 'a piece does not say which connection it belongs to');
  assert.equal(svar.bytes, 10);
});

test('after the last piece: IO.close, then Page.stopLoading (the tab hangs without it), then Fetch.disable - in that order', async () => {
  const h = sele({ paused: [{ status: 200, headers: ATTACH }], stykker: [{ data: b64('x'), base64Encoded: true, eof: true }] });
  const svar = await h.url();
  assert.equal(svar.ok, true);
  const l = h.log();
  const i = (m) => l.lastIndexOf(m);
  assert.ok(i('IO.read') < i('IO.close') && i('IO.close') < i('Page.stopLoading') && i('Page.stopLoading') < i('Fetch.disable'), l.join(' > '));
  assert.deepEqual(h.af('IO.close')[0].p, { handle: 'stream-1' });
});

test('a response that is NOT taken is not followed by Page.stopLoading (it would stop the page the person is looking at)', async () => {
  const h = sele({ paused: [{ status: 200, headers: [{ name: 'content-type', value: 'text/html' }] }] });
  const svar = await h.sel();
  assert.equal(svar.error, 'no-download', JSON.stringify(svar));
  assert.equal(h.af('Page.stopLoading').length, 0);
  assert.equal(h.af('IO.close').length, 0);
});

test('text that Chrome hands over as text (base64Encoded false) is turned into bytes before it goes on', async () => {
  const h = sele({ paused: [{ status: 200, headers: ATTACH }], stykker: [{ data: 'æøå', base64Encoded: false, eof: true }] });
  const svar = await h.url();
  assert.equal(svar.ok, true, JSON.stringify(svar));
  assert.equal(Buffer.from(h.chunks()[0].data, 'base64').toString('utf8'), 'æøå');
  assert.equal(svar.bytes, 6);
});

test('a server that does not keep up ends the download, and the stream is closed and Fetch switched off', async () => {
  const h = sele({ paused: [{ status: 200, headers: ATTACH }], stykker: [{ data: b64('A'), base64Encoded: true, eof: false }, { data: b64('B'), base64Encoded: true, eof: true }],
    sendSvar: () => ({ ok: false, error: 'server-not-keeping-up' }) });
  const svar = await h.url();
  assert.equal(svar.error, 'server-not-keeping-up', JSON.stringify(svar));
  assert.equal(h.chunks().length, 1, 'another piece was read after the first was refused');
  assert.ok(h.af('IO.close').length === 1 && h.af('Page.stopLoading').length === 1 && h.af('Fetch.disable').length === 1);
});

test('a bridge that is gone ends the download with connection-closed', async () => {
  const h = sele({ paused: [{ status: 200, headers: ATTACH }], stykker: [{ data: b64('A'), base64Encoded: true, eof: true }], sendSvar: () => { throw new Error('Could not establish connection'); } });
  const svar = await h.url();
  assert.equal(svar.error, 'connection-closed', JSON.stringify(svar));
});

// ── the cap ──

test('Content-Length over 100 MB: the response goes on, nothing is read, and the answer is honest about it', async () => {
  const h = sele({ paused: [{ status: 200, headers: [...ATTACH, { name: 'Content-Length', value: String(150 * MB) }] }] });
  const svar = await h.url();
  assert.equal(svar.error, 'download-too-large', JSON.stringify(svar));
  assert.equal(svar.bytes, 150 * MB);
  assert.equal(h.af('Fetch.takeResponseBodyAsStream').length, 0);
  assert.equal(h.af('Fetch.continueResponse').length, 1);
  assert.match(svar.note, /Chrome carries on with it itself/);
});

test('an unknown length is stopped AT the cap: the pieces already sent are abandoned and the stream is closed', async () => {
  const h = sele({ paused: [{ status: 200, headers: ATTACH }], stykker: [
    { data: b64('1234'), base64Encoded: true, eof: false }, { data: b64('5678'), base64Encoded: true, eof: false }, { data: b64('9'), base64Encoded: true, eof: true }] });
  h.live('DL').loft = 6;
  const svar = await h.url();
  assert.equal(svar.error, 'download-too-large', JSON.stringify(svar));
  assert.equal(h.chunks().length, 1, 'the piece that crossed the cap was sent');
  assert.ok(h.af('IO.close').length === 1 && h.af('Page.stopLoading').length === 1 && h.af('Fetch.disable').length === 1);
});

// ── the name ──

test('the name: filename* before filename before the stump of the address; <a download> only when the header has none', async () => {
  const tilfaelde = [
    [`attachment; filename="a.pdf"; filename*=UTF-8''%E2%82%AC%20rates.pdf`, 'https://x.dk/u/ignored.pdf', null, '€ rates.pdf', 'filename* wins over filename'],
    [`attachment; filename*=UTF-8''%e2%82%ac.txt; filename="b.txt"`, 'https://x.dk/u/i.pdf', null, '€.txt', 'order does not matter'],
    ['attachment; filename="a;b.txt"', 'https://x.dk/u/i.pdf', null, 'a;b.txt', 'a semicolon inside quotes'],
    ['attachment; filename="a\\"b.txt"', 'https://x.dk/u/i.pdf', null, 'a"b.txt', 'an escaped quote'],
    ['attachment; filename=plain.txt', 'https://x.dk/u/i.pdf', null, 'plain.txt', 'a bare token'],
    [`attachment; filename*=iso-8859-1''%E6%F8%E5.txt`, 'https://x.dk/u/i.pdf', null, 'æøå.txt', 'latin-1'],
    [`attachment; filename*=UTF-8''%ZZ.txt; filename="ok.txt"`, 'https://x.dk/u/i.pdf', null, 'ok.txt', 'a broken filename* falls back to filename'],
    ['attachment', 'https://x.dk/u/fra%20adressen.zip?x=1', null, 'fra adressen.zip', 'no name in the header: the stump of the address'],
    ['attachment', 'https://x.dk/u/fra-adressen.zip', 'valgt.zip', 'valgt.zip', 'no name in the header: the <a download> name before the stump'],
    ['attachment; filename="h.zip"', 'https://x.dk/u/a.zip', 'valgt.zip', 'h.zip', 'the header wins over <a download>'],
    [`attachment; filename="../../evil.bin"`, 'https://x.dk/u/a.zip', null, '../../evil.bin', 'the extension reports the raw name; the SERVER makes it safe (see the server tests)'],
  ];
  for (const [cd, url, attr, vent2, hvorfor] of tilfaelde) {
    const h = sele({ paused: [{ status: 200, url, headers: [{ name: 'Content-Disposition', value: cd }, { name: 'Content-Type', value: 'application/zip' }] }],
      stykker: [{ data: b64('x'), base64Encoded: true, eof: true }], tomAttr: attr });
    const svar = await (attr === null ? h.url() : h.sel());
    assert.equal(svar.filename, vent2, `${hvorfor}: ${JSON.stringify(svar)}`);
  }
});

// ── data: and blob: ──

// ── 1.37 review S1: a connection that dies mid-file looks to Chrome's stream like the end of the file ──

test('S1: fewer bytes than the Content-Length is download-incomplete, and the end is never sent', async () => {
  const h = sele({ paused: [{ status: 200, headers: [...ATTACH, { name: 'Content-Length', value: '10' }] }],
    stykker: [{ data: b64('abc'), base64Encoded: true, eof: false }, { data: '', base64Encoded: true, eof: true }] });
  const svar = await h.url();
  assert.deepEqual([svar.ok, svar.error], [false, 'download-incomplete'], JSON.stringify(svar));
  assert.ok(!h.chunks().some((c) => c.end === 'eof'), 'the server was told the file had arrived');
});

test('S1: the length is checked only when it describes the bytes the extension reads; otherwise the answer says length_checked false', async () => {
  const faelde = [
    // [headers beside ATTACH, checked]
    [[{ name: 'Content-Length', value: '3' }], true],
    [[{ name: 'Content-Length', value: '3' }, { name: 'Content-Encoding', value: 'identity' }], true],
    [[{ name: 'Content-Length', value: '99' }, { name: 'Content-Encoding', value: 'gzip' }], false],   // the length is of the packed bytes
    [[{ name: 'Content-Length', value: '99' }, { name: 'Transfer-Encoding', value: 'chunked' }], false],   // chunked: Content-Length does not count
    [[{ name: 'Content-Length', value: '3, 3' }], false],
    [[], false],
  ];
  for (const [ekstra, tjekket] of faelde) {
    const h = sele({ paused: [{ status: 200, headers: [...ATTACH, ...ekstra] }], stykker: [{ data: b64('abc'), base64Encoded: true, eof: true }] });
    const svar = await h.url();
    assert.equal(svar.ok, true, `${JSON.stringify(ekstra)}: ${JSON.stringify(svar)}`);
    assert.equal(svar.length_checked, tjekket ? undefined : false, JSON.stringify(ekstra));
  }
});

test('data: comes from Page.downloadWillBegin, is decoded here, and goes on in pieces', async () => {
  const h = sele({ klik: (u) => { u.fyr('debugger.onEvent', { tabId: TAB_ID }, 'Page.downloadWillBegin', { guid: 'g', url: 'data:text/plain;base64,SGVsbG8gdmVyZGVu', suggestedFilename: 'hej.txt' }); return { ok: true, landed: true }; } });
  const svar = await h.sel();
  assert.equal(svar.ok, true, JSON.stringify(svar));
  assert.deepEqual([svar.source, svar.filename, svar.content_type, svar.bytes], ['data', 'hej.txt', 'text/plain', 12]);
  assert.equal(h.chunks().length, 1);
  assert.equal(Buffer.from(h.chunks()[0].data, 'base64').toString(), 'Hello verden');
  assert.equal(h.chunks()[0].end, 'eof');
  assert.equal(h.af('Page.stopLoading').length, 0, 'nothing was taken, so nothing is stopped');
  assert.equal(h.af('Fetch.disable').length, 1);
});

test('data: with percent-encoded text and a base64 payload that is percent-encoded', async () => {
  for (const [adresse, vaerdi] of [['data:text/csv;charset=utf-8,a%2Cb%0A1%2C2', 'a,b\n1,2'], ['data:,%C3%A6%C3%B8', 'æø'], ['data:text/plain;base64,SGVsbG8%3D', 'Hello'], ['data:application/octet-stream;base64,', '']]) {
    const h = sele({ klik: (u) => { u.fyr('debugger.onEvent', { tabId: TAB_ID }, 'Page.downloadWillBegin', { url: adresse, suggestedFilename: 'x' }); return { ok: true, landed: true }; } });
    const svar = await h.sel();
    assert.equal(svar.ok, true, `${adresse}: ${JSON.stringify(svar)}`);
    const alle = Buffer.concat(h.chunks().map((c) => Buffer.from(c.data || '', 'base64'))).toString('utf8');
    assert.equal(alle, vaerdi, adresse);
    assert.equal(h.chunks().at(-1).end, 'eof');
  }
});

test('data: over the cap is refused, and a data: address that is not base64 is refused', async () => {
  let h = sele({ klik: (u) => { u.fyr('debugger.onEvent', { tabId: TAB_ID }, 'Page.downloadWillBegin', { url: 'data:text/plain;base64,' + b64('0123456789') }); return { ok: true, landed: true }; } });
  h.live('DL').loft = 5;
  const large = await h.sel();
  assert.equal(large.error, 'download-too-large');
  assert.match(large.note, /Chrome saved its own copy/);
  assert.equal(h.chunks().length, 0);
  h = sele({ klik: (u) => { u.fyr('debugger.onEvent', { tabId: TAB_ID }, 'Page.downloadWillBegin', { url: 'data:text/plain;base64,@@@@' }); return { ok: true, landed: true }; } });
  assert.equal((await h.sel()).error, 'download-failed');
});

// d-F3: a click on <a download href=blob:|data:> that Chrome announces nothing about used to end as no-download.
test('a blob: or data: <a download> Chrome says nothing about is read from the link\'s own address, and the answer says so', async () => {
  let h = sele({ klik: 'intet', tomAttr: { navn: 'd.csv', href: 'data:text/csv,a%2Cb%0A' } });
  let svar = await h.sel({ timeout_ms: 5000 });
  assert.deepEqual([svar.ok, svar.source, svar.filename, svar.bytes, svar.from_link], [true, 'data', 'd.csv', 4, true], JSON.stringify(svar));

  h = sele({ klik: 'intet', tomAttr: { navn: 's.csv', href: 'blob:https://x.dk/abc' }, ekstra: { cdp: (metode, p) => {
    if (metode !== 'Runtime.evaluate') return undefined;
    if (/fetch\(/.test(p.expression)) return { result: { value: { ok: true, size: 3, type: 'text/csv' } } };
    return /readAsDataURL/.test(p.expression) ? { result: { value: b64('x,y') } } : {};
  } } });
  svar = await h.sel({ timeout_ms: 5000 });
  assert.deepEqual([svar.ok, svar.source, svar.filename, svar.from_link], [true, 'blob', 's.csv', true], JSON.stringify(svar));

  // A click that did not happen reads nothing.
  h = sele({ klik: () => ({ ok: false, error: 'covered' }), tomAttr: { navn: 'd.csv', href: 'data:text/csv,a' } });
  assert.equal((await h.sel({ timeout_ms: 5000 })).error, 'click-failed');
  assert.equal(h.chunks().length, 0);
});

test('no-download after a click says what to do about a file the page builds itself', async () => {
  const svar = await sele({ klik: 'intet' }).sel();
  assert.equal(svar.error, 'no-download', JSON.stringify(svar));
  assert.match(svar.note, /blob: or data:.*browser_execute_script/);
});

test('blob: is fetched inside the tab and read in 1 MB slices - NEVER the whole blob in one read', async () => {
  const stoerrelse = 2.5 * MB;
  const udtryk = [];
  const h = sele({ klik: (u) => { u.fyr('debugger.onEvent', { tabId: TAB_ID }, 'Page.downloadWillBegin', { url: 'blob:https://x.dk/abc', suggestedFilename: 'b.bin' }); return { ok: true, landed: true }; },
    ekstra: { cdp: (metode, p) => {
      if (metode !== 'Runtime.evaluate') return undefined;
      udtryk.push(p.expression);
      if (/fetch\(/.test(p.expression)) return { result: { value: { ok: true, size: stoerrelse, type: 'application/x-test' } } };
      if (/readAsDataURL/.test(p.expression)) return { result: { value: b64(`slice${udtryk.length}`) } };
      return {};
    } } });
  const svar = await h.sel();
  assert.equal(svar.ok, true, JSON.stringify(svar));
  const laes = udtryk.filter((e) => /readAsDataURL/.test(e));
  assert.equal(laes.length, 3, 'a 2.5 MB blob is three slices');
  assert.ok(laes.every((e) => /\.slice\(\d+, \d+\)/.test(e) && !/readAsDataURL\(window\[/.test(e)), 'a read took the whole blob');
  const grænser = laes.map((e) => /\.slice\((\d+), (\d+)\)/.exec(e).slice(1).map(Number));
  assert.deepEqual(grænser, [[0, MB], [MB, 2 * MB], [2 * MB, 3 * MB]]);
  assert.equal(svar.source, 'blob');
  assert.equal(svar.content_type, 'application/x-test');
  assert.equal(h.chunks().length, 3);
  assert.equal(h.chunks().at(-1).end, 'eof');
  assert.ok(udtryk.some((e) => /^delete window\[/.test(e)), 'the copy of the blob was left in the page');
});

test('a blob the page revoked at once cannot be read: blob-revoked, said honestly (Chrome saved it itself)', async () => {
  const h = sele({ klik: (u) => { u.fyr('debugger.onEvent', { tabId: TAB_ID }, 'Page.downloadWillBegin', { url: 'blob:https://x.dk/gone' }); return { ok: true, landed: true }; },
    ekstra: { cdp: (metode) => (metode === 'Runtime.evaluate' ? { result: { value: { ok: false } } } : undefined) } });
  const svar = await h.sel();
  assert.equal(svar.error, 'blob-revoked', JSON.stringify(svar));
  assert.match(svar.note, /saved the file itself/);
  assert.equal(h.chunks().length, 0);
});

test('a blob over the cap is refused from its size, before any slice is read', async () => {
  const h = sele({ klik: (u) => { u.fyr('debugger.onEvent', { tabId: TAB_ID }, 'Page.downloadWillBegin', { url: 'blob:https://x.dk/big' }); return { ok: true, landed: true }; },
    ekstra: { cdp: (metode, p) => (metode === 'Runtime.evaluate' && /fetch\(/.test(p.expression) ? { result: { value: { ok: true, size: 300 * MB, type: '' } } } : undefined) } });
  const svar = await h.sel();
  assert.equal(svar.error, 'download-too-large', JSON.stringify(svar));
  assert.equal(h.af('Runtime.evaluate').filter((c) => /readAsDataURL/.test(c.p.expression)).length, 0);
});

test('R4-Sc: an unusable blob size fails without claiming it is over the cap', async () => {
  const h = sele({ klik: (u) => {
    u.fyr('debugger.onEvent', { tabId: TAB_ID }, 'Page.downloadWillBegin', { url: 'blob:https://x.dk/item' });
    return { ok: true, landed: true };
  }, ekstra: { cdp: (method, p) => (method === 'Runtime.evaluate' && /fetch\(/.test(p.expression)
    ? { result: { value: { ok: true, size: null, type: '' } } } : undefined) } });
  const result = await h.sel();
  assert.equal(result.error, 'download-failed');
  assert.match(result.note, /usable blob size/);
  assert.doesNotMatch(result.note, /over the/);
  assert.equal(h.chunks().length, 0);
});

// ── <a download> ──

test('the element the tool clicks is looked up for an enclosing <a download>: its attribute is read at the point the click hits', async () => {
  const h = sele({ paused: [{ status: 200, headers: [{ name: 'content-type', value: 'text/html' }] }], stykker: [{ data: b64('x'), base64Encoded: true, eof: true }] });
  // The real lookup: resolveElement and debuggerEval are replaced, dlAttr itself is the real one.
  delete h.u.ctx.dlAttr;
  const kilde = LAES('extension/background.js');
  vm.runInContext(kilde.slice(kilde.indexOf('async function dlAttr('), kilde.indexOf('// What the call undoes at its end')), h.u.ctx);
  const set = [];
  h.u.ctx.resolveElement = async (tabId, sel) => { set.push([tabId, sel]); return { x: 41, y: 17, found: true }; };
  h.u.ctx.debuggerEval = async (tabId, udtryk) => { set.push(udtryk); return { navn: 'rapport.html', href: 'https://x.dk/fil.bin' }; };
  const svar = await h.sel({ selector: 'button:text(Save)' });
  assert.deepEqual(set[0], [TAB_ID, 'button:text(Save)']);
  assert.match(set[1], /elementFromPoint\(41, 17\)/);
  assert.match(set[1], /closest\('a\[download\]'\)/);
  assert.equal(h.af('Fetch.takeResponseBodyAsStream').length, 1, '<a download> did not make the response a download: ' + JSON.stringify(svar));
  assert.equal(svar.filename, 'rapport.html', 'the <a download> name is not used when the header has none');
});

// ── refusals ──

test('refusals with their own codes: no-download (with what was last seen), http-error, navigation-failed, download-not-captured, download-timeout', async () => {
  let h = sele({ paused: [{ status: 200, headers: [{ name: 'content-type', value: 'text/html' }] }] });
  let svar = await h.sel();
  assert.deepEqual([svar.error, svar.status, svar.content_type, svar.sent], ['no-download', 200, 'text/html', true], JSON.stringify(svar));
  assert.match(svar.note, /a click that opens a page is a navigation, not a file/);

  h = sele({ paused: [{ status: 204, headers: [{ name: 'content-type', value: 'application/pdf' }] }] });
  svar = await h.url();
  assert.deepEqual([svar.error, svar.status], ['no-download', 204], 'an address that answers 204 has no file: ' + JSON.stringify(svar));
  assert.doesNotMatch(svar.note, /navigation/);

  h = sele({ paused: [{ status: 404, headers: ATTACH }] });
  svar = await h.url();
  assert.deepEqual([svar.error, svar.status], ['http-error', 404], JSON.stringify(svar));
  assert.equal(h.af('Fetch.takeResponseBodyAsStream').length, 0);
  // d-F5: a url that answers 4xx/5xx must not move the agent's tab to the error page: the response is dropped, not let through.
  assert.deepEqual(h.af('Fetch.failRequest').map((c) => c.p), [{ requestId: 'req-1', errorReason: 'Aborted' }]);
  assert.equal(h.af('Fetch.continueResponse').length, 0, 'the 404 page was let into the tab');
  assert.match(svar.note, /stay on its page/);

  h = sele({ ekstra: { navigate: () => ({ frameId: 'f', errorText: 'net::ERR_NAME_NOT_RESOLVED' }) } });
  svar = await h.url();
  assert.equal(svar.error, 'navigation-failed', JSON.stringify(svar));
  assert.match(svar.note, /ERR_NAME_NOT_RESOLVED/);

  h = sele({ ekstra: { navigate: () => ({ frameId: 'f', errorText: 'net::ERR_ABORTED' }) } });
  svar = await h.url();
  assert.equal(svar.error, 'no-download', 'ERR_ABORTED is what a taken download or a stopped load gives, not a failed page: ' + JSON.stringify(svar));

  h = sele({ paused: [{ status: 200, responseErrorReason: 'ConnectionReset', headers: [] }] });
  svar = await h.url();
  assert.equal(svar.error, 'navigation-failed', JSON.stringify(svar));

  h = sele({ klik: (u) => { u.fyr('debugger.onEvent', { tabId: TAB_ID }, 'Page.downloadWillBegin', { url: 'https://x.dk/viewable.txt', suggestedFilename: 'v.txt' }); return { ok: true, landed: true }; } });
  svar = await h.sel();
  assert.equal(svar.error, 'download-not-captured', JSON.stringify(svar));
  assert.equal(h.chunks().length, 0);

  h = sele({ paused: [{ status: 200, headers: ATTACH }], stykker: [{ data: b64('A'), base64Encoded: true, eof: false }, () => new Promise(() => {})] });
  svar = await h.url();
  assert.equal(svar.error, 'download-timeout', JSON.stringify(svar));
  assert.match(svar.note, /1 bytes had come in/);
  assert.ok(h.af('IO.close').length === 1 && h.af('Page.stopLoading').length === 1 && h.af('Fetch.disable').length === 1, 'the stuck stream was not cleaned up: ' + h.log().join(' > '));
});

test('a download in a NEW tab: Chrome saves it itself and says nothing - download-new-tab, with the id of that tab', async () => {
  const h = sele({ klik: (u) => { setTimeout(() => u.fyr('tabs.onCreated', { id: 9, openerTabId: TAB_ID, windowId: 1, pendingUrl: 'https://x.dk/dl' }), 5); return { ok: true, landed: true }; } });
  h.live('DL').nyFaneMs = 60;
  const t0 = Date.now();
  const svar = await h.kald({ selector: 'text=Download', timeout_ms: 20000 });
  assert.equal(svar.error, 'download-new-tab', JSON.stringify(svar));
  assert.equal(svar.new_tab_id, 9);
  assert.match(svar.note, /new_tab_id in the answer is its id/, 'the note names a field that is not in the answer');
  assert.ok(Date.now() - t0 < 3000, 'the new tab was not answered until the time ran out');
  // a tab nobody here opened is none of its business
  const h2 = sele({ klik: (u) => { setTimeout(() => u.fyr('tabs.onCreated', { id: 10, openerTabId: 77, windowId: 1 }), 5); return { ok: true, landed: true }; } });
  h2.live('DL').nyFaneMs = 60;
  assert.equal((await h2.sel()).error, 'no-download');
});

test('a tab that is a browser page, no active tab, an open dialog and a second download are refused before anything is armed', async () => {
  let h = sele({ url: 'chrome://settings' });
  let svar = await h.sel();
  assert.equal(svar.error, 'page-not-downloadable', JSON.stringify(svar));
  assert.equal(h.af('Fetch.enable').length, 0);

  h = sele();
  h.live('sessions').get(PORT).activeTabId = null;
  svar = await h.sel();
  assert.equal(svar.error, 'no-active-tab', JSON.stringify(svar));
  assert.equal(h.af('Fetch.enable').length, 0);

  h = sele();
  h.live('dialogFaner').set(TAB_ID, { boks: { type: 'alert' } });
  svar = await h.sel();
  assert.equal(svar.error, 'dialog-open', JSON.stringify(svar));
  assert.equal(h.af('Fetch.enable').length, 0);

  h = sele({ paused: [{ status: 200, headers: ATTACH }], stykker: [() => new Promise(() => {})] });
  const foerste = h.kald({ url: 'https://x.dk/a.zip', timeout_ms: 1500 });
  await venteTil(() => h.aktiv());
  const andet = await h.kald({ url: 'https://x.dk/b.zip' });
  assert.equal(andet.error, 'download-running', JSON.stringify(andet));
  assert.equal(andet.sent, false);
  assert.equal(h.af('Fetch.enable').length, 1, 'the second call armed Fetch on top of the first');
  await foerste;
  for (const [p, hvad] of [[{}, 'neither'], [{ selector: 'a', url: 'https://x.dk/' }, 'both'], [{ url: 'ftp://x.dk/f' }, 'ftp'], [{ id: 'x y' }, 'a bad id']]) {
    const r = await sele().kald({ id: ID, ...p });
    assert.equal(r.error, 'invalid-argument', `${hvad}: ${JSON.stringify(r)}`);
  }
});

test('the click: one that did not happen is click-failed; one that went out and changed nothing keeps waiting; one after a taken response is not an error', async () => {
  let h = sele({ klik: () => ({ ok: false, error: 'Element not found: text=Download' }) });
  let svar = await h.sel();
  assert.deepEqual([svar.error, svar.sent], ['click-failed', false], JSON.stringify(svar));
  assert.match(svar.note, /Element not found/);

  h = sele({ klik: () => { throw new Error('Cannot interact with chrome:// pages'); } });
  svar = await h.sel();
  assert.equal(svar.error, 'click-failed', JSON.stringify(svar));

  h = sele({ klik: () => ({ ok: false, landed: false, note: 'nothing handled it' }) });
  svar = await h.sel();
  assert.equal(svar.error, 'no-download', 'a click that went out but showed no change must not end the wait as a failed click: ' + JSON.stringify(svar));

  h = sele({ klik: (u, afspil) => { afspil(); return { ok: false, landed: null, maybe_landed: true, error: 'x' }; }, paused: [{ status: 200, headers: ATTACH }], stykker: [{ data: b64('x'), base64Encoded: true, eof: true }] });
  svar = await h.sel();
  assert.equal(svar.ok, true, 'an uncertain click ended the wait: ' + JSON.stringify(svar));

  // the click's own settle step hangs after a taken response and then fails: that is not the answer
  h = sele({ klik: (u, afspil) => new Promise((ok, fejl) => { afspil(); setTimeout(() => fejl(new Error('CDP did not respond within 8000 ms: Runtime.evaluate')), 300); }),
    paused: [{ status: 200, headers: ATTACH }], stykker: [{ data: b64('x'), base64Encoded: true, eof: true }] });
  svar = await h.sel();
  assert.equal(svar.ok, true, 'a click that failed after the response was taken changed the answer: ' + JSON.stringify(svar));
  await vent(400);
});

// Measured in Chrome 26 Dec: the answer went out while the click behind it was still being checked in the page, and that check then took the target or
// the guard of the NEXT click - «could not be checked in the page» in 1 of 15 after a navigate, «the guard was gone» in 15 of 15 on the same page.
test('the answer waits until its own click has been checked, so the next click in the tab is not disturbed; a click that hangs is waited for at most 2 s', async () => {
  const fil = () => ({ paused: [{ status: 200, headers: ATTACH }], stykker: [{ data: b64('x'), base64Encoded: true, eof: true }] });
  let faerdig = false;
  let h = sele({ klik: (u, afspil) => new Promise((ok) => { afspil(); setTimeout(() => { faerdig = true; ok({ ok: true, landed: true }); }, 400); }), ...fil() });
  let svar = await h.sel({ timeout_ms: 5000 });
  assert.equal(svar.ok, true, JSON.stringify(svar));
  assert.equal(faerdig, true, 'the download answered while its own click was still running');
  assert.ok(h.log().includes('Page.stopLoading'), 'the taken request was not ended');
  assert.equal(h.aktiv(), false, 'the download still holds its place');

  // The click cannot be read back before the taken request has been ended: the clean-up comes first, then the wait.
  let ryddet = null;
  h = sele({ klik: (u, afspil) => new Promise((ok) => { afspil(); setTimeout(() => { ryddet = h.log().includes('Page.stopLoading'); ok({ ok: true, landed: true }); }, 400); }), ...fil() });
  await h.sel({ timeout_ms: 5000 });
  assert.equal(ryddet, true, 'the wait for the click came before the clean-up');

  h = sele({ klik: (u, afspil) => { afspil(); return new Promise(() => {}); }, ...fil() });
  const t = Date.now();
  svar = await h.sel({ timeout_ms: 5000 });
  const ms = Date.now() - t;
  assert.equal(svar.ok, true, JSON.stringify(svar));
  assert.ok(ms >= 1900 && ms < 4000, `a click that never answers held the download for ${ms} ms`);
  assert.equal(h.aktiv(), false, 'the download still holds its place');
});

// ── the hooks ──

test('the debugger letting go, a closed tab, «Stop all agents» and the server\'s abort each end the download with their own code, and nothing is left armed', async () => {
  const laang = () => ({ paused: [{ status: 200, headers: ATTACH }], stykker: [{ data: b64('A'), base64Encoded: true, eof: false }, () => new Promise(() => {})] });
  const udfald = [
    ['debugger-detached', (h) => h.u.fyr('debugger.onDetach', { tabId: TAB_ID }, 'canceled_by_user')],
    ['tab-closed', (h) => h.u.fyr('debugger.onDetach', { tabId: TAB_ID }, 'target_closed')],
    ['stopped-by-user', (h) => h.live('standsForhaandsarbejde')()],
    ['download-too-large', (h) => h.u.hent('dispatch')(PORT, 'download', { abort: true, id: ID, reason: 'download-too-large' })],
  ];
  for (const [kode, haendelse] of udfald) {
    const h = sele(laang());
    const kald = h.kald({ url: 'https://x.dk/a.zip', timeout_ms: 20000 });
    await venteTil(() => h.chunks().length === 1);
    await haendelse(h);
    const svar = await kald;
    assert.equal(svar.error, kode, JSON.stringify(svar));
    assert.equal(h.af('Fetch.disable').length, 1, `${kode}: Fetch was not switched off`);
    assert.equal(h.aktiv(), false);
  }
  // an abort for a download that is not running (or another id) changes nothing
  const h = sele({ paused: [{ status: 200, headers: ATTACH }], stykker: [{ data: b64('x'), base64Encoded: true, eof: true }] });
  assert.deepEqual(ren(await h.u.hent('dispatch')(PORT, 'download', { abort: true, id: ID })), { ok: true, running: false });
});

test('the armed state is kept in session storage while the call waits and removed after; a restarted worker switches Fetch off for the stored tab', async () => {
  const h = sele({ paused: [{ status: 200, headers: ATTACH }], stykker: [{ data: b64('x'), base64Encoded: true, eof: true }] });
  await h.url();
  const sat = h.u.optager.til('storage.session.set').map((c) => c.args[0]).filter((a) => Object.hasOwn(a, 'bmcpDownloadArmeret'));
  assert.equal(sat.length, 2, 'the armed state is not written and removed');
  assert.deepEqual([sat[0].bmcpDownloadArmeret?.tabId, sat[0].bmcpDownloadArmeret?.id, sat[1].bmcpDownloadArmeret], [TAB_ID, ID, null]);
  // the restart: the stored state names a tab
  const kommandoer = [];
  const u = indlaesUdvidelse({ svar: { 'storage.session.get': () => ({ bmcpDownloadArmeret: { id: ID, tabId: 12, siden: 1 } }), 'debugger.sendCommand': (maal, metode) => { kommandoer.push([maal.tabId, metode]); return {}; } } });
  await venteTil(() => kommandoer.length > 0);
  assert.deepEqual(kommandoer[0], [12, 'Fetch.disable']);
  await venteTil(() => u.optager.til('storage.session.set').some((c) => c.args[0].bmcpDownloadArmeret === null));
});

test('a paused response that Chrome never lets us answer has a hard deadline: Fetch is switched off and the call answers', async () => {
  const h = sele({ paused: [{ status: 200, headers: ATTACH }], ekstra: { cdp: (metode) => (metode === 'Fetch.takeResponseBodyAsStream' ? new Promise(() => {}) : undefined) } });
  h.live('DL').pauseFristMs = 80;
  const t0 = Date.now();
  const svar = await h.kald({ url: 'https://x.dk/a.zip', timeout_ms: 20000 });
  assert.equal(svar.error, 'download-failed', JSON.stringify(svar));
  assert.ok(Date.now() - t0 < 5000, 'the call waited for its own time instead of the deadline of the paused response');
  assert.ok(h.af('Fetch.disable').length >= 1);
});

test('the read lock of 2.5b holds: on a locked document browser_download is refused like the other reading tools, and nothing is armed', async () => {
  const kilde = LAES('extension/background.js');
  assert.match(kilde.slice(kilde.indexOf('const LAESELAAS_METODER'), kilde.indexOf('const LAESELAAS_METODER') + 400), /'download'/, 'download is not in LAESELAAS_METODER');
  const h = sele();
  assert.equal(h.live("laeseLaasGaelder('download', { selector: 'a' })"), true);
  assert.equal(h.live("laeseLaasGaelder('download', { abort: true, id: 'x' })"), false, 'the server ending a download is not a read');
  // a real locked tab: browser_fill_secret was called on this document
  const k = lavHarness();
  assert.equal((await fyldViaKort(k)).filled, true);
  const r = await k.send('download', { id: ID, selector: '#pw', timeout_ms: 1000 });
  assert.equal(r.error, 'tab-locked-for-secret', JSON.stringify(r));
  assert.equal(r.sent, false);
  assert.equal(k.optager.kald.filter((c) => c.sti === 'debugger.sendCommand' && /^Fetch\./.test(c.args[1])).length, 0, 'Fetch was armed on a locked tab');
  // the server ending a download is let through
  assert.notEqual((await k.send('download', { abort: true, id: ID })).error, 'tab-locked-for-secret');
  // another document ends the lock: the same call now gets as far as arming Fetch
  k.nytDokument('doc-9');
  const fri = await k.send('download', { id: ID, selector: '#pw', timeout_ms: 1000 });
  assert.notEqual(fri.error, 'tab-locked-for-secret', JSON.stringify(fri));
});

// ── pure helpers ──

test('Content-Disposition and the types Chrome shows, as pure functions', () => {
  const h = sele();
  const cd = (v) => ren(h.u.hent('dlCdNavn')(v));
  assert.deepEqual(cd('attachment; filename=a.txt'), { attachment: true, navn: 'a.txt' });
  assert.deepEqual(cd('inline; filename=a.txt'), { attachment: false, navn: 'a.txt' });
  assert.deepEqual(cd('Attachment'), { attachment: true, navn: null });
  assert.deepEqual(cd('form-data; name="x"'), { attachment: true, navn: null }, 'Chrome treats every type except inline as an attachment');
  assert.deepEqual(cd(''), { attachment: false, navn: null });
  assert.deepEqual(cd(null), { attachment: false, navn: null });
  const side = h.u.hent('dlErSide');
  for (const t of ['text/html', 'application/xhtml+xml', 'multipart/x-mixed-replace', null, '']) assert.equal(side(t), true, String(t));
  for (const t of ['application/pdf', 'image/png', 'application/json', 'text/plain', 'application/xml', 'text/xml', 'image/svg+xml', 'application/zip', 'text/csv']) assert.equal(side(t), false, t);
  const visbar = h.u.hent('dlErVisbar');
  for (const t of ['text/html', 'text/plain', 'text/markdown', 'image/png', 'image/svg+xml', 'application/pdf', 'application/json', 'application/ld+json', 'application/atom+xml', 'video/mp4', 'audio/mpeg', null]) {
    assert.equal(visbar(t), true, String(t));
  }
  for (const t of ['application/zip', 'application/octet-stream', 'text/csv', 'text/tab-separated-values', 'text/calendar', 'text/vcard', 'image/tiff', 'application/x-msdownload',
    'application/vnd.ms-excel', 'application/gzip']) assert.equal(visbar(t), false, t);
});

// ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
// 2. The bridge (extension/offscreen.js)
// ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════

function blokOffscreen(aendr = (t) => t) {
  const k = LAES('extension/offscreen.js');
  const a = k.indexOf('// ── 2.5c download: stykkerne (start)');
  const b = k.indexOf('// ── 2.5c download: stykkerne (slut)');
  assert.ok(a > 0 && b > a, 'offscreen.js has no download block');
  return aendr(k.slice(a, b));
}
function lavBroBlok({ buffered = () => 0, aendr } = {}) {
  const sendt = [];
  const ws = { readyState: 1, get bufferedAmount() { return buffered(); }, send: (t) => sendt.push(JSON.parse(t)) };
  let lytter = null;
  const ctx = vm.createContext({
    connections: new Map([[PORT, ws]]), genAf: { get: () => 'g-1' }, erBevist: () => true,
    sendJson: (w, o) => { w.send(JSON.stringify(o)); return true; },
    WebSocket: { OPEN: 1 }, setTimeout, Date,
    fraBaggrunden: (s) => !!s?.ok,
    chrome: { runtime: { onMessage: { addListener: (f) => { lytter = f; } } } },
  });
  vm.runInContext(blokOffscreen(aendr), ctx);
  const send = (m, afsender = { ok: true }) => new Promise((ok) => { const r = lytter(m, afsender, (x) => ok(ren(x))); if (r !== true) ok('ingen-svar'); });
  return { ws, sendt, send, ctx };
}

test('the bridge pushes a piece as download_data on the connection the command came from, and answers at once when the socket has room', async () => {
  const b = lavBroBlok();
  const r = await b.send({ type: 'bmcp_dl_chunk', id: ID, port: PORT, gen: 'g-1', seq: 1, data: b64('hej'), end: 'eof' });
  assert.deepEqual(r, { ok: true });
  assert.deepEqual(b.sendt, [{ type: 'download_data', id: ID, seq: 1, data: b64('hej'), end: 'eof' }]);
  const tom = await b.send({ type: 'bmcp_dl_chunk', id: ID, port: PORT, gen: 'g-1', seq: 2, end: 'eof' });
  assert.deepEqual(tom, { ok: true });
  assert.deepEqual(b.sendt[1], { type: 'download_data', id: ID, seq: 2, end: 'eof' });
});

test('the bridge holds its answer while more than 4 MB sit in the socket queue, and answers when the queue is below that', async () => {
  let ko = 6 * MB;
  const b = lavBroBlok({ buffered: () => ko });
  let svaret = false;
  const p = b.send({ type: 'bmcp_dl_chunk', id: ID, port: PORT, gen: 'g-1', seq: 1, data: b64('x') }).then((r) => { svaret = r; });
  await vent(80);
  assert.equal(svaret, false, 'the bridge answered with 6 MB queued');
  ko = 4 * MB + 1;
  await vent(60);
  assert.equal(svaret, false, 'the bridge answered with just over 4 MB queued');
  ko = 4 * MB;
  await p;
  assert.deepEqual(svaret, { ok: true });
});

test('a socket that never drains is server-not-keeping-up; a closed one, a wrong connection and a stranger as sender are refused', async () => {
  const b = lavBroBlok({ buffered: () => 9 * MB, aendr: (t) => t.replace('const DL_VENT_MS = 15000;', 'const DL_VENT_MS = 50;') });
  assert.deepEqual(await b.send({ type: 'bmcp_dl_chunk', id: ID, port: PORT, gen: 'g-1', seq: 1, data: b64('x') }), { ok: false, error: 'server-not-keeping-up' });
  const c = lavBroBlok();
  c.ws.readyState = 3;
  assert.deepEqual(await c.send({ type: 'bmcp_dl_chunk', id: ID, port: PORT, gen: 'g-1', seq: 1, data: b64('x') }), { ok: false, error: 'connection-closed' });
  assert.equal(c.sendt.length, 0);
  const d = lavBroBlok();
  assert.deepEqual(await d.send({ type: 'bmcp_dl_chunk', id: ID, port: 9999, gen: 'g-1', seq: 1, data: b64('x') }), { ok: false, error: 'connection-closed' });
  assert.equal(await d.send({ type: 'bmcp_dl_chunk', id: ID, port: PORT, gen: 'g-1', seq: 1, data: b64('x') }, { ok: false }), 'ingen-svar', 'a page or another extension page gave the bridge a piece');
  assert.equal(d.sendt.length, 0);
  assert.deepEqual(await d.send({ type: 'bmcp_dl_chunk', id: ID, port: PORT, gen: 'g-1', seq: 0, data: b64('x') }), { ok: false, error: 'invalid-argument' });
});

const fejl = (code) => () => { throw Object.assign(new Error(code), { code }); };

/** One whole download of `indhold` through lavDownloads; `aendret` replaces fs calls, `foerAfslut` runs before the file is put there. */
async function modulHentning(aendret, { overwrite = false, gammel = null, foerAfslut = null } = {}) {
  const mappe = nytHjem();
  const sti = join(mappe, 'fil.bin');
  if (gammel !== null) writeFileSync(sti, gammel);
  const downloads = downloadModule.lavDownloads({ fs: { ...nodeFs, ...aendret }, diskGulv: 0 });
  const d = downloads.aabn({ sti, overwrite, rodReel: nodeFs.realpathSync.native(mappe) });
  const forbindelse = {};
  downloads.bind(d.id, forbindelse);
  downloads.modtag(forbindelse, { id: d.id, seq: 1, data: b64('hele filen'), end: 'eof' });
  if (foerAfslut) foerAfslut(sti);
  let svar = null;
  let kode = null;
  try { svar = await downloads.afslut(d, { bytes: 10 }); } catch (e) { kode = e?.svar?.error || e.message; }
  const efter = filer(mappe).filter((n) => n === 'fil.bin' || n.endsWith('.part'));
  return { svar, kode, efter, indhold: existsSync(sti) ? readFileSync(sti, 'utf8') : null };
}

test('B1: a disk without hard links still takes a new file, whole, and never over one that appeared meanwhile', async () => {
  for (const code of ['ENOTSUP', 'EPERM', 'ENOSYS', 'EISDIR']) {
    const r = await modulHentning({ linkSync: fejl(code) });
    assert.deepEqual([r.kode, r.indhold, r.efter], [null, 'hele filen', ['fil.bin']], code);
  }
  const optaget = await modulHentning({ linkSync: fejl('ENOTSUP') }, { foerAfslut: (sti) => writeFileSync(sti, 'DERES') });
  assert.deepEqual([optaget.kode, optaget.indhold, optaget.efter], ['file-exists', 'DERES', ['fil.bin']]);
});

test('B1: when the copy fails, no half file is left at the path', async () => {
  let kald = 0;
  const halvt = (fd, buf, fra) => { if (++kald > 1) fejl('ENOSPC')(); return nodeFs.writeSync(fd, buf, fra, 4); };
  const r = await modulHentning({ linkSync: fejl('ENOTSUP'), writeSync: halvt });
  assert.equal(kald, 2, 'the copy did not write');
  assert.deepEqual([r.kode, r.indhold, r.efter], ['write-error', null, []]);
});

test('B2: a failing fsync or close is write-error before the file is moved; «not supported» is not a failure', async () => {
  const lukFejl = (code) => ({ closeSync: (fd) => { nodeFs.closeSync(fd); fejl(code)(); } });
  for (const overwrite of [false, true]) {
    for (const [navn, aendret] of [['fsync ENOSPC', { fsyncSync: fejl('ENOSPC') }], ['fsync EIO', { fsyncSync: fejl('EIO') }], ['close EDQUOT', lukFejl('EDQUOT')]]) {
      const r = await modulHentning(aendret, { overwrite, gammel: overwrite ? 'GAMMEL' : null });
      assert.deepEqual([r.kode, r.indhold, r.efter], ['write-error', overwrite ? 'GAMMEL' : null, overwrite ? ['fil.bin'] : []], navn);
    }
  }
  for (const [navn, aendret] of [['fsync EINVAL', { fsyncSync: fejl('EINVAL') }], ['fsync ENOTSUP', { fsyncSync: fejl('ENOTSUP') }], ['close ENOTSUP', lukFejl('ENOTSUP')]]) {
    const r = await modulHentning(aendret);
    assert.deepEqual([r.kode, r.indhold], [null, 'hele filen'], navn);
  }
});

/** exFAT, imitated here and not measured on a real disk: a file's number says where its content lies, so an empty file has another number than the same file with something in it. */
const exfat = (navn) => (x, ...r) => {
  const st = nodeFs[navn](x, ...r);
  return st.isFile() && st.size > 0 ? Object.assign(Object.create(Object.getPrototypeOf(st)), st, { ino: st.ino + 1 }) : st;
};
const EXFAT = { fstatSync: exfat('fstatSync'), lstatSync: exfat('lstatSync') };

test('exFAT (control): a download that finishes leaves nothing beside the finished file', async () => {
  for (const [navn, ekstra] of [['with links', {}], ['without links', { linkSync: fejl('ENOTSUP') }]]) {
    const r = await modulHentning({ ...EXFAT, ...ekstra });
    assert.deepEqual([r.kode, r.indhold, r.efter], [null, 'hele filen', ['fil.bin']], navn);
  }
});

test('exFAT: a download that is broken off leaves no half file', async () => {
  const mappe = nytHjem();
  const downloads = downloadModule.lavDownloads({ fs: { ...nodeFs, ...EXFAT }, diskGulv: 0 });
  const d = downloads.aabn({ sti: join(mappe, 'fil.bin'), overwrite: false, rodReel: nodeFs.realpathSync.native(mappe) });
  const forbindelse = {};
  downloads.bind(d.id, forbindelse);
  downloads.modtag(forbindelse, { id: d.id, seq: 1, data: b64('halv') });
  await d.kaede;
  assert.equal(filer(mappe).filter((n) => n.endsWith('.part')).length, 1, 'there was no half file to begin with, so this proves nothing');
  await downloads.afbryd(d, 'stopped-by-user', 'x');
  assert.deepEqual(filer(mappe).filter((n) => n.endsWith('.part') || n === 'fil.bin'), []);
});

// ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
// 3. The REAL server with a fake extension
// ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════

/** A fake extension (an old, unpaired one: the machine has never paired) that answers `download` with `svar(params, u)`. */
async function falskUdvidelse(base, { svar }) {
  const u = { kommandoer: [], ws: null, aabne: [] };
  for (let forsoeg = 0; forsoeg < 400 && !u.ws; forsoeg++) {
    for (let p = base; p < base + 5 && !u.ws; p++) {
      const ws = new WebSocket(`ws://127.0.0.1:${p}`, { origin: 'chrome-extension://' + 'a'.repeat(32) });
      ws.on('error', () => {});
      const ok = await new Promise((r) => { ws.once('open', () => r(true)); ws.once('error', () => r(false)); ws.once('unexpected-response', () => r(false)); });
      if (!ok) continue;
      u.ws = ws;
      u.aabne.push(ws);
      ws.send(JSON.stringify({ type: 'hello', extensionId: 'a'.repeat(32), version: '1.35.0', name: 'falsk' }));
      ws.on('message', async (d) => {
        let m; try { m = JSON.parse(String(d)); } catch { return; }
        if (m.id === undefined || !m.method) return;
        u.kommandoer.push(m);
        if (m.method !== 'download') { ws.send(JSON.stringify({ id: m.id, result: {} })); return; }
        const r = await svar(m.params || {}, u, m);
        if (r === 'ingen-svar') return;
        if (r && r.__error) ws.send(JSON.stringify({ id: m.id, error: r.__error }));
        else ws.send(JSON.stringify({ id: m.id, result: r ?? {} }));
      });
    }
    if (!u.ws) await vent(50);
  }
  if (!u.ws) throw new Error('den falske udvidelse fandt ingen server');
  u.skub = (o, ws = u.ws) => ws.send(JSON.stringify({ type: 'download_data', ...o }));
  u.dlKald = () => u.kommandoer.filter((k) => k.method === 'download');
  u.ekstra = async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${u.ws.url.split(':').pop()}`, { origin: 'chrome-extension://' + 'a'.repeat(32) });
    ws.on('error', () => {});
    await new Promise((r) => ws.once('open', r));
    ws.send(JSON.stringify({ type: 'hello', extensionId: 'a'.repeat(32), version: '1.35.0', name: 'falsk2' }));
    u.aabne.push(ws);
    return ws;
  };
  return u;
}

const aabne = [];
after(() => { for (const u of aabne) for (const ws of u.aabne) { try { ws.terminate(); } catch {} } });

async function opsaet({ svar, env = {}, cwdHjem = false } = {}) {
  const hjem = nytHjem();
  const arbejd = cwdHjem ? hjem : join(hjem, 'arbejde');   // cwdHjem: the server is started with HOME as its working directory (a coding agent in ~)
  const s = await startServer({ hjem, cwd: arbejd, env: { BROWSER_MCP_TEST_DOWNLOAD_DISK_FLOOR: '0', ...env } });
  const { foerste } = await s.bind();
  const u = await falskUdvidelse(s.base, { svar });
  aabne.push(u);
  await foerste;
  return { s, u, arbejd };
}

/** The standard extension: pushes `indhold` in pieces of `del` bytes with seq 1.., the last with eof, and answers ok. */
function skubIndhold(indhold, { del = 700, navn = 'fil.bin', type = 'application/octet-stream', kilde = 'response', bytes = null, udenEof = false, foerSvar = null } = {}) {
  return async (p, u) => {
    const b = Buffer.isBuffer(indhold) ? indhold : Buffer.from(indhold);
    const stykker = [];
    for (let i = 0; i < b.length; i += del) stykker.push(b.subarray(i, i + del));
    if (!stykker.length) stykker.push(Buffer.alloc(0));
    let seq = 0;
    for (let i = 0; i < stykker.length; i++) {
      const sidst = i === stykker.length - 1;
      u.skub({ id: p.id, seq: ++seq, ...(stykker[i].length ? { data: stykker[i].toString('base64') } : {}), ...(sidst && !udenEof ? { end: 'eof' } : {}) });
    }
    if (foerSvar) await foerSvar(p, u);
    await vent(150);   // the pieces and the answer travel on the same socket, in order; this only lets the server's write chain run
    return { ok: true, bytes: bytes ?? b.length, filename: navn, content_type: type, source: kilde };
  };
}

const INDHOLD = Buffer.from(Array.from({ length: 2300 }, (_, i) => (i * 7 + 3) & 255));
const ingenIndhold = (svar) => {
  assert.ok(svar.tekst.length < 1500, `the answer is ${svar.tekst.length} characters`);
  assert.doesNotMatch(svar.tekst, /[A-Za-z0-9+/=]{121}/, 'the answer carries a long base64 string');
};
const filer = (mappe) => (existsSync(mappe) ? readdirSync(mappe).sort() : []);

// Each test below (19 of the 21) starts the REAL server and pays the product's own wait on its first call: FOERSTE_VALG_MS = 2500 in mcp-server/index.js, the first
// tool call waits until the port has been open about 2.5 s. One after the other they take about 70 s of this file's 100 s, and under load the file ran into node's
// 120 s --test-timeout (reported as "cancelled 1"). Each test has its own HOME, server and port span (ledigtSpaend), so six at a time is safe (chrome-start.test.mjs runs three; three was not enough under load: 109-113 s, and once the 120 s frame).
describe('the REAL server with a fake extension', { concurrency: 6 }, () => {
  test('server: the file is written by the server, whole, hashed in arrival order, and the answer is the path, name, size, hash, type and source - never the file', { timeout: 60000 }, async () => {
    const { s, u, arbejd } = await opsaet({ svar: skubIndhold(INDHOLD, { navn: 'rapport.pdf', type: 'application/pdf; charset=binary' }) });
    try {
      const r = await s.kald('browser_download', { selector: 'text=Download', path: 'ud/rapport.pdf' });
      assert.equal(r.isError, false, r.tekst);
      assert.deepEqual(Object.keys(r.json).sort(), ['bytes', 'content_type', 'filename', 'ok', 'path', 'sha256', 'source']);
      assert.equal(r.json.ok, true);
      assert.equal(r.json.path, join(arbejd, 'ud', 'rapport.pdf'));
      assert.equal(r.json.bytes, INDHOLD.length);
      assert.equal(r.json.sha256, sha(INDHOLD));
      assert.equal(r.json.filename, 'rapport.pdf');
      assert.equal(r.json.content_type, 'application/pdf');
      assert.equal(r.json.source, 'response');
      ingenIndhold(r);
      assert.ok(readFileSync(r.json.path).equals(INDHOLD), 'the file is not what was pushed');
      assert.deepEqual(filer(join(arbejd, 'ud')), ['rapport.pdf'], 'a hidden half file was left behind');
      const sendt = u.dlKald()[0].params;
      assert.match(sendt.id, /^dl-[0-9a-f]{12}$/);
      assert.deepEqual({ ...sendt, id: 'x' }, { id: 'x', timeout_ms: 30000, selector: 'text=Download' });
      assert.ok(!JSON.stringify(sendt).includes('rapport.pdf'), 'the path was sent to the extension');
    } finally { await s.stop(); }
  });

  test('server: url mode sends url, not selector; timeout_ms is passed on and capped at 120000 with a note', { timeout: 60000 }, async () => {
    const { s, u } = await opsaet({ svar: skubIndhold('abc') });
    try {
      const r = await s.kald('browser_download', { url: 'https://x.dk/f.bin', path: 'a.bin', timeout_ms: 5000 });
      assert.equal(r.json.ok, true, r.tekst);
      assert.deepEqual({ ...u.dlKald()[0].params, id: 'x' }, { id: 'x', timeout_ms: 5000, url: 'https://x.dk/f.bin' });
      const r2 = await s.kald('browser_download', { url: 'https://x.dk/f.bin', path: 'b.bin', timeout_ms: 900000 });
      assert.equal(r2.json.ok, true, r2.tekst);
      assert.equal(u.dlKald()[1].params.timeout_ms, 120000);
      assert.match(r2.json.note, /capped at 120000/);
    } finally { await s.stop(); }
  });

  test('server: the file name the page suggests is cleaned, never used as a path, and the file lands only where path says', { timeout: 120000 }, async () => {
    let navn = '';
    const { s, arbejd } = await opsaet({ svar: (p, u) => skubIndhold('x', { navn })(p, u) });
    try {
      const tilfaelde = [
        ['../../evil.bin', 'evil.bin'], ['/etc/passwd', 'passwd'], ['a/b/c.txt', 'c.txt'], ['a\\b\\c.txt', 'c.txt'], ['..\\..\\evil.dll', 'evil.dll'],
        ['x\u0000y\u0007z.txt', 'xyz.txt'], ['tab\there\n.txt', 'tabhere.txt'], ['a‮txt.exe', 'atxt.exe'], ['CON.txt', '_CON.txt'], ['nul', '_nul'], ['..', 'download'],
        ['.', 'download'], ['', 'download'], ['   ', 'download'], ['...hidden', 'hidden'], ['a:b*c?.txt', 'a_b_c_.txt'], ['<x>"y"|z.txt', '_x__y__z.txt'], ['trail. .', 'trail'],
        ['æøå ÆØÅ.pdf', 'æøå ÆØÅ.pdf'], ['a'.repeat(300) + '.pdf', 'a'.repeat(196) + '.pdf'],
      ];
      for (const [raa, renset] of tilfaelde) {
        navn = raa;
        const r = await s.kald('browser_download', { selector: 'a', path: 'ud/hvor-som-helst.bin', overwrite: true });
        assert.equal(r.json?.filename, renset, `${JSON.stringify(raa)}: ${r.tekst}`);
        assert.equal(r.json.path, join(arbejd, 'ud', 'hvor-som-helst.bin'));
      }
      assert.deepEqual(filer(join(arbejd, 'ud')), ['hvor-som-helst.bin']);
      assert.deepEqual(filer(arbejd), ['ud'], 'a name from the page made a file or folder of its own');
      assert.ok(!existsSync(join(arbejd, '..', 'evil.bin')) && !existsSync(join(arbejd, '..', '..', 'evil.bin')));
      navn = 12345;   // not a text at all
      assert.equal((await s.kald('browser_download', { selector: 'a', path: 'ud/hvor-som-helst.bin', overwrite: true })).json.filename, 'download');
    } finally { await s.stop(); }
  });

  test('server: the media type in the answer is type/subtype only; anything else becomes application/octet-stream', { timeout: 60000 }, async () => {
    let type = '';
    const { s } = await opsaet({ svar: (p, u) => skubIndhold('x', { type })(p, u) });
    try {
      for (const [raa, renset] of [['Text/CSV; charset=utf-8', 'text/csv'], ['application/zip', 'application/zip'], ['not a type', 'application/octet-stream'], ['', 'application/octet-stream'],
        ['text/plain\r\nX-Evil: 1', 'application/octet-stream'], ['a/b'.repeat(80), 'application/octet-stream']]) {
        type = raa;
        const r = await s.kald('browser_download', { selector: 'a', path: 'f.bin', overwrite: true });
        assert.equal(r.json.content_type, renset, `${JSON.stringify(raa)}: ${r.tekst}`);
      }
    } finally { await s.stop(); }
  });

  test('server: path rules are the rules of browser_pdf and browser_recording, decided before anything is sent', { timeout: 90000 }, async () => {
    const { s, u, arbejd } = await opsaet({ svar: skubIndhold('x') });
    try {
      writeFileSync(join(arbejd, 'findes.bin'), 'GAMMEL');
      mkdirSync(join(arbejd, 'mappe'));
      mkdirSync(join(dirname(arbejd), 'udenfor'));
      symlinkSync(join(dirname(arbejd), 'udenfor'), join(arbejd, 'genvej'));
      writeFileSync(join(arbejd, 'fil-som-mappe'), 'x');
      const afvist = [
        [{ path: '../ude.bin' }, /outside|points/, 'outside the working directory'],
        [{ path: join(dirname(arbejd), 'ude.bin') }, /outside|points/, 'an absolute path outside'],
        [{ path: '~/x.bin' }, /is not expanded here/, 'a tilde'],
        [{ path: 'a\0b.bin' }, /NUL/, 'NUL'],
        [{ path: 'genvej/x.bin' }, /outside|points|link/, 'through a link'],
        [{ path: 'mappe' }, /folder/, 'a folder'],
        [{ path: 'fil-som-mappe/x.bin' }, /is a file, not a folder/, 'under a file'],
        [{ path: 'a'.repeat(300) + '.bin' }, /longer than 255/, 'a name over 255'],
        [{}, /path is required/, 'no path'],
        [{ path: '   ' }, /path is required/, 'a blank path'],
        [{ path: 'findes.bin' }, /already exists/, 'a file that exists, without overwrite'],
      ];
      for (const [p, moenster, hvad] of afvist) {
        const r = await s.kald('browser_download', { selector: 'a', ...p });
        assert.equal(r.isError, true, `${hvad}: ${r.tekst}`);
        assert.match(r.tekst, moenster, hvad);
        assert.equal(r.json?.sent, false, `${hvad}: ${r.tekst}`);
      }
      assert.equal((await s.kald('browser_download', { selector: 'a', path: 'findes.bin' })).json.error, 'file-exists');
      assert.equal(u.dlKald().length, 0, 'a refused path still cost the extension a call');
      assert.equal(readFileSync(join(arbejd, 'findes.bin'), 'utf8'), 'GAMMEL');
      // no fixed extension: whatever the caller names it
      for (const n of ['a.pdf', 'a.tar.gz', 'noext', 'a.', '.dotfile', 'dyb/ere/sti/b.xlsx']) {
        const r = await s.kald('browser_download', { selector: 'a', path: n });
        assert.equal(r.json?.ok, true, `${n}: ${r.tekst}`);
        assert.ok(existsSync(join(arbejd, n)), n);
      }
      // overwrite replaces
      const o = await s.kald('browser_download', { selector: 'a', path: 'findes.bin', overwrite: true });
      assert.equal(o.json.ok, true, o.tekst);
      assert.equal(readFileSync(join(arbejd, 'findes.bin'), 'utf8'), 'x');
    } finally { await s.stop(); }
  });

  test('server: the arguments are checked before anything is sent: exactly one of selector or url, an http(s) url, a sane timeout_ms', { timeout: 60000 }, async () => {
    const { s, u } = await opsaet({ svar: skubIndhold('x') });
    try {
      const slemme = [
        [{ path: 'a.bin' }, 'neither'], [{ path: 'a.bin', selector: 'a', url: 'https://x.dk/' }, 'both'], [{ path: 'a.bin', url: 'ftp://x.dk/f' }, 'ftp'],
        [{ path: 'a.bin', url: 'data:text/plain,hi' }, 'data:'], [{ path: 'a.bin', url: 'blob:https://x.dk/1' }, 'blob:'], [{ path: 'a.bin', url: 'javascript:alert(1)' }, 'javascript:'],
        [{ path: 'a.bin', url: '/relativ' }, 'relative'], [{ path: 'a.bin', url: 5 }, 'not a text'], [{ path: 'a.bin', selector: '' }, 'empty selector'], [{ path: 'a.bin', selector: 'x'.repeat(501) }, 'long selector'],
        [{ path: 'a.bin', selector: 'a', timeout_ms: 500 }, 'timeout below 1000'], [{ path: 'a.bin', selector: 'a', timeout_ms: '5000' }, 'timeout as text'], [{ path: 'a.bin', selector: 'a', overwrite: 'yes' }, 'overwrite as text'],
      ];
      for (const [a, hvad] of slemme) {
        const r = await s.kald('browser_download', a);
        assert.equal(r.json?.error, 'invalid-argument', `${hvad}: ${r.tekst}`);
        assert.equal(r.json.sent, false);
        assert.match(r.json.note, /Nothing was downloaded/);
      }
      assert.equal(u.dlKald().length, 0);
    } finally { await s.stop(); }
  });

  test('D4: download path validation refuses protected names, including a canonical parent', { timeout: 60000 }, async () => {
    const { s, u, arbejd } = await opsaet({ cwdHjem: true });
    try {
      mkdirSync(join(arbejd, '.config', 'autostart'), { recursive: true });
      symlinkSync(join(arbejd, '.config', 'autostart'), join(arbejd, 'alias'), 'junction');
      // The short batch budget ensures every call stops at validation, even if a path check is absent.
      const check = (path) => s.kald('browser_batch', { budget_ms: 1000, steps: [{ tool: 'browser_download', args: { selector: 'a', path, overwrite: true } }] });
      for (const path of ['.zshrc', '.ssh/authorized_keys', 'Library/LaunchAgents/item.plist', '.env', 'id.pem', '.aws/credentials',
        '.config/git/config', '.config/autostart/item.desktop', 'alias/item.desktop']) {
        const result = await check(path);
        assert.equal(result.json.sent, false);
        assert.match(result.tekst, /key, credentials or startup file/, path);
      }
      assert.doesNotMatch((await check('ordinary.txt')).tekst, /credentials or startup/);
      assert.equal(u.dlKald().length, 0);
    } finally { await s.stop(); }
  });

  test('D4 rest: paths that a tool runs code from are refused, ordinary project files are not', { timeout: 90000 }, async () => {
    const { s, u, arbejd } = await opsaet({ cwdHjem: true });
    try {
      mkdirSync(join(arbejd, 'repo', '.git', 'hooks'), { recursive: true });
      symlinkSync(join(arbejd, 'repo', '.git', 'hooks'), join(arbejd, 'haandtag'), 'junction');
      // The short batch budget ensures every call stops at validation, even if a path check is absent.
      const check = (path) => s.kald('browser_batch', { budget_ms: 1000, steps: [{ tool: 'browser_download', args: { selector: 'a', path, overwrite: true } }] });
      for (const path of ['.git', 'under/modul/.git', '.git/config', '.git/hooks/pre-commit', 'under/projekt/.git/hooks/pre-commit', '.GIT/Config',
        'haandtag/pre-commit', '.husky/pre-commit', '.claude/settings.json', 'p/.claude/settings.local.json', '.Claude/Settings.JSON', '.claude/hooks/stop.sh',
        '.claude.json', '.mcp.json', 'under/.MCP.json', '.cursor/mcp.json', '.cursor/hooks.json', '.vscode/tasks.json', '.vscode/settings.json',
        '.vscode/launch.json', '.vscode/mcp.json', '.codex/config.toml', '.gemini/settings.json', '.pre-commit-config.yaml', '.bash_aliases', '.envrc',
        '.config/systemd/user/x.service', 'Documents/PowerShell/Microsoft.PowerShell_profile.ps1', 'Documents/PowerShell/Microsoft.VSCode_profile.ps1',
        'Documents/WindowsPowerShell/profile.ps1']) {
        const result = await check(path);
        assert.equal(result.json.sent, false, path);
        assert.match(result.tekst, /key, credentials or startup file, or a tool setting that runs code.*This tool saved nothing/, path);
      }
      for (const path of ['package.json', 'docs/settings.json', '.github/workflows/x.yml', 'src/tasks.json', 'config', 'git/config.txt', 'hooks/useThing.ts',
        '.vscode/extensions.json', '.gitignore', '.gitattributes', 'mcp.json', '.claude/notes.md', '.claude/worktrees/a/src/settings.json',
        'repo.git/readme.txt', '.config/systemd/notes.txt', 'user-profile.ps1', '.codex/notes.toml']) {
        assert.doesNotMatch((await check(path)).tekst, /credentials or startup/, path);
      }
      assert.equal(u.dlKald().filter((k) => /pre-commit$/.test(k.path || '')).length, 0);
    } finally { await s.stop(); }
  });

  test('D9: a refusal or timeout removes new empty folders and keeps an existing parent', { timeout: 60000 }, async () => {
    let error = 'no-download';
    const { s, arbejd } = await opsaet({ svar: async () => ({ ok: false, error, sent: true, note: 'Nothing started.' }) });
    try {
      mkdirSync(join(arbejd, 'existing'));
      for (const code of ['no-download', 'download-timeout']) {
        error = code;
        const result = await s.kald('browser_download', { selector: 'a', path: 'existing/new/leaf/file.txt' });
        assert.equal(result.json.error, code);
        assert.equal(existsSync(join(arbejd, 'existing', 'new')), false);
        assert.equal(existsSync(join(arbejd, 'existing')), true);
      }
    } finally { await s.stop(); }
  });

  test('D10: a successful download in a batch shows path, bytes and SHA-256', async () => {
    const fields = { ok: true, path: '/workspace/result.bin', bytes: 42, sha256: 'a'.repeat(64) };
    const args = { selector: 'a', path: 'result.bin' };
    const result = await koerTrin([{ tool: 'browser_download', nr: 1, args, frist: 1000 }], {
      budget: 1000, nu: () => 0, aborteret: () => false, forbindelseFejl: () => null,
      udfoer: async () => ({ content: [{ type: 'text', text: JSON.stringify(fields) }] }),
    });
    const answer = byggSvar(result, 1).content.map((item) => item.text).join(' ');
    for (const field of ['path', 'bytes', 'sha256']) assert.ok(answer.includes(`"${field}"`), field);
  });

  test('D12 / M1: the path policy is consulted before publishing for either overwrite setting', async () => {
    const source = downloadModule.lavDownloads.toString();
    const mutated = source.replace('d.tjekSti(d.sti);', '');
    assert.notEqual(mutated, source);
    // This factory is used only with the in-memory filesystem below. Its publish methods record a call.
    const withoutFinalCheck = vm.runInNewContext(`(${mutated})`, {
      ...downloadModule, basename, dirname, join, sep, createHash, randomBytes, Buffer, setInterval, clearInterval,
    });
    const prepare = (factory, overwrite) => {
      const operations = [];
      const file = { dev: 1, ino: 11, nlink: 1, isFile: () => true };
      const root = join(ROD, 'test');
      const target = join(root, 'synthetic.bin');
      let offeredPath;
      const downloads = factory({ fs: {
        statfsSync: () => ({ bsize: 1024, bavail: 1024 }), lstatSync: (path) => {
          if (path === root) return {};
          if (path === offeredPath) return file;
          throw new Error('absent');
        },
        realpathSync: { native: (path) => path },
        openSync: (path) => { offeredPath = path; return 42; }, fstatSync: () => file,
        closeSync: () => {}, fsyncSync: () => {}, unlinkSync: () => {},
        renameSync: () => operations.push('rename'), linkSync: () => operations.push('link'),
      }, diskGulv: 0 });
      let checked = 0;
      const download = downloads.aabn({ sti: target, rodReel: root, overwrite, tjekSti: () => {
        if (++checked > 1) throw new Error('path policy declined publication');
      } });
      const connection = {};
      downloads.bind(download.id, connection);
      assert.equal(downloads.modtag(connection, { id: download.id, seq: 1, end: 'eof' }), true);
      return { finish: () => downloads.afslut(download, { bytes: 0 }), operations };
    };
    for (const overwrite of [false, true]) {
      const original = prepare(downloadModule.lavDownloads, overwrite);
      await assert.rejects(original.finish(), /path policy declined publication/);
      assert.deepEqual(original.operations, [], 'publication must follow validation');

      const mutant = prepare(withoutFinalCheck, overwrite);
      await assert.rejects(assert.rejects(mutant.finish(), /path policy declined publication/), { code: 'ERR_ASSERTION' });
      assert.deepEqual(mutant.operations, [overwrite ? 'rename' : 'link']);
    }
  });

  test('server: a refusal from the extension leaves no file, passes on only a code, a note, sent and the numbers - and an overwrite target is untouched', { timeout: 60000 }, async () => {
    let svar = { ok: false, error: 'no-download', note: 'Nothing started.', status: 200, content_type: 'text/html', sent: true, fil: '/etc/passwd', data: 'AAAA' };
    const { s, arbejd } = await opsaet({ svar: async (p, u) => { u.skub({ id: p.id, seq: 1, data: b64('halv') }); await vent(100); return svar; } });
    try {
      writeFileSync(join(arbejd, 'gammel.bin'), 'GAMMEL');
      const r = await s.kald('browser_download', { selector: 'a', path: 'ny.bin' });
      assert.equal(r.isError, true);
      assert.deepEqual(Object.keys(r.json).sort(), ['content_type', 'error', 'note', 'ok', 'sent', 'status']);
      assert.deepEqual([r.json.ok, r.json.error, r.json.sent, r.json.status, r.json.content_type], [false, 'no-download', true, 200, 'text/html']);
      assert.match(r.json.note, /Nothing started\. This tool saved nothing\.$/);
      assert.deepEqual(filer(arbejd).filter((n) => n !== 'gammel.bin'), [], 'the half file was left');
      svar = { ok: false, error: 'Some Odd Text!', note: 'x'.repeat(2000) };
      const r2 = await s.kald('browser_download', { selector: 'a', path: 'gammel.bin', overwrite: true });
      assert.equal(r2.json.error, 'download-failed');
      assert.ok(r2.json.note.length < 800);
      assert.equal(readFileSync(join(arbejd, 'gammel.bin'), 'utf8'), 'GAMMEL', 'a refused overwrite changed the old file');
        assert.deepEqual(filer(arbejd), ['gammel.bin']);
      svar = { ok: false, error: 'download-timeout', note: 'Chrome kept its copy. This tool saved nothing.', sent: true };
      const timeout = await s.kald('browser_download', { selector: 'a', path: 'new.bin' });
      assert.equal(timeout.json.note, svar.note);
    } finally { await s.stop(); }
  });

  test('server: overwrite replaces only at the very end - the old file is whole while the new one comes in', { timeout: 60000 }, async () => {
    let midt = null;
    const { s, arbejd } = await opsaet({ svar: skubIndhold(INDHOLD, { foerSvar: async () => { midt = readFileSync(join(arbejd, 'o.bin'), 'utf8'); } }) });
    try {
      writeFileSync(join(arbejd, 'o.bin'), 'GAMMEL');
      const r = await s.kald('browser_download', { selector: 'a', path: 'o.bin', overwrite: true });
      assert.equal(r.json.ok, true, r.tekst);
      assert.equal(midt, 'GAMMEL');
      assert.ok(readFileSync(join(arbejd, 'o.bin')).equals(INDHOLD));
      assert.deepEqual(filer(arbejd), ['o.bin']);
    } finally { await s.stop(); }
  });

  test('server: a file that appears at the path while the download runs is never replaced without overwrite: file-exists, and the new file is theirs', { timeout: 60000 }, async () => {
    const { s, arbejd } = await opsaet({ svar: skubIndhold('NYT', { foerSvar: async () => { writeFileSync(join(arbejd, 'kapl.bin'), 'ANDEN'); } }) });
    try {
      const r = await s.kald('browser_download', { selector: 'a', path: 'kapl.bin' });
      assert.equal(r.json.error, 'file-exists', r.tekst);
      assert.equal(readFileSync(join(arbejd, 'kapl.bin'), 'utf8'), 'ANDEN');
      assert.deepEqual(filer(arbejd), ['kapl.bin']);
    } finally { await s.stop(); }
  });

  test('server: the cap (100 MB, lowered here): a download over it ends with download-too-large, the extension is told to stop, and no file is left', { timeout: 60000 }, async () => {
    const { s, u, arbejd } = await opsaet({ env: { BROWSER_MCP_TEST_DOWNLOAD_MAX_BYTES: '1000' }, svar: skubIndhold(Buffer.alloc(2500, 7), { del: 700 }) });
    try {
      const r = await s.kald('browser_download', { selector: 'a', path: 'stor.bin' });
      assert.equal(r.json?.error, 'download-too-large', r.tekst);
      assert.deepEqual(filer(arbejd), []);
      await venteTil(() => u.dlKald().some((k) => k.params.abort === true), 5000, 'the abort to the extension');
      const afbryd = u.dlKald().find((k) => k.params.abort === true).params;
      assert.deepEqual([afbryd.reason, afbryd.id], ['download-too-large', u.dlKald()[0].params.id]);
      // exactly at the cap is fine
      const lige = await opsaet({ env: { BROWSER_MCP_TEST_DOWNLOAD_MAX_BYTES: '1000' }, svar: skubIndhold(Buffer.alloc(1000, 7), { del: 400 }) });
      try {
        const ok = await lige.s.kald('browser_download', { selector: 'a', path: 'lige.bin' });
        assert.equal(ok.json?.ok, true, ok.tekst);
        assert.equal(ok.json.bytes, 1000);
      } finally { await lige.s.stop(); }
    } finally { await s.stop(); }
  });

  test('server: pieces that do not hold (bad base64, a gap in seq, another connection, after the end) never reach the file', { timeout: 60000 }, async () => {
    let ekstraWs = null;
    const { s, u, arbejd } = await opsaet({ svar: async (p, u2) => {
      ekstraWs = ekstraWs || await u2.ekstra();
      u2.skub({ id: p.id, seq: 1, data: b64('AAAA') });
      u2.skub({ id: p.id, seq: 3, data: b64('SKIPPED') });                // a gap
      u2.skub({ id: p.id, seq: 2, data: b64('BBBB') }, ekstraWs);         // right seq, wrong connection
      u2.skub({ id: 'dl-000000000000', seq: 2, data: b64('OTHER') });     // another id
      u2.skub({ id: p.id, seq: 2, data: b64('CCCC'), end: 'eof' });
      u2.skub({ id: p.id, seq: 3, data: b64('AFTER') });                  // after the end
      await vent(300);
      return { ok: true, bytes: 8, filename: 'x', content_type: 'a/b', source: 'response' };
    } });
    try {
      const r = await s.kald('browser_download', { selector: 'a', path: 'hul.bin' });
      assert.equal(r.json?.ok, true, r.tekst);
      assert.equal(readFileSync(join(arbejd, 'hul.bin'), 'utf8'), 'AAAACCCC');
      assert.equal(r.json.sha256, sha('AAAACCCC'));
      void u;
    } finally { await s.stop(); }
  });

  test('server: base64 that is not base64 ends the download with invalid-data; a piece over the queue limit with disk-too-slow', { timeout: 60000 }, async () => {
    let a = await opsaet({ svar: async (p, u) => { u.skub({ id: p.id, seq: 1, data: 'AAAA' }); u.skub({ id: p.id, seq: 2, data: '@@@@' }); await vent(200); return { ok: true, bytes: 3 }; } });
    try {
      const r = await a.s.kald('browser_download', { selector: 'a', path: 'd.bin' });
      assert.equal(r.json?.error, 'invalid-data', r.tekst);
      assert.deepEqual(filer(a.arbejd), []);
    } finally { await a.s.stop(); }
    a = await opsaet({ env: { BROWSER_MCP_TEST_DOWNLOAD_QUEUE_MAX: '1000' }, svar: async (p, u) => { u.skub({ id: p.id, seq: 1, data: Buffer.alloc(3000, 1).toString('base64'), end: 'eof' }); await vent(200); return { ok: true, bytes: 3000 }; } });
    try {
      const r = await a.s.kald('browser_download', { selector: 'a', path: 'd.bin' });
      assert.equal(r.json?.error, 'disk-too-slow', r.tekst);
      assert.deepEqual(filer(a.arbejd), []);
    } finally { await a.s.stop(); }
  });

  test('server: a file that is not all there is never kept: no end marker, or a length that is not the one the extension says', { timeout: 60000 }, async () => {
    for (const [opt, kode] of [[{ udenEof: true }, 'download-incomplete'], [{ bytes: 9999 }, 'download-incomplete']]) {
      const { s, arbejd } = await opsaet({ svar: skubIndhold(INDHOLD, opt) });
      try {
        const r = await s.kald('browser_download', { selector: 'a', path: 'h.bin' });
        assert.equal(r.json?.error, kode, r.tekst);
        assert.deepEqual(filer(arbejd), [], 'a half file was kept');
      } finally { await s.stop(); }
    }
  });

  test('server: S1, a length that could not be checked never replaces a file, and the answer says so for a new one', { timeout: 60000 }, async () => {
    const udenTjek = async (p, u) => ({ ...await skubIndhold(INDHOLD)(p, u), length_checked: false });
    const { s, arbejd } = await opsaet({ svar: udenTjek });
    try {
      writeFileSync(join(arbejd, 'gammel.bin'), 'GAMMEL');
      const r = await s.kald('browser_download', { selector: 'a', path: 'gammel.bin', overwrite: true });
      assert.deepEqual([r.isError, r.json?.error, r.json?.sent], [true, 'length-unknown', true], r.tekst);
      assert.equal(readFileSync(join(arbejd, 'gammel.bin'), 'utf8'), 'GAMMEL', 'a file whose length nobody checked replaced a whole one');
      assert.deepEqual(filer(arbejd), ['gammel.bin']);
      const ny = await s.kald('browser_download', { selector: 'a', path: 'ny.bin', overwrite: true });
      assert.equal(ny.isError, false, ny.tekst);
      assert.equal(ny.json.length_checked, false, ny.tekst);
      assert.match(ny.json.note, /could not be checked/);
      assert.ok(readFileSync(join(arbejd, 'ny.bin')).equals(INDHOLD));
    } finally { await s.stop(); }
  });

  test('server: a file read from the link\'s own address says so (d-F3)', { timeout: 60000 }, async () => {
    const { s } = await opsaet({ svar: async (p, u) => ({ ...await skubIndhold(INDHOLD)(p, u), source: 'blob', from_link: true }) });
    try {
      const r = await s.kald('browser_download', { selector: 'a', path: 'fra-link.bin' });
      assert.equal(r.isError, false, r.tekst);
      assert.match(r.json.note, /announced no download/);
    } finally { await s.stop(); }
  });

  test('server: the connection closing mid-download throws the half file away', { timeout: 60000 }, async () => {
    const { s, arbejd } = await opsaet({ svar: async (p, u) => { u.skub({ id: p.id, seq: 1, data: b64('halv') }); await vent(100); u.ws.close(); return 'ingen-svar'; } });
    try {
      const r = await s.kald('browser_download', { selector: 'a', path: 'luk.bin' });
      assert.equal(r.isError, true, r.tekst);
      await vent(300);
      assert.deepEqual(filer(arbejd), []);
    } finally { await s.stop(); }
  });

  test('server: an extension from before 1.37 answers Unknown method, and the answer says so: extension-too-old-for-download, sent false, no file', { timeout: 60000 }, async () => {
    const { s, arbejd } = await opsaet({ svar: () => ({ __error: 'Unknown method: download' }) });
    try {
      const r = await s.kald('browser_download', { selector: 'a', path: 'gammel.bin' });
      assert.equal(r.json?.error, 'extension-too-old-for-download', r.tekst);
      assert.equal(r.json.sent, false);
      assert.match(r.json.note, /1\.37/);
      assert.deepEqual(filer(arbejd), []);
    } finally { await s.stop(); }
  });

  test('server: too little free disk (floor lifted here to be impossible) is disk-full BEFORE the extension is asked', { timeout: 60000 }, async () => {
    const { s, u, arbejd } = await opsaet({ env: { BROWSER_MCP_TEST_DOWNLOAD_DISK_FLOOR: '999999999999999999' }, svar: skubIndhold('x') });
    try {
      const r = await s.kald('browser_download', { selector: 'a', path: 'd.bin' });
      assert.deepEqual([r.json?.error, r.json?.sent], ['disk-full', false], r.tekst);
      assert.equal(u.dlKald().length, 0);
      assert.deepEqual(filer(arbejd), []);
    } finally { await s.stop(); }
  });

  test('server: one download at a time - a second call while one runs is download-running and costs the extension nothing', { timeout: 60000 }, async () => {
    let slip = null;
    const port = new Promise((ok) => { slip = ok; });
    const { s, u, arbejd } = await opsaet({ svar: async (p, u2) => { u2.skub({ id: p.id, seq: 1, data: b64('abc'), end: 'eof' }); await port; return { ok: true, bytes: 3, filename: 'x', content_type: 'a/b', source: 'response' }; } });
    try {
      const foerste = s.kald('browser_download', { selector: 'a', path: 'et.bin' });
      await venteTil(() => u.dlKald().length === 1);
      const andet = await s.kald('browser_download', { selector: 'a', path: 'to.bin' });
      assert.deepEqual([andet.json?.error, andet.json?.sent], ['download-running', false], andet.tekst);
      assert.equal(u.dlKald().length, 1);
      slip();
      assert.equal((await foerste).json.ok, true);
      assert.deepEqual(filer(arbejd), ['et.bin']);
      // and the place is free again
      assert.equal((await s.kald('browser_download', { selector: 'a', path: 'tre.bin' })).json.ok, true);
    } finally { await s.stop(); }
  });
});

test('server: browser_download is allowed as a step in browser_batch (its deadline is timeout_ms plus a margin, under the default budget)', () => {
  const v = valider({ steps: [{ tool: 'browser_navigate', args: { url: 'https://x.dk/' } }, { tool: 'browser_download', args: { selector: 'text=Get', path: 'a.bin' } }] },
    { frist: (tool, a) => (tool === 'browser_download' ? (a.timeout_ms || 30000) + 15000 : 30000), stiTjek: () => null });
  assert.equal(v.ok, true, JSON.stringify(v));
});

// ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
// 4. The tool and its text
// ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════════

const UDV = LAES('extension/background.js');
const dlBlok = UDV.slice(UDV.indexOf('// ── 2.5c browser_download (start)'), UDV.indexOf('// ── 2.5c browser_download (slut)'));
const SRV = LAES('mcp-server/index.js') + '\n' + LAES('mcp-server/download.js');

test('the tool: one of selector or url, path, overwrite, timeout_ms; it writes a file and can replace one, so it is destructive; it needs extension 1.37', () => {
  const t = TOOLS.find((x) => x.name === 'browser_download');
  assert.ok(t, 'browser_download is not in tools.js');
  assert.deepEqual(Object.keys(t.inputSchema.properties).sort(), ['overwrite', 'partition', 'path', 'selector', 'timeout_ms', 'url']);
  assert.deepEqual(t.inputSchema.required, ['path']);
  const { title, ...hints } = t.annotations;
  assert.deepEqual(hints, { readOnlyHint: false, destructiveHint: true });
  assert.match(t.description, /Needs extension 1\.37 or newer/);
  for (const ord of ['exactly one of selector or url', 'sha256', 'never the file', 'overwrite']) assert.ok(t.description.includes(ord), `the description does not say "${ord}"`);
  assert.equal(TOOLS.length, 51);
});

test('the rule is said the same way on every surface: the tool text, both READMEs, the CHANGELOG and the tools page; none of them says the old rule any more', () => {
  const beskr = TOOLS.find((x) => x.name === 'browser_download').description;
  const sektion = (f) => { const r = LAES(f); return r.slice(r.indexOf('### browser_download'), r.indexOf('###', r.indexOf('### browser_download') + 5)); };
  const cl = LAES('CHANGELOG.md');
  const clFra = cl.indexOf('**`browser_download`:');
  const clDel = cl.slice(clFra, cl.indexOf('\n\n**', clFra + 10));
  const dokRaekke = LAES('content/browsermcp-docs-tools.md').split('\n').find((l) => l.startsWith('| `browser_download` |')) || '';
  const flader = {
    'tools.js': [beskr, [/like Save link as/, /url saves the final answer, whatever its type/, /a click that opens a page ends in no-download/]],
    'README.md': [sektion('README.md'), [/«Save link as»/, /whatever its type/, /A click that ends in a page \(HTML\) is a navigation, not a download: the answer is `no-download`/]],
    'mcp-server/README.md': [sektion('mcp-server/README.md'), [/«Save link as»/, /whatever its type/, /A click that ends in a page \(HTML\) is a navigation, not a download: the answer is `no-download`/]],
    'CHANGELOG.md': [clDel, [/«Save link as»/, /whatever its type/, /A click that ends in a page is a navigation, and the answer is `no-download`/]],
    'content/browsermcp-docs-tools.md': [dokRaekke, [/Save link as/, /whatever its type/, /a click that ends in a page is a navigation, and the answer is `no-download`/]],
  };
  const gammelt = [/does not show itself, or (?:is started|a click)/, /Chrome does not show, or the click/, /Chrome shows in the tab is not/, /a page, image or PDF Chrome shows/,
    /image, PDF, JSON or text that Chrome shows (?:is not|in the tab is not)/, /for example a page Chrome shows/];
  for (const [navn, [tekst, krav]] of Object.entries(flader)) {
    assert.ok(tekst.length > 200, `${navn}: the text about browser_download was not found`);
    for (const k of krav) assert.match(tekst, k, `${navn} does not say: ${k}`);
    for (const g of gammelt) assert.doesNotMatch(tekst, g, `${navn} still says the old rule: ${g}`);
  }
  assert.equal(sektion('README.md'), sektion('mcp-server/README.md'));
  // the generated tools page carries the same words as its source
  assert.match(LAES('docs/docs/tools/index.html'), /whatever its type/);
});

test('every error code the code can answer with is documented in the README tool section, and the README lists no code the code does not know', () => {
  const koder = new Set();
  for (const m of dlBlok.matchAll(/dlAfslag\(\s*\w+,\s*'([a-z0-9-]+)'/g)) koder.add(m[1]);
  for (const m of dlBlok.matchAll(/dlFejl\(\s*'([a-z0-9-]+)'/g)) koder.add(m[1]);
  for (const m of dlBlok.matchAll(/error: '([a-z0-9-]+)'/g)) koder.add(m[1]);
  for (const m of SRV.matchAll(/(?:DownloadFejl|afbryd)\(\s*(?:d,\s*|reg,\s*)?'([a-z0-9-]+)'/g)) koder.add(m[1]);
  for (const k of ['extension-too-old-for-download', 'file-exists', 'invalid-argument', 'tab-locked-for-secret']) koder.add(k);
  koder.delete('no-answer');   // the reason the server gives the extension when nothing came back; the agent gets the error text of the failed call, not this word
  koder.delete('refused');
  koder.delete('discarded');
  const readme = LAES('README.md');
  const del = readme.slice(readme.indexOf('### browser_download'), readme.indexOf('###', readme.indexOf('### browser_download') + 5));
  assert.ok(del.length > 500, 'README.md has no section for browser_download');
  const mangler = [...koder].filter((k) => !del.includes('`' + k + '`'));
  assert.deepEqual(mangler, [], `codes the code can answer with, missing from the README section: ${mangler.join(', ')}`);
  for (const k of ['no-download', 'download-new-tab', 'download-too-large', 'blob-revoked', 'download-timeout']) assert.ok(koder.has(k), `${k} is no longer a code`);
  const nævnt = [...del.matchAll(/`([a-z]+(?:-[a-z0-9]+)+)`/g)].map((m) => m[1]).filter((k) => !koder.has(k) && !/^(?:work|read|json|sha|per|e2e|type|cross)/.test(k));
  assert.deepEqual(nævnt, [], `the README names codes the code does not have: ${nævnt.join(', ')}`);
});

test('R3-S5: the download-too-large README row and Chrome hand-off note agree', async () => {
  const h = sele({ paused: [{ headers: [...ATTACH, { name: 'Content-Length', value: String(101 * MB) }] }] });
  const result = await h.url();
  assert.equal(result.error, 'download-too-large');
  assert.match(result.note, /Chrome carries on with it itself.+saves it.+shows it in the tab/);
  assert.match(result.note, /this tool did not read it/);
  assert.equal(h.chunks().length, 0);
  for (const file of ['README.md', 'mcp-server/README.md']) {
    const row = LAES(file).split('\n').find((line) => line.startsWith('| `download-too-large` |'));
    assert.match(row, /With a known length, Chrome carries on with it itself.+saves it.+shows it in the tab/, file);
    assert.match(row, /this tool keeps no file/i, file);
  }
});

test('the server\'s own text of the tool and the extension agree on the numbers: 100 MB, 1 MB pieces, 30 s default and 120 s at most', () => {
  const t = TOOLS.find((x) => x.name === 'browser_download').description;
  assert.match(t, /100 MB/);
  assert.match(t, /30000|30 s/);
  assert.match(t, /120000|120 s/);
  assert.match(dlBlok, /stykke: 1048576/);
  assert.match(dlBlok, /loft: 104857600/);
  assert.match(dlBlok, /standardMs: 30000/);
  assert.match(dlBlok, /maksMs: 120000/);
  assert.match(LAES('mcp-server/download.js'), /MAKS_BYTES = 100 \* 1024 \* 1024/);
  assert.match(LAES('extension/offscreen.js'), /DL_KOE_MAKS = 4 \* 1024 \* 1024/);
});

test('the npm package ships the new module: every ./module that index.js imports is in the "files" of mcp-server/package.json', () => {
  const filer = JSON.parse(LAES('mcp-server/package.json')).files;
  const importeret = [...LAES('mcp-server/index.js').matchAll(/from '\.\/([a-z0-9-]+\.js)'/g)].map((m) => m[1]);
  assert.ok(importeret.includes('download.js'), 'index.js no longer imports ./download.js');
  assert.deepEqual(importeret.filter((f) => !filer.includes(f)), [], 'a module that index.js imports is not in the package: the published server would not start');
});

test('no new permission: manifest.json asks for the same as before', () => {
  const m = JSON.parse(LAES('extension/manifest.json'));
  assert.deepEqual(m.permissions, ['tabs', 'tabGroups', 'cookies', 'scripting', 'storage', 'alarms', 'offscreen', 'notifications', 'webNavigation', 'debugger']);
  assert.deepEqual(m.host_permissions, ['<all_urls>']);
  assert.equal(m.optional_permissions, undefined);
  assert.ok(!m.permissions.includes('downloads'), 'the downloads permission was added');
  assert.ok(!m.permissions.includes('webRequest'), 'the webRequest permission was added');
});

test('Fetch is used by browser_download only: no other tool of the extension switches it on or off', () => {
  const uden = UDV.replace(dlBlok, '');
  const brug = [...uden.matchAll(/'Fetch\.(?:enable|disable)'/g)];
  const startOp = UDV.indexOf("chrome.debugger.sendCommand({ tabId: a.tabId }, 'Fetch.disable'");
  assert.ok(startOp > 0 && dlBlok.includes("'Fetch.disable'"));
  assert.equal(brug.length, 0, 'another part of background.js uses the Fetch domain, so browser_download could switch it off under it');
});

// ── another frame's failure, and a part of a file ──

test('a failed response from another frame neither ends the download nor hides the file behind it', async () => {
  const andenRamme = (mere) => ({ frameId: 'annonce', url: 'https://ads.example/x', ...mere });
  for (const fejl of [{ status: 404, headers: [] }, { status: 500, headers: ATTACH }, { responseErrorReason: 'ConnectionReset', headers: [] }]) {
    const h = sele({ hovedRamme: 'top', paused: [andenRamme(fejl), { status: 200, frameId: 'top', headers: ATTACH }], stykker: [{ data: b64('ABC'), base64Encoded: true, eof: true }] });
    const svar = await h.sel();
    assert.equal(svar.ok, true, JSON.stringify(svar));
    assert.equal(svar.error, undefined, JSON.stringify(svar));
  }
  // A file that comes in a hidden frame is still taken.
  const h = sele({ hovedRamme: 'top', paused: [{ status: 200, frameId: 'skjult', headers: ATTACH }], stykker: [{ data: b64('ABC'), base64Encoded: true, eof: true }] });
  assert.equal((await h.sel()).ok, true);
  // Only the frame fails: the time-out answer names it, and does not call it the last response of the download.
  for (const [fejl, ord] of [[{ status: 404, headers: [] }, '404'], [{ responseErrorReason: 'ConnectionReset', headers: [] }, 'ConnectionReset']]) {
    const g = sele({ hovedRamme: 'top', paused: [andenRamme(fejl)] });
    const svar = await g.sel();
    assert.deepEqual([svar.error, svar.status], ['no-download', undefined], JSON.stringify(svar));
    assert.match(svar.note, new RegExp(`A frame in the page failed \\(${ord}\\)`));
    assert.doesNotMatch(svar.note, /last response/);
  }
  // The main frame's own error still ends the call.
  for (const [r, kode] of [[{ status: 404, headers: [] }, 'http-error'], [{ responseErrorReason: 'ConnectionReset', headers: [] }, 'navigation-failed']]) {
    const g = sele({ hovedRamme: 'top', paused: [{ frameId: 'top', ...r }] });
    assert.equal((await g.sel()).error, kode);
  }
  // So does the error of the link the call follows, also when its frame is not the main one (a link with a target frame).
  const l = sele({ hovedRamme: 'top', tomAttr: 'rapport.pdf', paused: [{ frameId: 'ramme', status: 404, headers: [] }] });
  assert.equal((await l.sel()).error, 'http-error');
});

test('a 206 is taken only when it is the whole file', async () => {
  const del = (range) => [...ATTACH, { name: 'Content-Length', value: '3' }, ...(range ? [{ name: 'Content-Range', value: range }] : [])];
  for (const range of ['bytes 0-2/6', 'bytes 3-5/6', 'bytes 0-2/*', 'bytes */6', null]) {
    const h = sele({ paused: [{ status: 206, headers: del(range) }], stykker: [{ data: b64('ABC'), base64Encoded: true, eof: true }] });
    const svar = await h.url();
    assert.equal(svar.error, 'download-incomplete', `${range}: ${JSON.stringify(svar)}`);
    assert.match(svar.note, /206 Partial Content/);
    assert.equal(h.chunks().length, 0, `${range}: something was saved`);
    assert.equal(h.af('Fetch.takeResponseBodyAsStream').length, 0);
  }
  const h = sele({ paused: [{ status: 206, headers: del('bytes 0-2/3') }], stykker: [{ data: b64('ABC'), base64Encoded: true, eof: true }] });
  assert.equal((await h.url()).ok, true);
  // A part that is not the download (an ad's media frame) does not end the call.
  const a = sele({ hovedRamme: 'top', paused: [{ status: 206, frameId: 'annonce', headers: [{ name: 'content-type', value: 'video/mp4' }, { name: 'Content-Range', value: 'bytes 0-1/9' }] }, { status: 200, frameId: 'top', headers: ATTACH }], stykker: [{ data: b64('ABC'), base64Encoded: true, eof: true }] });
  assert.equal((await a.sel()).ok, true);
});
