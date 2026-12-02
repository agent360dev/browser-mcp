#!/usr/bin/env node
/**
 * X5 / signoff-raekke 206 (30/11-2026) · Browser MCP's halvdel af overdragelsen til et skrivebordsvaerktoej (Computer MCP).
 *
 * Paa Chrome Web Store og udviklerkonsollen naegter Chrome ENHVER udvidelse at scripte siden («The extensions gallery cannot be
 * scripted.»). Serveren skal da give agenten opskriften paa overdragelsen (forklarSkaevhed i mcp-server/index.js), og de tre
 * vaerktoejer, opskriften bygger paa, skal virke paa netop den fane: navigate, list_tabs og switch_tab.
 * Denne proeve maaler det mod en AEGTE Chrome-fejl, ikke en kopi af teksten:
 *   1  navigate til butikkens side for vores egen udvidelse             -> ok, med fanens id
 *   2  get_page_content og execute_script paa fanen                      -> fejl med Chromes fem ord OG opskriften
 *   3  list_tabs                                                          -> fanen med titel, adresse og sessionens navn
 *   4  switch_tab uden bring_to_front                                     -> ok, samme fane, Chrome viser den
 *   5  modproeve: en almindelig fejl paa en almindelig side (click paa en selector, der ikke findes) -> INGEN opskrift
 * Koeres i den isolerede browser: node scripts/flow-isoleret.mjs --koer test/flow/overdragelse.mjs
 * Exit 0 = alt groent · 1 = mindst én FEJL · 2 = IKKE MAALT (butikken kunne ikke naas, eller ikke en isoleret koersel) ·
 * 3 = proeven selv kastede · 8 = serveren er ikke parret (#188).
 * Computer MCP's halvdel (find vinduet, laes siden gennem tilgaengelighedstraeet) er Computer MCP-chattens; se
 * ~/.claude/plans/browsermcp-133/x5-overdragelse-3011/TIL-COMPUTER-MCP.md.
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { kraevParret, EXIT_IKKE_PARRET } from './parring-chrome.mjs';

const ROD = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
// Review 30/11: hele proeven hoerer til den isolerede browser. Koert direkte mod en persons Chrome ville den aabne butikken der,
// goere fanen aktiv og afvise et samtykke paa vedkommendes vegne.
if (!process.env.FLOW_CDP_PORT) {
  console.log('IKKE MAALT: koer proeven i den isolerede browser (node scripts/flow-isoleret.mjs --koer test/flow/overdragelse.mjs).');
  process.exit(2);
}
const BUTIK = 'https://chromewebstore.google.com/detail/jdehgalffmffhfhmmhaokfbfnafnmgcl';
const vent = (ms) => new Promise((r) => setTimeout(r, ms));

const web = createServer((_q, r) => { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); r.end('<title>almindelig side</title><p>almindelig</p>'); });
await new Promise((r) => web.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${web.address().port}/`;

let log = '', buf = '', n = 0;
const venter = new Map();
const srv = spawn(process.execPath, [join(ROD, 'mcp-server', 'index.js')], { cwd: mkdtempSync(join(tmpdir(), 'bmcp-x5-')), stdio: ['pipe', 'pipe', 'pipe'], env: process.env });
srv.stdout.on('data', (d) => {
  buf += d; let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
    let m; try { m = JSON.parse(l); } catch { continue; }
    if (m.id != null && venter.has(m.id)) { venter.get(m.id)(m); venter.delete(m.id); }
  }
});
srv.stderr.on('data', (d) => { log += String(d); });
const rpc = (method, params, ms = 60000) => new Promise((ok, fejl) => {
  const id = ++n; venter.set(id, ok);
  setTimeout(() => { if (venter.delete(id)) fejl(new Error(`${method}: timeout`)); }, ms);
  srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
});
/** Kaster aldrig: et fejlsvar er netop det, der maales her. */
async function kald(navn, args = {}, ms = 60000) {
  const r = await rpc('tools/call', { name: navn, arguments: args }, ms);
  const tekst = r.result?.content?.map((c) => c.text ?? '').join('\n') ?? '';
  let data = null; try { data = JSON.parse(tekst); } catch { /* tekstsvar */ }
  return { fejl: Boolean(r.result?.isError || data?.ok === false), tekst, data };
}

const domme = [];
const dom = (navn, ok, detalje) => { domme.push({ navn, ok }); console.log(`  ${ok ? '✓' : '✗'} ${navn}${ok ? '' : ' - ' + detalje}`); };
let kode = 0;
try {
  rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'x5-overdragelse', version: '0' } });
  srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  rpc('tools/call', { name: 'browser_list_tabs', arguments: {} }).catch(() => {});   // serveren binder porten ved foerste kald
  for (let i = 0; i < 80 && !/extension connected/i.test(log); i++) await vent(500);
  if (!/extension connected/i.test(log)) throw new Error('udvidelsen forbandt ikke paa 40 s');
  // #188: uparret er ikke en maaling (serveren svarer pairing-needed). flow-isoleret parrer udvidelsen gennem popuppen foer instrumentet.
  kraevParret('overdragelse', await kald('browser_list_tabs', {}));

  // 1 · butikkens side
  // MAALT 30/11 04.18: en frisk profil i Danmark sendes forbi Googles samtykkeside (consent.google.com/?continue=…chromewebstore…)
  // - det er ikke butikken, saa Chrome spaerrer intet, og et understrengs-tjek paa adressen bestod alligevel. Vaerten skal
  // VAERE butikken, og samtykket afvises (det privatlivsvenlige valg) i denne isolerede proeveprofil, aldrig i menneskets Chrome.
  const vaert = (u) => { try { return new URL(String(u || '')).hostname; } catch { return ''; } };
  const nav = await kald('browser_navigate', { url: BUTIK }, 60000);
  const fane = nav.data?.tab_id;
  const adresse = async () => ((await kald('browser_list_tabs', {})).data?.tabs || []).find((t) => t.id === fane)?.url;
  let samtykke = null;
  if (vaert(await adresse()) === 'consent.google.com') {
    if (!process.env.FLOW_CDP_PORT) throw new Error('Googles samtykkeside staar foran butikken - afvises kun i en isoleret koersel');
    for (const sel of ['button:text(Afvis alle)', 'button:text(Reject all)']) {
      const r = await kald('browser_click', { selector: sel }, 30000);
      if (!r.fejl) { samtykke = sel; break; }
    }
    for (let i = 0; i < 20 && vaert(await adresse()) !== 'chromewebstore.google.com'; i++) await vent(500);
    console.log(`  (Googles samtykkeside stod foran butikken; afvist med ${samtykke || 'INTET - knappen blev ikke fundet'})`);
  }
  const butiksUrl = await adresse();
  if (nav.fejl || fane == null || vaert(butiksUrl) !== 'chromewebstore.google.com') {
    console.log(`IKKE MAALT: butikkens side kunne ikke aabnes (net? samtykke?) - fanen staar paa ${butiksUrl} - ${nav.tekst.replace(/\s+/g, ' ').slice(0, 160)}`);
    kode = 2;
  } else {
    dom('1 navigate aabner butikkens side og giver fanens id', true);
    // 2 · Chromes spaerre + opskriften, for to vaerktoejer
    for (const [vaerktoej, args] of [['browser_get_page_content', { format: 'text' }], ['browser_execute_script', { code: 'document.title' }]]) {
      const r = await kald(vaerktoej, args, 60000);
      const t = r.tekst;
      dom(`2 ${vaerktoej}: Chromes egen spaerre kommer med`, r.fejl && /The extensions gallery cannot be scripted/i.test(t), `svar: ${t.replace(/\s+/g, ' ').slice(0, 220)}`);
      dom(`2 ${vaerktoej}: opskriften paa overdragelsen kommer med`, /HAND OVER to a desktop-level tool/.test(t) && /browser_list_tabs/.test(t) && /browser_switch_tab/.test(t),
        `ingen overdragelse i svaret: ${t.replace(/\s+/g, ' ').slice(0, 220)}`);
      if (vaerktoej === 'browser_execute_script') dom('2 browser_execute_script: svaret siger stadig, at koden ikke koerte', /was not run|nothing was sent/i.test(t), 'svaret skjuler, at koden ikke koerte');
      dom(`2 ${vaerktoej}: opskriften tager ikke skaermen (bring_to_front false, ingen anden profil)`,
        /leave bring_to_front false/.test(t) && /Do not build a second Chrome profile/.test(t), 'opskriften beder om skaermen eller en anden profil');
    }
    // 3 · fanen kan identificeres uden at laese siden
    const liste = await kald('browser_list_tabs', {});
    const f = (liste.data?.tabs || []).find((t) => t.id === fane);
    dom('3 list_tabs viser butiksfanen med titel og adresse', Boolean(f && f.title && vaert(f.url) === 'chromewebstore.google.com'),
      `fanen ${fane} mangler titel eller adresse: ${JSON.stringify(f)}`);
    dom('3 list_tabs giver sessionens navn (opskriftens ekstra spor)', typeof liste.data?.session === 'string' && liste.data.session.length > 0,
      `intet session-felt: ${liste.tekst.replace(/\s+/g, ' ').slice(0, 160)}`);
    // 4 · switch_tab uden at tage skaermen. Review 30/11: butiksfanen var allerede den aktive, saa et switch_tab, der intet
    // gjorde, bestod. Nu aabnes en anden fane foerst, og bagefter skal butiksfanen vaere den aktive i sit vindue.
    const anden = (await kald('browser_navigate', { url: BASE, new_tab: true })).data?.tab_id;   // nye faner foedes inaktive
    if (anden != null) await kald('browser_switch_tab', { tab_id: anden });
    const foerSkift = ((await kald('browser_list_tabs', {})).data?.tabs || []).find((t) => t.id === fane);
    dom('4 forudsaetning: butiksfanen er ikke aktiv, foer switch_tab kaldes', foerSkift && foerSkift.active === false,
      `butiksfanen er stadig aktiv efter en ny fane: ${JSON.stringify(foerSkift)}`);
    const sk = await kald('browser_switch_tab', { tab_id: fane });
    const efterSkift = ((await kald('browser_list_tabs', {})).data?.tabs || []).find((t) => t.id === fane);
    dom('4 switch_tab goer butiksfanen synlig i sit vindue (aktiv)', efterSkift && efterSkift.active === true,
      `butiksfanen blev ikke aktiv: ${JSON.stringify(efterSkift)}`);
    dom('4 switch_tab virker paa butiksfanen uden bring_to_front', !sk.fejl && sk.data?.id === fane, `svar: ${sk.tekst.replace(/\s+/g, ' ').slice(0, 200)}`);
    dom('4 switch_tab tog ikke vinduet frem', sk.data?.windowFocused !== true, `windowFocused ${sk.data?.windowFocused}`);
  }
  // 5 · modproeve: opskriften maa kun komme ved butikkens spaerre. MAALT 30/11 04.20: et klik paa en manglende selector svarer
  // med et JSON-fejlsvar, der aldrig gaar gennem forklarSkaevhed, saa mutanten «raad ved enhver fejl» bestod. En fane, der ikke
  // er sessionens, KASTER i udvidelsen og gaar samme vej som butikkens spaerre.
  // Review 30/11: opskriften lover, at navigate virker HERFRA - ogsaa vaek fra butiksfanen (en anden kodevej).
  const vaek = await kald('browser_navigate', { url: BASE });
  if (kode !== 2) dom('5 navigate virker fra butiksfanen og vaek fra den', !vaek.fejl && vaert(vaek.data?.url) === '127.0.0.1',
    `svar: ${vaek.tekst.replace(/\s+/g, ' ').slice(0, 200)}`);
  const alm = await kald('browser_switch_tab', { tab_id: 999999999 }, 30000);
  dom('5 modproeve: en almindelig kastet fejl faar ingen overdragelse', alm.fejl && /does not belong to this session|No tab with id/i.test(alm.tekst) && !/HAND OVER/.test(alm.tekst),
    `svar: ${alm.tekst.replace(/\s+/g, ' ').slice(0, 200)}`);
  if (kode !== 2 && domme.some((d) => !d.ok)) kode = 1;
  console.log(`\nX5-BROWSERSIDEN: ${domme.filter((d) => d.ok).length} OK · ${domme.filter((d) => !d.ok).length} FEJL${kode === 2 ? ' · IKKE MAALT (butikken)' : ''}`);
} catch (e) {
  console.log((e.ikkeParret ? '⛔ IKKE-PARRET: ' : '✗ proeven kastede: ') + e.message);
  console.log(log.split('\n').slice(-6).join('\n'));
  kode = e.ikkeParret ? EXIT_IKKE_PARRET : 3;
} finally {
  srv.kill('SIGTERM');
  web.close();
  setTimeout(() => { srv.kill('SIGKILL'); process.exit(kode); }, 900);
}
