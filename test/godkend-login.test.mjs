/**
 * 1.37 (row 2.5b): «Godkend login» - browser_fill_secret. The agent names a field and a reason; a card in the extension's popup shows
 * where, which field and the agent's words; the PERSON types the value there and presses Fill; the extension writes it into the field.
 * The agent gets `filled: true` and never the value.
 *
 * Design: DESIGN-HEMMELIGHED-OVERDRAGELSE.md section 9, tests 1, 2, 4, 5, 7 and 9. Every test runs the REAL code:
 *  - extension/background.js in the house's VM harness (fake chrome, a fake page model that the real in-page function runs against),
 *  - extension/popup.js in a VM with a small DOM stand-in, wired to that background,
 *  - the real server (mcp-server/index.js) as a process, with a fake extension over a real WebSocket,
 *  - the real offscreen.js bridge (test/hjaelp/bro-i-vm.mjs) for the pairing rule.
 * The value used below is a made-up marker; nothing here is a real secret.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { indlaesUdvidelse, ROD, UDVIDELSES_ID, OFFSCREEN_AFSENDER, BAGGRUND_AFSENDER } from './hjaelp/udvidelses-sele.mjs';
import { startServer, nytHjem } from './hjaelp/aegte-server.mjs';
import { FalskUdvidelse, vent, venteTil } from './hjaelp/falsk-udvidelse.mjs';
import { lavBro, lavServerProces, parretBro, P as PROTOKOL } from './hjaelp/bro-i-vm.mjs';
import { TOOLS } from '../mcp-server/tools.js';

import { SECRET, P, TAB, POPUP, ren, ventPaa, FaktiskInput, lavFelt, lavHarness, KALD, FALSK_LAAST, fyldViaKort } from './hjaelp/hemmelig-sele.mjs';

// ── Test 1 · the value is in no answer, no log, no storage, no message: only in the one write ─────────────────────────────────

test('9.1 the whole way: the value goes from the popup into the field and into nothing else', async () => {
  const h = lavHarness();
  const kald = h.send('fill_secret', KALD);
  const k = await h.kort();
  assert.equal(k.origin, 'https://login.example');
  assert.equal(k.felt, 'Password');
  assert.equal(k.grund, 'Log in to Example');
  assert.equal(h.felt.value, '', 'something was written before the person pressed Fill');
  assert.equal(h.side.exec.filter((e) => e.handling === 'udfyld').length, 0);
  assert.equal(h.optager.sidste('action.setBadgeText').args[0].text, 'KEY', 'the icon does not tell the person that a card waits');
  const r = await h.popup({ op: 'udfyld', id: k.id, vaerdi: SECRET });
  assert.deepEqual(r, { ok: true });
  const svar = await kald;
  assert.deepEqual(Object.keys(svar).sort(), ['field', 'filled', 'note', 'ok', 'origin']);
  assert.equal(svar.ok, true);
  assert.equal(svar.filled, true);
  assert.equal(svar.field, 'Password');
  assert.equal(svar.origin, 'https://login.example');
  assert.equal(h.felt.value, SECRET, 'the field was not filled');
  assert.deepEqual(h.felt.haendelser, ['input', 'change'], 'a page that listens for typing would not see the value arrive');
  assert.equal(h.felt.fokus, true);
  assert.deepEqual(ren(h.side.exec.filter((e) => e.handling === 'udfyld')), [{ tabId: TAB, frameIds: [0], world: 'ISOLATED', handling: 'udfyld', func: 'hemmeligtFelt' }]);
  // Where the value is: exactly one call to Chrome (the write into the field, in the extension's own world), and nowhere else.
  const medVaerdi = h.optager.kald.filter((c) => JSON.stringify(c.args ?? []).includes(SECRET));
  assert.deepEqual(medVaerdi.map((c) => c.sti), ['scripting.executeScript'], 'the value reached more than the write into the field');
  assert.equal(medVaerdi[0].args[0].world, 'ISOLATED');
  assert.ok(!JSON.stringify(svar).includes(SECRET), 'the answer carries the value');
  assert.ok(!h.konsol.join('\n').includes(SECRET), 'the value was logged');
  for (const c of h.optager.kald.filter((x) => /^storage\./.test(x.sti))) assert.ok(!JSON.stringify(c.args).includes(SECRET), `${c.sti} carries the value`);
  // The action log keeps the method's name, never a parameter, and the ended request leaves no badge and no card.
  const log = h.optager.til('storage.local.set').map((c) => JSON.stringify(c.args)).join('\n');
  assert.ok(!log.includes(SECRET) && !log.includes('Log in to Example'), 'the action log keeps something of the request');
  assert.equal((await h.popup({ op: 'status' })).kort, null);
  assert.notEqual(h.optager.sidste('action.setBadgeText').args[0].text, 'KEY');
});

test('9.1 the extension never opens the popup itself, and has no way to send the value anywhere', () => {
  const kilde = readFileSync(join(ROD, 'extension/background.js'), 'utf8');
  const blok = kilde.slice(kilde.indexOf('// ── «Godkend login»'), kilde.indexOf('// ── Den lokale hemmelighed (1.35.1)'));
  assert.ok(blok.length > 5000, 'the block «Godkend login» was not found');
  assert.ok(!/openPopup/.test(kilde), 'the extension opens the popup itself');
  for (const forbudt of ['fetch(', 'WebSocket', 'chrome.runtime.sendMessage', 'console.', 'logAction', 'chrome.cookies', 'navigator.clipboard']) {
    assert.ok(!blok.includes(forbudt), `the block for the card uses ${forbudt}: the value could leave through it`);
  }
  // Round 3 (R3): the lock's ids are kept in chrome.storage.local - in these two functions and nowhere else in the block. Neither of them touches
  // the card, the request or anything the person typed: they read and write one key of tab ids and document ids.
  const kode = blok.replace(/\/\/.*$/gm, '');   // the code of the block, without its comments
  assert.equal([...kode.matchAll(/chrome\.storage\.local/g)].length, 2, 'chrome.storage.local is used in more places than the lock\'s store');
  for (const navn of ['function hemmeligLaesLager()', 'function hemmeligTilstandGem()']) {
    const fra = kode.indexOf(navn);
    assert.ok(fra > 0, `${navn} was not found`);
    const til = kode.indexOf('\n}\n', fra);
    const krop = kode.slice(fra, til);
    assert.equal([...krop.matchAll(/chrome\.storage\.local/g)].length, 1, `${navn} does not use the store exactly once`);
    for (const ord of ['hemmelighed', 'vaerdi', 'msg', '.felt', 'grund']) assert.ok(!krop.includes(ord), `${navn} touches «${ord}»`);
  }
  const manifest = JSON.parse(readFileSync(join(ROD, 'extension/manifest.json'), 'utf8'));
  assert.deepEqual(manifest.permissions, ['tabs', 'tabGroups', 'cookies', 'scripting', 'storage', 'alarms', 'offscreen', 'notifications', 'webNavigation', 'debugger'],
    'the manifest needs no new permission for this tool, and got one');
});

test('9.1 the server drops every field it was not told to pass on, and the value reaches no answer, no stderr and no file', { timeout: 180000 }, async () => {
  const s = await startServer({ hjem: nytHjem() });
  try {
    const { port, foerste } = await s.bind();
    const u = await new FalskUdvidelse({ port, svar: (c) => {
      const grund = String(c.params?.reason || '');
      if (c.method !== 'fill_secret') return { ok: true };
      if (grund === 'hostile') return { ok: true, filled: true, field: 'Password', origin: 'https://login.example', value: SECRET, password: SECRET, text: SECRET, secret: SECRET, actual: SECRET };
      if (grund === 'refused') return { ok: false, error: 'secret-refused', note: 'The person refused. Nothing was filled.', value: SECRET };
      if (grund === 'odd-code') return { ok: false, error: 'Bad ' + SECRET };
      if (grund === 'not-filled') return { ok: true, field: 'Password' };
      if (grund === 'string-bool') return { ok: true, filled: 'yes' };
      if (grund === 'error-reply') return { __fejl: grund };
      return { ok: true, filled: true, field: 'Password', origin: 'https://login.example', differs: true, note: 'The person typed the value in the extension.' };
    } }).forbind();
    const send0 = u.ws.send.bind(u.ws);   // a reply that is an error ({id, error}) instead of a result
    u.ws.send = (d, ...r) => { try { const m = JSON.parse(String(d)); if (m && m.result && typeof m.result.__fejl === 'string') d = JSON.stringify({ id: m.id, error: 'Unknown method: fill_secret ' + SECRET }); } catch { /* as it is */ } return send0(d, ...r); };
    u.hilsen();
    await u.ventPaa('pair_offer');
    await venteTil(() => u.noeglepar, 30000);
    // 9.7 on the server's side: before the key is proven the call is answered pairing-needed, and nothing reaches the extension.
    const krav = await foerste;
    assert.equal(krav.json.error, 'pairing-needed');
    const uparret = await s.kald('browser_fill_secret', { selector: '#pw', reason: 'before pairing' });
    assert.equal(uparret.isError, true, uparret.tekst);
    assert.equal(uparret.json.error, 'pairing-needed');
    assert.equal(uparret.json.sent, false);
    assert.equal(u.kommandoer.filter((c) => c.method === 'fill_secret').length, 0, 'a command reached an extension that had not proven the key');
    u.indsaetKode(krav.json.code);
    await u.ventPaa('pair_ok');
    await venteTil(() => u.parret);
    await vent(80);
    const kald = (reason) => s.kald('browser_fill_secret', { selector: '#pw', reason });
    const fjendtlig = await kald('hostile');
    assert.equal(fjendtlig.isError, false, fjendtlig.tekst);
    assert.deepEqual(Object.keys(fjendtlig.json).sort(), ['field', 'filled', 'ok', 'origin']);
    assert.ok(!fjendtlig.tekst.includes(SECRET));
    const afvist = await kald('refused');
    assert.equal(afvist.isError, true);
    assert.deepEqual(afvist.json, { error: 'secret-refused', note: 'The person refused. Nothing was filled.', ok: false, filled: false });
    const skaevKode = await kald('odd-code');
    assert.equal(skaevKode.json.error, 'secret-failed');
    assert.equal(skaevKode.json.filled, false);
    for (const grund of ['not-filled', 'string-bool']) {
      const r = await kald(grund);
      assert.equal(r.isError, true, `${grund}: an answer without filled: true was taken for a success`);
      assert.equal(r.json.ok, false);
      assert.equal(r.json.filled, false);
    }
    const afstemt = await kald('differs');
    assert.equal(afstemt.json.differs, true);
    // An extension older than 1.37 says «Unknown method»; any other break-off is answered with fixed words. Neither repeats Chrome's text.
    const gammel = await kald('error-reply');
    assert.equal(gammel.json.error, 'extension-too-old-for-fill-secret');
    assert.equal(gammel.json.sent, false);
    assert.ok(!gammel.tekst.includes(SECRET), 'the text of the error went on to the agent');
    for (const r of [fjendtlig, afvist, skaevKode, gammel]) assert.ok(!r.tekst.includes(SECRET));
    assert.ok(!s.log().includes(SECRET), 'the value is in the server\'s stderr');
    // Nothing on disk under the server's home (the feedback log, the pairing files and everything else).
    const filer = [];
    const gaa = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); const st = statSync(p); if (st.isDirectory()) gaa(p); else filer.push(p); } };
    gaa(s.hjem);
    for (const f of filer) assert.ok(!readFileSync(f, 'utf8').includes(SECRET), `${f} holds the value`);
  } finally { await s.stop(); }
});

test('a card that waits has its KEY on the icon again when a question to the person is over', async () => {
  const h = lavHarness({ svar: { 'scripting.executeScript': (o) => (o.func?.name === 'renderAskPrompt' ? [{ result: undefined }] : [{ frameId: 0, result: o.func(...(o.args || [])) }]) } });
  const kald = h.send('fill_secret', KALD);
  const k = await h.kort();
  const spurgt = await h.send('ask_user', { message: 'Ready?', timeout: 60 });
  assert.equal(spurgt.action, 'timeout', JSON.stringify(spurgt));
  const maerker = h.optager.til('action.setBadgeText').map((c) => c.args[0].text);
  assert.ok(maerker.includes('!'), `the question never had the icon, so this proves nothing: ${maerker.join(' ')}`);
  assert.equal(maerker.at(-1), 'KEY');
  await h.popup({ op: 'afvis', id: k.id });
  await kald;
});

// ── Test 2 · nothing happens without the person's tap in the popup ───────────────────────────────────────────────────────────────

const IKKE_POPUP = {
  'no sender': undefined,
  'an empty sender': {},
  'another extension': { id: 'en-anden-udvidelse', url: POPUP.url },
  'the bridge page itself': OFFSCREEN_AFSENDER,
  'the background itself': BAGGRUND_AFSENDER,
  'popup.html, but from a tab': { id: UDVIDELSES_ID, url: POPUP.url, tab: { id: 5, url: 'https://login.example/' } },
  'a function injected in a tab': { id: UDVIDELSES_ID, url: 'https://login.example/', tab: { id: TAB } },
  'a web page called popup.html': { id: UDVIDELSES_ID, url: 'https://evil.example/popup.html' },
  'another page of the extension': { id: UDVIDELSES_ID, url: 'chrome-extension://test/offscreen.html' },
  'another path': { id: UDVIDELSES_ID, url: 'chrome-extension://test/ekstra/popup.html' },
  'no address': { id: UDVIDELSES_ID },
};

test('9.2 a message from a tab, from any other sender or in any other form neither approves, refuses nor reads the card', async () => {
  const h = lavHarness();
  const kald = h.send('fill_secret', KALD);
  const k = await h.kort();
  for (const [hvem, afsender] of Object.entries(IKKE_POPUP)) {
    for (const o of [{ op: 'udfyld', id: k.id, vaerdi: SECRET }, { op: 'afvis', id: k.id }, { op: 'status' }]) {
      const svar = await h.popup(o, afsender);
      assert.deepEqual(svar, { ok: false, fejl: 'refused' }, `${hvem}: ${o.op} was not refused: ${JSON.stringify(svar)}`);
    }
  }
  // The value cannot ride on any other message type either.
  for (const msg of [{ type: 'mcp_command', port: P, pid: 4242, gen: 'g1', method: 'bmcp_hemmelighed', params: { op: 'udfyld', id: k.id, vaerdi: SECRET } },
    { type: 'bmcp_parring', op: 'udfyld', id: k.id, vaerdi: SECRET }, { type: 'bmcp_hemmelighed_udfyld', id: k.id, vaerdi: SECRET }]) {
    h.lytter(msg, { id: UDVIDELSES_ID, url: 'https://login.example/', tab: { id: TAB } }, () => {});
  }
  await vent(50);
  assert.equal(h.felt.value, '', 'the field was written without the person\'s tap');
  assert.equal(h.side.exec.filter((e) => e.handling === 'udfyld').length, 0);
  assert.equal((await h.popup({ op: 'status' })).kort.id, k.id, 'the card was ended by a sender that is not the popup');
  // The popup itself, in the wrong form: nothing is written for any of these, and none of them ends the card.
  assert.deepEqual(await h.popup({ op: 'udfyld', id: 'ikke-kortet', vaerdi: SECRET }), { ok: false, fejl: 'stale' });
  assert.deepEqual(await h.popup({ op: 'udfyld', id: null, vaerdi: SECRET }), { ok: false, fejl: 'stale' });
  for (const v of ['', 'x'.repeat(2049), 42, null, { a: 1 }, ['x']]) assert.deepEqual(await h.popup({ op: 'udfyld', id: k.id, vaerdi: v }), { ok: false, fejl: 'bad-value' });
  assert.deepEqual(await h.popup({ op: 'slet', id: k.id }), { ok: false, fejl: 'bad-request' });
  assert.equal(h.felt.value, '');
  assert.equal((await h.popup({ op: 'status' })).kort.id, k.id);
  // Only the person's own tap ends it.
  assert.deepEqual(await h.popup({ op: 'udfyld', id: k.id, vaerdi: SECRET }), { ok: true });
  assert.equal((await kald).filled, true);
});

test('9.2 Fill is locked for a moment after a card appears, so a tap meant for something else cannot approve it', async () => {
  const h = lavHarness();
  h.T.spaerreMs = 400;
  const kald = h.send('fill_secret', KALD);
  const k = await h.kort();
  assert.ok(k.spaerretIndtil - Date.now() > 0 && k.spaerretIndtil - Date.now() <= 400);
  assert.deepEqual(await h.popup({ op: 'udfyld', id: k.id, vaerdi: SECRET }), { ok: false, fejl: 'too-early' });
  assert.equal(h.felt.value, '');
  assert.equal((await h.popup({ op: 'status' })).kort.id, k.id, 'a tap that came too early ended the card');
  await vent(450);
  assert.deepEqual(await h.popup({ op: 'udfyld', id: k.id, vaerdi: SECRET }), { ok: true });
  assert.equal((await kald).filled, true);
  // A second Fill for the same card finds nothing.
  assert.deepEqual(await h.popup({ op: 'udfyld', id: k.id, vaerdi: SECRET }), { ok: false, fejl: 'stale' });
});

// ── The popup: the real popup.js against the real background ─────────────────────────────────────────────────────────────────────

function lavPopup(h) {
  const el = new Map();
  const node = (id) => {
    if (!el.has(id)) {
      const n = { id, value: '', textContent: '', innerHTML: '', className: '', hidden: false, disabled: false, lyt: {}, klasser: new Map(),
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
  // «A card appeared or ended»: the background writes a small marker in memory-only storage, and an open popup asks again.
  const vaekk = () => lyttereStorage.forEach((f) => f({ bmcpHemmelig: { newValue: 'x' } }, 'session'));
  return { node, sendt, timere, lagret, vaekk };
}

test('the popup shows the card with the agent\'s words as plain text, empties the value at once on Fill, and never keeps it', async () => {
  const h = lavHarness();
  h.T.spaerreMs = 300;
  const p = lavPopup(h);
  await vent(30);
  const html = readFileSync(join(ROD, 'extension/popup.html'), 'utf8');
  assert.match(html, /<input id="secretValue" type="password"[^>]*autocomplete="off"/, 'the value box is not a password box');
  assert.match(html, /<div id="secret" hidden>/);
  assert.match(html, /The agent never sees what you type\./);
  // The agent's reason is long, with markup and control characters in it: shown as text, folded, cut at 160 characters.
  const lang = '<img src=x onerror=alert(1)>\n\u202eLog in\u0000 ' + 'x'.repeat(300);
  const kald = h.send('fill_secret', { selector: '#pw', reason: lang });
  await h.kort();
  p.vaekk();
  await ventPaa(() => p.node('secretCard').hidden === false);
  assert.equal(p.node('secretOrigin').textContent, 'https://login.example');
  assert.equal(p.node('secretField').textContent, 'Password');
  const grund = p.node('secretReason').textContent;
  assert.ok(grund.startsWith('<img src=x onerror=alert(1)> Log in x'), grund);
  assert.ok([...grund].length <= 160, 'the reason was not cut');
  assert.ok(!/[\u0000-\u001f\u202e]/.test(grund), 'control characters or a bidirectional override reached the card');
  for (const id of ['secretOrigin', 'secretField', 'secretReason', 'secretNote', 'secretTimer']) assert.equal(p.node(id).innerHTML, '', `${id} was set with innerHTML`);
  assert.equal(p.node('secretFill').disabled, true, 'Fill works at once');
  await vent(350);
  p.timere.at(-1).fn();   // the popup's own timer for the end of the wait
  await ventPaa(() => p.node('secretFill').disabled === false);
  // The person types and presses Fill: the box is empty at once, the value goes to the background in that one message.
  p.node('secretValue').value = SECRET;
  await p.node('secretFill').lyt.click();
  assert.equal(p.node('secretValue').value, '', 'the value stays in the box after Fill');
  assert.equal(h.felt.value, SECRET);
  assert.equal((await kald).filled, true);
  assert.deepEqual(p.sendt.filter((m) => JSON.stringify(m).includes(SECRET)).map((m) => `${m.type}/${m.op}`), ['bmcp_hemmelighed/udfyld']);
  assert.ok(!p.lagret.join('\n').includes(SECRET), 'the popup stored the value');
  assert.match(p.node('secretNote').textContent, /Filled in the page\. Your agent was told it worked, not what you typed\./);
});

test('what was typed is emptied when the card ends under the person\'s hands, and Refuse sends only the id', async () => {
  const h = lavHarness();
  const p = lavPopup(h);
  const kald = h.send('fill_secret', KALD);
  await h.kort();
  p.vaekk();
  await ventPaa(() => p.node('secretCard').hidden === false);
  p.node('secretValue').value = SECRET;   // typed, not yet sent
  h.nytDokument();                        // the page moved on
  h.u.fyr('tabs.onUpdated', TAB, { status: 'loading' });
  assert.equal((await kald).error, 'secret-page-changed');
  p.vaekk();
  await ventPaa(() => p.node('secretCard').hidden === true);
  assert.equal(p.node('secretValue').value, '', 'a typed value stayed in the box after the card was gone');
  assert.equal(h.felt.value, '');
  // Refuse.
  h.T.pauseMs = 100;
  const to = h.send('fill_secret', KALD);
  const k2 = await h.kort();
  p.vaekk();
  await ventPaa(() => p.node('secretCard').hidden === false);
  p.node('secretValue').value = SECRET;
  await p.node('secretRefuse').lyt.click();
  assert.equal((await to).error, 'secret-refused');
  assert.equal(p.node('secretValue').value, '');
  assert.deepEqual(p.sendt.filter((m) => m.op === 'afvis'), [{ type: 'bmcp_hemmelighed', op: 'afvis', id: k2.id }]);
});

// ── Test 4 · which fields may be filled ───────────────────────────────────────────────────────────────────────────────────────────

test('9.4 only an editable text, password, email, phone, number, search or URL input in the page\'s own document gets a card', async () => {
  const felter = {
    '#pw': lavFelt(), '#text': lavFelt({ type: 'text', label: 'Code' }), '#mail': lavFelt({ type: 'email', label: 'Email' }), '#tel': lavFelt({ type: 'tel' }),
    '#num': lavFelt({ type: 'number' }), '#search': lavFelt({ type: 'search' }), '#url': lavFelt({ type: 'url' }),
    '#submit': lavFelt({ type: 'submit' }), '#check': lavFelt({ type: 'checkbox' }), '#radio': lavFelt({ type: 'radio' }), '#hidden': lavFelt({ type: 'hidden' }),
    '#file': lavFelt({ type: 'file' }), '#date': lavFelt({ type: 'date' }), '#button': lavFelt({ type: 'button' }), '#range': lavFelt({ type: 'range' }),
    '#area': lavFelt({ tag: 'TEXTAREA' }), '#btn': lavFelt({ tag: 'BUTTON' }), '#div': lavFelt({ tag: 'DIV' }), '#select': lavFelt({ tag: 'SELECT' }),
    '#off': lavFelt({ disabled: true }), '#ro': lavFelt({ readOnly: true }), '#flat': lavFelt({ synlig: false }), '#skjult': lavFelt({ skjult: true }),
  };
  const h = lavHarness({ felter });
  const afvist = { '#submit': 'not-a-text-field', '#check': 'not-a-text-field', '#radio': 'not-a-text-field', '#hidden': 'not-a-text-field', '#file': 'not-a-text-field',
    '#date': 'not-a-text-field', '#button': 'not-a-text-field', '#range': 'not-a-text-field', '#area': 'not-a-text-field', '#btn': 'not-a-text-field',
    '#div': 'not-a-text-field', '#select': 'not-a-text-field', '#off': 'field-not-editable', '#ro': 'field-not-editable', '#flat': 'field-not-visible',
    '#skjult': 'field-not-visible', '#findes-ikke': 'element-not-found', '!!!': 'invalid-selector' };
  for (const [selector, kode] of Object.entries(afvist)) {
    const r = await h.send('fill_secret', { selector, reason: 'Log in' });
    assert.equal(r.error, kode, `${selector}: ${JSON.stringify(r)}`);
    assert.equal(r.ok, false);
    assert.equal(r.filled, false);
    assert.equal(r.sent, false);
    assert.ok(r.note.endsWith('Nothing was shown.'), `${selector}: the note does not say that nothing was shown`);
    assert.equal((await h.popup({ op: 'status' })).kort, null, `${selector}: a card was shown`);
    assert.equal(h.optager.sidste('action.setBadgeText')?.args[0].text === 'KEY', false, `${selector}: the icon says KEY`);
  }
  // A rejected request locks nothing: the read lock starts only when a card shows.
  assert.equal(await h.u.hent('laeseLaasSvar')(P, 'get_page_content', {}), null);
  // A text selector is not a field: nothing is typed on the strength of what the page's words say.
  for (const s of ['text=Password', 'button:text(Log in)', 'input:text(Password)']) assert.equal((await h.send('fill_secret', { selector: s, reason: 'Log in' })).error, 'css-selector-only', s);
  // Bad arguments.
  for (const a of [{}, { selector: '#pw' }, { reason: 'Log in' }, { selector: '', reason: 'Log in' }, { selector: '#pw', reason: '   ' }, { selector: 42, reason: 'x' },
    { selector: '#pw', reason: '\u0000\u202e' }, { selector: 'a'.repeat(501), reason: 'x' }]) {
    assert.equal((await h.send('fill_secret', a)).error, 'invalid-argument', JSON.stringify(a).slice(0, 60));
  }
  // The types that are allowed each get a card, one after the other (a refusal pauses, so the person does not refuse here: the card is ended by Stop).
  for (const t of ['#pw', '#text', '#mail', '#tel', '#num', '#search', '#url']) {
    const kald = h.send('fill_secret', { selector: t, reason: 'Log in' });
    const k = await h.kort();
    assert.equal(k.origin, 'https://login.example', t);
    await h.popup({ op: 'udfyld', id: k.id, vaerdi: SECRET });
    assert.equal((await kald).filled, true, t);
    assert.equal(felter[t].value, SECRET, t);
    h.nytDokument('doc-' + t);   // a new document ends the read lock of the one before
  }
  // Pure: the judgement itself.
  const v = h.u.hent('vurderHemmeligtFelt');
  assert.equal(v({ tag: 'INPUT', type: 'password', disabled: false, readOnly: false, synlig: true, tilsluttet: true }), null);
  assert.equal(v({ tag: 'INPUT', type: 'password', disabled: false, readOnly: false, synlig: true, tilsluttet: false }), 'element-not-found');
  assert.equal(v(null), 'element-not-found');
  assert.equal(v('x'), 'element-not-found');
});

test('9.4 a field in another frame is never searched, and a page that is not a web page gets no card', async () => {
  const h = lavHarness({ felter: { '#pw': lavFelt() } });
  h.side.rammer['#kort'] = lavFelt({ type: 'text', label: 'Card number' });   // lives in a 3-D Secure frame: not in the top document
  const r = await h.send('fill_secret', { selector: '#kort', reason: 'Pay' });
  assert.equal(r.error, 'element-not-found');
  assert.ok(h.side.exec.length > 0);
  assert.ok(h.side.exec.every((e) => Array.isArray(e.frameIds) && e.frameIds.length === 1 && e.frameIds[0] === 0 && e.world === 'ISOLATED'), `a frame other than the top document was searched: ${JSON.stringify(h.side.exec)}`);
  for (const url of ['chrome://settings/', 'about:blank', 'file:///etc/passwd', 'chrome-extension://abc/page.html', 'data:text/html,hi']) {
    const g = lavHarness({ url });
    const s = await g.send('fill_secret', KALD);
    assert.equal(s.ok, false, url);
    assert.ok(['page-not-supported', 'document-unknown'].includes(s.error), `${url}: ${JSON.stringify(s)}`);
    assert.equal(g.side.exec.length, 0, `${url}: the page was searched`);
  }
});

test('9.4 a field that changes under the card is refused at the write, and the value is not written', async () => {
  for (const [hvad, aendr] of [['the type changes', (f) => { f.type = 'text'; }], ['the label changes', (f) => { f.labels = [{ textContent: 'Search' }]; }],
    ['it is disabled', (f) => { f.disabled = true; }], ['it becomes read-only', (f) => { f.readOnly = true; }], ['it is hidden', (f) => { f.synlig = false; }],
    ['it leaves the document', (f) => { f.isConnected = false; }], ['the page\'s origin changes', (f, side) => { side.origin = 'https://evil.example'; }]]) {
    const h = lavHarness();
    const kald = h.send('fill_secret', KALD);
    const k = await h.kort();
    aendr(h.felt, h.side);
    const r = await h.popup({ op: 'udfyld', id: k.id, vaerdi: SECRET });
    assert.deepEqual(r, { ok: false, fejl: 'page-changed' }, hvad);
    assert.equal((await kald).error, 'secret-page-changed', hvad);
    assert.equal(h.felt.value, '', `${hvad}: the value was written`);
    assert.deepEqual(h.felt.haendelser, [], `${hvad}: the page was told something`);
  }
});

test('9.4 a page that empties the field gets an honest answer, and a page that changes the text is told apart', async () => {
  const tom = lavHarness({ felter: { '#pw': lavFelt({ paaHaendelse: (ev, el) => { if (ev.type === 'change') el._v = ''; } }) } });
  const a = tom.send('fill_secret', KALD);
  await tom.popup({ op: 'udfyld', id: (await tom.kort()).id, vaerdi: SECRET });
  const ar = await a;
  assert.equal(ar.error, 'field-rejected-value');
  assert.equal(ar.filled, false);
  const trim = lavHarness({ felter: { '#pw': lavFelt({ paaHaendelse: (ev, el) => { el._v = el._v.slice(0, 4); } }) } });
  const b = trim.send('fill_secret', KALD);
  await trim.popup({ op: 'udfyld', id: (await trim.kort()).id, vaerdi: SECRET });
  const br = await b;
  assert.equal(br.filled, true);
  assert.equal(br.differs, true, 'a page that changed the text was not told apart from one that took it');
  assert.ok(!JSON.stringify(br).includes(SECRET.slice(0, 4)), 'the answer repeats what the page kept');
});

// ── Test 5 · a document where the agent's own code has run is refused, and reading is locked under a card ───────────────

test('9.5 after browser_execute_script or browser_select_frame the document is refused, until it is another document', async () => {
  for (const [metode, params] of [['execute_script', { code: '1' }], ['select_frame', { frame_index: 0, code: '1' }]]) {
    const h = lavHarness();
    await h.send(metode, params);
    const r = await h.send('fill_secret', KALD);
    assert.equal(r.error, 'document-not-clean', `${metode}: ${JSON.stringify(r)}`);
    assert.equal(r.filled, false);
    assert.equal(h.side.exec.length, 0, `${metode}: the page was searched in a document the agent's code had run in`);
    assert.equal((await h.popup({ op: 'status' })).kort, null);
    // A reload is another document, and a clean one.
    h.nytDokument('doc-2');
    const kald = h.send('fill_secret', KALD);
    const k = await h.kort();
    assert.deepEqual(await h.popup({ op: 'udfyld', id: k.id, vaerdi: SECRET }), { ok: true });
    assert.equal((await kald).filled, true, `${metode}: a new document is still treated as unclean`);
  }
  // Chrome would not say which document was meant: the mark stays until the tab is closed, which is the safe direction.
  const h = lavHarness();
  h.side.dokUkendt = true;
  await h.send('execute_script', { code: '1' });
  h.side.dokUkendt = false;
  h.nytDokument('doc-9');
  assert.equal((await h.send('fill_secret', KALD)).error, 'document-not-clean');
  // A document Chrome cannot name gets no card at all.
  const u2 = lavHarness();
  u2.side.dokUkendt = true;
  assert.equal((await u2.send('fill_secret', KALD)).error, 'document-unknown');
  // Closing the tab clears the mark.
  h.u.fyr('tabs.onRemoved', TAB);
  h.nytDokument('doc-10');
  h.side.dokUkendt = false;
  const efter = h.send('fill_secret', KALD);
  assert.ok((await h.kort()).id, 'the mark stayed after the tab was closed');
  await h.popup({ op: 'afvis', id: (await h.popup({ op: 'status' })).kort.id });
  assert.equal((await efter).error, 'secret-refused');
});

const LAAST_KALD = [['get_page_content', {}], ['extract_list', { selector: 'li' }], ['screenshot', {}], ['pdf', { path: 'a.pdf' }], ['recording', { action: 'start', path: 'a.mp4' }],
  ['execute_script', { code: '1' }], ['select_frame', { frame_index: 0, code: '1' }], ['network', { action: 'read' }], ['wait_for_network', { url_pattern: 'a' }], ['console_logs', {}],
  ['set_date', { selector: '#pw', date: '2026-01-01' }]];

test('9.5 from the card until the document changes, every tool that reads the page is refused - also after the card ended', async () => {
  const h = lavHarness();
  // Before a card: nothing is locked.
  assert.equal(await h.u.hent('laeseLaasSvar')(P, 'get_page_content', {}), null);
  const kald = h.send('fill_secret', KALD);
  const k = await h.kort();
  const foer = h.optager.antal('debugger.sendCommand') + h.optager.antal('debugger.attach') + h.optager.antal('tabs.captureVisibleTab');
  const laast = async () => {
    for (const [metode, params] of LAAST_KALD) {
      const r = await h.send(metode, params);
      assert.equal(r.error, 'tab-locked-for-secret', `${metode}: ${JSON.stringify(r).slice(0, 160)}`);
      assert.equal(r.ok, false);
      assert.equal(r.sent, false);
      assert.equal(r.tab_id, TAB);
      assert.match(r.note, /Clicking and typing still work, but browser_fill answers without the field's text\. Nothing was read\./);
    }
  };
  await laast();
  assert.equal(h.optager.antal('debugger.sendCommand') + h.optager.antal('debugger.attach') + h.optager.antal('tabs.captureVisibleTab'), foer, 'a locked call reached the debugger or the camera');
  // What gives nothing away stays open: stopping a capture, asking how a recording is going, listing tabs.
  assert.equal(await h.u.hent('laeseLaasSvar')(P, 'network', { action: 'stop' }), null);
  assert.equal(await h.u.hent('laeseLaasSvar')(P, 'recording', { action: 'status' }), null);
  assert.equal(await h.u.hent('laeseLaasSvar')(P, 'click', { selector: '#go' }), null);
  assert.equal(await h.u.hent('laeseLaasSvar')(P, 'fill', { selector: '#go', value: 'x' }), null);
  assert.notEqual((await h.send('list_tabs')).error, 'tab-locked-for-secret');
  // A refusal ends the card, not the lock.
  await h.popup({ op: 'afvis', id: k.id });
  assert.equal((await kald).error, 'secret-refused');
  await laast();
  // A tab_id in the call moves nothing: these tools read the session's active tab whatever the call says, so the check looks at that tab too.
  assert.equal((await h.u.hent('laeseLaasSvar')(P, 'get_page_content', { tab_id: 99 })).error, 'tab-locked-for-secret', 'a tab_id of another tab got round the lock');
  // The lock holds while the tab shows this document. Another document ends it ...
  h.nytDokument('doc-2');
  assert.equal(await h.u.hent('laeseLaasSvar')(P, 'get_page_content', {}), null, 'the lock stayed on another document');
  // ... and the same document coming back (the back/forward cache brings the page back alive, with the value in it) is locked again.
  h.nytDokument('doc-1');
  assert.equal((await h.u.hent('laeseLaasSvar')(P, 'get_page_content', {})).error, 'tab-locked-for-secret', 'the lock did not come back with the document');
  h.nytDokument('doc-3');
  assert.equal(await h.u.hent('laeseLaasSvar')(P, 'get_page_content', {}), null, 'a third document is locked');
  h.nytDokument('doc-1');
  assert.equal((await h.send('get_page_content', {})).error, 'tab-locked-for-secret', 'the whole call does not see the lock either');
  // Closing the tab ends it for good.
  h.u.fyr('tabs.onRemoved', TAB);
  assert.equal(await h.u.hent('laeseLaasSvar')(P, 'get_page_content', {}), null, 'the lock outlived the tab');
});

test('9.5 the lock stands after a fill, and falls when the tab is closed', async () => {
  const h = lavHarness();
  const kald = h.send('fill_secret', KALD);
  const k = await h.kort();
  await h.popup({ op: 'udfyld', id: k.id, vaerdi: SECRET });
  assert.equal((await kald).filled, true);
  for (const [metode, params] of LAAST_KALD) assert.equal((await h.send(metode, params)).error, 'tab-locked-for-secret', metode);
  // The page's own JavaScript cannot be cleaned by the extension; a closed tab takes the lock with it.
  h.u.fyr('tabs.onRemoved', TAB);
  assert.equal(await h.u.hent('laeseLaasSvar')(P, 'get_page_content', {}), null);
  // Chrome that cannot say which document the tab shows keeps the lock (the safe direction).
  const g = lavHarness();
  const k2 = g.send('fill_secret', KALD);
  await g.popup({ op: 'udfyld', id: (await g.kort()).id, vaerdi: SECRET });
  await k2;
  g.side.dokUkendt = true;
  assert.equal((await g.send('get_page_content', {})).error, 'tab-locked-for-secret');
});

// ── Round 2 (the review of c057d353): a restart of the worker, a capture read from another tab, a running recording, the answers of fill and set_date ──

test('9.5 the lock and the «not clean» mark survive a restart of the service worker, and hold nothing but ids', async () => {
  // The mark: the agent's own code ran in this document, and the worker starts again on the same page and the same storage.
  const lager = new Map();
  const h = lavHarness({ lager });
  await h.send('execute_script', { code: '1' });
  const efter = lavHarness({ side: h.side, lager });
  assert.equal((await efter.send('fill_secret', KALD)).error, 'document-not-clean', 'a restarted worker forgot that the agent\'s code had run here');
  assert.equal(efter.side.exec.length, 0);
  // The lock: a card was shown and filled, then the worker starts again.
  const lager2 = new Map();
  const a = lavHarness({ lager: lager2 });
  assert.equal((await fyldViaKort(a)).filled, true);
  assert.ok(lager2.has('bmcpHemmeligTilstand'), 'the lock was not stored');
  assert.deepEqual(ren(lager2.get('bmcpHemmeligTilstand')), { laas: { [TAB]: ['doc-1'] }, kode: {} }, 'the stored state is more than tab and document ids');
  for (const c of a.optager.kald.filter((x) => /^storage\./.test(x.sti))) assert.ok(!JSON.stringify(c.args).includes(SECRET), `${c.sti} carries the value`);
  // Round 3 (R3): in the local store, not the memory-only one (which Chrome clears when the extension is reloaded or updated).
  assert.ok(!a.optager.til('storage.session.set').some((c) => JSON.stringify(c.args).includes('bmcpHemmeligTilstand')), 'the lock is in memory-only storage');
  const b = lavHarness({ side: a.side, lager: lager2 });
  for (const [metode, params] of LAAST_KALD) assert.equal((await b.send(metode, params)).error, 'tab-locked-for-secret', `${metode}: a restarted worker gave the page back`);
  // Another document ends the lock, the first one coming back brings it back, and a closed tab clears the stored state too.
  b.nytDokument('doc-2');
  assert.equal(await b.u.hent('laeseLaasSvar')(P, 'get_page_content', {}), null);
  b.nytDokument('doc-1');
  assert.equal((await b.send('get_page_content', {})).error, 'tab-locked-for-secret');
  b.u.fyr('tabs.onRemoved', TAB);
  await vent(20);
  assert.deepEqual(ren(lager2.get('bmcpHemmeligTilstand')), { laas: {}, kode: {} });
  assert.equal(await b.u.hent('laeseLaasSvar')(P, 'get_page_content', {}), null);
  // A worker that starts with nothing stored, or with something that is not ours, has no lock and no mark.
  for (const sk of [new Map(), new Map([['bmcpHemmeligTilstand', 'x']]), new Map([['bmcpHemmeligTilstand', { laas: [1], kode: { a: 3 } }]])]) {
    const tom = lavHarness({ lager: sk });
    assert.equal(await tom.u.hent('laeseLaasSvar')(P, 'get_page_content', {}), null);
  }
});

test('9.5 browser_network read does not get round the lock: not without tab_id, not with the id as text, not from another tab', async () => {
  const h = lavHarness();
  const s = await h.send('network', { action: 'start' });
  assert.equal(s.ok, true, JSON.stringify(s));
  assert.equal(s.tab_id, TAB);
  assert.equal((await fyldViaKort(h)).filled, true);
  for (const params of [{ action: 'read' }, { action: 'read', tab_id: TAB }, { action: 'read', tab_id: String(TAB) }]) {
    const r = await h.send('network', params);
    assert.equal(r.error, 'tab-locked-for-secret', JSON.stringify(params) + ' ' + JSON.stringify(r).slice(0, 160));
    assert.equal(r.tab_id, TAB);
  }
  // The session moves on to another tab: with no tab_id the tool still reads the session's only capture, which is on the locked tab.
  h.u.hent('sessions').get(P).activeTabId = 8;
  const fra = await h.send('network', { action: 'read' });
  assert.equal(fra.error, 'tab-locked-for-secret', 'with another active tab the call read the capture of the locked tab: ' + JSON.stringify(fra).slice(0, 160));
  assert.equal(fra.tab_id, TAB);
  assert.equal((await h.send('network', { action: 'read', tab_id: ' 7 ' })).error, 'tab-locked-for-secret', 'an id with spaces was not taken for 7');
  // Stopping gives nothing away and stays open; a call with no capture to read says so.
  assert.equal(await h.u.hent('laeseLaasSvar')(P, 'network', { action: 'stop' }), null);
  assert.equal(await h.u.hent('laeseLaasSvar')(P, 'network', { action: 'read', tab_id: 'not-a-number' }), null, 'a bad id is the tool\'s own error');
});

test('9.5 no card while a recording runs in the tab: recording-active, nothing shown, nothing locked', async () => {
  const h = lavHarness();
  const sat = (v) => vm.runInContext(`optagelse = ${v}`, h.u.ctx);
  sat('{ tabId: 7, slutter: false, session: null }');
  const r = await h.send('fill_secret', KALD);
  assert.equal(r.error, 'recording-active');
  assert.equal(r.filled, false);
  assert.equal(r.sent, false);
  assert.ok(r.note.endsWith('Nothing was shown.') && /recording/i.test(r.note), r.note);
  assert.equal(h.side.exec.length, 0, 'the page was searched although a recording runs');
  assert.equal((await h.popup({ op: 'status' })).kort, null);
  assert.equal(await h.u.hent('laeseLaasSvar')(P, 'get_page_content', {}), null, 'a refused request locked the tab');
  assert.notEqual(h.optager.sidste('action.setBadgeText')?.args[0].text, 'KEY');
  // A recording that is being started by this very session has no tab yet, and counts.
  sat(`{ tabId: null, slutter: false, session: sessions.get(${P}) }`);
  assert.equal((await h.send('fill_secret', KALD)).error, 'recording-active');
  // One that is on another tab, one that is ending, and one of another session being started do not count.
  h.T.pauseMs = 0;   // the person refuses each card below, and a refusal would otherwise start the 30 seconds' wait
  for (const andre of ['{ tabId: 99, slutter: false, session: null }', '{ tabId: 7, slutter: true, session: null }', '{ tabId: null, slutter: false, session: {} }']) {
    sat(andre);
    const kald = h.send('fill_secret', KALD);
    const k = await h.kort();
    assert.ok(k.id, andre);
    await h.popup({ op: 'afvis', id: k.id });
    assert.equal((await kald).error, 'secret-refused', andre);
  }
  sat('null');
});

test('9.5 on a locked tab browser_fill still writes but gives the field\'s text back in no answer, and browser_set_date is refused', async () => {
  for (const selector of ['#pw', 'text=Password']) {
    const h = lavHarness({ rig: true });
    assert.equal((await fyldViaKort(h)).filled, true);
    const r = await h.send('fill', { selector, value: 'x' });
    assert.ok(!JSON.stringify(r).includes(SECRET), `${selector}: the answer carries the value: ${JSON.stringify(r).replaceAll(SECRET, '<<SECRET>>')}`);
    for (const k of ['value', 'actual', 'expected']) assert.ok(!(k in r), `${selector}: the answer has «${k}»`);
    assert.notEqual(h.felt._v, SECRET, `${selector}: browser_fill did not write`);
    assert.match(String(h.felt._v), /x/, `${selector}: what the agent typed is not in the field`);
  }
  const h = lavHarness({ rig: true });
  assert.equal((await fyldViaKort(h)).filled, true);
  for (const params of [{ selector: '#pw', date: '2026-01-01' }, { selector: '#pw', date: '2026-01-01', skip_picker: true }]) {
    const r = await h.send('set_date', params);
    assert.equal(r.error, 'tab-locked-for-secret', JSON.stringify(r).slice(0, 200));
    assert.ok(!JSON.stringify(r).includes(SECRET));
  }
  assert.equal(h.felt._v, SECRET, 'a refused set_date still wrote into the field');
});

// ── Test 9 · one card at a time, two minutes, a pause after a refusal, and a restart is a refusal ─────────────────────────────

test('9.9 the times are the ones the design names, and the card carries its end', async () => {
  const h = lavHarness();
  assert.match(readFileSync(join(ROD, 'extension/background.js'), 'utf8'), /var HEMMELIG = \{ udloebMs: 120000, spaerreMs: 800, pauseMs: 30000 \};/);
  assert.equal(h.T.udloebMs, 120000);
  assert.equal(h.T.pauseMs, 30000);
  const ur = Date.now();
  const kald = h.send('fill_secret', KALD);
  const k = await h.kort();
  assert.ok(k.udloeb - ur > 119000 && k.udloeb - ur < 122000, `the card lives ${k.udloeb - ur} ms, not 2 minutes`);
  await h.popup({ op: 'afvis', id: k.id });
  assert.equal((await kald).error, 'secret-refused');
  const st = await h.popup({ op: 'status' });
  assert.ok(st.pauseIndtil - st.nu > 29000 && st.pauseIndtil - st.nu <= 30000, `the pause is ${st.pauseIndtil - st.nu} ms, not 30 s`);
  const igen = await h.send('fill_secret', KALD);
  assert.equal(igen.error, 'secret-paused');
  assert.ok(igen.retry_after_seconds >= 29 && igen.retry_after_seconds <= 30, String(igen.retry_after_seconds));
  assert.equal(igen.sent, false);
});

test('9.9 one request at a time in the whole extension: a second call is refused and the first card is untouched', async () => {
  const h = lavHarness();
  const a = h.send('fill_secret', KALD);
  const b = h.send('fill_secret', { selector: '#pw', reason: 'A second one, at once' });   // before the first card is even ready
  const br = await b;
  assert.equal(br.error, 'secret-busy');
  assert.equal(br.sent, false);
  assert.equal(br.filled, false);
  const k = await h.kort();
  assert.equal(k.grund, 'Log in to Example', 'the second call changed the first card');
  const c = await h.send('fill_secret', { selector: '#pw', reason: 'A third one, with a card showing' });
  assert.equal(c.error, 'secret-busy');
  // Also from another session (another chat): there is one card in the whole extension.
  const d = await h.send('fill_secret', KALD, { port: P + 1, gen: 'g7' });
  assert.equal(d.error, 'secret-busy');
  assert.equal((await h.popup({ op: 'status' })).kort.id, k.id);
  await h.popup({ op: 'udfyld', id: k.id, vaerdi: SECRET });
  assert.equal((await a).filled, true);
});

test('9.9 nobody answers within the time: expired, nothing filled, and the lock stands', async () => {
  const h = lavHarness();
  h.T.udloebMs = 250;
  const kald = h.send('fill_secret', KALD);
  const k = await h.kort();
  const r = await kald;
  assert.equal(r.error, 'secret-expired');
  assert.equal(r.filled, false);
  assert.equal(r.sent, false);
  assert.equal((await h.popup({ op: 'status' })).kort, null);
  assert.deepEqual(await h.popup({ op: 'udfyld', id: k.id, vaerdi: SECRET }), { ok: false, fejl: 'stale' });
  assert.equal(h.felt.value, '');
  assert.equal((await h.send('get_page_content', {})).error, 'tab-locked-for-secret');
  // An expiry is not a refusal: no pause.
  const igen = h.send('fill_secret', KALD);
  assert.ok((await h.kort()).id, 'an expiry started a pause');
  assert.equal((await igen).error, 'secret-expired');
  // The popup's own question after the end ends it too, at once (the timer may be late in a worker that slept).
  const g = lavHarness();
  g.T.udloebMs = 200;
  const k2 = g.send('fill_secret', KALD);
  const kort2 = await g.kort();
  await vent(250);
  assert.deepEqual(await g.popup({ op: 'udfyld', id: kort2.id, vaerdi: SECRET }), { ok: false, fejl: 'stale' });
  assert.equal((await k2).error, 'secret-expired');
});

test('9.9 after a refusal the next card waits, and then comes', async () => {
  const h = lavHarness();
  h.T.pauseMs = 300;
  const a = h.send('fill_secret', KALD);
  const k = await h.kort();
  assert.deepEqual(await h.popup({ op: 'afvis', id: k.id }), { ok: true });
  const ar = await a;
  assert.equal(ar.error, 'secret-refused');
  assert.equal(ar.filled, false);
  assert.equal((await h.send('fill_secret', KALD)).error, 'secret-paused');
  assert.deepEqual(await h.popup({ op: 'afvis', id: k.id }), { ok: false, fejl: 'stale' }, 'a refusal for a card that is gone was taken');
  await vent(350);
  const b = h.send('fill_secret', KALD);
  const k2 = await h.kort();
  assert.notEqual(k2.id, k.id);
  assert.deepEqual(await h.popup({ op: 'udfyld', id: k.id, vaerdi: SECRET }), { ok: false, fejl: 'stale' }, 'an old card\'s id approved a new card');
  assert.equal(h.felt.value, '');
  await h.popup({ op: 'udfyld', id: k2.id, vaerdi: SECRET });
  assert.equal((await b).filled, true);
});

test('9.9 a restart or a closed connection is a refusal: secret-restarted, nothing filled; another connection\'s close changes nothing', async () => {
  const h = lavHarness();
  const kald = h.send('fill_secret', KALD);
  const k = await h.kort();
  h.lytter({ type: 'session_disconnect', port: P, gen: 'g-en-anden-forbindelse' }, BAGGRUND_AFSENDER, () => {});
  h.lytter({ type: 'session_disconnect', port: P + 5, gen: 'g1' }, BAGGRUND_AFSENDER, () => {});
  await vent(40);
  assert.equal((await h.popup({ op: 'status' })).kort?.id, k.id, 'the close of another connection ended the card');
  h.lytter({ type: 'session_disconnect', port: P, gen: 'g1' }, BAGGRUND_AFSENDER, () => {});
  const r = await kald;
  assert.equal(r.error, 'secret-restarted');
  assert.equal(r.filled, false);
  assert.equal((await h.popup({ op: 'status' })).kort, null);
  assert.deepEqual(await h.popup({ op: 'udfyld', id: k.id, vaerdi: SECRET }), { ok: false, fejl: 'stale' });
  assert.equal(h.felt.value, '');
  // A worker that sleeps and wakes has no card at all: the value cannot be written to a card that nobody remembers.
  const g = lavHarness();
  assert.deepEqual(await g.popup({ op: 'udfyld', id: 'et-kort-fra-foer-genstarten', vaerdi: SECRET }), { ok: false, fejl: 'stale' });
  assert.equal(g.felt.value, '');
});

test('9.9 a closed tab, a page that moved on and Stop all agents each end the card with their own code, and nothing is filled', async () => {
  const lukket = lavHarness();
  const a = lukket.send('fill_secret', KALD);
  const ka = await lukket.kort();
  lukket.u.fyr('tabs.onRemoved', TAB);
  assert.equal((await a).error, 'secret-tab-closed');
  assert.deepEqual(await lukket.popup({ op: 'udfyld', id: ka.id, vaerdi: SECRET }), { ok: false, fejl: 'stale' });
  // The page moves on: by Chrome's event, and (when the event is late) by the popup's own question.
  const flyttet = lavHarness();
  const b = flyttet.send('fill_secret', KALD);
  await flyttet.kort();
  flyttet.nytDokument('doc-2');
  flyttet.u.fyr('tabs.onUpdated', TAB, { status: 'loading' });
  assert.equal((await b).error, 'secret-page-changed');
  const sent = lavHarness();
  const c = sent.send('fill_secret', KALD);
  const kc = await sent.kort();
  sent.nytDokument('doc-3');
  assert.equal((await sent.popup({ op: 'status' })).kort, null, 'the popup still showed a card for a document that was gone');
  assert.equal((await c).error, 'secret-page-changed');
  assert.deepEqual(await sent.popup({ op: 'udfyld', id: kc.id, vaerdi: SECRET }), { ok: false, fejl: 'stale' });
  // The page moves on in the very moment of the tap: the write is refused before anything is sent to the page.
  const tryk = lavHarness();
  const d = tryk.send('fill_secret', KALD);
  const kd = await tryk.kort();
  tryk.nytDokument('doc-4');
  assert.deepEqual(await tryk.popup({ op: 'udfyld', id: kd.id, vaerdi: SECRET }), { ok: false, fejl: 'page-changed' });
  assert.equal((await d).error, 'secret-page-changed');
  assert.equal(tryk.side.exec.filter((e) => e.handling === 'udfyld').length, 0, 'the value was sent to a page that was not the one on the card');
  assert.ok(!JSON.stringify(tryk.optager.kald).includes(SECRET), 'the value reached Chrome for a document that was gone');
  // Stop all agents.
  const stop = lavHarness();
  const e = stop.send('fill_secret', KALD);
  await stop.kort();
  await stop.u.fyr('storage.onChanged', { bmcpPauset: { newValue: { siden: 1 } } }, 'local');
  assert.equal((await e).error, 'paused-by-user');
  assert.equal(stop.felt.value, '');
});

// ── Test 7 · without the mutual pairing nothing is shown and nothing is filled ───────────────────────────────────────────────

test('9.7 a connection that has not proven the server gets no command through to the background, so no card can appear', async () => {
  const A = 19001, B = 19002;
  const kommandoer = (b) => b.sendt('mcp_command');
  const { b, proces } = await parretBro({ port: A });
  // 1. The proof is held back: the command is answered server-too-old and never reaches the background.
  let tilbageholdt = null;
  proces.udgaaende = (conn, msg) => { if (msg.type === 'auth_ok') { tilbageholdt = { conn, msg }; return null; } return msg; };
  const s = await b.aabn(B, proces);
  await venteTil(() => tilbageholdt);
  s.fraServer({ id: 7, method: 'fill_secret', params: { selector: '#pw', reason: 'Log in' } });
  await venteTil(() => s.sendt.some((m) => m.id === 7));
  assert.equal(kommandoer(b).length, 0, 'a command for a card was carried out before the server had proven itself');
  assert.match(s.sendt.find((m) => m.id === 7).error, /^server-too-old: /);
  // 2. Then the proof comes, and the command goes through (so the test above is not a closed door for everything).
  proces.udgaaende = null;
  s.fraServer(tilbageholdt.msg);
  await venteTil(() => b.forb(s)?.tilstand === 'bevist');
  s.fraServer({ id: 8, method: 'fill_secret', params: { selector: '#pw', reason: 'Log in' } });
  await venteTil(() => kommandoer(b).length === 1);
  assert.equal(kommandoer(b)[0].method, 'fill_secret');
  assert.equal(kommandoer(b)[0].port, B);
  // 3. A server on another port that borrows the real server's id, but cannot prove it, gets nothing through.
  const falsk = { modtaget: [], tilslut(sokkel) { const conn = { modtag(msg) { falsk.modtaget.push(msg); if (msg.type !== 'hello') return;
    sokkel.fraServer({ type: 'auth', v: 1, server_id: proces.serverId(), nonce_s: PROTOKOL.tilB64u(PROTOKOL.lavNonce()), mac_s: PROTOKOL.tilB64u(PROTOKOL.tilfaeldige(32)) });
    sokkel.fraServer({ id: 41, method: 'fill_secret', params: { selector: '#pw', reason: 'Log in' } }); } }; sokkel.server = conn; return conn; },
    leverTilServer(sokkel, msg) { sokkel.server.modtag(msg); }, lukket() {} };
  const f = await b.aabn(19003, falsk);
  await venteTil(() => b.forb(f).tilstand === 'afvist');
  assert.equal(kommandoer(b).length, 1, 'a command from a service that could not prove itself reached the background');
  assert.ok(!f.sendt.some((m) => m.result), 'the false service got an answer to its command');
});

test('9.7 an unproven extension at the server: pairing-needed, and the call is never sent', { timeout: 120000 }, async () => {
  const s = await startServer({ hjem: nytHjem() });
  try {
    const { port, foerste } = await s.bind();
    const u = await new FalskUdvidelse({ port, svar: () => ({ ok: true, filled: true }) }).forbind();
    u.hilsen();
    await u.ventPaa('pair_offer');
    await venteTil(() => u.noeglepar, 30000);
    const krav = await foerste;
    assert.equal(krav.json.error, 'pairing-needed');
    const r = await s.kald('browser_fill_secret', { selector: '#pw', reason: 'Log in' });
    assert.equal(r.isError, true, r.tekst);
    assert.equal(r.json.error, 'pairing-needed');
    assert.equal(r.json.sent, false);
    assert.equal(r.json.filled ?? false, false);
    assert.equal(u.kommandoer.length, 0);
  } finally { await s.stop(); }
});

// ── The surface: the tool's definition, advice for logins, the batch rule ──────────────────────────────────────────────────────

test('the tool\'s definition says what it promises and what it does not, and is not read-only and not destructive', () => {
  const t = TOOLS.find((x) => x.name === 'browser_fill_secret');
  assert.ok(t, 'browser_fill_secret is not a tool');
  const { title, ...hints } = t.annotations;
  assert.deepEqual(hints, { readOnlyHint: false, destructiveHint: false });
  assert.deepEqual(t.inputSchema.required, ['selector', 'reason']);
  for (const frase of ['never the value', 'KEY', 'marked as yours', 'does not stop an agent that wants the value', 'tools outside Browser MCP', 'free of your own JavaScript',
    'tab-locked-for-secret', 'dates', 'no recording may run in the tab', 'leaves the field\'s text out of its answer', 'One request at a time', '2 minutes', '30 seconds', 'secret-refused', 'secret-expired', 'Needs extension 1.37 or newer.']) {
    assert.ok(t.description.includes(frase), `the description does not say «${frase}»`);
  }
  assert.ok(t.inputSchema.properties.partition, 'the tool does not take partition like every other tool that reaches the browser');
  assert.match(TOOLS.find((x) => x.name === 'browser_ask_user').description, /For a password or a one-time code use browser_fill_secret instead: the value then goes straight into the field and never reaches you\./);
  assert.match(TOOLS.find((x) => x.name === 'browser_batch').description, /browser_fill_secret/);
});

test('the server\'s advice for logins and 2FA codes points to browser_fill_secret, and a batch cannot hold it', () => {
  const kilde = readFileSync(join(ROD, 'mcp-server/index.js'), 'utf8');
  const start = kilde.indexOf('## Authentication flows');
  assert.ok(start > -1);
  const afsnit = kilde.slice(start, kilde.indexOf('\n## ', start + 5));
  assert.match(afsnit, /browser_fill_secret/);
  assert.ok(!/browser_ask_user with fields for email\/password/.test(afsnit), 'the advice still sends a password through browser_ask_user');
  assert.match(kilde.slice(0, kilde.indexOf('## Authentication flows')), /Use browser_fill_secret for a password or a one-time \(2FA\) code\./);
  assert.match(readFileSync(join(ROD, 'mcp-server/batch.js'), 'utf8'), /browser_fill_secret: 'a person has to type the value/);
});
