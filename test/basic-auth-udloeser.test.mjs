/**
 * D24c · planens del 2.4, væg T8, udløseren. Kilde: IMPL-browsermcp-e2e-2026-12-10.md linje 558 («Basic auth løst i Browser MCP selv via
 * popuppen (koden tastes som i 2.5's «Godkend login» og går til continueWithAuth uden om agenten; ...), bygget efter 2.5, med prisen for
 * Fetch-aflytning målt først»), prismålingen fund/2.4-T8-fetch-pris.md (linje 61: svar-trinnet giver ingen login-hændelse; linje 64-68:
 * «Valgt udformning: «opdag»») og udkastets krav pakker/bmcp-24-handover.UDKAST.json, 2.4-BYG-B (1): «Almindelige sider uden en
 * auth-udfordring må ikke få Fetch-aflytning.»
 *
 * D24b har bygget svarvejen (Fetch.authRequired → kort i popuppen → Fetch.continueWithAuth). Uden en udløser sender Chrome aldrig
 * Fetch.authRequired. Det, prøven kræver af extension/background.js (spejlet byte-identisk i mcp-server/extension/background.js):
 *
 *   1. Network er kun tændt, mens agentens browser_navigate kører i en fane, sessionen allerede har: Network.enable til fanen, før
 *      adressen sendes (tabs.update), og Network.disable, når navigate er slut, medmindre en optagelse (browser_network) eller et
 *      browser_wait_for_network stadig bruger Network på fanen (husets tæller netVenter og netSluk fra #134).
 *   2. Network.responseReceived med type 'Document', status 401 og en WWW-Authenticate-linje, hvis første ord er «Basic» (navn og ord
 *      uden hensyn til store og små bogstaver; flere udfordringer står adskilt af linjeskift), mens navigate kører på fanen, og intet
 *      kort står åbent:
 *        chrome.debugger.sendCommand({ tabId }, 'Fetch.enable', { handleAuthRequests: true,
 *          patterns: [{ urlPattern: '<oprindelse>/*', resourceType: 'Document', requestStage: 'Request' }] })
 *      og derefter én genhentning af dokumentet: Page.navigate { url: response.url, frameId: params.frameId }. Højst én gang pr.
 *      navigate. Et dokument, der står pauset på forespørgsels-trinnet (Fetch.requestPaused uden responseStatusCode og uden
 *      responseErrorReason), slippes med Fetch.continueRequest { requestId }.
 *   3. Er en download armeret på fanen (browser_download, linje 14022 på 52658ba6), kommer login-mønsteret med ved siden af
 *      download-mønsteret i ét Fetch.enable, og udløseren svarer ikke på pauser dér (download-lytteren gør). Når kortet slutter, får
 *      fanen download-mønsteret tilbage ({ patterns: [{ resourceType: 'Document', requestStage: 'Response' }] }) og intet Fetch.disable.
 *   4. Fetch slukkes (Fetch.disable), efter kortets svar er givet til Chrome (Fill: continueWithAuth med ProvideCredentials, Refuse:
 *      CancelAuth), eller når der efter BASIC_UDLOESER.utenKortMs (en var på topniveau, som prøven sætter ned) ikke står et
 *      basic-auth-kort for fanen. At navigate slutter, slukker ikke Fetch, for kortet kan stadig stå åbent.
 *   5. Proxy (407 og Proxy-Authenticate), Digest, Bearer, Negotiate alene, en 401 uden udfordring, andre typer end Document og en 401
 *      efter navigate giver intet Fetch.enable. Manifestets tilladelser er uændrede.
 *
 * Prøve 1, 3 (vagten med optagelsen), 9 og 10 er grønne allerede på 52658ba6, med vilje, som vagter. De andre fejler der på deres første
 * påstand: navigate tænder ikke Network, og en 401 med Basic tænder ikke Fetch.
 *
 * Ingen Chrome, intet net, ingen porte: udvidelsen kører i husets VM-sele (test/hjaelp/hemmelig-sele.mjs), og Chromes hændelser fyres
 * direkte ind. 127.0.0.1:29881 er kun en tekst i hændelserne. SECRET er selens opdigtede testkode.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { SECRET, TAB, lavHarness } from './hjaelp/hemmelig-sele.mjs';
import { vent } from './hjaelp/falsk-udvidelse.mjs';

const ROD = dirname(dirname(fileURLToPath(import.meta.url)));
const ORIGIN = 'http://127.0.0.1:29881';
const U = `${ORIGIN}/hemmelig`;
const LOGIN = { handleAuthRequests: true, patterns: [{ urlPattern: `${ORIGIN}/*`, resourceType: 'Document', requestStage: 'Request' }] };
const DL_MOENSTER = { resourceType: 'Document', requestStage: 'Response' };   // browser_download's own Fetch.enable (background.js line 14022 on 52658ba6)
const BASIC = { 'WWW-Authenticate': 'Basic realm="Testrum"' };
const FRIST = { timeout: 30000 };

// The extension builds its objects in its own vm realm. A JSON copy makes them comparable with the strict deepEqual (as test/velkomst-aabning.test.mjs does).
const ud = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
const kanon = (o) => JSON.stringify(o, Object.keys(o).sort());

// The tab with the session, as in the house harness, but the test drives the navigation: tabs.update takes the address and nothing more, so the
// 401 can arrive while browser_navigate still waits for the page. fuldfoer() lets the page finish.
function lav() {
  const ref = {};
  const h = lavHarness({ rig: true, svar: {
    'tabs.update': () => ({ id: TAB, url: ref.h.side.doc.url, windowId: 1, active: true, status: 'complete', title: 'Sign in' }),
  } });
  ref.h = h;
  return h;
}

// A wait that gives null on timeout, so that a missing call fails as an assertion.
async function vente(f, ms = 3000) {
  const slut = Date.now() + ms;
  for (;;) {
    let v = null;
    try { v = await f(); } catch { v = null; }
    if (v) return v;
    if (Date.now() > slut) return null;
    await vent(15);
  }
}
const status = async (h) => (await h.popup({ op: 'status' })).kort;
const authKort = (h) => vente(async () => { const k = await status(h); return k && k.art === 'basic-auth' ? k : null; });
async function udfyld(h, besked) {
  let r = null;
  for (let i = 0; i < 200; i++) {
    r = await h.popup({ op: 'udfyld', ...besked });
    if (!r || r.fejl !== 'too-early') return r;
    await vent(15);
  }
  return r;
}
// A card the test leaves behind is refused, so its timer does not keep the process alive.
async function ryd(h) { try { const k = await status(h); if (k) await h.popup({ op: 'afvis', id: k.id }); } catch { /* nothing to end */ } }

const tilFanen = (c) => c.sti === 'debugger.sendCommand' && c.args[0] && c.args[0].tabId === TAB && !c.args[0].sessionId;
const cdpKald = (h, metode) => h.optager.kald.filter((c) => tilFanen(c) && c.args[1] === metode);
const indeks = (h, metode) => h.optager.kald.map((c, i) => (tilFanen(c) && c.args[1] === metode ? i : -1)).filter((i) => i >= 0);
const adresseSendt = (h) => h.optager.kald.findIndex((c) => c.sti === 'tabs.update' && c.args[1] && c.args[1].url === U);
// What Fetch is set to on the tab now: each Fetch.enable replaces the patterns before it (CDP), and Fetch.disable turns it off.
function fetchNu(h) {
  let nu = null;
  for (const c of h.optager.kald) {
    if (!tilFanen(c)) continue;
    if (c.args[1] === 'Fetch.enable') nu = ud(c.args[2] ?? {});
    else if (c.args[1] === 'Fetch.disable') nu = null;
  }
  return nu;
}
const enables = (h, ms = 2000, antal = 1) => vente(async () => (cdpKald(h, 'Fetch.enable').length >= antal ? cdpKald(h, 'Fetch.enable') : null), ms).then((x) => x || cdpKald(h, 'Fetch.enable'));

// browser_navigate in the session's tab, up to the moment the address has gone to Chrome.
async function startNav(h) {
  await vent(30);
  const nav = h.send('navigate', { url: U });
  const sendt = await vente(async () => adresseSendt(h) >= 0, 5000);
  if (!sendt) {
    const r = await Promise.race([nav, vent(50).then(() => 'still waiting')]);
    assert.fail(`browser_navigate never sent the address to the tab, so the test cannot go on: ${JSON.stringify(r)}`);
  }
  // Wrapped, so the async function does not adopt the pending navigate promise and wait for the whole navigation.
  return { nav };
}
// The page loads: Chrome says «loading», then «complete», and browser_navigate answers.
async function fuldfoer(h, nav) {
  if (!nav) return null;
  h.nytDokument('doc-2', U);
  const fane = { id: TAB, url: U, windowId: 1, active: true, status: 'complete', title: 'Hemmelig' };
  await h.u.fyr('tabs.onUpdated', TAB, { status: 'loading', url: U }, { ...fane, status: 'loading' });
  await vent(10);
  await h.u.fyr('tabs.onUpdated', TAB, { status: 'complete' }, fane);
  return Promise.race([nav, vent(5000).then(() => ({ __frist: true }))]);
}
// The document's answer as CDP's Network domain reports it, with the ExtraInfo event that carries no url and no type.
async function svar(h, { headers = BASIC, type = 'Document', status = 401, requestId = 'r401', url = U } = {}) {
  const statusText = status === 401 ? 'Unauthorized' : status === 407 ? 'Proxy Authentication Required' : 'OK';
  await h.u.fyr('debugger.onEvent', { tabId: TAB }, 'Network.responseReceived', { requestId, loaderId: requestId, frameId: 'F', type, timestamp: 1,
    response: { url, status, statusText, headers, mimeType: 'text/html' } });
  await h.u.fyr('debugger.onEvent', { tabId: TAB }, 'Network.responseReceivedExtraInfo', { requestId, statusCode: status, headers, blockedCookies: [] });
}
const AUTH = (scheme = 'basic', realm = 'Testrum') => ({
  requestId: 'interception-1',
  request: { url: U, method: 'GET', headers: {}, initialPriority: 'VeryHigh', referrerPolicy: 'strict-origin-when-cross-origin' },
  frameId: 'F', resourceType: 'Document',
  authChallenge: { source: 'Server', origin: ORIGIN, scheme, realm },
});
const authKrav = (h, scheme, realm) => h.u.fyr('debugger.onEvent', { tabId: TAB }, 'Fetch.authRequired', AUTH(scheme, realm));
const pause = (h, requestId, ekstra = {}) => h.u.fyr('debugger.onEvent', { tabId: TAB }, 'Fetch.requestPaused', { requestId,
  request: { url: U, method: 'GET', headers: {}, initialPriority: 'VeryHigh', referrerPolicy: 'strict-origin-when-cross-origin' },
  frameId: 'F', resourceType: 'Document', networkId: 'r401-igen', ...ekstra });
const IKKE_TAENDT = 'a 401 with Basic on the document during browser_navigate did not turn on Fetch with handleAuthRequests, so Chrome never sends Fetch.authRequired (fund/2.4-T8-fetch-pris.md, «opdag»)';

test('T8 udløser 1: an ordinary page during browser_navigate gets no Fetch interception and is not loaded twice', FRIST, async () => {
  const h = lav();
  let nav = null;
  try {
    ({ nav } = await startNav(h));
    await svar(h, { status: 200, headers: { 'Content-Type': 'text/html' }, requestId: 'r200' });
    await fuldfoer(h, nav); nav = null;
    await vent(50);
    assert.deepEqual(cdpKald(h, 'Fetch.enable').map((c) => ud(c.args[2])), [], 'an ordinary page without an auth challenge got Fetch interception (UDKAST 2.4-BYG-B (1))');
    assert.equal(cdpKald(h, 'Page.navigate').length, 0, 'an ordinary page was loaded a second time');
  } finally { await fuldfoer(h, nav); await ryd(h); }
});

test('T8 udløser 2: Network is on while browser_navigate runs, from before the address is sent, and off again when it ends', FRIST, async () => {
  const h = lav();
  let nav = null;
  try {
    ({ nav } = await startNav(h));
    const taend = indeks(h, 'Network.enable');
    assert.ok(taend.length >= 1 && taend[0] < adresseSendt(h),
      'browser_navigate did not turn on Network before it sent the address, so the 401 on the document cannot be seen (fund/2.4-T8-fetch-pris.md, «opdag»: Network alone on ordinary pages)');
    const r = await fuldfoer(h, nav); nav = null;
    assert.ok(r && !r.__frist, `browser_navigate did not answer after the page had loaded: ${JSON.stringify(r)}`);
    await vente(async () => indeks(h, 'Network.disable').some((i) => i > taend[0]), 2000);
    await vent(50);
    assert.equal(indeks(h, 'Network.disable').filter((i) => i > taend[0]).length, 1,
      'Network was not turned off exactly once when browser_navigate ended (house rule: Network is off when no one uses it, netSluk)');
    assert.equal(h.u.hent('netVenter').has(TAB), false, 'the count of Network users on the tab did not go back to zero after browser_navigate');
  } finally { await fuldfoer(h, nav); await ryd(h); }
});

test('T8 udløser 3: a running capture (browser_network) keeps Network on when browser_navigate ends', FRIST, async () => {
  const h = lav();
  let nav = null;
  try {
    await vent(30);
    const start = await Promise.race([Promise.resolve().then(() => h.u.hent('netStart')(TAB, 'proeve-ejer')), vent(3000).then(() => null)]);
    assert.equal(start && start.ok, true, `the capture did not start, so this guard proves nothing: ${JSON.stringify(start)}`);
    const foer = indeks(h, 'Network.disable').length;
    ({ nav } = await startNav(h));
    await fuldfoer(h, nav); nav = null;
    await vent(50);
    assert.equal(indeks(h, 'Network.disable').length, foer, 'browser_navigate turned Network off under a running capture');
    assert.equal(h.u.hent('netAktiv')(TAB), true, 'the capture stopped when browser_navigate ended');
  } finally { await fuldfoer(h, nav); await ryd(h); }
});

test('T8 udløser 4: a Document 401 with Basic turns on Fetch for that origin only, loads the document once more, and lets the paused request go on', FRIST, async () => {
  const h = lav();
  let nav = null;
  try {
    ({ nav } = await startNav(h));
    await svar(h);
    const en = await enables(h);
    assert.equal(en.length, 1, IKKE_TAENDT);
    assert.deepEqual(ud(en[0].args[2]), LOGIN,
      'Fetch.enable must hold exactly the login pattern for the origin that challenged: Document on the request stage (the response stage gives no Fetch.authRequired, fund/2.4-T8-fetch-pris.md line 61)');
    const nv = await vente(async () => (cdpKald(h, 'Page.navigate').length ? cdpKald(h, 'Page.navigate') : null), 2000) || [];
    assert.equal(nv.length, 1, 'the document was not loaded once more after Fetch was turned on, so the 401 Chrome already has is all the page gets');
    const p = ud(nv[0].args[2]) || {};
    assert.equal(p.url, U, 'the new load went to another address than the one that answered 401');
    assert.equal(p.frameId, 'F', 'the new load did not name the frame whose document answered 401');
    assert.ok(indeks(h, 'Page.navigate')[0] > indeks(h, 'Fetch.enable')[0], 'the document was loaded again before Fetch was on');
    // The new load answers 401 again until the login is given: that must not start a second round.
    await svar(h, { requestId: 'r401-2' });
    await vent(100);
    assert.equal(cdpKald(h, 'Fetch.enable').length, 1, 'a second 401 in the same browser_navigate turned on Fetch again');
    assert.equal(cdpKald(h, 'Page.navigate').length, 1, 'a second 401 in the same browser_navigate loaded the page again (a loop)');
    // The request stage pauses the document before it is sent; it has to go on, or the page hangs.
    await pause(h, 'pause-1');
    const fort = await vente(async () => (cdpKald(h, 'Fetch.continueRequest').length ? cdpKald(h, 'Fetch.continueRequest') : null), 2000) || [];
    assert.equal(fort.length, 1, 'the document paused on the request stage was not let go on (Fetch.continueRequest)');
    assert.deepEqual(ud(fort[0].args[2]), { requestId: 'pause-1' });
    await authKrav(h);
    await authKort(h);
  } finally { await fuldfoer(h, nav); await ryd(h); }
});

test('T8 udløser 5: with browser_download armed on the tab, the login pattern joins the download pattern, and the download pattern is back after the card', FRIST, async () => {
  const h = lav();
  let nav = null;
  try {
    vm.runInContext(`download = { id: 'dl-proeve', port: 29882, tabId: ${TAB}, armeret: true }`, h.u.ctx);
    await vm.runInContext(`chrome.debugger.sendCommand({ tabId: ${TAB} }, 'Fetch.enable', { patterns: [{ resourceType: 'Document', requestStage: 'Response' }] })`, h.u.ctx);
    ({ nav } = await startNav(h));
    await svar(h, { headers: { 'www-authenticate': 'basic realm="Lager"' } });
    const en = await enables(h, 2000, 2);
    assert.equal(en.length, 2, `${IKKE_TAENDT} (here with a download armed on the tab, and the header in lower case)`);
    const flettet = ud(en[1].args[2]) || {};
    assert.equal(flettet.handleAuthRequests, true, 'the Fetch.enable on the download tab did not ask Chrome for the login challenge');
    assert.deepEqual((flettet.patterns || []).map(kanon).sort(), [DL_MOENSTER, LOGIN.patterns[0]].map(kanon).sort(),
      'Fetch.enable replaces the patterns already set (CDP): the download\'s own pattern must stay next to the login pattern');
    // On a tab with an armed download the download listener answers every pause (dlPauset); a second answer to one requestId is an error in Chrome.
    const foer = h.optager.kald.length;
    await pause(h, 'pause-dl-1');
    await pause(h, 'pause-dl-2', { responseStatusCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/pdf' }] });
    await vent(100);
    const svarPaaPause = h.optager.kald.slice(foer).filter((c) => tilFanen(c) && /^Fetch\.(continueRequest|continueResponse|failRequest|fulfillRequest)$/.test(c.args[1]));
    assert.deepEqual(svarPaaPause.map((c) => c.args[1]), [], 'the trigger answered a pause on a tab where browser_download answers them');
    await authKrav(h);
    const k = await authKort(h);
    assert.ok(k, 'no basic-auth card after Fetch.authRequired (D24b)');
    assert.deepEqual(ud(await h.popup({ op: 'afvis', id: k.id })), { ok: true });
    const tilbage = await vente(async () => { const nu = fetchNu(h); return nu && !nu.handleAuthRequests && (nu.patterns || []).length === 1 ? nu : null; }, 2000);
    assert.ok(tilbage, `the download pattern did not come back after the card; Fetch on the tab is now ${JSON.stringify(fetchNu(h))}`);
    assert.deepEqual(tilbage.patterns, [DL_MOENSTER], 'the tab did not get exactly the download\'s own pattern back');
    const flettetIdx = indeks(h, 'Fetch.enable')[1];
    assert.deepEqual(indeks(h, 'Fetch.disable').filter((i) => i > flettetIdx), [], 'Fetch was turned off under the armed download');
  } finally {
    await fuldfoer(h, nav); await ryd(h);
    try { vm.runInContext('download = null', h.u.ctx); } catch { /* nothing to reset */ }
  }
});

test('T8 udløser 6: Fill turns Fetch off after Chrome has the login, not before, and the end of browser_navigate does not turn it off', FRIST, async () => {
  const h = lav();
  let nav = null;
  try {
    ({ nav } = await startNav(h));
    await svar(h);
    assert.equal((await enables(h)).length, 1, IKKE_TAENDT);
    await authKrav(h);
    const k = await authKort(h);
    assert.ok(k, 'no basic-auth card after Fetch.authRequired (D24b)');
    const r = await fuldfoer(h, nav); nav = null;
    assert.ok(r && !r.__frist, `browser_navigate did not answer after the page had loaded: ${JSON.stringify(r)}`);
    await vent(50);
    assert.deepEqual(fetchNu(h), LOGIN, 'Fetch was changed when browser_navigate ended while the card was still open, so the login would not reach the page');
    assert.deepEqual(ud(await udfyld(h, { id: k.id, brugernavn: 'testbruger', vaerdi: SECRET })), { ok: true });
    const slukket = await vente(async () => (fetchNu(h) === null ? true : null), 2000);
    assert.ok(slukket, `Fetch is still on after the card ended with Fill: ${JSON.stringify(fetchNu(h))}`);
    const login = indeks(h, 'Fetch.continueWithAuth');
    assert.equal(login.length, 1, 'Chrome did not get exactly one continueWithAuth (D24b)');
    assert.ok(indeks(h, 'Fetch.disable').at(-1) > login[0], 'Fetch.disable came before continueWithAuth: Fetch.disable lets the paused request go on without the login');
  } finally { await fuldfoer(h, nav); await ryd(h); }
});

test('T8 udløser 7: Refuse turns Fetch off after Chrome has CancelAuth', FRIST, async () => {
  const h = lav();
  let nav = null;
  try {
    ({ nav } = await startNav(h));
    await svar(h);
    assert.equal((await enables(h)).length, 1, IKKE_TAENDT);
    await authKrav(h);
    const k = await authKort(h);
    assert.ok(k, 'no basic-auth card after Fetch.authRequired (D24b)');
    assert.deepEqual(ud(await h.popup({ op: 'afvis', id: k.id })), { ok: true });
    const slukket = await vente(async () => (fetchNu(h) === null ? true : null), 2000);
    assert.ok(slukket, `Fetch is still on after the card ended with Refuse: ${JSON.stringify(fetchNu(h))}`);
    const afvist = indeks(h, 'Fetch.continueWithAuth');
    assert.equal(afvist.length, 1, 'Chrome did not get exactly one continueWithAuth (D24b)');
    assert.ok(indeks(h, 'Fetch.disable').at(-1) > afvist[0], 'Fetch.disable came before CancelAuth');
  } finally { await fuldfoer(h, nav); await ryd(h); }
});

test('T8 udløser 8: when no basic-auth card comes (Chrome chose another scheme), Fetch is turned off by itself', FRIST, async () => {
  const h = lav();
  let nav = null;
  try {
    const B = h.u.hent('BASIC_UDLOESER');
    if (B) B.utenKortMs = 150;
    ({ nav } = await startNav(h));
    await svar(h, { headers: { 'WWW-Authenticate': 'Negotiate\nBasic realm="Testrum"' } });
    assert.equal((await enables(h)).length, 1, `${IKKE_TAENDT} (here Basic is offered on the second line, after Negotiate)`);
    assert.ok(B && typeof B === 'object', 'BASIC_UDLOESER is missing: a top-level var { utenKortMs }, so the wait without a card can be set in the test');
    await authKrav(h, 'negotiate', '');
    const slukket = await vente(async () => (fetchNu(h) === null ? true : null), 2000);
    assert.ok(slukket, `Fetch stayed on although no basic-auth card came: ${JSON.stringify(fetchNu(h))}`);
  } finally { await fuldfoer(h, nav); await ryd(h); }
});

test('T8 udløser 9: Proxy, Digest, Bearer, Negotiate, a 401 without a challenge, other request types and a 401 after browser_navigate give no Fetch interception', FRIST, async () => {
  const h = lav();
  let nav = null;
  try {
    ({ nav } = await startNav(h));
    const ikke = [
      { requestId: 'digest', headers: { 'WWW-Authenticate': 'Digest realm="Testrum", nonce="abc", qop="auth"' } },
      { requestId: 'bearer', headers: { 'WWW-Authenticate': 'Bearer realm="api"' } },
      { requestId: 'negotiate', headers: { 'WWW-Authenticate': 'Negotiate' } },
      { requestId: 'basicx', headers: { 'WWW-Authenticate': 'BasicX realm="x"' } },
      { requestId: 'proxy', status: 407, headers: { 'Proxy-Authenticate': 'Basic realm="proxy"' } },
      { requestId: 'uden', headers: {} },
      { requestId: 'xhr', type: 'XHR' },
      { requestId: 'fetch', type: 'Fetch' },
      { requestId: 'billede', type: 'Image' },
    ];
    for (const s of ikke) await svar(h, s);
    await vent(100);
    assert.deepEqual(cdpKald(h, 'Fetch.enable').map((c) => ud(c.args[2])), [], 'Fetch was turned on for something that is not a document answering 401 with Basic');
    await fuldfoer(h, nav); nav = null;
    await svar(h, { requestId: 'efter' });
    await vent(100);
    assert.deepEqual(cdpKald(h, 'Fetch.enable').map((c) => ud(c.args[2])), [], 'a 401 after browser_navigate had ended turned on Fetch');
    assert.equal(cdpKald(h, 'Page.navigate').length, 0, 'a page was loaded again without a Basic challenge during browser_navigate');
  } finally { await fuldfoer(h, nav); await ryd(h); }
});

test('T8 udløser 10: no new permission in the manifest, and the mirror is the same file', () => {
  const FOER = ['alarms', 'cookies', 'debugger', 'notifications', 'offscreen', 'scripting', 'storage', 'tabGroups', 'tabs', 'webNavigation'];
  for (const sti of ['extension/manifest.json', 'mcp-server/extension/manifest.json']) {
    const m = JSON.parse(readFileSync(join(ROD, sti), 'utf8'));
    assert.deepEqual([...(m.permissions || [])].sort(), FOER, `${sti}: the permissions changed (UDKAST 2.4-BYG-B review: no new permission)`);
    assert.deepEqual(m.host_permissions, ['<all_urls>'], `${sti}: host_permissions changed`);
    assert.equal(m.optional_permissions, undefined, `${sti}: optional_permissions were added`);
    assert.equal(m.optional_host_permissions, undefined, `${sti}: optional_host_permissions were added`);
  }
  assert.ok(readFileSync(join(ROD, 'extension/background.js')).equals(readFileSync(join(ROD, 'mcp-server/extension/background.js'))),
    'mcp-server/extension/background.js is not byte-identical with extension/background.js');
});

// ── Fuld-review 8214b0de, step 3: the guard of the wait without a card (mutants C22, C23 in fund/MUT-login.md) ──────────────────────────────────
// What Fetch is set to on any tab (fetchNu above is the session's tab only).
function fetchPaa(h, tab) {
  let nu = null;
  for (const c of h.optager.kald) {
    if (c.sti !== 'debugger.sendCommand' || !c.args[0] || c.args[0].tabId !== tab || c.args[0].sessionId) continue;
    if (c.args[1] === 'Fetch.enable') nu = ud(c.args[2] ?? {});
    else if (c.args[1] === 'Fetch.disable') nu = null;
  }
  return nu;
}

test('T8 udløser 11: a card that stays open longer than the wait without a card keeps Fetch on, and Fill still reaches Chrome with Fetch on', FRIST, async () => {
  const h = lav();
  let nav = null;
  try {
    const B = h.u.hent('BASIC_UDLOESER');
    assert.ok(B && typeof B === 'object', 'BASIC_UDLOESER is missing: a top-level var { utenKortMs }, so the wait without a card can be set in the test');
    B.utenKortMs = 300;   // 10 000 in the product: the clock of the round runs out while the person is still typing
    ({ nav } = await startNav(h));
    await svar(h);
    assert.equal((await enables(h)).length, 1, IKKE_TAENDT);
    await authKrav(h);
    const k = await authKort(h);
    assert.ok(k, 'no basic-auth card after Fetch.authRequired (D24b)');
    const r = await fuldfoer(h, nav); nav = null;
    assert.ok(r && !r.__frist, `browser_navigate did not answer after the page had loaded: ${JSON.stringify(r)}`);
    await vent(900);   // three times the wait: the clock of the round has run out, and the card is still open
    assert.ok(await status(h), 'the card went away by itself within the time limit of the card, so this proves nothing');
    assert.deepEqual(fetchNu(h), LOGIN, `Fetch was changed when the wait without a card ran out while the card was open, so Chrome loses the request and the person's login cannot reach the page: ${JSON.stringify(fetchNu(h))}`);
    assert.deepEqual(indeks(h, 'Fetch.disable'), [], 'Fetch was turned off while the card was open');
    // Fill goes to Chrome, and only then is Fetch turned off.
    assert.deepEqual(ud(await udfyld(h, { id: k.id, brugernavn: 'testbruger', vaerdi: SECRET })), { ok: true });
    const login = indeks(h, 'Fetch.continueWithAuth');
    assert.equal(login.length, 1, 'Chrome did not get exactly one continueWithAuth after the long wait (D24b)');
    assert.deepEqual(ud(h.optager.kald[login[0]].args[2]), { requestId: 'interception-1', authChallengeResponse: { response: 'ProvideCredentials', username: 'testbruger', password: SECRET } });
    const slukket = await vente(async () => (fetchNu(h) === null ? true : null), 2000);
    assert.ok(slukket, `Fetch is still on after the card ended with Fill: ${JSON.stringify(fetchNu(h))}`);
    assert.ok(indeks(h, 'Fetch.disable').at(-1) > login[0], 'Fetch.disable came before continueWithAuth');
  } finally { await fuldfoer(h, nav); await ryd(h); }
});

test('T8 udløser 12: the clock of another tab turns off that tab\'s Fetch only: the tab of the open card keeps its Fetch', FRIST, async () => {
  const h = lav();
  let nav = null;
  const ANDEN = TAB + 1;
  const ANDEN_LOGIN = { handleAuthRequests: true, patterns: [{ urlPattern: 'http://127.0.0.2:29881/*', resourceType: 'Document', requestStage: 'Request' }] };
  try {
    const B = h.u.hent('BASIC_UDLOESER');
    assert.ok(B && typeof B === 'object', 'BASIC_UDLOESER is missing: a top-level var { utenKortMs }, so the wait without a card can be set in the test');
    B.utenKortMs = 300;
    ({ nav } = await startNav(h));
    await svar(h);
    assert.equal((await enables(h)).length, 1, IKKE_TAENDT);
    await authKrav(h);
    const k = await authKort(h);
    assert.ok(k, 'no basic-auth card after Fetch.authRequired (D24b)');
    const r = await fuldfoer(h, nav); nav = null;
    assert.ok(r && !r.__frist, `browser_navigate did not answer after the page had loaded: ${JSON.stringify(r)}`);
    // A second tab in the state a round leaves it in: its origin in basicFaner, Fetch on, and the wait running. It has no card.
    vm.runInContext(`basicFaner.set(${ANDEN}, { origin: 'http://127.0.0.2:29881', timer: null })`, h.u.ctx);
    await vm.runInContext(`chrome.debugger.sendCommand({ tabId: ${ANDEN} }, 'Fetch.enable', ${JSON.stringify(ANDEN_LOGIN)})`, h.u.ctx);
    assert.deepEqual(fetchPaa(h, ANDEN), ANDEN_LOGIN, 'the set-up did not put Fetch on for the second tab, so this proves nothing');
    h.u.hent('basicUr')(ANDEN);
    await vent(900);   // the clocks of both tabs have run out
    assert.ok(await status(h), 'the card went away by itself within the time limit of the card, so this proves nothing');
    assert.deepEqual(fetchPaa(h, TAB), LOGIN, `the clock of a tab ran out and turned off Fetch on the tab with the open card: ${JSON.stringify(fetchPaa(h, TAB))}`);
    assert.equal(fetchPaa(h, ANDEN), null, `the clock of a tab without a card did not turn off that tab's own Fetch: ${JSON.stringify(fetchPaa(h, ANDEN))}`);
    assert.equal(vm.runInContext(`basicFaner.has(${ANDEN})`, h.u.ctx), false, 'the second tab is still marked as a login round after its wait ran out');
    assert.deepEqual(ud(await udfyld(h, { id: k.id, brugernavn: 'testbruger', vaerdi: SECRET })), { ok: true });
    assert.equal(indeks(h, 'Fetch.continueWithAuth').length, 1, 'Chrome did not get exactly one continueWithAuth (D24b)');
    assert.equal(await vente(async () => (fetchNu(h) === null ? true : null), 2000), true, `Fetch is still on after the card ended with Fill: ${JSON.stringify(fetchNu(h))}`);
  } finally { await fuldfoer(h, nav); await ryd(h); }
});

test('T8 udløser F7: the error page of the first 401, committed after the card opened, keeps the card; a new document still ends it', FRIST, async () => {
  const h = lav();
  let nav = null;
  const svarTilChrome = () => cdpKald(h, 'Fetch.continueWithAuth').map((c) => ud(c.args[2]).authChallengeResponse.response);
  const nytDok = (frame) => h.u.fyr('debugger.onEvent', { tabId: TAB }, 'Page.frameNavigated', { frame: { id: 'F', ...frame } });
  try {
    ({ nav } = await startNav(h));
    await svar(h);   // loaderId 'r401'
    assert.equal((await enables(h)).length, 1, IKKE_TAENDT);
    await authKrav(h);
    assert.ok(await authKort(h), 'no basic-auth card after Fetch.authRequired');
    // The order measured in Chrome 26/12: the card first, then the commit of the first 401's error page.
    await nytDok({ loaderId: 'r401', url: 'chrome-error://chromewebdata/', unreachableUrl: U });
    await vent(50);
    assert.equal((await status(h))?.art, 'basic-auth', 'the late commit of the first 401 closed the login card');
    assert.deepEqual(svarTilChrome(), [], 'Chrome got an answer although nobody answered the card');
    await nytDok({ loaderId: 'doc-left', url: `${ORIGIN}/away` });
    await vent(50);
    assert.equal(await status(h), null, 'a new document did not end the card');
    assert.deepEqual(svarTilChrome(), ['CancelAuth']);
  } finally { await fuldfoer(h, nav); await ryd(h); }
});

// An iframe («Document» with its own frameId) that answers 401: the same round as for the main frame, with the card tied to the subframe.
async function underrammeKort(h) {
  const { nav } = await startNav(h);
  await h.u.fyr('debugger.onEvent', { tabId: TAB }, 'Network.responseReceived', { requestId: 'sub401', loaderId: 'sub401', frameId: 'SUB', type: 'Document', timestamp: 1,
    response: { url: U, status: 401, statusText: 'Unauthorized', headers: BASIC, mimeType: 'text/html' } });
  assert.equal((await enables(h)).length, 1, IKKE_TAENDT);
  await h.u.fyr('debugger.onEvent', { tabId: TAB }, 'Fetch.authRequired', { ...AUTH(), frameId: 'SUB' });
  assert.ok(await authKort(h), 'no basic-auth card after Fetch.authRequired from the subframe');
  return nav;
}
const dokument = async (h, frame) => {
  await h.u.fyr('debugger.onEvent', { tabId: TAB }, 'Page.frameNavigated', { frame });
  await vent(50);
};
const chromeSvar = (h) => cdpKald(h, 'Fetch.continueWithAuth').map((c) => ud(c.args[2]).authChallengeResponse.response);

test('T8 udløser F7 underramme: the late error page of the subframe 401 keeps the card', FRIST, async () => {
  const h = lav();
  let nav = null;
  try {
    nav = await underrammeKort(h);
    await dokument(h, { id: 'SUB', parentId: 'F', loaderId: 'sub401', url: 'chrome-error://chromewebdata/', unreachableUrl: U });
    assert.equal((await status(h))?.art, 'basic-auth', 'the late commit of the subframe 401 closed the login card');
    assert.deepEqual(chromeSvar(h), []);
  } finally { await fuldfoer(h, nav); await ryd(h); }
});

for (const [hvor, frame] of [['the subframe', { id: 'SUB', parentId: 'F', loaderId: 'sub-new' }], ['the main frame', { id: 'F', loaderId: 'main-new' }]]) {
  test(`T8 udløser F7 underramme: a new document in ${hvor} ends the card`, FRIST, async () => {
    const h = lav();
    let nav = null;
    try {
      nav = await underrammeKort(h);
      await dokument(h, { ...frame, url: `${ORIGIN}/away` });
      assert.equal(await status(h), null, `a new document in ${hvor} did not end the card`);
      assert.deepEqual(chromeSvar(h), ['CancelAuth']);
    } finally { await fuldfoer(h, nav); await ryd(h); }
  });
}
