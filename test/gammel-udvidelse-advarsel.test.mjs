/**
 * 1.36.1 (8.3, BMCP-ADV): advarslen om en ældre udvidelse siger, at kaldet virkede - og læses ikke som en fejl.
 *
 * MAALT 13/12: FA-chatten læste 1.35's advarsel «Your Browser MCP extension is older than this server and cannot pair yet ...» som en
 * fejl og stoppede sin gennemgang, selv om kaldet lykkedes (browser_list_tabs svarede med tabs og session). Nu: «Notice, not an error»,
 * «This call worked» (kun når svaret, den ligger på, hverken er en fejl eller selv siger ok:false / har en error - gennemgangen af 1bc67db0:
 * «klik på et element, der ikke findes» svarer ok:false uden isError), de værktøjer der kræver den nye udvidelse - listen tages fra
 * tools.js, ikke fra en håndskrevet tekst - og at Chrome henter og aktiverer butiksopdateringen (plan-del 7.6 punkt 5, ordret).
 *
 * Proven starter den AEGTE server med en falsk udvidelse fra før 1.35 (den hilser uden parring) og læser det, agenten får.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after } from 'node:test';
import { startServer, nytHjem } from './hjaelp/aegte-server.mjs';
import { FalskUdvidelse, venteTil } from './hjaelp/falsk-udvidelse.mjs';
import { TOOLS } from '../mcp-server/tools.js';

const INSTANS = '0123456789abcdef';
const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const arbejd = realpathSync.native(mkdtempSync(join(tmpdir(), 'bmcp-gammel-')));
writeFileSync(join(arbejd, '.env'), 'A=1');
after(() => { rmSync(arbejd, { recursive: true, force: true }); });

async function medGammelUdvidelse(brug, svarPaa = () => ({ tabs: [], session: 'Claude 1' })) {
  const s = await startServer({ hjem: nytHjem(), cwd: arbejd });
  try {
    const { port, foerste } = await s.bind();
    const u = await new FalskUdvidelse({ port, auto: false, instans: INSTANS }).forbind();
    u.ws.on('message', (d) => { const m = JSON.parse(String(d)); if (m.method) u.send({ id: m.id, result: svarPaa(m) }); });
    u.send({ type: 'hello', extensionId: u.id, version: '1.34.0', name: null, instance: INSTANS, profile: null });
    await venteTil(() => s.log().includes('Chrome extension connected'));
    await foerste;
    return await brug(s, u);
  } finally { await s.stop(); }
}
/** Noten, der staar bagved svaret: den del, der begynder med advarselstegnet. */
const noten = (r) => r.dele.filter((t) => t.startsWith('\n⚠️ Notice, not an error:'));

// Det, en ældre udvidelse (før 1.35) ikke kender, ud fra tools.js: værktøjer, hvis egen tekst siger «Needs ... extension 1.N or newer»,
// og det ene, hvis tekst navngiver sin egen for-gammel-fejlkode (extension-too-old-for-recording). Ikke handle_dialog: dens
// extension-too-old-for-leave-page gælder en indstilling, ikke værktøjet.
const FRA_TOOLS = TOOLS.filter((t) => /\bNeeds (?:the Browser MCP )?extension 1\.\d+/.test(t.description) || t.description.includes('extension-too-old-for-recording'))
  .map((t) => t.name).sort();

test('listen over værktøjer, en ældre udvidelse ikke kender, er den, tools.js selv siger', () => {
  // Fastlåst: de seks, 1.35-udvidelsen kom med eller kræver. Et nyt værktøj med samme sætning kommer med i FRA_TOOLS og i advarslen.
  for (const n of ['browser_batch', 'browser_network', 'browser_emulate', 'browser_pdf', 'browser_set_group_label', 'browser_recording']) {
    assert.ok(FRA_TOOLS.includes(n), `${n} mangler i listen over værktøjer, en ældre udvidelse ikke kender`);
  }
  for (const n of ['browser_navigate', 'browser_click', 'browser_list_tabs', 'browser_get_page_content', 'browser_handle_dialog']) {
    assert.ok(!FRA_TOOLS.includes(n), `${n} findes i en ældre udvidelse og må ikke stå på listen`);
  }
});

test('et kald, der virkede, får en advarsel der siger det - uden «cannot pair yet» - med listen fra koden og Chrome-sætningen ordret', { timeout: 120000 }, async () => {
  await medGammelUdvidelse(async (s) => {
    const r = await s.kald('browser_list_tabs');
    assert.equal(r.isError, false, r.tekst);
    assert.equal(r.json?.session, 'Claude 1', 'selve svaret er uændret');
    const n = noten(r);
    assert.equal(n.length, 1, `advarslen skal stå én gang bag svaret: ${JSON.stringify(r.dele)}`);
    const t = n[0];
    assert.match(t, /^\n⚠️ Notice, not an error: your Browser MCP extension is older than this server\. This call worked\. /);
    assert.doesNotMatch(t, /cannot pair yet/);
    // listen i teksten = listen fra tools.js, hverken mere eller mindre
    const liste = /Tools that need the newer extension: ([^.]*)\./.exec(t)?.[1];
    assert.ok(liste, `advarslen nævner ikke værktøjerne: ${t}`);
    assert.deepEqual(liste.split(', ').sort(), FRA_TOOLS, 'værktøjerne i advarslen er ikke dem, tools.js siger kræver en nyere udvidelse');
    for (const n2 of liste.split(', ')) assert.ok(TOOLS.some((x) => x.name === n2), `${n2} er ikke et af serverens værktøjer`);
    // plan-del 7.6 punkt 5, ordret
    assert.ok(t.includes('Chrome activates a store update when it restarts; restarting Chrome, or Reload at chrome://extensions, applies one it has already downloaded.'), t);
    assert.match(t, /Chrome fetches a store update by itself\./);
    assert.match(t, /An unpacked copy needs the new files and a reload at chrome:\/\/extensions\./);
  });
});

test('et svar, der selv er en fejl, får advarslen uden «This call worked»', { timeout: 120000 }, async () => {
  await medGammelUdvidelse(async (s) => {
    const r = await s.kald('browser_upload_file', { selector: 'input', files: ['.env'] });   // afvist af serveren: en fejl, før udvidelsen høres
    assert.equal(r.isError, true, r.tekst);
    const n = noten(r);
    assert.equal(n.length, 1, JSON.stringify(r.dele));
    assert.match(n[0], /^\n⚠️ Notice, not an error: your Browser MCP extension is older than this server\. Tools that need the newer extension: /);
    assert.doesNotMatch(n[0], /This call worked/, 'advarslen paastaar, at et kald virkede, som fejlede');
  });
});

test('et svar, der siger ok:false eller har en error, men ikke er isError, får advarslen uden «This call worked»', { timeout: 120000 }, async () => {
  // udvidelsens svar: ok:false med en fejlkode (browser_click på noget, der ikke findes) og {logs:[], error} (browser_console_logs) - ingen af
  // dem er isError, så «virkede» kunne før gennemgangen stå på et svar, der ikke virkede.
  const svar = (m) => (m.method === 'click' ? { ok: false, error: 'element-not-found', note: 'No element matches #findes-ikke' }
    : m.method === 'console_logs' ? { logs: [], error: 'debugger-detached' }
    : { tabs: [], session: 'Claude 1' });
  await medGammelUdvidelse(async (s) => {
    const klik = await s.kald('browser_click', { selector: '#findes-ikke' });
    assert.equal(klik.isError, false, `forudsætningen er et svar uden isError: ${klik.tekst}`);
    assert.equal(klik.json?.ok, false, klik.tekst);
    const logs = await s.kald('browser_console_logs', {});
    assert.equal(logs.isError, false, logs.tekst);
    assert.equal(logs.json?.error, 'debugger-detached', logs.tekst);
    for (const [navn, r] of [['ok:false', klik], ['error', logs]]) {
      const n = noten(r);
      assert.equal(n.length, 1, `${navn}: advarslen skal stå én gang bag svaret: ${JSON.stringify(r.dele)}`);
      assert.match(n[0], /^\n⚠️ Notice, not an error: your Browser MCP extension is older than this server\. Tools that need the newer extension: /, navn);
      assert.doesNotMatch(n[0], /This call worked/, `${navn}: advarslen påstår, at et kald virkede, som svarede med en fejl`);
    }
    // kontrol: et svar uden ok:false og uden error får stadig sætningen
    const ok = await s.kald('browser_list_tabs');
    assert.match(noten(ok)[0], /This call worked\. /, 'a worked answer lost the sentence');
  }, svar);
});

test('an expired browser_wait ({found:false}) gets the notice without «This call worked»', { timeout: 120000 }, async () => {
  // 1.36.1 round 2 (Codex): a wait that ran out answers {found:false} - not isError, no ok:false, no error - and used to get the sentence.
  const svar = (m) => (m.method === 'wait' ? { found: false } : { tabs: [], session: 'Claude 1' });
  await medGammelUdvidelse(async (s) => {
    const vent = await s.kald('browser_wait', { selector: '#findes-ikke', timeout: 100 });
    assert.equal(vent.isError, false, `the premise is an answer without isError: ${vent.tekst}`);
    assert.equal(vent.json?.found, false, vent.tekst);
    const n = noten(vent);
    assert.equal(n.length, 1, `the notice must stand once behind the answer: ${JSON.stringify(vent.dele)}`);
    assert.match(n[0], /^\n⚠️ Notice, not an error: your Browser MCP extension is older than this server\. Tools that need the newer extension: /);
    assert.doesNotMatch(n[0], /This call worked/, 'the notice says a call worked whose wait condition was never met');
    // control: found:true is a wait that worked
    const fundet = await s.kald('browser_list_tabs');
    assert.match(noten(fundet)[0], /This call worked\. /, 'a worked answer lost the sentence');
  }, svar);
});

// medForbindelsesNote and svarLykkedes are not exported (index.js starts a server when it is loaded), so the proof cuts the two functions
// out of index.js (the copy SV_MCP_DIR points at, when it is set) and runs them with stand-ins for what they read.
const kildeFor = () => readFileSync(join(process.env.SV_MCP_DIR || join(rod, 'mcp-server'), 'index.js'), 'utf8');
function funktion(kilde, navn) {
  const i = kilde.indexOf(`function ${navn}(`);
  assert.ok(i >= 0, `${navn} is not in index.js`);
  return kilde.slice(i, kilde.indexOf('\n}\n', i) + 2);
}

test('svarLykkedes: {found:false} is a failed answer; {found:true}, {} and an answer without content are not', () => {
  const svarLykkedes = new Function(`${funktion(kildeFor(), 'svarLykkedes')}\nreturn svarLykkedes;`)();
  const tekst = (o) => ({ content: [{ type: 'text', text: JSON.stringify(o) }] });
  assert.equal(svarLykkedes(tekst({ found: false })), false);
  assert.equal(svarLykkedes(tekst({ found: false, on_page_but_hidden: true })), false);
  assert.equal(svarLykkedes(tekst({ found: true, visible: true })), true);
  assert.equal(svarLykkedes(tekst({})), true);
  assert.equal(svarLykkedes(tekst({ tabs: [] })), true);
  assert.equal(svarLykkedes(tekst({ ok: false })), false, 'ok:false is still a failure');
  assert.equal(svarLykkedes({}), true, 'an answer without content is not a failure by itself');
});

test('medForbindelsesNote does not throw when the answer has no content, and puts the note in a new list', () => {
  const kilde = kildeFor();
  const bygg = (staend) => new Function('liveConnections', 'parring', 'forbindelsesAdvarsel', 'svarLykkedes', 'gammelUdvidelseAdvarsel', 'standardBane',
    `${funktion(kilde, 'medForbindelsesNote')}\nreturn medForbindelsesNote;`)(
    () => staend.forbindelser, { erGammel: () => staend.gammel }, () => staend.advarsel, () => true, () => 'OLD-EXTENSION-NOTE', {});
  const tilfaelde = [
    ['a choice note', { forbindelser: [], gammel: false, advarsel: '' }, { valgNote: 'two installations' }, '\n⚠️ two installations'],
    ['an older extension', { forbindelser: [{}], gammel: true, advarsel: '' }, {}, '\n⚠️ OLD-EXTENSION-NOTE'],
    ['a connection warning', { forbindelser: [], gammel: false, advarsel: 'profile warning' }, {}, '\n⚠️ profile warning'],
  ];
  for (const [navn, staend, bane, forventet] of tilfaelde) {
    for (const svar of [{}, { isError: false }, { content: undefined }, { content: null }]) {
      const medNote = bygg({ ...staend });
      const ud = medNote({ ...svar }, { ...bane, sidsteVisteForbindelsesAdvarsel: '' });
      assert.ok(Array.isArray(ud.content), `${navn}: ${JSON.stringify(svar)} got no list`);
      assert.deepEqual(ud.content.map((d) => d.text), [forventet], `${navn}: ${JSON.stringify(svar)}`);
    }
  }
  // a normal answer keeps its own parts and the note comes after them
  const medNote = bygg({ forbindelser: [], gammel: false, advarsel: '' });
  const normal = medNote({ content: [{ type: 'text', text: 'svar' }] }, { valgNote: 'x', sidsteVisteForbindelsesAdvarsel: '' });
  assert.deepEqual(normal.content.map((d) => d.text), ['svar', '\n⚠️ x']);
});

test('koden: ordlyden er bygget af funktionen, ikke et håndskrevet værktøjsnavn, og «cannot pair yet» står ingen steder i serveren', () => {
  const src = readFileSync(join(rod, 'mcp-server', 'index.js'), 'utf8');
  assert.ok(!src.includes('cannot pair yet'), 'index.js indeholder stadig «cannot pair yet» (også i en kommentar) - lukkeprøven på v1.36.1 afviser det');
  const i = src.indexOf('function gammelUdvidelseAdvarsel(');
  assert.ok(i > 0, 'gammelUdvidelseAdvarsel findes ikke');
  const krop = src.slice(i, src.indexOf('\n}\n', i));
  assert.match(krop, /kraeverNyUdvidelse\(\)\.join\(', '\)/, 'listen er ikke taget fra kraeverNyUdvidelse()');
  // lukkeprøven på v1.36.1 (plan 8.3) leder efter konstantens navn og efter at «cannot pair yet» er væk
  assert.match(src, /const GAMMEL_UDVIDELSE_ADVARSEL = 'Notice, not an error: your Browser MCP extension is older than this server\. ';/, 'konstanten GAMMEL_UDVIDELSE_ADVARSEL findes ikke');
  assert.ok(!/browser_(batch|network|pdf|emulate|recording|set_group_label)/.test(krop), 'et vaerktoejsnavn staar haandskrevet i advarslen');
  assert.match(src, /content\.push\(\{ type: 'text', text: '\\n⚠️ ' \+ gammelUdvidelseAdvarsel\(svarLykkedes\(svar\)\) \}\)/, 'advarslen lægges ikke på med «virkede» afgjort af svarLykkedes');
  // svarLykkedes ser både isError og ok:false / error - ikke kun isError (gennemgangen af 1bc67db0)
  const j = src.indexOf('function svarLykkedes(');
  assert.ok(j > 0, 'svarLykkedes findes ikke');
  const lykkedes = src.slice(j, src.indexOf('\n}\n', j));
  assert.match(lykkedes, /isError === true/);
  assert.match(lykkedes, /\.ok === false/);
  assert.match(lykkedes, /\.error/);
  assert.match(lykkedes, /\.found === false/, 'a JSON answer with found:false (a wait that ran out) is not a worked call');
});
