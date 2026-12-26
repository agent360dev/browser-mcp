/**
 * K8: the flow has a row for browser_fill_secret and for browser_secret_to_keychain.
 *
 * The release gate (spaerre.yml) counts the tools the flow touches (DAEKNING). The two tools that need a
 * person had no row, so the gate would write 48 of 50 and be red. A row cannot run them through (a card, a tap), so each asks for something the extension
 * refuses itself before it shows a card, and reads the refusal's own code (test/flow/svar.mjs, afslag).
 *
 * Nothing here runs the flow or a browser. The rows' own logic is run with stand-ins (the same way as the N3 test of #snapshot-klik), the codes they read
 * are measured against the REAL extension code in the house's VM harness, and the answer shape against the REAL server with a fake extension over a real
 * WebSocket (the keychain is the stand-in: nothing here starts `security`).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as SVAR from './flow/svar.mjs';
import { TOOLS } from '../mcp-server/tools.js';
import { lavHarness, lavFelt } from './hjaelp/hemmelig-sele.mjs';
import { startServer, nytHjem } from './hjaelp/aegte-server.mjs';
import { FalskUdvidelse, vent, venteTil } from './hjaelp/falsk-udvidelse.mjs';

const ROD = dirname(dirname(fileURLToPath(import.meta.url)));
const run = readFileSync(join(ROD, 'test/flow/run.mjs'), 'utf8');
const fixture = readFileSync(join(ROD, 'test/flow/fixture.html'), 'utf8');
const afslag = SVAR.afslag;
const nodig = () => assert.equal(typeof afslag, 'function', 'test/flow/svar.mjs has no afslag: the rows have nothing to read the refusal with');

const NAVNE = ['browser_fill_secret', 'browser_secret_to_keychain'];
const antal = (tekst, del) => tekst.split(del).length - 1;

// ── The count: every tool has its row, and the README says what is true ────────────────────────────────────────────────────────

test('every tool of the server has exactly one row in the flow, named after it (the two secret tools included): DAEKNING reaches N of N', () => {
  const navne = TOOLS.map((t) => t.name);
  assert.ok(navne.length >= 50 && NAVNE.every((n) => navne.includes(n)), 'the server does not list the two tools');
  const uden = navne.filter((n) => antal(run, `proev('${n}'`) + antal(run, `ikkeKraevet('${n}'`) < 1);
  assert.deepEqual(uden, [], 'tools the flow never touches: the gate counts them as UDAEKKET');
  const dobbelt = navne.filter((n) => antal(run, `proev('${n}'`) > 1);
  assert.deepEqual(dobbelt, [], 'a tool with two rows of its own name: one result hides the other');
  for (const n of NAVNE) {
    assert.equal(antal(run, `proev('${n}'`), 1, `${n}: the row runs once (outside the choice of «not required»)`);
    assert.equal(antal(run, `ikkeKraevet('${n}'`), 1, `${n}: «not required» is said once`);
  }
});

test('the README line «all N tools are exercised» is the number of tools, and the two copies say the same', () => {
  const linjer = ['README.md', 'mcp-server/README.md'].map((f) => readFileSync(join(ROD, f), 'utf8').split('\n').find((l) => l.includes('tools are exercised')));
  assert.ok(linjer.every(Boolean), 'a README lost the line');
  assert.equal(linjer[0], linjer[1], 'README.md and mcp-server/README.md differ on the line');
  assert.equal(Number(/all (\d+) tools are exercised/.exec(linjer[0])?.[1]), TOOLS.length, 'the README gives another number than the tools the server lists');
});

// ── The reading: only the extension's own refusal passes ───────────────────────────────────────────────────────────────────────

const svarAf = (json, isError = true) => ({ tekst: JSON.stringify(json, null, 2), data: json, isError });
const FILL_NEJ = { ok: false, error: 'not-a-text-field', filled: false, sent: false, note: 'The selector does not point to a text, password, email, phone, number, search or URL input. Nothing was shown.' };
const NOEGLE_NEJ = { ok: false, saved: false, error: 'field-editable', sent: false, note: 'The element can be edited. Nothing was shown.' };

test('afslag: the extension\'s refusal with its own code passes, for both tools', () => {
  nodig();
  assert.equal(afslag(svarAf(FILL_NEJ), 'not-a-text-field', 'filled'), null);
  assert.equal(afslag(svarAf(NOEGLE_NEJ), 'field-editable', 'saved'), null);
});

test('afslag: «Unknown tool», an extension older than 1.37, the server\'s own refusals and a success do not pass', () => {
  nodig();
  const raa = { tekst: 'Unknown tool: browser_fill_secret', data: null, isError: true };
  assert.match(afslag(raa, 'not-a-text-field', 'filled'), /expected the extension's refusal not-a-text-field/);
  assert.match(afslag({ tekst: '', data: null, isError: false }, 'not-a-text-field', 'filled'), /\(no text\)/);
  assert.notEqual(afslag(undefined, 'not-a-text-field', 'filled'), null);
  // an extension older than 1.37 (the server's fixed answers, sent: false): not the refusal, even though it is an honest no
  const gammelFill = { ok: false, error: 'extension-too-old-for-fill-secret', filled: false, sent: false, note: 'The connected extension is older than 1.37.' };
  const gammelNoegle = { ok: false, saved: false, error: 'extension-too-old-for-keychain', sent: false, note: 'The connected extension is older than 1.37.' };
  assert.notEqual(afslag(svarAf(gammelFill), 'not-a-text-field', 'filled'), null);
  assert.notEqual(afslag(svarAf(gammelNoegle), 'field-editable', 'saved'), null);
  // the server's own refusals come before the extension is asked: they prove nothing about it
  for (const kode of ['invalid-keychain-name', 'unsupported-platform', 'keychain-unreadable', 'exists-not-ours', 'secret-needs-pairing', 'pairing-needed', 'invalid-argument']) {
    assert.notEqual(afslag(svarAf({ ok: false, saved: false, error: kode, sent: false }), 'field-editable', 'saved'), null, kode);
  }
  // a card that was shown and ended, a break-off and a refusal by the person
  for (const kode of ['secret-expired', 'secret-refused', 'secret-restarted', 'secret-page-changed', 'document-not-clean', 'secret-busy']) {
    assert.notEqual(afslag(svarAf({ ok: false, filled: false, error: kode, sent: false }), 'not-a-text-field', 'filled'), null, kode);
  }
  // a success, and an answer that is not an error
  assert.notEqual(afslag(svarAf({ ok: true, filled: true, field: 'Password', origin: 'http://x' }, false), 'not-a-text-field', 'filled'), null);
  assert.notEqual(afslag(svarAf({ ok: true, saved: true, service: 'a', account: 'b' }, false), 'field-editable', 'saved'), null);
  assert.notEqual(afslag(svarAf(FILL_NEJ, false), 'not-a-text-field', 'filled'), null, 'the code without isError');
  assert.notEqual(afslag(svarAf({ ...FILL_NEJ, ok: true }), 'not-a-text-field', 'filled'), null, 'ok: true');
  assert.notEqual(afslag(svarAf({ ...FILL_NEJ, filled: true }), 'not-a-text-field', 'filled'), null, 'filled: true');
  assert.notEqual(afslag(svarAf({ ...NOEGLE_NEJ, saved: true }), 'field-editable', 'saved'), null, 'saved: true');
  assert.notEqual(afslag(svarAf({ ...FILL_NEJ, sent: true }), 'not-a-text-field', 'filled'), null, 'sent: true (or «unknown») is not «nothing was shown»');
  assert.notEqual(afslag(svarAf({ ...FILL_NEJ, sent: 'unknown' }), 'not-a-text-field', 'filled'), null);
  const utenSent = { ...FILL_NEJ }; delete utenSent.sent;
  assert.notEqual(afslag(svarAf(utenSent), 'not-a-text-field', 'filled'), null, 'no sent at all');
  // the other tool's field and the other tool's code
  assert.notEqual(afslag(svarAf(FILL_NEJ), 'not-a-text-field', 'saved'), null, 'the field of the other tool');
  assert.notEqual(afslag(svarAf(NOEGLE_NEJ), 'not-a-text-field', 'saved'), null, 'the code of the other tool');
});

// ── The rows: their own logic, run with stand-ins (no browser) ─────────────────────────────────────────────────────────────────

const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
const a = run.indexOf("console.log('\\n── Secrets (1.37) ──');");
const b = run.indexOf("console.log('\\n── Data & lager ──');");
const SEKTION = a > 0 && b > a ? run.slice(a, b) : '';
const BASE = 'http://127.0.0.1:4010';

/**
 * Runs the section of run.mjs with stand-ins. `svar(navn, args)` answers raaKald for the tool; `tabs` is what browser_list_tabs says after the tab is closed.
 * Gives { log (every call and the end of every row), fokus (what fokusFane stands on at the end) }.
 * `kald` here does what kald() of the flow does with a navigate (run.mjs: fokusFane = data.tab_id), which a test below holds to the source.
 */
async function koerSektion({ nye = [], svar, platform = 'darwin', fokus0 = 5, tabs = [{ id: 5 }] }) {
  assert.ok(SEKTION.length > 400 && SEKTION.length < 7000, 'the section «Secrets (1.37)» is not between the markers where it should be');
  const log = [];
  let slut = null;
  const kaldRaa = async (navn, args) => {
    log.push(['kald', navn, args]);
    return navn === 'browser_navigate' ? { data: { tab_id: 99 }, tekst: '{"tab_id":99}' } : { data: {}, tekst: '{}' };
  };
  const raaKald = async (navn, args) => {
    log.push(['raaKald', navn, args]);
    if (navn === 'browser_list_tabs') return { data: { tabs }, tekst: '' };
    if (navn === 'browser_close_tab' || navn === 'browser_switch_tab') return { data: { ok: true }, tekst: '{"ok":true}', isError: false };
    return svar(navn, args);
  };
  const proev = async (navn, beskrivelse, fn) => {
    assert.ok(String(beskrivelse).length > 20, `${navn}: the row has no description`);
    try { await fn(); log.push(['OK', navn]); } catch (e) { log.push(['FEJL', navn, e.message]); }
  };
  const ikkeKraevet = (navn, grund) => { assert.ok(String(grund).length > 40, 'the reason is empty'); log.push(['IKKE-KRAEVET', navn]); };
  const skalVaere = (betingelse, besked) => { if (!betingelse) throw new Error(besked); };
  const krop = `let fokusFane = fokusStart;
    const kald = async (navn, args) => { const r = await kaldRaa(navn, args); if (navn === 'browser_navigate' && r.data && r.data.tab_id != null) fokusFane = r.data.tab_id; return r; };
    ${SEKTION}
    fokusUd(fokusFane);`;
  await new AsyncFunction('NYE', 'proev', 'ikkeKraevet', 'kaldRaa', 'raaKald', 'skalVaere', 'afslag', 'BASE', 'process', 'console', 'fokusStart', 'fokusUd', krop)(
    new Set(nye), proev, ikkeKraevet, kaldRaa, raaKald, skalVaere, afslag, BASE, { platform }, { log() {} }, fokus0, (f) => { slut = f; });
  return { log, fokus: slut };
}
const navnFor = (log) => log.filter((x) => ['OK', 'FEJL', 'IKKE-KRAEVET'].includes(x[0])).map((x) => `${x[0]} ${x[1]}`);
const godeSvar = (navn) => (navn === 'browser_fill_secret' ? svarAf(FILL_NEJ) : svarAf(NOEGLE_NEJ));

test('the rows: each opens a tab of its own, asks for the refusal, closes the tab and puts the session back where it was', async () => {
  nodig();
  const { log, fokus } = await koerSektion({ svar: godeSvar });
  assert.deepEqual(navnFor(log), ['OK browser_fill_secret', 'OK browser_secret_to_keychain']);
  const trin = log.filter((x) => x[0] !== 'OK').map((x) => `${x[0]} ${x[1]}`);
  const aaben = ['kald browser_navigate', 'raaKald browser_close_tab', 'raaKald browser_list_tabs', 'raaKald browser_switch_tab'];
  assert.deepEqual(trin, [aaben[0], 'raaKald browser_fill_secret', ...aaben.slice(1), aaben[0], 'raaKald browser_secret_to_keychain', ...aaben.slice(1)]);
  // the tab is a NEW one (a fresh document, no opener, no script of ours): not the tab the flow stands in
  for (const n of log.filter((x) => x[1] === 'browser_navigate')) assert.deepEqual(n[2], { url: `${BASE}/#secrets`, new_tab: true });
  // the calls: the exact elements and names the real extension is measured on below
  assert.deepEqual(log.find((x) => x[1] === 'browser_fill_secret')[2], { selector: '#klik', reason: 'flow check: this call is refused before a card is shown' });
  assert.deepEqual(log.find((x) => x[1] === 'browser_secret_to_keychain')[2], { selector: '#tekstfelt', service: 'flow-refusal', account: 'flow' });
  // the tab that was opened is the one that is closed, and the session goes back to the one it stood in (forrest() works in that one)
  assert.deepEqual(log.filter((x) => x[1] === 'browser_close_tab').map((x) => x[2]), [{ tab_id: 99 }, { tab_id: 99 }]);
  assert.deepEqual(log.filter((x) => x[1] === 'browser_switch_tab').map((x) => x[2]), [{ tab_id: 5 }, { tab_id: 5 }]);
  assert.equal(fokus, 5, 'fokusFane was left on the tab that was closed');
});

test('the rows: «Unknown tool», an extension older than 1.37, a success and a wrong code are FEJL, and the tab is closed all the same', async () => {
  nodig();
  const raa = (navn) => ({ tekst: `Unknown tool: ${navn}`, data: null, isError: true });
  const gammel = (navn) => (navn === 'browser_fill_secret'
    ? svarAf({ ok: false, error: 'extension-too-old-for-fill-secret', filled: false, sent: false })
    : svarAf({ ok: false, saved: false, error: 'extension-too-old-for-keychain', sent: false }));
  const lykkedes = (navn) => (navn === 'browser_fill_secret' ? svarAf({ ok: true, filled: true }, false) : svarAf({ ok: true, saved: true }, false));
  const forkert = (navn) => svarAf({ ok: false, filled: false, saved: false, error: navn === 'browser_fill_secret' ? 'field-editable' : 'not-a-text-field', sent: false });
  for (const [hvad, svar] of [['Unknown tool', raa], ['an older extension', gammel], ['a success', lykkedes], ['the other tool\'s code', forkert]]) {
    const { log, fokus } = await koerSektion({ svar });
    assert.deepEqual(navnFor(log), ['FEJL browser_fill_secret', 'FEJL browser_secret_to_keychain'], hvad);
    assert.equal(log.filter((x) => x[1] === 'browser_close_tab').length, 2, `${hvad}: a failed row left its tab open`);
    assert.equal(fokus, 5, `${hvad}: fokusFane was not put back`);
    assert.match(log.find((x) => x[0] === 'FEJL')[2], /expected the extension's refusal/, hvad);
  }
});

test('the rows: against a published extension older than 1.37 a tool is «not required» and is not called; the other tool still runs', async () => {
  nodig();
  const aldrigKaldt = (navn) => { throw new Error(`${navn} was called against an extension that is too old for it`); };
  const begge = await koerSektion({ nye: [...NAVNE, 'browser_snapshot'], svar: aldrigKaldt });
  assert.deepEqual(navnFor(begge.log), ['IKKE-KRAEVET browser_fill_secret', 'IKKE-KRAEVET browser_secret_to_keychain']);
  assert.deepEqual(begge.log.filter((x) => x[0] === 'kald' || x[0] === 'raaKald'), [], 'a row that is not required opened a tab or made a call');
  const en = await koerSektion({ nye: ['browser_fill_secret'], svar: godeSvar });
  assert.deepEqual(navnFor(en.log), ['IKKE-KRAEVET browser_fill_secret', 'OK browser_secret_to_keychain']);
  const andenEn = await koerSektion({ nye: ['browser_secret_to_keychain', 'browser_pdf'], svar: godeSvar });
  assert.deepEqual(navnFor(andenEn.log), ['OK browser_fill_secret', 'IKKE-KRAEVET browser_secret_to_keychain']);
  const ingen = await koerSektion({ nye: ['browser_snapshot', 'browser_pdf'], svar: godeSvar });
  assert.deepEqual(navnFor(ingen.log), ['OK browser_fill_secret', 'OK browser_secret_to_keychain'], 'the candidate\'s own extension: both rows run');
});

test('the keychain row reads the refusal that belongs to the machine: field-editable on macOS, unsupported-platform elsewhere (the server refuses before the extension)', async () => {
  nodig();
  const medKode = (kode) => (navn) => (navn === 'browser_fill_secret' ? svarAf(FILL_NEJ) : svarAf({ ok: false, saved: false, error: kode, sent: false }));
  const mac = await koerSektion({ platform: 'darwin', svar: medKode('field-editable') });
  assert.deepEqual(navnFor(mac.log), ['OK browser_fill_secret', 'OK browser_secret_to_keychain']);
  const macServerNej = await koerSektion({ platform: 'darwin', svar: medKode('unsupported-platform') });
  assert.deepEqual(navnFor(macServerNej.log), ['OK browser_fill_secret', 'FEJL browser_secret_to_keychain'], 'on macOS the server\'s own refusal proves nothing about the extension');
  const linux = await koerSektion({ platform: 'linux', svar: medKode('unsupported-platform') });
  assert.deepEqual(navnFor(linux.log), ['OK browser_fill_secret', 'OK browser_secret_to_keychain']);
  const linuxEditable = await koerSektion({ platform: 'linux', svar: medKode('field-editable') });
  assert.deepEqual(navnFor(linuxEditable.log), ['OK browser_fill_secret', 'FEJL browser_secret_to_keychain'], 'outside macOS the server refuses before the extension is asked');
});

test('the rows: if the tab the session stood in is gone when the row ends, the session goes to a tab that is there; a navigate in the stand-in moves fokusFane as kald() does', async () => {
  nodig();
  const borte = await koerSektion({ svar: godeSvar, tabs: [{ id: 7 }, { id: 8 }] });
  assert.deepEqual(navnFor(borte.log), ['OK browser_fill_secret', 'OK browser_secret_to_keychain']);
  assert.deepEqual(borte.log.filter((x) => x[1] === 'browser_switch_tab').map((x) => x[2]), [{ tab_id: 7 }, { tab_id: 7 }]);
  assert.equal(borte.fokus, 7);
  // the stand-in's kald() is the one of the flow: a navigate with a tab id moves fokusFane, and nothing else does
  assert.match(run, /if \(navn === 'browser_navigate' && data && data\.tab_id != null\) \{\n(?:\s*\/\/[^\n]*\n)*\s*fokusFane = data\.tab_id;/, 'kald() of the flow no longer moves fokusFane on a navigate: the stand-in does not mirror it');
});

test('the rows are placed where the flow can reach them, and use the shared helpers rather than a copy of them', () => {
  assert.ok(SEKTION, 'the section «Secrets (1.37)» is not there');
  assert.ok(run.indexOf("proev('browser_close_tab'") < a && b < run.indexOf("proev('browser_set_cookies'"), 'the section stands between the tab rows and the data rows');
  assert.match(run, /import \{[^}]*\bafslag\b[^}]*\} from '\.\/svar\.mjs';/, 'run.mjs does not import afslag');
  assert.doesNotMatch(SEKTION, /kald\('browser_(fill_secret|secret_to_keychain)'/, 'a row uses kald(), which throws on the very answer it wants to read');
  assert.doesNotMatch(SEKTION, /catch \(e/, 'the section inspects an error: a catch that reads e.message must let a baggrund-spring pass first (flow-anden-skaerm.test.mjs)');
});

// ── The codes and the elements are what the REAL extension answers, and what the fixture has ───────────────────────────────────

/** The code a row reads, as it stands in run.mjs: afslag(r, '<kode>', '<udfald>'). */
const kodeI = (udfald) => new RegExp(`afslag\\(r, ([^,]+), '${udfald}'\\)`).exec(SEKTION)?.[1];

test('the fixture has the two elements the rows point at, and they are what the extension refuses (a button; an editable text field that is not a password)', () => {
  assert.match(fixture, /<button id="klik"[^>]*>/, 'the fixture has no #klik button');
  const felt = /<input id="tekstfelt"([^>]*)>/.exec(fixture);
  assert.ok(felt, 'the fixture has no #tekstfelt input');
  assert.doesNotMatch(felt[1], /type=|readonly|disabled|contenteditable|autocomplete/i, 'a #tekstfelt that is a password, read-only or disabled is not «editable text»');
  assert.doesNotMatch(felt[1], /pass|pin|otp|code|card/i, 'the field\'s own words would make it «sensitive» instead');
});

test('the real extension refuses #klik for browser_fill_secret with not-a-text-field and #tekstfelt for browser_secret_to_keychain with field-editable: no card, nothing read', async () => {
  const url = `${BASE}/#secrets`;
  const felter = { '#klik': lavFelt({ tag: 'BUTTON', label: 'Tryk her', id: 'klik' }), '#tekstfelt': lavFelt({ type: 'text', label: 'skriv her', id: 'tekstfelt' }) };
  const h = lavHarness({ url, felter });
  const fyld = await h.send('fill_secret', { selector: '#klik', reason: 'flow check: this call is refused before a card is shown' });
  assert.equal(fyld.error, 'not-a-text-field');
  assert.deepEqual([fyld.ok, fyld.filled, fyld.sent], [false, false, false]);
  assert.equal((await h.popup({ op: 'status' })).kort, null, 'a card was shown');
  assert.equal(kodeI('filled'), "'not-a-text-field'", 'the row reads another code than the extension gives');
  const g = lavHarness({ url, felter });
  const noegle = await g.send('secret_to_keychain', { selector: '#tekstfelt', service: 'flow-refusal', account: 'flow', exists: 'none' });
  assert.equal(noegle.error, 'field-editable');
  assert.equal(noegle.ok, false);
  assert.equal(noegle.sent, false);
  assert.equal((await g.popup({ op: 'status' })).kort, null, 'a card was shown');
  assert.equal(g.side.exec.filter((e) => e.handling === 'laes').length, 0, 'the element was read for its value');
  assert.equal(felter['#tekstfelt']._l ?? 0, 0, 'the field\'s value was read');
  assert.match(kodeI('saved') || '', /NOEGLERING_AFSLAG/);
  assert.match(SEKTION, /process\.platform === 'darwin' \? 'field-editable' : 'unsupported-platform'/, 'the row reads another code than the extension gives');
  // and the refusal sets no lock and no pause: the next call is not held back by it
  const igen = await h.send('fill_secret', { selector: '#klik', reason: 'again' });
  assert.equal(igen.error, 'not-a-text-field', 'a refusal left the extension busy, paused or locked');
});

// ── The answer the flow reads is the real server's answer to that refusal ──────────────────────────────────────────────────────

const PRELOAD = pathToFileURL(join(ROD, 'test/hjaelp/noeglering-attrap-forlaesning.mjs')).href;

test('the real server turns the extension\'s refusals into answers that afslag passes - and the older extension\'s answer into one it does not', { timeout: 240000 }, async () => {
  nodig();
  const url = `${BASE}/#secrets`;
  const felter = { '#klik': lavFelt({ tag: 'BUTTON', label: 'Tryk her', id: 'klik' }), '#tekstfelt': lavFelt({ type: 'text', label: 'skriv her', id: 'tekstfelt' }) };
  const fraUdvidelsen = {
    fill_secret: await lavHarness({ url, felter }).send('fill_secret', { selector: '#klik', reason: 'flow check: this call is refused before a card is shown' }),
    secret_to_keychain: await lavHarness({ url, felter }).send('secret_to_keychain', { selector: '#tekstfelt', service: 'flow-refusal', account: 'flow', exists: 'none' }),
  };
  assert.deepEqual([fraUdvidelsen.fill_secret.error, fraUdvidelsen.secret_to_keychain.error], ['not-a-text-field', 'field-editable']);
  // the keychain is the stand-in (a file of items, a log of what the program was told); nothing here starts `security`
  const m = realpathSync.native(mkdtempSync(join(tmpdir(), 'bmcp-k8-')));
  const hjem = nytHjem();
  const s = await startServer({ hjem, env: { NODE_OPTIONS: `--import=${PRELOAD}`, SV_ATTRAP_STATE: join(m, 'noeglering.json'), SV_ATTRAP_LOG: join(m, 'security.log') } });
  try {
    const { port, foerste } = await s.bind();
    let gammel = false;   // the extension that is too old answers «Unknown method»; the real server turns that into its own fixed answers
    const u = await new FalskUdvidelse({ port, svar: (c) => (gammel ? { __fejl: c.method } : fraUdvidelsen[c.method] ?? { ok: true }) }).forbind();
    const send0 = u.ws.send.bind(u.ws);
    u.ws.send = (d, ...r) => { try { const x = JSON.parse(String(d)); if (x && x.result && typeof x.result.__fejl === 'string') d = JSON.stringify({ id: x.id, error: `Unknown method: ${x.result.__fejl}` }); } catch { /* as it is */ } return send0(d, ...r); };
    u.hilsen();
    await u.ventPaa('pair_offer');
    await venteTil(() => u.noeglepar, 30000);
    const krav = await foerste;
    assert.equal(krav.json.error, 'pairing-needed');
    u.indsaetKode(krav.json.code);
    await u.ventPaa('pair_ok');
    await venteTil(() => u.parret);
    await vent(80);
    const laes = (r) => ({ tekst: r.tekst, data: r.json, isError: r.isError });
    const fyld = laes(await s.kald('browser_fill_secret', { selector: '#klik', reason: 'flow check: this call is refused before a card is shown' }));
    assert.equal(afslag(fyld, 'not-a-text-field', 'filled'), null, `${fyld.tekst}`);
    const noegle = laes(await s.kald('browser_secret_to_keychain', { selector: '#tekstfelt', service: 'flow-refusal', account: 'flow' }));
    assert.equal(afslag(noegle, 'field-editable', 'saved'), null, `${noegle.tekst}`);
    assert.deepEqual(u.kommandoer.filter((c) => c.method === 'secret_to_keychain').map((c) => c.params), [{ selector: '#tekstfelt', service: 'flow-refusal', account: 'flow', exists: 'none' }]);
    // an extension older than 1.37: the server answers with its own fixed words, and the rows must NOT read that as the refusal
    gammel = true;
    const gammelFill = laes(await s.kald('browser_fill_secret', { selector: '#klik', reason: 'flow check: this call is refused before a card is shown' }));
    assert.equal(gammelFill.data?.error, 'extension-too-old-for-fill-secret', gammelFill.tekst);
    assert.notEqual(afslag(gammelFill, 'not-a-text-field', 'filled'), null);
    const gammelNoegle = laes(await s.kald('browser_secret_to_keychain', { selector: '#tekstfelt', service: 'flow-refusal', account: 'flow' }));
    assert.equal(gammelNoegle.data?.error, 'extension-too-old-for-keychain', gammelNoegle.tekst);
    assert.notEqual(afslag(gammelNoegle, 'field-editable', 'saved'), null);
    // nothing was written: the stand-in's program was only asked to look (find-generic-password), never to add
    const linjer = readFileSync(join(m, 'security.log'), 'utf8');   // the stand-in's log: it was the runner, so the real program was never started
    assert.match(linjer, /find-generic-password -s browser-mcp\.flow-refusal -a flow/, 'the server did not look at the keychain through the stand-in');
    assert.doesNotMatch(linjer, /add-generic-password/, 'the keychain was written');
  } finally { await s.stop(); if (/\/bmcp-k8-[A-Za-z0-9]+$/.test(m)) rmSync(m, { recursive: true, force: true }); }
});
