/**
 * D24d · planens del 2.4, væg T8: én ejer af Fetch på fanen. Kilde: IMPL-browsermcp-e2e-2026-12-10.md linje 558 («Basic auth løst i Browser
 * MCP selv via popuppen (koden tastes som i 2.5's «Godkend login» og går til continueWithAuth uden om agenten; ...)»), vægtabellen
 * tilstand/handover/2.4-E7-VAEGTABEL-1512.md linje 18 («Basic auth lykkes med brugerens popupværdi direkte til login.») og vagtprøven
 * test/download-maaling.test.mjs linje 1413 («Fetch is used by browser_download only: no other tool of the extension switches it on or off»),
 * som er rød på samlingen 82b5fc4f (4 !== 0), fordi D24c's udløser sender Fetch.enable/Fetch.disable uden for browser_download-blokken.
 * Den anden røde på samlingen er test/udvidelse-klik.test.mjs linje 171 («praecis EN lytter», 3 !== 1): D24b (background.js linje 7575) og
 * D24c (linje 7650) står hver med sin faste chrome.debugger.onEvent-lytter ved siden af dialogKoordinator (linje 2682).
 *
 * Hullet for brugeren: Fetch.enable erstatter de mønstre, der står (CDP), og Fetch.disable slipper alle pauser. En download, der armeres
 * eller slutter på fanen, mens login-kortet står åbent, tager login-aflytningen fra Chrome, så koden, brugeren taster, aldrig når siden.
 *
 * Det, prøven kræver af extension/background.js (spejlet byte-identisk i mcp-server/extension/background.js):
 *
 *   1. Login-kort åbent, og en download armeres og slutter på samme fane: intet Fetch.disable, før kortet er besvaret, og efter
 *      downloaden står fanen med præcis login-aflytningen: { handleAuthRequests: true, patterns: [login-mønstret] }.
 *   2. En download, der armeres midt i login-runden, sender ét Fetch.enable med begge mønstre og handleAuthRequests: true, før siden bedes
 *      om filen. En pause på forespørgsels-trinnet får præcis ét svar (download-lytteren svarer, mens downloaden er armeret; ellers
 *      udløseren, som i prøve 1 efter downloaden).
 *   3. Kortet besvares, mens downloaden stadig er armeret: fanen får præcis download-mønstret tilbage ({ patterns: [{ resourceType:
 *      'Document', requestStage: 'Response' }] }, uden handleAuthRequests), efter Chrome har fået login'et, og intet Fetch.disable (D24c's
 *      retning, som skal blive ved med at virke).
 *   4. Når begge er slut, i hvilken som helst rækkefølge, kommer præcis ét Fetch.disable, og det er det sidste Fetch-kald til fanen.
 *   5. Kun én funktion i background.js nævner 'Fetch.enable'/'Fetch.disable' (en tekstmåling), og spejlet er byte-identisk. Den eneste
 *      undtagelse er oprydningen efter en genstartet service worker (chrome.debugger.sendCommand({ tabId: a.tabId }, 'Fetch.disable', ...)),
 *      som test/download-maaling.test.mjs kræver står ordret.
 *   6. Udvidelsen har præcis én fast chrome.debugger.onEvent-lytter, lige efter indlæsning og efter handle_dialog {action:'accept'}
 *      (opsætningen fra test/udvidelse-klik.test.mjs linje 149-163), og en afsluttet login-runde plus download efterlader ingen lytter:
 *      antallet er det samme før og efter. Basic auth's hændelser når frem gennem den ene lytter; prøve 1-4 og D24b's/D24c's egne prøver
 *      viser, at de stadig gør.
 *
 * På 82b5fc4f fejler prøve 1 (download-slutningen sender Fetch.disable under det åbne kort), 2 (downloadens Fetch.enable har hverken
 * handleAuthRequests eller login-mønstret), 4 i rækkefølgen «download først» (2 !== 1), 5 (fem funktioner sender Fetch) og 6 (3 !== 1
 * lige efter indlæsning). Prøve 3, rækkefølgen «kortet først» i prøve 4 og før/efter-ligheden i prøve 6 er grønne allerede på 82b5fc4f,
 * med vilje, som vagter (D24c's retning, og at en runde ikke efterlader lyttere).
 *
 * Ingen Chrome, intet net, ingen porte: udvidelsen kører i husets VM-sele (test/hjaelp/hemmelig-sele.mjs), Chromes hændelser fyres direkte
 * ind, og browser_download kaldes gennem udvidelsens egen dispatch, som test/download-maaling.test.mjs gør. 127.0.0.1:29881 er kun en
 * tekst i hændelserne. SECRET er selens opdigtede testkode.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { SECRET, P, TAB, lavHarness } from './hjaelp/hemmelig-sele.mjs';
import { indlaesUdvidelse, OFFSCREEN_AFSENDER } from './hjaelp/udvidelses-sele.mjs';
import { vent } from './hjaelp/falsk-udvidelse.mjs';

const ROD = dirname(dirname(fileURLToPath(import.meta.url)));
const ORIGIN = 'http://127.0.0.1:29881';
const U = `${ORIGIN}/hemmelig`;
const DL_URL = `${ORIGIN}/rapport.pdf`;
const LOGIN_MOENSTER = { urlPattern: `${ORIGIN}/*`, resourceType: 'Document', requestStage: 'Request' };
const LOGIN = { handleAuthRequests: true, patterns: [LOGIN_MOENSTER] };
const DL_MOENSTER = { resourceType: 'Document', requestStage: 'Response' };   // browser_download's own pattern (test/download-maaling.test.mjs)
const BASIC = { 'WWW-Authenticate': 'Basic realm="Testrum"' };
const FRIST = { timeout: 30000 };
const FORUDSAETNING = 'the login round of D24b/D24c did not start as on 82b5fc4f, so this test cannot measure the download against it';

// The extension builds its objects in its own vm realm. A JSON copy makes them comparable with the strict deepEqual.
const ud = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
const kanon = (o) => JSON.stringify(o, Object.keys(o).sort());

// The tab with the session, as in the house harness, but the test drives the navigation (as test/basic-auth-udloeser.test.mjs does).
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
const efter = (h, fra, metode) => h.optager.kald.map((c, i) => ({ c, i })).filter(({ c, i }) => i >= fra && tilFanen(c) && c.args[1] === metode);
const fetchKald = (h) => h.optager.kald.map((c, i) => (tilFanen(c) && /^Fetch\.(enable|disable)$/.test(c.args[1]) ? i : -1)).filter((i) => i >= 0);
const adresseSendt = (h) => h.optager.kald.findIndex((c) => c.sti === 'tabs.update' && c.args[1] && c.args[1].url === U);
const harLogin = (p) => Boolean(p) && p.handleAuthRequests === true && (p.patterns || []).some((m) => kanon(m) === kanon(LOGIN_MOENSTER));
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
  const statusText = status === 401 ? 'Unauthorized' : 'OK';
  await h.u.fyr('debugger.onEvent', { tabId: TAB }, 'Network.responseReceived', { requestId, loaderId: requestId, frameId: 'F', type, timestamp: 1,
    response: { url, status, statusText, headers, mimeType: 'text/html' } });
  await h.u.fyr('debugger.onEvent', { tabId: TAB }, 'Network.responseReceivedExtraInfo', { requestId, statusCode: status, headers, blockedCookies: [] });
}
const authKrav = (h) => h.u.fyr('debugger.onEvent', { tabId: TAB }, 'Fetch.authRequired', {
  requestId: 'interception-1',
  request: { url: U, method: 'GET', headers: {}, initialPriority: 'VeryHigh', referrerPolicy: 'strict-origin-when-cross-origin' },
  frameId: 'F', resourceType: 'Document',
  authChallenge: { source: 'Server', origin: ORIGIN, scheme: 'basic', realm: 'Testrum' },
});
// A document paused on the request stage (the login pattern), as Chrome sends it. It must get exactly one answer: from the download listener
// while a download is armed on the tab (dlPauset), from the login trigger otherwise. A second answer to one requestId is an error in Chrome.
const pause = (h, requestId) => h.u.fyr('debugger.onEvent', { tabId: TAB }, 'Fetch.requestPaused', { requestId,
  request: { url: U, method: 'GET', headers: {}, initialPriority: 'VeryHigh', referrerPolicy: 'strict-origin-when-cross-origin' },
  frameId: 'F', resourceType: 'Document', networkId: 'r401-igen' });
async function etSvarPaa(h, requestId) {
  const svarene = () => h.optager.kald.filter((c) => tilFanen(c) && /^Fetch\.(continueRequest|continueResponse|failRequest|fulfillRequest)$/.test(c.args[1])
    && c.args[2] && c.args[2].requestId === requestId);
  await vente(async () => (svarene().length ? true : null), 2000);
  await vent(50);
  return svarene().map((c) => c.args[1]);
}

// The login round as D24b and D24c built it: browser_navigate, a 401 with Basic, Fetch with the login pattern, Fetch.authRequired, the card
// in the popup, and browser_navigate has answered. The card is open when this returns.
async function loginRunde(h, t) {
  ({ nav: t.nav } = await startNav(h));
  await svar(h);
  const en = await enables(h);
  assert.equal(en.length, 1, `${FORUDSAETNING} (no Fetch.enable after the 401 with Basic)`);
  assert.deepEqual(ud(en[0].args[2]), LOGIN, FORUDSAETNING);
  await authKrav(h);
  const k = await authKort(h);
  assert.ok(k, `${FORUDSAETNING} (no basic-auth card after Fetch.authRequired)`);
  const r = await fuldfoer(h, t.nav); t.nav = null;
  assert.ok(r && !r.__frist, `${FORUDSAETNING} (browser_navigate did not answer after the page had loaded: ${JSON.stringify(r)})`);
  assert.deepEqual(fetchNu(h), LOGIN, FORUDSAETNING);
  return { k, loginIdx: indeks(h, 'Fetch.enable')[0] };
}

const live = (h, udtryk) => vm.runInContext(udtryk, h.u.ctx);
const dlArmeret = (h) => live(h, `Boolean(download && download.armeret && download.tabId === ${TAB})`);
const dlAktiv = (h) => live(h, 'download !== null');
// browser_download in url mode on the session's tab, through the extension's own dispatch, up to the moment it has armed Fetch.
async function startDl(h, id = 'dl-proeve-1') {
  const foer = h.optager.kald.length;
  const kald = Promise.resolve(h.u.hent('dispatch')(P, 'download', { id, url: DL_URL, timeout_ms: 20000 }))
    .then(ud, (e) => ({ kastet: String(e?.message || e) }));
  const armeret = await vente(async () => (dlArmeret(h) && efter(h, foer, 'Fetch.enable').length ? true : null), 3000);
  if (!armeret) {
    const r = await Promise.race([kald, vent(50).then(() => 'still waiting')]);
    assert.fail(`browser_download did not arm Fetch on the tab, so the test cannot go on: ${JSON.stringify(r)}`);
  }
  return { id, kald, foer };
}
// The server ends the download (the abort the server sends for size, disk or bad data). browser_download answers after its own cleanup.
async function stopDl(h, dl) {
  if (!dl) return null;
  await Promise.resolve(h.u.hent('dispatch')(P, 'download', { abort: true, id: dl.id })).catch(() => null);
  return Promise.race([dl.kald, vent(8000).then(() => ({ __frist: true }))]);
}
async function oprydning(h, t) {
  try { await stopDl(h, t.dl); } catch { /* already ended */ }
  t.dl = null;
  await fuldfoer(h, t.nav); t.nav = null;
  await ryd(h);
}

test('D24d 1: a download that arms and ends while the login card is open leaves the login interception on until the card is answered', FRIST, async () => {
  const h = lav();
  const t = { nav: null, dl: null };
  try {
    const { k, loginIdx } = await loginRunde(h, t);
    t.dl = await startDl(h);
    const r = await stopDl(h, t.dl); t.dl = null;
    assert.ok(r && !r.__frist, `browser_download did not answer after the server ended it: ${JSON.stringify(r)}`);
    assert.equal(dlAktiv(h), false, 'browser_download still holds its place after it answered');
    await vent(50);
    assert.deepEqual(indeks(h, 'Fetch.disable').filter((i) => i > loginIdx), [],
      'the end of browser_download sent Fetch.disable while the login card was open: Chrome lets the paused document go on without the login, so the code the person types never reaches the page');
    for (const i of indeks(h, 'Fetch.enable').filter((i) => i > loginIdx)) {
      const p = ud(h.optager.kald[i].args[2]) || {};
      assert.ok(harLogin(p), `a Fetch.enable while the card was open dropped handleAuthRequests or the login pattern (Fetch.enable replaces what was set, CDP): ${JSON.stringify(p)}`);
    }
    assert.deepEqual(fetchNu(h), LOGIN,
      'after the download, the tab must have exactly the login interception again: a download pattern left behind pauses document responses that no one answers any more, and the page hangs');
    await pause(h, 'pause-efter-dl');
    assert.deepEqual(await etSvarPaa(h, 'pause-efter-dl'), ['Fetch.continueRequest'],
      'after the download, a document paused on the request stage did not get exactly one Fetch.continueRequest (the login trigger answers it, D24c)');
    const nu = await status(h);
    assert.ok(nu && nu.id === k.id && nu.art === 'basic-auth', 'the login card did not stay open when the download ended');
    assert.deepEqual(ud(await udfyld(h, { id: k.id, brugernavn: 'testbruger', vaerdi: SECRET })), { ok: true });
    const login = indeks(h, 'Fetch.continueWithAuth');
    assert.equal(login.length, 1, 'Chrome did not get exactly one continueWithAuth after the download (D24b)');
    const slukket = await vente(async () => (fetchNu(h) === null ? true : null), 2000);
    assert.ok(slukket, `Fetch is still on after both the download and the card ended: ${JSON.stringify(fetchNu(h))}`);
    assert.ok(indeks(h, 'Fetch.disable').at(-1) > login[0], 'Fetch.disable came before continueWithAuth: it lets the paused request go on without the login');
  } finally { await oprydning(h, t); }
});

test('D24d 2: a download armed in the middle of the login round sends one Fetch.enable with both patterns and handleAuthRequests', FRIST, async () => {
  const h = lav();
  const t = { nav: null, dl: null };
  try {
    await loginRunde(h, t);
    t.dl = await startDl(h);
    const nye = efter(h, t.dl.foer, 'Fetch.enable');
    assert.equal(nye.length, 1, `arming the download must send exactly one Fetch.enable: ${JSON.stringify(nye.map((x) => ud(x.c.args[2])))}`);
    const p = ud(nye[0].c.args[2]) || {};
    assert.equal(p.handleAuthRequests, true,
      `the download's Fetch.enable dropped handleAuthRequests while the login card was open, so Chrome stops asking for the login (Fetch.enable replaces what was set, CDP): ${JSON.stringify(p)}`);
    assert.deepEqual((p.patterns || []).map(kanon).sort(), [DL_MOENSTER, LOGIN_MOENSTER].map(kanon).sort(),
      'the download\'s Fetch.enable must hold the login pattern next to the download pattern');
    assert.deepEqual(efter(h, t.dl.foer, 'Fetch.disable').map((x) => x.i), [], 'arming the download turned Fetch off under the login card');
    const hent = await vente(async () => {
      const i = h.optager.kald.findIndex((c, j) => j >= t.dl.foer && tilFanen(c) && c.args[1] === 'Page.navigate' && c.args[2] && c.args[2].url === DL_URL);
      return i >= 0 ? i : null;
    }, 2000);
    assert.ok(hent !== null && hent > nye[0].i, 'the page was asked for the file before Fetch was armed for the download');
    await pause(h, 'pause-under-dl');
    assert.deepEqual(await etSvarPaa(h, 'pause-under-dl'), ['Fetch.continueRequest'],
      'a document paused on the request stage while both are active did not get exactly one Fetch.continueRequest (the download listener answers it)');
  } finally { await oprydning(h, t); }
});

test('D24d 3: the card answered while the download is still armed leaves only the download pattern, with no Fetch.disable (the D24c direction)', FRIST, async () => {
  const h = lav();
  const t = { nav: null, dl: null };
  try {
    const { k } = await loginRunde(h, t);
    t.dl = await startDl(h);
    const armeretIdx = indeks(h, 'Fetch.enable').at(-1);
    assert.deepEqual(ud(await udfyld(h, { id: k.id, brugernavn: 'testbruger', vaerdi: SECRET })), { ok: true });
    const tilbage = await vente(async () => { const nu = fetchNu(h); return nu && !nu.handleAuthRequests && (nu.patterns || []).length === 1 ? nu : null; }, 2000);
    assert.ok(tilbage, `the download pattern did not come back alone after the card; Fetch on the tab is now ${JSON.stringify(fetchNu(h))}`);
    assert.deepEqual(tilbage, { patterns: [DL_MOENSTER] }, 'the tab did not get exactly the download\'s own Fetch.enable back (no handleAuthRequests, no login pattern)');
    assert.deepEqual(indeks(h, 'Fetch.disable').filter((i) => i > armeretIdx), [], 'Fetch was turned off under the armed download when the card ended');
    const login = indeks(h, 'Fetch.continueWithAuth');
    assert.equal(login.length, 1, 'Chrome did not get exactly one continueWithAuth (D24b)');
    assert.ok(indeks(h, 'Fetch.enable').at(-1) > login[0], 'the login interception was taken away before Chrome had the login');
    assert.equal(dlArmeret(h), true, 'the download stopped when the card ended');
  } finally { await oprydning(h, t); }
});

test('D24d 4: when both the download and the card have ended, in either order, Fetch is turned off exactly once, at the end', FRIST, async () => {
  for (const orden of ['download foerst', 'kortet foerst']) {
    const h = lav();
    const t = { nav: null, dl: null };
    try {
      const { k, loginIdx } = await loginRunde(h, t);
      t.dl = await startDl(h);
      if (orden === 'download foerst') {
        const r = await stopDl(h, t.dl); t.dl = null;
        assert.ok(r && !r.__frist, `${orden}: browser_download did not answer after the server ended it: ${JSON.stringify(r)}`);
        assert.deepEqual(ud(await h.popup({ op: 'afvis', id: k.id })), { ok: true }, `${orden}: the card could not be refused after the download`);
      } else {
        assert.deepEqual(ud(await udfyld(h, { id: k.id, brugernavn: 'testbruger', vaerdi: SECRET })), { ok: true });
        await vente(async () => { const nu = fetchNu(h); return nu && !nu.handleAuthRequests ? true : null; }, 2000);
        const r = await stopDl(h, t.dl); t.dl = null;
        assert.ok(r && !r.__frist, `${orden}: browser_download did not answer after the server ended it: ${JSON.stringify(r)}`);
      }
      await vente(async () => (fetchNu(h) === null ? true : null), 2000);
      await vent(50);
      const sluk = indeks(h, 'Fetch.disable').filter((i) => i > loginIdx);
      assert.equal(sluk.length, 1, `${orden}: Fetch must be turned off exactly once, when the last of the two ends (a Fetch.disable before that took the interception from the other)`);
      assert.equal(sluk[0], fetchKald(h).at(-1), `${orden}: a Fetch.enable came after the last Fetch.disable, so Fetch stays on with no one to answer it`);
      assert.equal(fetchNu(h), null, `${orden}: Fetch is still on after both ended: ${JSON.stringify(fetchNu(h))}`);
    } finally { await oprydning(h, t); }
  }
});

test('D24d 5: one function in background.js sends Fetch.enable and Fetch.disable, and the mirror is byte-identical', () => {
  const tekst = readFileSync(join(ROD, 'extension', 'background.js'), 'utf8');
  const linjer = tekst.split('\n');
  // The restarted service worker's cleanup at the end of the browser_download block: no download or login lives in memory after a restart,
  // and test/download-maaling.test.mjs requires this line as it stands.
  const GENSTART = "chrome.debugger.sendCommand({ tabId: a.tabId }, 'Fetch.disable'";
  assert.ok(tekst.includes(GENSTART), 'the restarted worker\'s Fetch.disable is gone (test/download-maaling.test.mjs requires it as it stands)');
  const erklaering = /^(?:async\s+)?function\*?\s+([A-Za-z0-9_$]+)\s*\(/;
  const fund = [];
  for (const m of tekst.matchAll(/['"`]Fetch\.(?:enable|disable)['"`]/g)) {
    const nr = tekst.slice(0, m.index).split('\n').length;   // 1-based line number
    if (linjer[nr - 1].includes(GENSTART)) continue;
    // The top-level function the text stands in: the nearest declaration above it at column 0, with no top-level «}» in between.
    let ejer = null;
    for (let i = nr - 1; i >= 0; i--) {
      if (i < nr - 1 && /^\}/.test(linjer[i])) break;
      const d = erklaering.exec(linjer[i]);
      if (d) { ejer = d[1]; break; }
    }
    fund.push({ linje: nr, metode: m[0].slice(1, -1), ejer: ejer ?? '(outside any function)' });
  }
  const ejere = [...new Set(fund.map((f) => f.ejer))];
  assert.equal(ejere.length, 1,
    `Fetch.enable/Fetch.disable is sent from ${ejere.length} places, so a download and the login round can turn each other's interception off: ${JSON.stringify(fund)}`);
  assert.notEqual(ejere[0], '(outside any function)', `the Fetch calls must stand in one function: ${JSON.stringify(fund)}`);
  const metoder = new Set(fund.map((f) => f.metode));
  assert.ok(metoder.has('Fetch.enable') && metoder.has('Fetch.disable'), `the one owner must hold both Fetch.enable and Fetch.disable: ${JSON.stringify(fund)}`);
  assert.equal([...tekst.matchAll(/['"`]Fetch\.['"`]|`Fetch\.\$\{/g)].length, 0, 'a Fetch method name is built from pieces, past the one owner');
  const a = readFileSync(join(ROD, 'extension', 'background.js'));
  const b = readFileSync(join(ROD, 'mcp-server', 'extension', 'background.js'));
  assert.ok(a.equals(b), 'mcp-server/extension/background.js is not byte-identical with extension/background.js');
});

// The standing listeners for the debugger's events. The harness keeps every addListener in u.lyttere (test/hjaelp/udvidelses-sele.mjs).
const onEventLyttere = (u) => (u.lyttere.get('debugger.onEvent') || []).length;
// The setup of test/udvidelse-klik.test.mjs lines 149-163: tab 77 in the session with the key 9876. 9876 is only the session's key in the
// extension's memory; nothing listens on it, and no port is opened.
const klikOpsaet = () => {
  const u = indlaesUdvidelse({ svar: {
    'debugger.attach': undefined,
    'debugger.getTargets': [{ tabId: 77, attached: true }],
    'debugger.sendCommand': {},
    'tabs.get': { id: 77, url: 'https://eksempel.dk', windowId: 1, active: true },
  } });
  const s = u.hent('getSession')(9876);
  s.activeTabId = 77; s.tabIds.add(77);
  return u;
};
const klikKald = (u, method, params = {}) => new Promise((res) => {
  u.lyttere.get('runtime.onMessage')[0]({ type: 'mcp_command', port: 9876, method, params }, OFFSCREEN_AFSENDER, res);
});

test('D24d 6: the extension has exactly one standing debugger.onEvent listener, and a login round with a download leaves none behind', FRIST, async () => {
  // First the comparison, which holds already on 82b5fc4f (3 before, 3 after): a finished login round plus a finished download on the same
  // tab adds no listener that stays. A listener that is only put on while Fetch is on for a login, and forgotten, fails here.
  const h = lav();
  const t = { nav: null, dl: null };
  let foer = null, efterRunden = null;
  try {
    foer = onEventLyttere(h.u);
    const { k } = await loginRunde(h, t);
    t.dl = await startDl(h);
    const r = await stopDl(h, t.dl); t.dl = null;
    assert.ok(r && !r.__frist, `browser_download did not answer after the server ended it: ${JSON.stringify(r)}`);
    assert.deepEqual(ud(await udfyld(h, { id: k.id, brugernavn: 'testbruger', vaerdi: SECRET })), { ok: true }, 'the login card could not be filled after the download');
    await vente(async () => (fetchNu(h) === null ? true : null), 2000);
    await vent(50);
    efterRunden = onEventLyttere(h.u);
  } finally { await oprydning(h, t); }
  assert.equal(efterRunden, foer,
    'a finished login round plus a finished download changed the number of debugger.onEvent listeners: every listener left behind runs on every event Chrome sends from every tab the extension holds');

  // Then the number itself, with the setup of test/udvidelse-klik.test.mjs (its line 171 requires the same after handle_dialog). On 82b5fc4f
  // D24b (background.js line 7575) and D24c (line 7650) each stand with a listener of their own next to dialogKoordinator (line 2682): 3.
  const u = klikOpsaet();
  assert.equal(onEventLyttere(u), 1,
    'right after loading, the extension has more than one standing debugger.onEvent listener: Basic auth\'s events (Fetch.authRequired, Network.responseReceived 401, Fetch.requestPaused) must go through the one listener, dialogKoordinator');
  const svar = await klikKald(u, 'handle_dialog', { action: 'accept' });
  assert.equal(svar && svar.ok, true, `handle_dialog did not arm: ${JSON.stringify(svar)}`);
  assert.equal(onEventLyttere(u), 1, 'after handle_dialog the extension does not have exactly one debugger.onEvent listener (test/udvidelse-klik.test.mjs line 171)');
});
