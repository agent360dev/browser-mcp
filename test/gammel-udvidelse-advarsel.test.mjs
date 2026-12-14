/**
 * 1.36.1 (8.3, BMCP-ADV): advarslen om en ældre udvidelse siger, at kaldet virkede - og læses ikke som en fejl.
 *
 * MAALT 13/12: FA-chatten læste 1.35's advarsel «Your Browser MCP extension is older than this server and cannot pair yet ...» som en
 * fejl og stoppede sin gennemgang, selv om kaldet lykkedes (browser_list_tabs svarede med tabs og session). Nu: «Notice, not an error»,
 * «This call worked» (kun når svaret, den ligger på, ikke selv er en fejl), de værktøjer der kræver den nye udvidelse - listen tages fra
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

async function medGammelUdvidelse(brug) {
  const s = await startServer({ hjem: nytHjem(), cwd: arbejd });
  try {
    const { port, foerste } = await s.bind();
    const u = await new FalskUdvidelse({ port, auto: false, instans: INSTANS }).forbind();
    u.ws.on('message', (d) => { const m = JSON.parse(String(d)); if (m.method) u.send({ id: m.id, result: { tabs: [], session: 'Claude 1' } }); });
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
  assert.match(src, /content\.push\(\{ type: 'text', text: '\\n⚠️ ' \+ gammelUdvidelseAdvarsel\(svar\.isError !== true\) \}\)/, 'advarslen lægges ikke på med «virkede» bundet til, om svaret er en fejl');
});
