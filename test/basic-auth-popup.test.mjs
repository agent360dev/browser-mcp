/**
 * D24b · planens del 2.4, væg T8 (HTTP Basic auth). Kilde: IMPL-browsermcp-e2e-2026-12-10.md linje 558 («Basic auth løst i Browser MCP
 * selv via popuppen (koden tastes som i 2.5's «Godkend login» og går til continueWithAuth uden om agenten; ikke browser_ask_user, der
 * giver værdien til samtalen og fejler på about:blank), bygget efter 2.5, med prisen for Fetch-aflytning målt først»), vægtabellen
 * tilstand/handover/2.4-E7-VAEGTABEL-1512.md linje 18 og mutantlisten fund/2.4-mutantliste.md linje 15.
 *
 * Det, prøven kræver af extension/background.js (spejlet byte-identisk i mcp-server/extension/background.js):
 *
 *   chrome.debugger.onEvent-lytter, registreret på topniveau ved indlæsning (som dialogKoordinator):
 *     (source: { tabId }, method: 'Fetch.authRequired', params: { requestId, request, frameId, resourceType, authChallenge: { source, origin, scheme, realm } })
 *     → et kort i popuppens hemmeligheds-plads (samme plads som 2.5's «Godkend login»), mærket 'KEY' på ikonet.
 *
 *   hemmeligPopup({ op: 'status' })                          → { ok: true, kort: { id, art: 'basic-auth', origin, realm, udloeb, spaerretIndtil, ... } }
 *   hemmeligPopup({ op: 'udfyld', id, brugernavn, vaerdi })  → { ok: true } og ét kald:
 *       chrome.debugger.sendCommand({ tabId }, 'Fetch.continueWithAuth',
 *         { requestId, authChallengeResponse: { response: 'ProvideCredentials', username: brugernavn, password: vaerdi } })
 *     brugernavn med kolon → { ok: false, fejl: 'bad-value' } (RFC 7617 afsnit 2: «a user-id containing a colon character is invalid»).
 *   hemmeligPopup({ op: 'afvis', id })                       → { ok: true } og continueWithAuth med { response: 'CancelAuth' }.
 *   Beskeden fra popuppen (type 'bmcp_hemmelighed') skal bære `brugernavn` igennem til hemmeligPopup.
 *
 * Og af extension/popup.js + popup.html (spejlet): et kort med art 'basic-auth' viser #secretAuthPart med #secretAuthRealm (tekst) og
 * #secretAuthUser (brugernavn); Fill sender { type: 'bmcp_hemmelighed', op: 'udfyld', id, brugernavn, vaerdi } og tømmer begge felter.
 *
 * Koden står kun i continueWithAuth-kaldet: aldrig i et svar, i konsollen, i storage, i en besked, og der oprettes intet browser_ask_user
 * (ingen pendingAsks, intet '!'-mærke, intet script i siden). En almindelig side uden auth-udfordring får intet Fetch.enable.
 *
 * Ingen Chrome, intet net, ingen porte: udvidelsen kører i husets VM-sele (test/hjaelp/hemmelig-sele.mjs), og Chromes hændelse fyres ind.
 * Værdien nedenfor er en opdigtet testkode (SECRET fra selen); intet her er en rigtig kode.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { SECRET, TAB, lavHarness, KALD, ren } from './hjaelp/hemmelig-sele.mjs';
import { vent } from './hjaelp/falsk-udvidelse.mjs';

const ROD = dirname(dirname(fileURLToPath(import.meta.url)));
const ORIGIN = 'http://127.0.0.1:29881';
const BRUGER = 'testbruger';
const AUTH = (realm = 'Testrum') => ({
  requestId: 'interception-1',
  request: { url: `${ORIGIN}/hemmelig`, method: 'GET', headers: {}, initialPriority: 'VeryHigh', referrerPolicy: 'strict-origin-when-cross-origin' },
  frameId: 'F', resourceType: 'Document',
  authChallenge: { source: 'Server', origin: ORIGIN, scheme: 'basic', realm },
});
// The forms the code could leak in: the value itself, and the Authorization header Chrome would build from it (RFC 7617: base64 of user ":" password).
const FORMER = [SECRET, Buffer.from(`${BRUGER}:${SECRET}`).toString('base64'), Buffer.from(SECRET).toString('base64')];
const somTekst = (x) => { try { return JSON.stringify(x) ?? String(x); } catch { return String(x); } };
const laek = (tekst) => FORMER.filter((f) => String(tekst).includes(f));

// A wait that gives null on timeout, so a missing card fails as an assertion (ventPaa in the harness throws a plain Error).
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
const taelUdraab = (h) => h.optager.til('action.setBadgeText').filter((c) => c.args[0] && c.args[0].text === '!').length;
const cdpKald = (h, metode) => h.optager.til('debugger.sendCommand').filter((k) => k.args[1] === metode);
// Fill, again while the background says «one moment» (the short wait before Fill works, as on 2.5's card).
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

test('T8 Basic auth: Fetch.authRequired gives a card in the popup like 2.5\'s «Godkend login», and no browser_ask_user', async () => {
  const h = lavHarness();
  try {
    await vent(30);   // the stored sessions are read in, as in the other tests of the card
    const foer = { udraab: taelUdraab(h), script: h.optager.til('scripting.executeScript').length, ind: h.optager.til('tabs.sendMessage').length };
    await h.u.fyr('debugger.onEvent', { tabId: TAB }, 'Fetch.authRequired', AUTH());
    const k = await authKort(h);
    assert.ok(k, 'no card with art "basic-auth" in the popup after Fetch.authRequired');
    assert.equal(k.origin, ORIGIN, 'the card does not show the origin Chrome reported in the challenge');
    assert.equal(k.realm, 'Testrum');
    assert.equal(typeof k.id, 'string');
    assert.ok(h.optager.til('action.setBadgeText').some((c) => c.args[0] && c.args[0].text === 'KEY'), 'the icon was not marked KEY');
    // Not the browser_ask_user route: no prompt is drawn in the page, no question waits, no '!' on the icon.
    const asks = h.u.hent('pendingAsks');
    assert.equal(asks ? asks.size : 0, 0, 'a browser_ask_user question was opened for the login');
    assert.equal(taelUdraab(h), foer.udraab, 'the icon got the \'!\' of browser_ask_user');
    assert.equal(h.optager.til('scripting.executeScript').length, foer.script, 'a script was run in the page for the login');
    assert.equal(h.optager.til('tabs.sendMessage').length, foer.ind, 'a message was sent into the page for the login');
    assert.equal(cdpKald(h, 'Fetch.continueWithAuth').length, 0, 'Chrome was answered before the person did anything');
  } finally { await ryd(h); }
});

test('T8 Basic auth: Fill sends the person\'s login straight to continueWithAuth, and the code is nowhere else', async () => {
  const h = lavHarness();
  try {
    await vent(30);
    await h.u.fyr('debugger.onEvent', { tabId: TAB }, 'Fetch.authRequired', AUTH());
    const k = await authKort(h);
    assert.ok(k, 'no card with art "basic-auth" in the popup after Fetch.authRequired');
    const r = await udfyld(h, { id: k.id, brugernavn: BRUGER, vaerdi: SECRET });
    assert.deepEqual(r, { ok: true }, `the popup's Fill was not taken: ${somTekst(r)}`);
    const svar = await vente(async () => (cdpKald(h, 'Fetch.continueWithAuth').length ? cdpKald(h, 'Fetch.continueWithAuth') : null), 1000) || [];
    assert.equal(svar.length, 1, 'continueWithAuth was not sent exactly once');
    assert.equal(svar[0].args[0] && svar[0].args[0].tabId, TAB, 'continueWithAuth went to another tab');
    assert.deepEqual(ren(svar[0].args[2]), { requestId: 'interception-1', authChallengeResponse: { response: 'ProvideCredentials', username: BRUGER, password: SECRET } });
    // The card is over.
    assert.equal(await status(h), null, 'the card stayed after Fill');
    // The code is in that one call and nowhere else: no other call to Chrome, no answer, no console line, no storage, no message.
    const andre = h.optager.kald.filter((c) => !(c.sti === 'debugger.sendCommand' && c.args[1] === 'Fetch.continueWithAuth'));
    for (const c of andre) assert.deepEqual(laek(somTekst(c.args)), [], `the code reached ${c.sti}`);
    assert.deepEqual(laek(h.konsol.join('\n')), [], 'the code reached the console');
    assert.deepEqual(laek(somTekst(r)), [], 'the code was echoed to the popup');
    assert.deepEqual(laek(somTekst(await h.popup({ op: 'status' }))), [], 'the code is in the popup status');
    const asks = h.u.hent('pendingAsks');
    assert.equal(asks ? asks.size : 0, 0, 'a browser_ask_user question was opened for the login');
  } finally { await ryd(h); }
});

test('T8 Basic auth: a user name with a colon is refused, and Refuse answers Chrome with CancelAuth', async () => {
  const h = lavHarness();
  try {
    await vent(30);
    await h.u.fyr('debugger.onEvent', { tabId: TAB }, 'Fetch.authRequired', AUTH());
    const k = await authKort(h);
    assert.ok(k, 'no card with art "basic-auth" in the popup after Fetch.authRequired');
    assert.deepEqual(await udfyld(h, { id: k.id, brugernavn: 'test:bruger', vaerdi: SECRET }), { ok: false, fejl: 'bad-value' }, 'a user name with a colon was taken (RFC 7617 section 2)');
    assert.equal(cdpKald(h, 'Fetch.continueWithAuth').length, 0, 'Chrome was answered with an invalid user name');
    const igen = await status(h);
    assert.equal(igen && igen.id, k.id, 'the card ended on a refused user name; the person cannot correct it');
    assert.deepEqual(await h.popup({ op: 'afvis', id: k.id }), { ok: true });
    const svar = await vente(async () => (cdpKald(h, 'Fetch.continueWithAuth').length ? cdpKald(h, 'Fetch.continueWithAuth') : null), 1000) || [];
    assert.equal(svar.length, 1, 'Refuse did not answer Chrome exactly once');
    assert.equal(svar[0].args[0] && svar[0].args[0].tabId, TAB);
    assert.deepEqual(ren(svar[0].args[2]), { requestId: 'interception-1', authChallengeResponse: { response: 'CancelAuth' } });
    assert.equal(await status(h), null, 'the card stayed after Refuse');
    assert.deepEqual(laek(somTekst(h.optager.kald)), [], 'the code typed before Refuse reached a call');
  } finally { await ryd(h); }
});

test('T8 Basic auth: the realm is the page\'s own text, shown folded, without control characters and cut at 160', async () => {
  const h = lavHarness();
  try {
    await vent(30);
    const lang = '<b>Testrum</b>\u202e\u0000\n ' + 'x'.repeat(300);
    await h.u.fyr('debugger.onEvent', { tabId: TAB }, 'Fetch.authRequired', AUTH(lang));
    const k = await authKort(h);
    assert.ok(k, 'no card with art "basic-auth" in the popup after Fetch.authRequired');
    const realm = String(k.realm);
    assert.ok(realm.startsWith('<b>Testrum</b>'), realm);
    assert.ok(!/[\u0000-\u001f\u202e]/.test(realm), 'control characters or a bidirectional override reached the card');
    assert.ok([...realm].length <= 160, 'the realm was not cut');
  } finally { await ryd(h); }
});

// The real popup.js against the real background, with a small DOM stand-in (as in test/godkend-login.test.mjs). Elements that popup.html
// marks hidden start hidden, as they do in Chrome.
function lavPopup(h) {
  const html = readFileSync(join(ROD, 'extension/popup.html'), 'utf8');
  const skjulte = new Set([...html.matchAll(/<[a-z]+\b[^>]*\bid="([^"]+)"[^>]*>/gi)].filter((m) => /\shidden(\s|>|=)/.test(m[0])).map((m) => m[1]));
  const el = new Map();
  const node = (id) => {
    if (!el.has(id)) {
      // placeholder and ariaLabel start as popup.html has them (the browser reflects the two attributes onto these properties).
      const tag = html.match(new RegExp(`<[a-z]+\\b[^>]*\\bid="${id}"[^>]*>`, 'i'));
      const attr = (navn) => { const m = tag && tag[0].match(new RegExp(`\\s${navn}="([^"]*)"`)); return m ? m[1] : null; };
      const n = { id, value: '', textContent: '', innerHTML: '', className: '', hidden: skjulte.has(id), disabled: false, lyt: {}, klasser: new Map(),
        placeholder: attr('placeholder') ?? '', ariaLabel: attr('aria-label'),
        classList: { toggle(k, til) { n.klasser.set(k, til); } }, addEventListener(t, fn) { n.lyt[t] = fn; } };
      el.set(id, n);
    }
    return el.get(id);
  };
  const sendt = [];
  const timere = [];
  const lyttereStorage = [];
  const lagret = [];
  const ctx = {
    document: { getElementById: node },
    chrome: {
      runtime: { sendMessage: async (m) => {
        sendt.push(JSON.parse(JSON.stringify(m)));
        if (m.type === 'bmcp_hemmelighed') return h.popup(m);
        if (m.type === 'bmcp_parring') return { ok: true, venter: [], afviste: [], alarmer: [], parret: null, servere: [], nylig: false, vedvarende: true };
        return m.type === 'bmcp_identitet' ? { ok: true, instance: '0123456789abcdef', profile: null } : { ok: true };
      } },
      storage: { local: { get: (d, cb) => cb && cb({ ...d, sessions: {}, actionLog: [], mcpConnected: false, mcpCount: 0 }), set: (o, cb) => { lagret.push(JSON.stringify(o)); if (cb) cb(); } },
        onChanged: { addListener: (f) => lyttereStorage.push(f) } },
      tabs: { get: async () => ({}) },
    },
    navigator: { clipboard: { writeText() {} } },
    setTimeout: (fn, ms) => { timere.push({ fn, ms }); return timere.length; },
    Promise, Date, JSON, Object, String, Array, Number, Boolean, Math,
  };
  vm.createContext(ctx);
  vm.runInContext(readFileSync(join(ROD, 'extension/popup.js'), 'utf8'), ctx, { filename: 'popup.js' });
  const vaekk = () => lyttereStorage.forEach((f) => f({ bmcpHemmelig: { newValue: 'x' } }, 'session'));
  return { node, sendt, timere, lagret, vaekk, html, skjulte };
}

test('T8 Basic auth in the popup: realm and origin as plain text, a user-name box, Fill sends both once and empties both', async () => {
  const h = lavHarness();
  const p = lavPopup(h);
  try {
    await vent(30);
    assert.ok(p.skjulte.has('secretAuthPart'), 'popup.html has no #secretAuthPart that starts hidden');
    const brugerFelt = p.html.match(/<input\b[^>]*\bid="secretAuthUser"[^>]*>/);
    assert.ok(brugerFelt && /\btype="text"/.test(brugerFelt[0]), 'popup.html has no text box #secretAuthUser for the user name');
    assert.match(p.html, /\bid="secretAuthRealm"/, 'popup.html has no #secretAuthRealm');
    await h.u.fyr('debugger.onEvent', { tabId: TAB }, 'Fetch.authRequired', AUTH());
    const k = await authKort(h);
    assert.ok(k, 'no card with art "basic-auth" in the popup after Fetch.authRequired');
    p.vaekk();
    const vist = await vente(() => p.node('secretOrigin').textContent === ORIGIN);
    assert.ok(vist, 'the popup did not show the card\'s origin');
    assert.equal(p.node('secretCard').hidden, false);
    assert.equal(p.node('secretAuthPart').hidden, false, 'the user-name part is hidden on a Basic auth card');
    assert.equal(p.node('secretAuthRealm').textContent, 'Testrum');
    for (const id of ['secretOrigin', 'secretAuthRealm']) assert.equal(p.node(id).innerHTML, '', `${id} was set with innerHTML`);
    assert.notEqual(p.node('secretFill').hidden, true, 'Fill is hidden on a Basic auth card');
    assert.ok(await vente(() => p.node('secretFill').disabled === false), 'Fill never became pressable');
    // The person types a user name and the code and presses Fill.
    p.node('secretAuthUser').value = BRUGER;
    p.node('secretValue').value = SECRET;
    await p.node('secretFill').lyt.click();
    assert.equal(p.node('secretValue').value, '', 'the code stayed in the box after Fill');
    assert.equal(p.node('secretAuthUser').value, '', 'the user name stayed in the box after Fill');
    assert.deepEqual(p.sendt.filter((m) => somTekst(m).includes(SECRET)), [{ type: 'bmcp_hemmelighed', op: 'udfyld', id: k.id, brugernavn: BRUGER, vaerdi: SECRET }],
      'the popup did not send the user name and the code in exactly one Fill message');
    const svar = await vente(async () => (cdpKald(h, 'Fetch.continueWithAuth').length ? cdpKald(h, 'Fetch.continueWithAuth') : null), 1000) || [];
    assert.equal(svar.length, 1, 'continueWithAuth was not sent exactly once');
    assert.deepEqual(ren(svar[0].args[2]), { requestId: 'interception-1', authChallengeResponse: { response: 'ProvideCredentials', username: BRUGER, password: SECRET } });
    assert.deepEqual(laek(p.lagret.join('\n')), [], 'the popup stored the code');
    // A 2.5 card afterwards does not show the user-name part.
    const kald = h.send('fill_secret', KALD);
    const k2 = await vente(async () => { const x = await status(h); return x && x.art !== 'basic-auth' ? x : null; });
    assert.ok(k2, 'no 2.5 card after the Basic auth card ended');
    p.vaekk();
    assert.ok(await vente(() => p.node('secretOrigin').textContent === 'https://login.example'), 'the popup did not show the 2.5 card');
    assert.equal(p.node('secretAuthPart').hidden, true, 'the user-name part shows on a 2.5 card');
    await h.popup({ op: 'afvis', id: k2.id });
    await kald;
  } finally { await ryd(h); }
});

// The two boxes of the login card name themselves on the box (a placeholder), so the person sees which is the user name and which is the password
// without clicking. The password box is the same box as the 2.5 card's «Value to fill in»: it is renamed for a login card only, and gets its old name back.
test('T8 Basic auth in the popup: the user-name box says «User name» and the password box says «Password» on a login card, and the 2.5 card\'s box is as before', async () => {
  const h = lavHarness();
  const p = lavPopup(h);
  try {
    await vent(30);
    const tagFor = (id) => (p.html.match(new RegExp(`<input\\b[^>]*\\bid="${id}"[^>]*>`)) || [''])[0];
    const attrFra = (tag, navn) => { const m = tag.match(new RegExp(`\\s${navn}="([^"]*)"`)); return m ? m[1] : null; };
    // The user-name box is only shown on a login card, so its name is plain in popup.html.
    assert.equal(attrFra(tagFor('secretAuthUser'), 'placeholder'), 'User name', 'the user-name box of the login card has no visible name');
    assert.equal(attrFra(tagFor('secretAuthUser'), 'aria-label'), 'User name', 'the user-name box lost its aria-label');
    // Before any card the value box is the 2.5 box: no placeholder, its own aria-label.
    assert.equal(attrFra(tagFor('secretValue'), 'aria-label'), 'Value to fill in');
    assert.equal(attrFra(tagFor('secretValue'), 'placeholder'), null, 'the value box has a placeholder before a login card is shown');
    // A login card: the password box is named «Password», visibly and to a screen reader.
    await h.u.fyr('debugger.onEvent', { tabId: TAB }, 'Fetch.authRequired', AUTH());
    const k = await authKort(h);
    assert.ok(k, 'no card with art "basic-auth" in the popup after Fetch.authRequired');
    p.vaekk();
    assert.ok(await vente(() => p.node('secretAuthPart').hidden === false), 'the popup did not show the login card');
    assert.equal(p.node('secretAuthUser').placeholder, 'User name', 'the user-name box shows no «User name» on the login card');
    assert.equal(p.node('secretValue').placeholder, 'Password', 'the code box shows no «Password» on the login card');
    assert.equal(p.node('secretValue').ariaLabel, 'Password', 'the code box is not called «Password» to a screen reader on the login card');
    // The login ends; a 2.5 card takes the same box back: no placeholder, its old aria-label.
    assert.deepEqual(await udfyld(h, { id: k.id, brugernavn: BRUGER, vaerdi: SECRET }), { ok: true });
    const kald = h.send('fill_secret', KALD);
    const k2 = await vente(async () => { const x = await status(h); return x && x.art !== 'basic-auth' ? x : null; });
    assert.ok(k2, 'no 2.5 card after the Basic auth card ended');
    p.vaekk();
    assert.ok(await vente(() => p.node('secretOrigin').textContent === 'https://login.example'), 'the popup did not show the 2.5 card');
    assert.equal(p.node('secretValue').ariaLabel, 'Value to fill in', 'the 2.5 card\'s box did not get its own aria-label back');
    assert.equal(p.node('secretValue').placeholder, '', 'the 2.5 card\'s box kept the login card\'s «Password»');
    await h.popup({ op: 'afvis', id: k2.id });
    await kald;
  } finally { await ryd(h); }
});

test('T8 an ordinary page gets no Fetch interception: attaching to a page and loading it without a challenge sends no Fetch.enable', async () => {
  const h = lavHarness();
  await vent(30);
  await Promise.race([Promise.resolve().then(() => h.u.hent('debuggerAttach')(TAB)).catch(() => null), vent(2000)]);
  await h.u.fyr('debugger.onEvent', { tabId: TAB }, 'Page.frameNavigated', { frame: { id: 'F', loaderId: 'L1', url: 'https://login.example/home', securityOrigin: 'https://login.example', mimeType: 'text/html' }, type: 'Navigation' });
  await h.u.fyr('debugger.onEvent', { tabId: TAB }, 'Network.responseReceived', { requestId: 'r1', loaderId: 'L1', frameId: 'F', type: 'Document', timestamp: 1,
    response: { url: 'https://login.example/home', status: 200, statusText: 'OK', headers: { 'content-type': 'text/html' }, mimeType: 'text/html' } });
  await vent(50);
  assert.deepEqual(cdpKald(h, 'Fetch.enable').map((c) => c.args[2]), [], 'an ordinary page without an auth challenge got Fetch interception');
});

// ── Fuld-review 8214b0de, step 3: three guards of the card that no test saw go red (mutants B16, B17, B24 in fund/MUT-login.md) ─────────────────

const AUTH_ID = (requestId, realm) => ({ ...AUTH(realm), requestId });
// Calls to Chrome for one tab, and what Fetch is set to on that tab now (each Fetch.enable replaces the patterns before it, Fetch.disable turns it off).
const cdpPaa = (h, tab, metode) => h.optager.til('debugger.sendCommand').filter((k) => k.args[0] && k.args[0].tabId === tab && k.args[1] === metode);
function fetchNu(h, tab = TAB) {
  let nu = null;
  for (const c of h.optager.til('debugger.sendCommand')) {
    if (!c.args[0] || c.args[0].tabId !== tab) continue;
    if (c.args[1] === 'Fetch.enable') nu = JSON.parse(JSON.stringify(c.args[2] ?? {}));
    else if (c.args[1] === 'Fetch.disable') nu = null;
  }
  return nu;
}
// What Chrome was told about one held request.
const svarPaaAnmodning = (h, requestId) => cdpKald(h, 'Fetch.continueWithAuth').filter((k) => k.args[2] && k.args[2].requestId === requestId).map((k) => ren(k.args[2]).authChallengeResponse);

test('T8 Basic auth: Fill with an id that is not the open card\'s, or the id of a card that is over, is stale, and Chrome gets no login for it', async () => {
  const h = lavHarness();
  try {
    await vent(30);
    h.T.pauseMs = 0;   // the refusal below must not hold the next card back
    await h.u.fyr('debugger.onEvent', { tabId: TAB }, 'Fetch.authRequired', AUTH());
    const a = await authKort(h);
    assert.ok(a, 'no card with art "basic-auth" in the popup after Fetch.authRequired');
    // An id that belongs to no card at all.
    const fremmed = await udfyld(h, { id: 'ikke-et-kort-id', brugernavn: BRUGER, vaerdi: SECRET });
    assert.deepEqual(fremmed, { ok: false, fejl: 'stale' }, `a Fill with an id that is not the open card's was taken: ${somTekst(fremmed)}`);
    assert.deepEqual(svarPaaAnmodning(h, 'interception-1'), [], 'Chrome got an answer for the held request after a Fill with a foreign id');
    assert.equal((await status(h)).id, a.id, 'the card went away on a Fill with a foreign id');
    // A card that is over (refused), then another card for another request: the first card's id must not fill the second.
    assert.deepEqual(await h.popup({ op: 'afvis', id: a.id }), { ok: true });
    await h.u.fyr('debugger.onEvent', { tabId: TAB }, 'Fetch.authRequired', AUTH_ID('interception-2', 'Andet rum'));
    const b = await vente(async () => { const k = await status(h); return k && k.art === 'basic-auth' && k.id !== a.id ? k : null; });
    assert.ok(b, 'no second card after the first was refused');
    const gammelt = await udfyld(h, { id: a.id, brugernavn: BRUGER, vaerdi: SECRET });
    assert.deepEqual(gammelt, { ok: false, fejl: 'stale' }, `a Fill with the id of a card that is over was taken by the next card: ${somTekst(gammelt)}`);
    assert.deepEqual(svarPaaAnmodning(h, 'interception-2'), [], 'the login of an old card went to Chrome for the next card\'s request');
    assert.equal((await status(h)).id, b.id, 'the second card went away on a Fill with the first card\'s id');
    assert.deepEqual(laek(somTekst(h.optager.kald)), [], 'the code typed with a wrong id reached a call');
    // Control: the card's own id is taken, and the login goes to its own request.
    assert.deepEqual(await udfyld(h, { id: b.id, brugernavn: BRUGER, vaerdi: SECRET }), { ok: true });
    assert.deepEqual(svarPaaAnmodning(h, 'interception-2'), [{ response: 'ProvideCredentials', username: BRUGER, password: SECRET }]);
  } finally { await ryd(h); }
});

test('T8 Basic auth: a second challenge while a card is open gets Chrome\'s own box (Default), and the open card is unchanged', async () => {
  const h = lavHarness();
  try {
    await vent(30);
    await h.u.fyr('debugger.onEvent', { tabId: TAB }, 'Fetch.authRequired', AUTH());
    const a = await authKort(h);
    assert.ok(a, 'no card with art "basic-auth" in the popup after Fetch.authRequired');
    await h.u.fyr('debugger.onEvent', { tabId: TAB }, 'Fetch.authRequired', AUTH_ID('interception-2', 'Andet rum'));
    const standard = await vente(async () => { const x = svarPaaAnmodning(h, 'interception-2'); return x.length ? x : null; }, 1000) || [];
    assert.deepEqual(standard, [{ response: 'Default' }], 'the second challenge was not handed back to Chrome exactly once with Default while a card was open');
    const nu = await status(h);
    assert.deepEqual(nu, a, 'the open card changed when a second challenge came');
    assert.deepEqual(svarPaaAnmodning(h, 'interception-1'), [], 'Chrome was answered for the first request when the second challenge came');
    // The first card still answers its own request.
    assert.deepEqual(await udfyld(h, { id: a.id, brugernavn: BRUGER, vaerdi: SECRET }), { ok: true });
    assert.deepEqual(svarPaaAnmodning(h, 'interception-1'), [{ response: 'ProvideCredentials', username: BRUGER, password: SECRET }]);
    assert.deepEqual(svarPaaAnmodning(h, 'interception-2'), [{ response: 'Default' }], 'the second request got another answer after the first card ended');
  } finally { await ryd(h); }
});

test('T8 Basic auth: a card nobody touches ends by itself at the time limit: Chrome gets CancelAuth once, the card is gone, and Fetch is turned off', async () => {
  const h = lavHarness();
  try {
    await vent(30);
    h.T.udloebMs = 250;   // 120 000 in the product; the clock is let run on, as test/godkend-login.test.mjs 9.9 does
    // The state the trigger leaves behind when it has started a round on the tab: the origin in basicFaner and Fetch on.
    vm.runInContext(`basicFaner.set(${TAB}, { origin: '${ORIGIN}', timer: null })`, h.u.ctx);
    await vm.runInContext(`chrome.debugger.sendCommand({ tabId: ${TAB} }, 'Fetch.enable', { handleAuthRequests: true, patterns: [{ urlPattern: '${ORIGIN}/*', resourceType: 'Document', requestStage: 'Request' }] })`, h.u.ctx);
    await h.u.fyr('debugger.onEvent', { tabId: TAB }, 'Fetch.authRequired', AUTH());
    const id = vm.runInContext('hemmelighed && hemmelighed.art === "basic-auth" ? hemmelighed.id : null', h.u.ctx);
    assert.equal(typeof id, 'string', 'no basic-auth card after Fetch.authRequired');
    assert.notEqual(fetchNu(h), null, 'the set-up did not put Fetch on, so this proves nothing');
    // Nobody touches the card: no Fill, no Refuse, and not the popup's own question (its status ends an expired card too, which would hide a missing timer).
    const svar = await vente(async () => { const x = svarPaaAnmodning(h, 'interception-1'); return x.length ? x : null; }, 2000) || [];
    assert.deepEqual(svar, [{ response: 'CancelAuth' }], 'the card did not end by itself at the time limit with one CancelAuth to Chrome (the held request, and the page with it, hangs)');
    await vent(300);   // a second answer would show by now
    assert.equal(svarPaaAnmodning(h, 'interception-1').length, 1, 'Chrome got more than one answer for the card');
    assert.equal(vm.runInContext('hemmelighed', h.u.ctx), null, 'the card is still held after the time limit');
    assert.equal(fetchNu(h), null, `Fetch is still on after the card timed out: ${JSON.stringify(fetchNu(h))}`);
    assert.equal(vm.runInContext(`basicFaner.has(${TAB})`, h.u.ctx), false, 'the tab is still marked as a login round after the card timed out');
    assert.equal(await status(h), null, 'the popup still shows the card after the time limit');
    assert.deepEqual(await h.popup({ op: 'udfyld', id, brugernavn: BRUGER, vaerdi: SECRET }), { ok: false, fejl: 'stale' }, 'a Fill after the time limit was taken');
    assert.equal(svarPaaAnmodning(h, 'interception-1').length, 1, 'a Fill after the time limit gave Chrome another answer');
  } finally { await ryd(h); }
});
