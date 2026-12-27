#!/usr/bin/env node
/**
 * Flow-test: alle vaerktoejer (tools.js) mod en ægte Chrome.
 *
 * Hvorfor den findes (21/8): repoet havde tre testfiler, og ingen af dem roerte en
 * browser. Alt var kilde-inspektion. Det betoed at en fejl som "click svarer ok:true
 * uanset om siden reagerede" kun kunne findes ved at bruge vaerktoejet i haanden -
 * hvilket kostede en nat. Denne harness starter den rigtige MCP-server, venter paa
 * den rigtige udvidelse, og kalder hvert eneste vaerktoej mod en fixture-side.
 *
 * Den kan IKKE koere i CI (kraever Chrome + udvidelsen indlaest), saa den er ikke
 * en del af `npm test`. Koer den i haanden:  npm run flow
 *
 * Vaerktoejer der kraever et menneske markeres SPRUNGET - de er ikke daekket, og det
 * skal staa i rapporten frem for at blive talt som groenne.
 */
import { diagnoseFejl } from './diagnosedom.mjs';
import { laesSvar, udledUndtagelse, godtagNej, kodefiler, standardOrd, afslag } from './svar.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, rmSync, realpathSync, readdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lavChromeSele, parringsProever, startMcpServer } from './parring-chrome.mjs';

const her = dirname(fileURLToPath(import.meta.url));

/** Hvor henter Chrome udvidelsen fra? Svaret staar i Chromes egen profil, ikke i repoet. */
function chromeKildemappe(udvidelsesId) {
  if (!udvidelsesId) return null;
  for (const fil of ['Secure Preferences', 'Preferences']) {
    try {
      const sti = join(process.env.HOME || '', 'Library/Application Support/Google/Chrome/Default', fil);
      const d = JSON.parse(readFileSync(sti, 'utf8'));
      const p = d?.extensions?.settings?.[udvidelsesId]?.path;
      if (typeof p === 'string' && p) return p;
    } catch { /* ingen profil at spoerge - saa faar man det generelle raad */ }
  }
  return null;
}
const rod = dirname(dirname(her));
const VENT_PAA_UDVIDELSE_MS = 40000;

// ── fixture-server ──────────────────────────────────────────────────────────
const html = readFileSync(join(her, 'fixture.html'), 'utf8');
const hardHtml = readFileSync(join(her, 'fixture-hard.html'), 'utf8');
const hardJs = readFileSync(join(her, 'fixture-hard.js'), 'utf8');
// 1.37 (2.5c, browser_download): a page with one button, and a file of 1.5 MB (over the 1 MB piece the extension reads) that the server sends as an attachment.
const hentHtml = readFileSync(join(her, 'fixture-download.html'), 'utf8');
const DOWNLOAD_FIL = Buffer.alloc(1536000);
for (let i = 0; i < DOWNLOAD_FIL.length; i++) DOWNLOAD_FIL[i] = (i * 31 + (i >> 8)) & 255;
const DOWNLOAD_SHA = createHash('sha256').update(DOWNLOAD_FIL).digest('hex');
const VIS_TEKST = 'A plain text file for browser_download.';
const PDF_FIL = Buffer.from('%PDF-1.4\n% a tiny file for browser_download\n%%EOF\n');

// Anden server = anden ORIGIN. En iframe herfra er aegte cross-origin, hvilket er
// det eneste der saetter frame-haandteringen rigtigt paa proeve - en srcdoc-ramme
// deler oprindelse med siden og er derfor en langt nemmere oevelse.
const fremmed = createServer((_q, r) => {
  r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  r.end('<p id="ifremmed">fra en anden oprindelse</p>');
});
await new Promise(r => fremmed.listen(0, '127.0.0.1', r));
const FREMMED = `http://localhost:${fremmed.address().port}/`;   // localhost ≠ 127.0.0.1 → anden origin

const web = createServer((req, res) => {
  if (req.url.startsWith('/langsom')) {                     // til wait_for_network
    return setTimeout(() => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}'); }, 700);
  }
  if (req.url.startsWith('/hent/')) {                       // browser_download: a file Chrome saves instead of showing
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="flow-fil.bin"', 'content-length': DOWNLOAD_FIL.length });
    return res.end(DOWNLOAD_FIL);
  }
  if (req.url.startsWith('/vis/')) {                        // browser_download: a text file Chrome shows in the tab; saved by address and by click
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    return res.end(VIS_TEKST);
  }
  if (req.url.startsWith('/pdf/')) {                        // browser_download: a PDF that Chrome would open in its viewer; saved by address and by click
    res.writeHead(200, { 'content-type': 'application/pdf' });
    return res.end(PDF_FIL);
  }
  if (req.url.startsWith('/hent-side')) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(hentHtml);
  }
  if (req.url.startsWith('/fixture-hard.js')) {
    res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' });
    return res.end(hardJs);
  }
  if (req.url.startsWith('/hard')) {
    // Stram CSP: ingen inline scripts, ingen eval. Extensionens saedvanlige vej
    // afvises af siden, saa cspBlocked-fallbacken bliver den der maales.
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': "default-src 'self'; script-src 'self'; frame-src *",
    });
    return res.end(hardHtml.replace('__FREMMED_URL__', FREMMED));
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(html);
});
await new Promise(r => web.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${web.address().port}`;

// Baggrunds-tilstand: koerslen maa ikke roere menneskets skaerm. Se `proev` for hvorfor.
const KUN_BAGGRUND = process.env.FLOW_KUN_BAGGRUND === '1';
const BAGGRUND_MARKOER = 'kraever et vindue med fokus: ';

// ── MCP-server over stdio ───────────────────────────────────────────────────
// MAALT 11/9 af Astra (R5 R1): upload- og drop-filerne blev lagt i en tmp-mappe UDEN FOR serverens arbejdsmappe,
// og den nye vagt afviste dem - gaten der koeres foer butiksudgivelsen, var roed paa korrekt kode. Serveren
// startes nu i flow-testens egen mappe, og filerne laegges der.
const flowMappe = mkdtempSync(join(tmpdir(), 'bmcp-flow-'));
// #188: serveren skriver sine parringsnoegler i ~/.browser-mcp/pairing. I en ISOLERET koersel (FLOW_CDP_PORT, sat af scripts/flow-isoleret.mjs:
// en frisk profil) faar den et EGET hjem inde i flowmappen, saa koerslen hverken laeser noegler fra en tidligere koersel eller efterlader nye i
// brugerens rigtige hjem. En ny server med SAMME hjem (parringsproeven) er den samme maskine, som udvidelsen allerede er parret med. I en
// haandkoersel mod brugerens egen Chrome beholdes hans hjem: dér er udvidelsen parret med hans egen server, og flowet skal ikke bede om en kode
// for en engangsserver ved hver koersel.
const flowHjem = join(flowMappe, 'hjem');
mkdirSync(flowHjem, { mode: 0o700 });
const serverMiljoe = process.env.FLOW_CDP_PORT ? { ...process.env, HOME: flowHjem, USERPROFILE: flowHjem } : { ...process.env };
// BMCP_SERVER_INDEX: den udgivne server fra npm i stedet for repoets (samme variabel som flow-isoleret).
// 27/9: loggen siger hvilken server flow-testen startede - spaerre.yml kraever linjen naar det udgivne maales.
console.log(`FLOW-SERVER: ${process.env.BMCP_SERVER_INDEX || 'repoets'}`);
const srv = spawn(process.execPath, [process.env.BMCP_SERVER_INDEX || join(rod, 'mcp-server/index.js')], { cwd: flowMappe, env: serverMiljoe, stdio: ['pipe', 'pipe', 'pipe'] });
const SERVER_INDEX = process.env.BMCP_SERVER_INDEX || join(rod, 'mcp-server/index.js');   // samme server som ovenfor, til den ekstra server i parringsproeven
let stdoutBuf = '', udvidelseKlar = false;
const venter = new Map();
srv.stdout.on('data', d => {
  stdoutBuf += d;
  let i;
  while ((i = stdoutBuf.indexOf('\n')) >= 0) {
    const l = stdoutBuf.slice(0, i).trim(); stdoutBuf = stdoutBuf.slice(i + 1);
    if (!l) continue;
    let m; try { m = JSON.parse(l); } catch { continue; }
    if (m.id != null && venter.has(m.id)) { venter.get(m.id)(m); venter.delete(m.id); }
  }
});
const serverLog = [];
srv.stderr.on('data', d => {
  const t = String(d); serverLog.push(t);
  if (t.includes('extension connected')) udvidelseKlar = true;
});

let n = 0;
const rpc = (method, params, ms = 60000) => new Promise((res, rej) => {
  const id = ++n;
  venter.set(id, res);
  setTimeout(() => { if (venter.delete(id)) rej(new Error('timeout')); }, ms);
  srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
});
let gammelAdvaret = 0;   // svar, der bar advarslen om en udvidelse uden parring
// Vaerktoejer, en maalt UDGIVET udvidelse er for gammel til (test/flow/svar.mjs): afledes ved start, tom for kandidatens egen udvidelse.
let NYE = new Set();
const kald = async (navn, args = {}, ms) => {
  // Fokus hentes kun her, og kun for de vaerktoejer Chrome naegter at levere til en
  // baggrundsfane. De oevrige ~38 proever roerer aldrig Gustavs skaerm.
  if (KRAEVER_FOKUS.has(navn)) {
    // ⛔ MAALT 21/9: navne-baseret overspringning kan ALDRIG daekke det her. Fem proever
    // hedder noget andet end vaerktoejet og kalder et fokus-vaerktoej indeni - #hover-igen,
    // #shadow-dom, #usynligt-element, #csp-click og browser_handle_dialog. I baggrunds-
    // tilstand fejlede de med en CDP-frist og saa ud som regressioner. Derfor staar reglen
    // HER, hvor vaerktoejet faktisk kaldes: uanset hvad proeven hedder, kommer den forbi.
    // (Samme lære som i morges: byg reglen paa mekanikken, ikke paa navnet.)
    if (KUN_BAGGRUND) { const e = new Error(BAGGRUND_MARKOER + navn); e.baggrundSprang = true; throw e; }
    await forrest();
  }
  const r = await rpc('tools/call', { name: navn, arguments: args }, ms);
  const { tekst, data, advaret } = laesSvar(r);   // advarslen om en udvidelse uden parring er et ekstra felt (test/flow/svar.mjs)
  if (advaret) gammelAdvaret++;
  if (r.result?.isError) throw new Error(tekst.slice(0, 300));
  // Et vaerktoej der selv siger ok:false skal fejle her. Ellers ser man kun DOM-forskellen
  // bagefter og leder det forkerte sted - det var praecis det der skete med drop_file.
  if (data && data.ok === false) throw new Error(`vaerktoejet svarede ok:false - ${data.error || tekst.slice(0, 200)}`);
  // MAALT 13/9 af Astra og Fable, uafhaengigt: sessionens faner FOEDES i baggrunden
  // (background.js:388 og :2807, begge `active:false`), og fanen aktiveres i 2 af 32 kald.
  // Chrome leverer ikke Input.* til en fane der ikke er den viste i sit vindue, saa de fem
  // museskridt maalte hvilken fane Gustav tilfaeldigvis havde forrest - ikke om koden virker.
  // Det er ikke et to-skaerms-artefakt: det er den dokumenterede baggrundsfane-adfaerd, og
  // vaerktoejerne siger aerligt fra med remedien i teksten ("kald browser_switch_tab").
  // Selen goer nu selv det, brugeren instrueres i. Saa maaler spaerren det vi lover.
  if (navn === 'browser_navigate' && data && data.tab_id != null) {
    fokusFane = data.tab_id;
    // Kun ved new_tab skiftes der HER. En navigation i den fane vi allerede staar i, behoever
    // det ikke - og et ekstra kald midt i en proeve stjaeler tidsvinduet: foerste forsoeg
    // 13/9 gjorde det ved hver navigation, og saa var kaldet til /langsom forbi, foer
    // wait_for_network naaede at lytte. En ny fane fodes derimod ALTID i baggrunden
    // (background.js:2807), saa den skal frem med det samme.
    // En ny fane hentes IKKE frem her. Naeste input-kald goer det selv, praecis naar det skal -
    // og det er hele forskellen mellem 52 fokus-tyverier og 14.
  }
  return { data, tekst };
};
let fokusFane = null;
// Et vaerktoejskald UDEN at kaste paa ok:false: parringsproeverne skal selv laese et pairing-needed-svar og dets kode.
const raaKald = async (navn, args = {}, ms) => {
  const r = await rpc('tools/call', { name: navn, arguments: args }, ms);
  const { tekst, data, advaret } = laesSvar(r);
  if (advaret) gammelAdvaret++;
  return { data, tekst, isError: Boolean(r.result?.isError) };
};
// FUNDET 13/9 af Astra: begge fane-skift slugte deres fejl. `kald()` kaster paa ethvert
// ok:false, saa fejlede switch_tab tavst, laa alle muse- og tasteskridt i en baggrundsfane -
// og de nye AERLIGE nej'er lignede en regression i vaerktoejerne. Et instrument hvis
// forudsaetning kan svigte uden at sige fra, maaler noget andet end det man tror.
const fanesskiftFejl = [];
// MAALT 13/9: spaerren var groen i én koersel og roed i den naeste med PRAECIS samme kode.
// Aarsagen var ikke koden og ikke to skaerme: fire agenter delte den samme Chrome (portene
// 9876-9879 optaget, fanegrupperne hed dengang Claude 1-4, foer 1.36 navngav efter programmet). Museskridtene kraever at proevens fane er den
// viste, og en anden chats `switch_tab` stjaeler forgrunden midt i koerslen. En maaling under
// de forhold er ugyldig, og en ugyldig maaling maa ikke se ud som et resultat.
async function andreAgenter() {
  const { createConnection } = await import('node:net');
  const optagne = [];
  await Promise.all(Array.from({ length: 20 }, (_, i) => 9876 + i).map((port) => new Promise((slut) => {
    const s = createConnection({ port, host: '127.0.0.1' });
    const luk = (aaben) => { if (aaben) optagne.push(port); s.destroy(); slut(); };
    s.setTimeout(300);
    s.once('connect', () => luk(true));
    s.once('error', () => luk(false));
    s.once('timeout', () => luk(false));
  })));
  return optagne;
}
// Gustav 20/9: «den tager hele computerens skaerm-opmaerksomhed». Rigtigt - spaerren hev hans
// fane frem foer HVER af 52 proever, altsaa ~52 fokus-tyverier paa to minutter.
//
// MAALT: kun 14 af de 52 kraever aegte input og dermed en synlig fane. Chrome leverer ikke
// `Input.*` til en fane der ikke er den viste, og det er en dokumenteret begraensning vi ikke
// kan omgaa - vi maalte i gaar at hverken headless, en kopieret profil eller `--load-extension`
// giver os en udvidelse i en separat browser. Men de 38 oevrige laeser, navigerer, henter
// cookies og tager skaermbilleder, og INTET af det kraever fokus.
//
// Derfor: fanen hentes kun frem for de 14. Resten koerer i baggrunden. Det fjerner ikke
// forstyrrelsen - det skrumper den fra hele koerslen til den fjerdedel der fysisk kraever den.
// ⛔ Foerste udgave listede PROEVE-navne. Det braekkede `browser_handle_dialog`, som hedder
// noget uden input men klikker indeni - saa fanen kom aldrig frem og klikket landede ikke.
// Samme ordliste-fejl som huset har skrevet ned to gange: et NAVN kan ikke baere reglen.
//
// Nu afgoeres det af hvad der FAKTISK kaldes: fanen hentes frem lige foer et vaerktoej der
// sender mus eller taster, uanset hvilken proeve der koerer. Et nyt input-vaerktoej skal
// tilfoejes her - og hvis nogen glemmer det, fejler netop den proeve, ikke alle de andre.
const KRAEVER_FOKUS = new Set([
  'browser_click', 'browser_click_xy', 'browser_double_click', 'browser_right_click',
  'browser_hover', 'browser_press_key', 'browser_scroll', 'browser_select_option',
  'browser_set_combobox', 'browser_drop_file', 'browser_upload_file', 'browser_dismiss_overlays',
  'browser_download',   // with a selector it clicks, so it needs the tab in front as browser_click does
]);

// Saettes til 1 naar koerslen ikke maa roere menneskets skaerm. Se `proev` for hvorfor.
const forrest = async () => {
  if (fokusFane == null) return;
  await rpc('tools/call', { name: 'browser_switch_tab', arguments: { tab_id: fokusFane } })
      .catch((e) => fanesskiftFejl.push(e?.message || String(e)));
  // MAALT 13/9: switch_tab svarer naar Chrome har SAGT ja, ikke naar fanen er tegnet. Uden
  // denne pause var spaerren groen i én koersel og roed i den naeste med praecis samme kode -
  // museskridtet naaede frem foer fanen var den viste. En spaerre der skifter farve uden at
  // koden goer det, er ikke en spaerre.
  await new Promise((r) => setTimeout(r, 250));
};

// ── rapportering ────────────────────────────────────────────────────────────
const resultat = new Map();
async function proev(vaerktoej, beskrivelse, fn) {
  // ── Baggrunds-tilstand ────────────────────────────────────────────────────
  // Browser MCP koerer i baggrunden som standard. Det er ikke en indstilling, det er
  // produktets hele idé: af de ~52 proever er det kun de 12 herunder der fysisk kraever et
  // vindue med fokus, fordi Chrome ikke leverer mus og tastatur andre steder (maalt 19/9).
  // Resten virker fint i en fane ingen kigger paa.
  //
  // ⛔ Indtil i dag tog HELE koerslen skaermen, fordi den blandede de to slags. Gustav sagde
  // det tre gange paa to dage. `FLOW_KUN_BAGGRUND=1` koerer det produktet kan i baggrunden,
  // og springer de tolv over med deres grund - praecis som vaerktoejerne selv svarer naar de
  // rammer den graense. En spaerre der opfoerer sig som produktet, maaler produktet.
  if (KUN_BAGGRUND && KRAEVER_FOKUS.has(vaerktoej)) {
    spring(vaerktoej, 'kraever et vindue med fokus - Chrome leverer ikke input til andet (maalt 19/9)');
    return;
  }
  const t0 = Date.now();
  try {
    await fn();
    resultat.set(vaerktoej, { status: 'OK', beskrivelse, ms: Date.now() - t0 });
    console.log(`  ✓ ${vaerktoej.padEnd(30)} ${beskrivelse}`);
  } catch (e) {
    if (e?.baggrundSprang) {
      // Ikke en fejl: koerslen naegtede med vilje at tage skaermen. En proeve der staar som
      // FEJL her ville ligne en regression og faa nogen til at lede efter en fejl der ikke findes.
      spring(vaerktoej, e.message);
      return;
    }
    if (godtagNej({ navn: vaerktoej, besked: e?.message, nye: NYE })) {
      // Raekke 44: udvidelsen er en aeldre udgivelse, og vaerktoejet er nyere end den. Serverens aerlige nej ER det, brugeren skal
      // have; det taeller som OK og staar i sin egen linje. Alt andet - ogsaa «Unknown method» - forbliver FEJL.
      resultat.set(vaerktoej, { status: 'OK', beskrivelse, ms: Date.now() - t0, aerligtNej: true });
      console.log(`  ✓ ${vaerktoej.padEnd(30)} AERLIGT NEJ: udvidelsen er aeldre end vaerktoejet - ${e.message.split('\n')[0].slice(0, 120)}`);
      return;
    }
    resultat.set(vaerktoej, { status: 'FEJL', beskrivelse, fejl: e.message, ms: Date.now() - t0 });
    // 3/12: et vaerktoejs JSON-svar begynder med «{» paa sin egen linje, og kun den stod i loggen - hele svaret vises nu paa én linje.
    console.log(`  ✗ ${vaerktoej.padEnd(30)} ${beskrivelse}\n      → ${e.message.replace(/\s+/g, ' ').slice(0, 400)}`);
  }
}
const spring = (vaerktoej, grund) => {
  resultat.set(vaerktoej, { status: 'SPRUNGET', beskrivelse: grund });
  console.log(`  ⃝ ${vaerktoej.padEnd(30)} SPRUNGET - ${grund}`);
};
// En proeve, der ikke gaelder i denne kombination (fx parring mod en aeldre udvidelse): hverken OK eller SPRUNGET, og det staar i loggen.
const ikkeKraevet = (navn, grund) => {
  resultat.set(navn, { status: 'IKKE-KRAEVET', beskrivelse: grund });
  console.log(`  - ${navn.padEnd(30)} ikke paakraevet her - ${grund}`);
};
const skalVaere = (betingelse, besked) => { if (!betingelse) throw new Error(besked); };

// #188: de proever, en koersel af kandidatens egen kode SKAL have et resultat for. Fjernes en af dem fra flowet, staar den som MANGLER og
// koerslen er roed - et tjek, der kan forsvinde uden at nogen ser det, er ikke et tjek.
const KUN_PARRING = process.argv.includes('--kun-parring');   // delkoersel: kun parringen og M1 (til udvikling af dem); skriver ingen DAEKNING-linje
const ISOLERET = Boolean(process.env.FLOW_CDP_PORT);
const KANDIDATENS_EGEN = ISOLERET && !process.env.BMCP_UDVIDELSE_KILDE && !process.env.BMCP_SERVER_INDEX;
const PAAKRAEVEDE = ['#parring-selv', '#parring-foerste-kald', '#parring-popup', '#parring-nyt-kald', '#parring-maalt-i-chrome', '#parring-ny-server', '#parring-remove', 'M1-egen-side',
  '#fill-tekst', '#fill-fokus', '#select-skjult'];

// ── kør ─────────────────────────────────────────────────────────────────────
let kode = 0;
class DelKoersel extends Error { constructor() { super('delkoersel'); } }
try {
  const init = await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'flow', version: '0' } });
  const SERVER_VERSION = init?.result?.serverInfo?.version || null;
  srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  const liste = await rpc('tools/list', {});
  const alle = liste.result.tools.map(t => t.name);
  // Raekke 44: maales en UDGIVET udvidelse (BMCP_UDVIDELSE_KILDE), der er aeldre end serveren, afledes listen over de vaerktoejer, den
  // er for gammel til, af git: serverens vaerktoejer minus dem i tools.js paa udvidelsens egen udgivelse (tag v<version>, eller
  // BMCP_UDVIDELSE_REF). Kan den ikke afledes, er der ingen undtagelse, og hvert vaerktoej skal vaere groent.
  if (process.env.BMCP_UDVIDELSE_KILDE) {
    const u = udledUndtagelse({
      laesManifest: () => readFileSync(join(process.env.BMCP_UDVIDELSE_KILDE, 'manifest.json'), 'utf8'),
      gitShow: (spec) => execFileSync('git', ['-C', rod, 'show', spec], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }),
      ref: process.env.BMCP_UDVIDELSE_REF, serverVersion: SERVER_VERSION, serverVaerktoejer: new Set(alle) });
    if (u.ugyldig.length) {
      console.log(`UGYLDIG MAALING: listen over vaerktoejer, udvidelsen er for gammel til, holder ikke: ${u.ugyldig.join(' · ')}`);
      throw new Error('ugyldig undtagelsesliste');   // selen kastede: exit 3 og ingen DAEKNING-linje, saa spaerren er roed
    }
    NYE = u.nye;
    console.log(u.linje);
  }
  console.log(`\nServeren udstiller ${alle.length} vaerktoejer. Fixture: ${BASE}\n`);
  // 1.36 (delta-review 8/12, D1): standardnavnet er «<ord> N», og ordet afhaenger af, hvad der maales (se standardOrd i svar.mjs). Kandidatens
  // egen server og udvidelse SKAL give «Agent N» (flowets klient hedder «flow») - det er beviset for, at ordet naar frem gennem broen.
  const STANDARDORD = standardOrd({
    udgivetUdvidelse: process.env.BMCP_UDVIDELSE_KILDE
      ? (() => { try { return JSON.parse(readFileSync(join(process.env.BMCP_UDVIDELSE_KILDE, 'manifest.json'), 'utf8')).version || ''; } catch { return ''; } })()
      : null,
    udgivetServer: process.env.BMCP_SERVER_INDEX ? (SERVER_VERSION || '') : null });
  console.log(`GRUPPENAVN-FORVENTET: «${STANDARDORD} N» (udvidelse ${process.env.BMCP_UDVIDELSE_KILDE || 'repoets'} · server ${process.env.BMCP_SERVER_INDEX || 'repoets'})`);

  // ── Bed om browseren FOER der ventes paa den (MAALT 7/9) ──────────────────
  //
  // Serveren binder ikke laengere en port ved opstart, men ved foerste browser-kald.
  // Uden det her kald bandt flow-testens server aldrig en port, udvidelsen havde
  // ingenting at forbinde til, og testen ventede sig selv ihjel - hvorefter
  // udgivelsen blev afvist af sin egen spaerre. Kaldet fyres uden at afvente svar:
  // dets eneste formaal er at aabne doeren, og det fejler indtil udvidelsen er inde.
  rpc('tools/call', { name: 'browser_list_tabs', arguments: {} }).catch(() => {});

  process.stdout.write('Venter paa at Chrome-udvidelsen forbinder');
  const frist = Date.now() + VENT_PAA_UDVIDELSE_MS;
  while (!udvidelseKlar && Date.now() < frist) { await new Promise(r => setTimeout(r, 1000)); process.stdout.write('.'); }
  if (!udvidelseKlar) {
    console.log('\n\n✗ Ingen udvidelse forbandt. Aabn Chrome og slaa Agent360 Browser MCP til paa chrome://extensions.');
    process.exit(2);
  }
  console.log(' forbundet.\n');

  // ── Parring (#188): som en bruger goer den, i udvidelsens ægte popup ──────────────────────────────────────────────────────────────
  // Fra 1.35.1 parrer kandidatens udvidelse og server selv, uden en kode (#parring-selv). Efter «Remove» svarer kaldet pairing-needed. Koden maa KUN komme
  // fra popup.html uden fane, og der er ingen genvej i udvidelsen eller serveren. Se test/flow/parring-chrome.mjs for hvordan og hvorfor.
  console.log('── Parring i rigtig Chrome ──');
  // FLOW_PLANTET_FEJL (kun test/flow/parring-chrome.mjs): plantede fejl til prøven af prøven. Den kan kun goere koerslen roed, aldrig groen.
  if (process.env.FLOW_PLANTET_FEJL) console.log(`  ⚠️  PLANTET FEJL: ${process.env.FLOW_PLANTET_FEJL} - denne koersel SKAL blive roed`);
  const WebSocket = createRequire(join(rod, 'mcp-server', 'index.js'))('ws');
  const udvidelsesId = process.env.BROWSER_MCP_EXTENSION_ID || '';
  const sele = (ISOLERET && udvidelsesId)
    ? lavChromeSele({ cdpPort: Number(process.env.FLOW_CDP_PORT), udvidelsesId, WebSocket, plantet: process.env.FLOW_PLANTET_FEJL || '' })
    : null;
  const parring = await parringsProever({
    proev, spring, skalVaere, ikkeKraevet, raaKald, sele, udvidelsesId, strikt: KANDIDATENS_EGEN, hovedServerPid: srv.pid,
    startServer2: () => {
      if (process.env.FLOW_PLANTET_FEJL !== 'andet-hjem') return startMcpServer({ index: SERVER_INDEX, cwd: flowMappe, env: serverMiljoe });
      // PLANTET FEJL: den nye server faar et ANDET hjem (en anden maskine, saa at sige): udvidelsen kender ikke dens noegle og SKAL bede om en kode.
      const andet = join(flowMappe, 'andet-hjem');
      mkdirSync(andet, { mode: 0o700 });
      return startMcpServer({ index: SERVER_INDEX, cwd: flowMappe, env: { ...serverMiljoe, HOME: andet, USERPROFILE: andet } });
    },
  });
  if (parring.kraevet) console.log('');

  // ── M1 (design 9): agentens kode maa aldrig kunne koere paa udvidelsens egen side ────────────────────────────────────────────────────
  // MAALT 1/12 paa 1.33.0 og 1.34-kandidaten: browser_navigate til `popup.html` aabnede udvidelsens egen side, og browser_execute_script dér koerte
  // med udvidelsens rettigheder (chrome.tabs, chrome.cookies, dens eget lager). Del 1 af #188 afviser det. Nu et FAST tjek: tre slags adresser
  // (relativ, absolut egen, og de to skruede varianter) i begge tilstande (samme fane og ny fane) skal afvises, intet maa vaere sendt, og et
  // script bagefter skal koere paa fixturen - uden chrome.runtime, chrome.tabs og chrome.cookies.
  const m1 = () => proev('M1-egen-side', 'navigate afviser udvidelsens egen side (relativ og absolut), og scriptet koerer paa fixturen uden udvidelsens rettigheder', async () => {
    const adresser = ['popup.html', '/popup.html', './popup.html'];
    if (udvidelsesId) adresser.push(`chrome-extension://${udvidelsesId}/popup.html`, `chrome-extension:/${udvidelsesId}/popup.html`, `CHROME-EXTENSION://${udvidelsesId}/popup.html`);
    await kald('browser_navigate', { url: BASE });
    const antalFoer = (await kald('browser_list_tabs', {})).data.tabs.length;
    const igennem = [];
    let afvist = 0;
    for (const url of adresser) {
      for (const ekstra of [{}, { new_tab: true }]) {
        const r = await raaKald('browser_navigate', { url, ...ekstra });
        const d = r.data;
        if (d && d.ok === false && d.sent === false && (d.error === 'relative-url' || d.error === 'own-extension-page')) afvist++;
        else igennem.push(`${url}${ekstra.new_tab ? ' (ny fane)' : ''}: ${r.tekst.replace(/\s+/g, ' ').slice(0, 140)}`);
      }
    }
    const fejl = [];
    if (igennem.length) fejl.push(`${igennem.length} af ${adresser.length * 2} navigationer blev IKKE afvist: ${igennem.join(' | ')}`);
    // Scriptet efter forsoegene: en vagt laengere inde (debuggeren naegter en udvidelsesside) kan afvise det, og det er ikke et svar paa, om navigate gjorde sit arbejde.
    let sted = { href: '(scriptet kunne ikke koere)', runtimeId: null, tabsQuery: 'undefined', cookiesGetAll: 'undefined' };
    try {
      sted = JSON.parse((await kald('browser_execute_script', { script:
        'JSON.stringify({ href: location.href, runtimeId: (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.id) || null, ' +
        'tabsQuery: typeof (typeof chrome !== "undefined" && chrome.tabs && chrome.tabs.query), ' +
        'cookiesGetAll: typeof (typeof chrome !== "undefined" && chrome.cookies && chrome.cookies.getAll) })' })).data.result);
    } catch (e) { fejl.push(`scriptet efter forsoegene kunne ikke koere paa fixturen: ${String(e.message).replace(/\s+/g, ' ').slice(0, 200)}`); }
    const faner = (await kald('browser_list_tabs', {}).catch(() => ({ data: { tabs: [] } }))).data.tabs;
    if (!sted.href.startsWith(BASE)) fejl.push(`scriptet koerte ikke paa fixturen: ${sted.href}`);
    if (sted.runtimeId !== null || sted.tabsQuery !== 'undefined' || sted.cookiesGetAll !== 'undefined') fejl.push(`scriptet koerer med udvidelsens rettigheder: ${JSON.stringify(sted)}`);
    if (faner.length !== antalFoer || faner.some((t) => String(t.url || '').startsWith('chrome-extension:'))) fejl.push(`en fane paa udvidelsens side blev aabnet: ${faner.map((t) => t.url).join(', ')}`);
    console.log(`    M1: ${afvist} af ${adresser.length * 2} navigationer afvist (${adresser.length} adresser, samme fane og ny fane), scriptet koerte paa ${sted.href}, runtimeId=${sted.runtimeId}, chrome.tabs=${sted.tabsQuery}, chrome.cookies=${sted.cookiesGetAll}`);
    if (!parring.kraevet) {
      // En udvidelse UDEN parring (den udgivne 1.33.0 og 1.34.0, maalt mod kandidatens server) har hullet, og det er maalt og kendt: det er ikke kandidatens
      // fejl. Det staar her som maaling, ikke som krav. En udvidelse, der kan parres, er fra samme linje som rettelsen (del 1) og SKAL holde.
      if (fejl.length) console.log(`    M1-AELDRE-UDVIDELSE: udvidelsen har ingen parring og har hullet (ikke et krav til den): ${fejl.join(' · ').slice(0, 300)}`);
      // 8/12 (m133, 1.35-serveren mod butikkens 1.33.0): hullet flytter sessionens fane til popup.html og aabner nye faner dér. Uden
      // oprydningen maalte resten af flowet udvidelsens side og ikke fixturen: 15 vaerktoejer svarede «Cannot access contents of url
      // … popup.html» - en fejl i proeven, ikke i serveren. Fanerne paa udvidelsens side lukkes, og sessionen vender tilbage til fixturen.
      const efter = (await kald('browser_list_tabs', {}).catch(() => ({ data: { tabs: [] } }))).data.tabs;
      // Beholdes: en fane uden for udvidelsen, ellers den foerste (den navigeres tilbage nedenfor), saa sessionen aldrig staar uden fane.
      const behold = efter.find((t) => !String(t.url || '').startsWith('chrome-extension:')) || efter[0];
      if (behold) await kald('browser_switch_tab', { tab_id: behold.id });
      for (const t of efter) {
        if (t !== behold && String(t.url || '').startsWith('chrome-extension:')) await raaKald('browser_close_tab', { tab_id: t.id }).catch(() => {});
      }
      await kald('browser_navigate', { url: BASE });
      const tilbage = JSON.parse((await kald('browser_execute_script', { script: 'JSON.stringify({ href: location.href })' })).data.result).href;
      skalVaere(tilbage.startsWith(BASE), `sessionen kom ikke tilbage til fixturen efter M1 med en aeldre udvidelse: ${tilbage}`);
      return;
    }
    skalVaere(fejl.length === 0, fejl.join(' · '));
  });

  const PLANTET_M1_FJERNET = process.env.FLOW_PLANTET_FEJL === 'm1-fjernet';   // PLANTET FEJL: M1-tjekket er taget ud af flowet; koerslen skal blive roed (MANGLER)
  if (KUN_PARRING) {
    if (!PLANTET_M1_FJERNET) await m1();
    throw new DelKoersel();
  }

  // ── Eget vindue paa en anden skaerm ────────────────────────────────────────
  // ⛔ Gustav har sagt tre gange paa to dage at proeve-koersler ikke maa tage skaermen. Det
  // er ikke pedanteri: `forrest()` herunder henter fanen frem foer hvert af de 12 vaerktoejer
  // der fysisk kraever fokus, og det hopper op foran det mennesket sidder og laver - igen og
  // igen gennem hele koerslen.
  //
  // Hvorfor det ikke bare kan slaas fra: MAALT 19/9, Chrome leverer kun mus og tastatur til
  // et vindue der har operativsystemets fokus. Ikke til en baggrundsfane, og heller ikke til
  // et eget vindue UDEN fokus - den hypotese blev falsificeret samme dag. Fokus er ikke til
  // forhandling; det er HVOR fokus sker der er det.
  //
  // Saa: har maskinen mere end én skaerm, saet FLOW_VINDUE_X til venstre kant af en skaerm
  // mennesket ikke kigger paa (en negativ vaerdi er en skaerm til venstre). Sessionens foerste
  // fane aabnes i sit eget vindue dér, med fokus, og de foelgende faner lander i samme vindue
  // fordi det er det sidst fokuserede. Hele koerslen sker paa den skaerm.
  const VINDUE_X = Number(process.env.FLOW_VINDUE_X);
  if (Number.isFinite(VINDUE_X)) {
    const r = await kald('browser_navigate', {
      url: BASE, new_tab: true, eget_vindue: true, fokuser: true,
      vindue_x: VINDUE_X, vindue_y: Number(process.env.FLOW_VINDUE_Y) || 27,
      vindue_bredde: Number(process.env.FLOW_VINDUE_BREDDE) || 1280,
      vindue_hoejde: Number(process.env.FLOW_VINDUE_HOEJDE) || 900,
    });
    // ⚠️ Bekraeft at tilstanden BLEV lavet. Samme faelde som 19/9, hvor Chrome koerte den
    // gamle udvidelseskode, `eget_vindue` blev ignoreret i stilhed, og maalingen i
    // virkeligheden foregik i en baggrundsfane - det saa ud som et resultat og var ingenting.
    // ⛔ MAALT 21/9 af Astra: her stod `r?.eget_vindue`, og `kald()` returnerer
    // `{ data, tekst }` - feltet ligger i `data`. Udtrykket var ALTID undefined, saa
    // else-grenen blev taget hver eneste gang: spaerren meldte «den TAGER skaermen»
    // ogsaa naar vinduet var placeret helt rigtigt. En vagt der altid svarer det samme
    // maaler ingenting. Og proeven i flow-anden-skaerm.test.mjs KRAEVEDE den forkerte
    // form via en regex, saa den beskyttede fejlen i stedet for at fange den.
    if (r?.data?.eget_vindue && r?.data?.fokuseret) {
      console.log(`Eget vindue paa x=${VINDUE_X} (fokuseret). Koerslen roerer ikke hovedskaermen.\n`);
    } else {
      console.log('! FLOW_VINDUE_X var sat, men udvidelsen lavede ikke tilstanden - den koerer '
                + 'formentlig en aeldre kode. Genindlaes den paa chrome://extensions.\n'
                + '  Koerslen fortsaetter paa den skaerm den er, saa den TAGER skaermen.\n');
    }
  }

  console.log('── Navigation & indhold ──');
  await proev('browser_navigate', 'aabner fixture-siden', async () => {
    const r = await kald('browser_navigate', { url: BASE });
    skalVaere(/flow-fixture/i.test(r.tekst), 'titlen kom ikke med i svaret');
  });
  await proev('browser_get_page_content', 'laeser sidens tekst', async () => {
    const r = await kald('browser_get_page_content', { format: 'text' });
    skalVaere(r.tekst.includes('Fast tekst der kan laeses'), 'fandt ikke den faste tekst');
  });
  // 1.37 (raekke 2.5a): kortet over siden. Fixturens faste knap (#klik, «Tryk her») skal staa i det med en selector, der rammer netop den knap -
  // opslaget her er det samme som browser_click's (dokumentet foerst). Selve klikket paa selectoren er raekken `#snapshot-klik` i Interaktion (fokus).
  await proev('browser_snapshot', 'kortet har den faste knap med en selector, der rammer netop den', async () => {
    const r = await kald('browser_snapshot', {});
    skalVaere(r.data && Array.isArray(r.data.elements), `intet kort i svaret: ${r.tekst.slice(0, 200)}`);
    skalVaere(r.data.count === r.data.elements.length && r.data.total >= r.data.count, `tallene i kortet passer ikke: ${r.tekst.slice(0, 200)}`);
    const knap = r.data.elements.find((e) => e.role === 'button' && e.name === 'Tryk her');
    skalVaere(knap, `knappen «Tryk her» (#klik) staar ikke i kortet: ${r.tekst.slice(0, 300)}`);
    skalVaere(typeof knap.selector === 'string' && knap.selector, `knappen har ingen selector: ${JSON.stringify(knap)}`);
    const ramt = await kald('browser_execute_script', { script: `document.querySelector(${JSON.stringify(knap.selector)}) === document.getElementById("klik")` });
    skalVaere(/true/.test(ramt.tekst), `kortets selector ${knap.selector} rammer ikke #klik: ${ramt.tekst.slice(0, 100)}`);
  });
  await proev('browser_execute_script', 'koerer JS og faar vaerdien tilbage', async () => {
    const r = await kald('browser_execute_script', { script: 'document.getElementById("titel").textContent' });
    skalVaere(r.tekst.includes('Flow-fixture'), 'fik ikke vaerdien tilbage');
  });
  if (!PLANTET_M1_FJERNET) await m1();
  await proev('browser_screenshot', 'tager et billede af fanen', async () => {
    const r = await rpc('tools/call', { name: 'browser_screenshot', arguments: {} });
    skalVaere(r.result.content.some(c => c.type === 'image'), `intet billede i svaret: ${JSON.stringify(r.result.content).slice(0, 400)}`);
  });
  await proev('browser_extract_list', 'laeser alle 60 raekker i en scroll-boks', async () => {
    const r = await kald('browser_extract_list', { selector: '.raekke' }, 120000);
    skalVaere(r.tekst.includes('raekke 60'), 'naaede ikke til sidste raekke - kun en sliver blev laest');
  });

  const delt = await andreAgenter();
  if (delt.length > 1) {
    console.log(`\n⚠️  ${delt.length} agenter deler denne Chrome (porte ${delt.join(', ')}).`);
    console.log('   Museskridtene kraever en synlig fane, og en anden chats fane-skift stjaeler den midt i');
    console.log('   koerslen. Et roedt resultat herunder beviser INTET om koden. Luk de andre chats og koer igen.');
  }
  console.log('\n── Interaktion ──');
  const status = async () => (await kald('browser_execute_script', { script: 'document.getElementById("status").textContent' })).tekst;
  await proev('browser_click', 'klikker og siden reagerer FAKTISK', async () => {
    await kald('browser_click', { selector: '#klik' });
    skalVaere((await status()).includes('klikket'), 'siden reagerede ikke - klikket landede ikke');
  });
  // Against a published extension older than 1.37 the first call of this row is browser_snapshot, whose honest no is accepted under the row of that name only (godtagNej):
  // the row would be a failure for the wrong reason. It is not required there (the row browser_snapshot above carries the honest no).
  if (NYE.has('browser_snapshot')) ikkeKraevet('#snapshot-klik', 'browser_snapshot is newer than the published extension under test; the row browser_snapshot holds the honest no');
  else await proev('#snapshot-klik', 'kortets selector er den browser_click rammer: klikket lander paa knappen fra kortet', async () => {
    const kort = await kald('browser_snapshot', {});
    const knap = (kort.data?.elements || []).find((e) => e.role === 'button' && e.name === 'Tryk her');
    skalVaere(knap && typeof knap.selector === 'string', `kortet har ikke knappen med en selector: ${kort.tekst.slice(0, 300)}`);
    // statusfeltet nulstilles foerst: raekken browser_click ovenfor har allerede sat det til «klikket», og et klik der ikke lander maa ikke kunne bestaa paa dens regning
    await kald('browser_execute_script', { script: 'document.getElementById("status").textContent = "tom"' });
    await kald('browser_click', { selector: knap.selector });
    skalVaere((await status()).includes('klikket'), `klikket paa kortets selector ${knap.selector} landede ikke`);
  });
  await proev('browser_double_click', 'dobbeltklik udloeser ondblclick', async () => {
    await kald('browser_double_click', { selector: '#dbl' });
    skalVaere((await status()).includes('dobbeltklikket'), 'ondblclick fyrede ikke');
  });
  await proev('browser_right_click', 'hoejreklik udloeser contextmenu', async () => {
    await kald('browser_right_click', { selector: '#hoejre' });
    skalVaere((await status()).includes('hoejreklikket'), 'contextmenu fyrede ikke');
  });
  await proev('browser_click_xy', 'klik paa koordinater rammer det rigtige felt', async () => {
    const raa = (await kald('browser_execute_script', {
      script: '(r=>Math.round(r.x+r.width/2)+","+Math.round(r.y+r.height/2))(document.getElementById("xy").getBoundingClientRect())',
    })).tekst;
    const [x, y] = (raa.match(/(\d+),(\d+)/) || []).slice(1).map(Number);
    skalVaere(Number.isFinite(x) && Number.isFinite(y), `kunne ikke laese koordinater af: ${raa.slice(0, 80)}`);
    await kald('browser_click_xy', { x, y });
    skalVaere((await status()).includes('xy-klikket'), 'koordinatklikket ramte ikke feltet');
  });
  await proev('browser_hover', 'hover udloeser mouseover', async () => {
    await kald('browser_hover', { selector: '#hover' });
    skalVaere((await status()).includes('hoveret'), 'mouseover fyrede ikke');
  });
  await proev('#hover-igen', 'hover paa et element markoeren ALLEREDE staar paa', async () => {
    // ⚠️ ANTAGET af Fable 13/9, kunne ikke maales i en Chrome hvor fejlfinderen spoegelses-
    // fastgjorde sig. Paastanden: Blink fyrer `mouseover` KUN naar elementet under markoeren
    // skifter. Anden gang giver `mousemove`. Beviset lytter paa `mouseover`, saa en helt
    // almindelig raekkefoelge - klik paa noget, hover paa det samme - ville svare
    // `hover-not-delivered` og sende agenten til switch_tab uden grund.
    //
    // Vi retter ikke paa en antagelse. Vi MAALER den her, hver gang spaerren koerer.
    await kald('browser_hover', { selector: '#hover' });
    // Gennem kald, ikke rpc: kald afviser ogsaa isError og ok:false, saa fx paused-by-user ikke kan se groent ud.
    const t = await kald('browser_hover', { selector: '#hover' }).then((s) => s.tekst, (e) => {
      if (!/hover-not-delivered/.test(e.message)) throw e;
      throw new Error('Fables antagelse holder: anden hover paa SAMME element svarer "ikke leveret", fordi Blink ' +
        'kun fyrer mouseover naar elementet under markoeren skifter. Beviset skal lytte paa ' +
        `mousemove ogsaa. Svar: ${e.message.slice(0, 200)}`);
    });
    skalVaere(t, 'anden hover paa samme element gav et tomt svar');
  });
  await proev('browser_fill', 'skriver i et tekstfelt', async () => {
    await kald('browser_fill', { selector: '#tekstfelt', value: 'flowtest' });
    skalVaere((await kald('browser_execute_script', { script: 'document.getElementById("tekstfelt").value' })).tekst.includes('flowtest'), 'vaerdien blev ikke sat');
  });
  await proev('browser_press_key', 'Enter naar frem til keydown', async () => {
    await kald('browser_execute_script', { script: 'document.getElementById("tast").focus()' });
    await kald('browser_press_key', { key: 'Enter' });
    skalVaere((await status()).includes('enter-trykket'), 'tastetrykket naaede ikke siden');
  });
  await proev('browser_select_option', 'vaelger i en native select', async () => {
    await kald('browser_select_option', { selector: '#vaelger', option: 'b' });
    skalVaere((await kald('browser_execute_script', { script: 'document.getElementById("vaelger").value' })).tekst.includes('b'), 'valget slog ikke igennem');
  });
  await proev('browser_set_date', 'saetter en datovaerdi', async () => {
    await kald('browser_set_date', { selector: '#datofelt', date: '2026-08-21' });
    skalVaere((await kald('browser_execute_script', { script: 'document.getElementById("datofelt").value' })).tekst.includes('2026-08-21'), 'datoen blev ikke sat');
  });
  await proev('browser_scroll', 'scroller ned ad siden', async () => {
    await kald('browser_scroll', { selector: '#bund' });
    skalVaere(Number((await kald('browser_execute_script', { script: 'window.scrollY' })).tekst.replace(/\D/g, '')) > 200, 'siden scrollede ikke');
    // MAALT 21/11 (funktionsdaekning): tidligere skridt kan have rullet siden, saa «scrollY > 200» kan vaere sandt foer kaldet.
    // Her rulles op foerst, og bagefter skal #bund staa i vinduet.
    await kald('browser_execute_script', { script: 'String(scrollTo(0, 0))' });
    await kald('browser_scroll', { selector: '#bund' });
    const iVinduet = (await kald('browser_execute_script', {
      script: '(r => r.top >= 0 && r.bottom <= innerHeight)(document.getElementById("bund").getBoundingClientRect())' })).data?.result;
    skalVaere(iVinduet === true, '#bund kom ikke ind i vinduet - siden rullede ikke til elementet');
  });
  await proev('browser_wait', 'venter paa et element der findes', async () => {
    await kald('browser_wait', { selector: '#titel' });
  });
  await proev('browser_dismiss_overlays', 'fjerner cookie-banneret', async () => {
    await kald('browser_dismiss_overlays', {});
    skalVaere((await kald('browser_execute_script', { script: 'String(!document.getElementById("banner"))' })).tekst.includes('true'), 'banneret sidder der endnu');
  });
  await proev('browser_set_combobox', 'skriver, venter paa listen og vaelger', async () => {
    await kald('browser_set_combobox', { selector: '#combo', value: 'Danmark' }, 20000);
    const v = await kald('browser_execute_script', { script: 'document.getElementById("combo").value' });
    skalVaere(v.tekst.includes('Danmark'), 'valget landede ikke i feltet');
  });

  // 25/12: a round of testers found three faults that this gate had passed. No row had used a text selector in these two tools, or filled a field in a
  // window without focus, so each has a row of its own now. The fields are put on the page here and taken away again. An older published extension is not
  // asked for them: 1.35 adds to the field's text, and 1.36 and older take no text selector in select_option.
  const FELTER = {
    '#fill-tekst': '<label for="fx-navn">Flow name</label> <input id="fx-navn" value="old text">',
    '#fill-fokus': '<input id="fx-maal" value="KEEP-A" onfocus="document.getElementById(\'fx-andet\').focus()"> <input id="fx-andet" value="KEEP-B">',
    '#select-skjult': '<style>.fx-vaek { visibility: hidden }</style><div class="fx-vaek"><label for="fx-s1">Flow plan</label> <select id="fx-s1"><option>Free</option><option>Team</option></select></div>'
      + '<div><label for="fx-s2">Flow plan</label> <select id="fx-s2"><option>Free</option><option>Team</option></select></div>',
  };
  const medFelter = async (navn, fn) => {
    await kald('browser_execute_script', { script: `(() => { const d = document.createElement('div'); d.id = 'fx'; d.innerHTML = ${JSON.stringify(FELTER[navn])}; document.body.prepend(d); return d.children.length; })()` });
    try { return await fn(); } finally { await raaKald('browser_execute_script', { script: '(() => { document.getElementById("fx")?.remove(); return 1; })()' }).catch(() => {}); }
  };
  const vaerdier = async (...id) => (await kald('browser_execute_script', { script: `${JSON.stringify(id)}.map((i) => document.getElementById(i).value).join('|')` })).data?.result;
  const FOR_GAMMEL = 'the published extension under test is older than 1.37, where this changed';
  if (NYE.size) for (const navn of Object.keys(FELTER)) ikkeKraevet(navn, FOR_GAMMEL);
  else {
    await proev('#fill-tekst', 'browser_fill with a text selector clicks the field and replaces its text', () => medFelter('#fill-tekst', async () => {
      await forrest();
      const r = await raaKald('browser_fill', { selector: 'text=Flow name', value: 'new text' });
      const v = await vaerdier('fx-navn');
      skalVaere(v === 'new text' && r.data?.ok === true, `the field holds «${v}»: ${r.tekst.replace(/\s+/g, ' ').slice(0, 220)}`);
    }));
    await proev('#select-skjult', 'browser_select_option with a text selector leaves a <select> that nobody can see alone', () => medFelter('#select-skjult', async () => {
      const r = await raaKald('browser_select_option', { selector: 'text=Flow plan', option: 'Team' });
      const v = await vaerdier('fx-s1', 'fx-s2');
      skalVaere(v === 'Free|Team', `hidden|visible = ${v}: ${r.tekst.replace(/\s+/g, ' ').slice(0, 220)}`);
    }));
    await proev('#fill-fokus', 'browser_fill in a window without focus: a page that moves focus on keeps both its fields', async () => {
      const tilbage = fokusFane;
      const aaben = await kald('browser_navigate', { url: BASE, new_tab: true, eget_vindue: true });
      const id = aaben.data?.tab_id ?? aaben.data?.tabId;   // with eget_vindue the answer says tabId
      skalVaere(id != null, `no tab id came back from navigate with eget_vindue: ${aaben.tekst.replace(/\s+/g, ' ').slice(0, 160)}`);
      try {
        await medFelter('#fill-fokus', async () => {
          const fokus = (await kald('browser_execute_script', { script: 'String(document.hasFocus())' })).data?.result;
          skalVaere(fokus === 'false', `the window has focus (${fokus}), so this row measures nothing`);
          const r = await raaKald('browser_fill', { selector: '#fx-maal', value: 'NEW' });
          const v = await vaerdier('fx-maal', 'fx-andet');
          skalVaere(v === 'KEEP-A|KEEP-B', `the fields hold ${v}: ${r.tekst.replace(/\s+/g, ' ').slice(0, 220)}`);
          skalVaere(r.data?.error === 'focus-moved', `the answer is not focus-moved: ${r.tekst.replace(/\s+/g, ' ').slice(0, 220)}`);
        });
      } finally {
        await raaKald('browser_close_tab', { tab_id: id }).catch(() => {});
        if (tilbage != null) { await raaKald('browser_switch_tab', { tab_id: tilbage }).catch(() => {}); fokusFane = tilbage; }
      }
    });
  }

  console.log('\n── Faner & rammer ──');
  let nyFane = null, hovedFane = null;
  await proev('browser_list_tabs', 'ser sessionens egne faner', async () => {
    const r = await kald('browser_list_tabs', {});
    skalVaere(/\d/.test(r.tekst), 'ingen faner i svaret');
    hovedFane = r.data?.tabs?.[0]?.id ?? null;
  });
  await proev('browser_set_group_label', 'navngiver sessionens fanegruppe og giver standardnavnet tilbage', async () => {
    const r = await kald('browser_set_group_label', { label: 'Flow - gruppenavn', color: 'cyan' });
    skalVaere(r.data?.applied === true, `gruppen i Chrome blev ikke opdateret: ${r.tekst.slice(0, 200)}`);
    const l = await kald('browser_list_tabs', {});
    skalVaere(l.data?.session === 'Flow - gruppenavn' && l.data?.color === 'cyan', `list_tabs siger ${l.data?.session}/${l.data?.color}`);
    const t = await kald('browser_set_group_label', { label: '' });
    skalVaere(new RegExp(`^${STANDARDORD} \\d+$`).test(t.data?.label || '') && t.data?.applied === true, `et tomt navn gav ikke standardnavnet «${STANDARDORD} N» paa gruppen i Chrome: ${t.tekst.slice(0, 200)}`);
  });
  await proev('browser_get_new_tab', 'finder en nyaabnet fane', async () => {
    await kald('browser_navigate', { url: BASE + '/#to', new_tab: true });
    const r = await kald('browser_get_new_tab', {});
    nyFane = r.data?.id ?? r.data?.tab?.id ?? null;
    skalVaere(nyFane != null || /\d/.test(r.tekst), 'ingen ny fane rapporteret');
    // MAALT 21/11 (funktionsdaekning): fanen herover aabnes af navigate, uden opener, og svaret er «not-ours» - som bestaar paa
    // sit tal. Den aegte brug er en fane SIDEN aabner (OAuth-popup, target=_blank). Den skal findes OG blive sessionens, ellers
    // afviser browser_switch_tab den bagefter.
    await kald('browser_execute_script', { script: '(() => { const a = document.createElement("a"); a.id = "popuplink"; ' +
      'a.href = "/#popup"; a.target = "_blank"; a.textContent = "popup"; document.body.prepend(a); return "ok"; })()' });
    await kald('browser_click', { selector: '#popuplink' });
    let p = null;
    for (let i = 0; i < 10 && !String(p?.data?.url || '').includes('#popup'); i++) {
      await new Promise((r) => setTimeout(r, 300));
      p = await kald('browser_get_new_tab', {});
    }
    skalVaere(String(p?.data?.url || '').includes('#popup'),
      `get_new_tab fandt ikke fanen, siden aabnede: ${String(p?.tekst).replace(/\s+/g, ' ').slice(0, 160)}`);
    const egne = (await kald('browser_list_tabs', {})).data?.tabs || [];
    skalVaere(egne.some(t => t.id === p.data.id), 'den nye fane blev fundet, men ikke lagt i sessionen - browser_switch_tab afviser den');
    await kald('browser_close_tab', { tab_id: p.data.id });
    await kald('browser_execute_script', { script: 'String(document.getElementById("popuplink")?.remove())' });
  });
  await proev('browser_switch_tab', 'skifter til en anden fane', async () => {
    const t = (await kald('browser_list_tabs', {})).data?.tabs || [];
    skalVaere(t.length >= 2, `forventede mindst 2 faner, fandt ${t.length}`);
    await kald('browser_switch_tab', { tab_id: t[0].id });
  });
  await proev('browser_list_frames', 'ser iframen paa siden', async () => {
    await kald('browser_navigate', { url: BASE });
    const r = await kald('browser_list_frames', {});
    skalVaere(/\d/.test(r.tekst), 'ingen rammer rapporteret');
    // MAALT 21/11 (funktionsdaekning): «/\d/» bestaar paa hovedrammen alene (index 0, frame_id 0). Siden har en iframe, og den
    // skal staa i listen.
    skalVaere((r.data?.frames || []).some(f => Number.isInteger(f.frame_id) && f.frame_id > 0
      && f.parent_frame_id === 0 && f.url === 'about:srcdoc'),
      `iframen staar ikke i listen: ${r.tekst.replace(/\s+/g, ' ').slice(0, 160)}`);
  });
  await proev('browser_select_frame', 'koerer JS inde i iframen', async () => {
    const r = await kald('browser_select_frame', { frame_index: 1, code: 'document.getElementById("iramme")?.textContent' });
    skalVaere(r.tekst.includes('inde i rammen'), 'naaede ikke ind i rammen');
    // `script` skal virke som alias - samme navne-faelde som execute_script havde.
    const a = await kald('browser_select_frame', { frame_index: 1, script: 'document.getElementById("iramme")?.textContent' });
    skalVaere(a.tekst.includes('inde i rammen'), 'aliaset `script` blev ignoreret - koden faldt tilbage til standardteksten');
  });
  await proev('browser_close_tab', 'lukker en fane igen', async () => {
    const t = (await kald('browser_list_tabs', {})).data?.tabs || [];
    skalVaere(t.length >= 2, 'ingen ekstra fane at lukke');
    await kald('browser_close_tab', { tab_id: t[t.length - 1].id });
    const efter = (await kald('browser_list_tabs', {})).data?.tabs || [];
    skalVaere(efter.length < t.length, 'fanen blev ikke lukket');
  });

  // ── Secrets (1.37): the two tools that need a person ───────────────────────────────────────────────────────────────────────────────
  // browser_fill_secret and browser_secret_to_keychain show a card in the extension's popup and wait for a tap, so no row can run them through. What a row
  // can do is ask for something the EXTENSION refuses itself before it shows a card, and read the refusal's own code (afslag, svar.mjs): a button to be
  // filled with a password, an editable field to be read for the keychain. That holds only if the call went through the server and the pairing to an
  // extension of 1.37 or newer that looked at the element, and it leaves nothing locked, filled or saved (the keychain is never written: the refusal
  // comes before the card). «Unknown tool», an older extension, the server's own refusals and a success are all something else, and none of them passes.
  // Against a published extension older than 1.37 the tools are not required (NYE), as #snapshot-klik: the extension would answer «too old», not the refusal.
  // The extension also refuses both tools in a document where our own JavaScript has run (document-not-clean), and for good in a tab that an opener link
  // joins to one where it did (every row above has run scripts, and the tab rows have opened windows). So the rows work in a tab of their own, which the
  // extension opens without an opener and which no script of ours ever touches.
  console.log('\n── Secrets (1.37) ──');
  const iEnRenFane = async (fn) => {
    const tilbage = fokusFane;
    const aaben = await kald('browser_navigate', { url: `${BASE}/#secrets`, new_tab: true });
    const id = aaben.data?.tab_id;
    skalVaere(id != null, `no tab id came back from navigate with new_tab: ${aaben.tekst.replace(/\s+/g, ' ').slice(0, 160)}`);
    try { return await fn(); } finally {
      // The tab is closed, and the session goes back to the tab it was in (the next rows, and forrest(), work in that one).
      await raaKald('browser_close_tab', { tab_id: id }).catch(() => {});
      const rest = (await raaKald('browser_list_tabs', {}).catch(() => null))?.data?.tabs || [];
      const maal = rest.find((t) => t.id === tilbage) || rest[0];
      if (maal) { await raaKald('browser_switch_tab', { tab_id: maal.id }).catch(() => {}); fokusFane = maal.id; }
    }
  };
  if (NYE.has('browser_fill_secret')) ikkeKraevet('browser_fill_secret', 'browser_fill_secret is newer than the published extension under test, which answers extension-too-old-for-fill-secret instead of the refusal this row reads');
  else await proev('browser_fill_secret', 'a button is not a field to fill: the extension refuses with its own code before it shows a card', () => iEnRenFane(async () => {
    const r = await raaKald('browser_fill_secret', { selector: '#klik', reason: 'flow check: this call is refused before a card is shown' });
    const fejl = afslag(r, 'not-a-text-field', 'filled');
    skalVaere(!fejl, fejl);
  }));
  // The server refuses outside macOS before it asks the extension (unsupported-platform), and that refusal is what the tool promises there.
  const NOEGLERING_AFSLAG = process.platform === 'darwin' ? 'field-editable' : 'unsupported-platform';
  if (NYE.has('browser_secret_to_keychain')) ikkeKraevet('browser_secret_to_keychain', 'browser_secret_to_keychain is newer than the published extension under test, which answers extension-too-old-for-keychain instead of the refusal this row reads');
  else await proev('browser_secret_to_keychain', `an editable field is not text to keep: refused with its own code (${NOEGLERING_AFSLAG}) before any card, and nothing is written to the keychain`, () => iEnRenFane(async () => {
    const r = await raaKald('browser_secret_to_keychain', { selector: '#tekstfelt', service: 'flow-refusal', account: 'flow' });
    const fejl = afslag(r, NOEGLERING_AFSLAG, 'saved');
    skalVaere(!fejl, fejl);
  }));

  console.log('\n── Data & lager ──');
  await proev('browser_set_cookies', 'saetter en cookie', () => kald('browser_set_cookies', { url: BASE, name: 'flow', value: 'ja' }));
  await proev('browser_get_cookies', 'laeser cookien tilbage', async () => {
    // R5 R1: get_cookies kraever `domain` - {url} gav nu domain-missing.
    const r = await kald('browser_get_cookies', { domain: new URL(BASE).hostname });
    skalVaere(r.tekst.includes('flow'), 'cookien kom ikke tilbage');
  });
  await proev('browser_set_local_storage', 'skriver til localStorage', async () => {
    await kald('browser_set_local_storage', { key: 'flow', value: 'ja' });
    // MAALT 21/11 (funktionsdaekning): «kastede ikke» var hele kontrollen. Vaerdien skal kunne laeses af siden selv.
    const v = (await kald('browser_execute_script', { script: 'localStorage.getItem("flow")' })).data?.result;
    skalVaere(v === 'ja', `localStorage["flow"] er ${JSON.stringify(v)} paa siden`);
  });
  await proev('browser_get_local_storage', 'laeser localStorage tilbage', async () => {
    const r = await kald('browser_get_local_storage', { key: 'flow' });
    skalVaere(r.tekst.includes('ja'), 'vaerdien kom ikke tilbage');
  });
  await proev('browser_console_logs', 'fanger en console-linje siden skriver nu', async () => {
    await kald('browser_console_logs', {});                       // start opsamlingen
    await kald('browser_execute_script', { script: 'String(console.log("flow-markoer-42"))' });
    await new Promise(r => setTimeout(r, 600));
    const r = await kald('browser_console_logs', {});
    skalVaere(r.tekst.includes('flow-markoer-42'), 'linjen kom ikke med i logbogen');
  });

  console.log('\n── Filer ──');
  const fil = join(flowMappe, 'proeve.txt');
  writeFileSync(fil, 'flow-test');
  await proev('browser_upload_file', 'lægger en fil i et file-input', async () => {
    await kald('browser_upload_file', { selector: '#fil', file: fil });
    skalVaere((await kald('browser_execute_script', { script: 'String(document.getElementById("fil").files.length)' })).tekst.includes('1'), 'filen kom ikke ind i feltet');
  });
  await proev('browser_drop_file', 'finder det skjulte input i en dropzone', async () => {
    await kald('browser_drop_file', { selector: '#dropzone', file: fil });
    skalVaere((await kald('browser_execute_script', { script: 'String(document.querySelector("#dropzone input").files.length)' })).tekst.includes('1'), 'filen kom ikke ind i dropzonen');
  });

  console.log('\n── Netvaerk ──');
  await proev('browser_fetch', 'henter uden om sidens CORS', async () => {
    const r = await kald('browser_fetch', { url: BASE + '/langsom' });
    skalVaere(r.tekst.includes('ok'), 'intet svar fra fixture-endepunktet');
  });
  await proev('browser_wait_for_network', 'venter paa et kald der er undervejs', async () => {
    await kald('browser_execute_script', { script: 'String(setTimeout(()=>fetch("/langsom"),150))' });
    await kald('browser_wait_for_network', { url_pattern: 'langsom', timeout: 8000 }, 20000);
  });
  await proev('browser_network', 'optager fanens kald og viser dem renset', async () => {
    // #134 (1.35): et kald med en token i adressen skal staa i optagelsen med status og krop - og tokenet maa ikke.
    await kald('browser_navigate', { url: BASE });
    const start = await kald('browser_network', { action: 'start' });
    skalVaere(start.data?.capturing === true, `optagelsen startede ikke: ${start.tekst.replace(/\s+/g, ' ').slice(0, 160)}`);
    await kald('browser_execute_script', { script: 'fetch("/langsom?token=hemmelig123&q=sko").then((r) => r.text()).then(() => "ok")' });
    let l = null;
    for (let i = 0; i < 10; i++) {
      l = (await kald('browser_network', { action: 'read', url_contains: '/langsom' })).data;
      if (l?.requests?.some((r) => r.finished)) break;
      await new Promise((r) => setTimeout(r, 300));
    }
    const r = l?.requests?.[0];
    skalVaere(r && r.status === 200 && r.method === 'GET' && r.finished === true, `kaldet til /langsom staar ikke faerdigt i optagelsen: ${JSON.stringify(l).slice(0, 200)}`);
    skalVaere(r.url.includes('token=REDACTED') && r.url.includes('q=sko') && !JSON.stringify(l).includes('hemmelig123'), `adressen er ikke renset: ${r.url}`);
    const krop = (await kald('browser_network', { action: 'read', include_body: [r.id] })).data?.bodies?.[0];
    skalVaere(krop && String(krop.body).includes('"ok":true'), `svarets krop kom ikke med: ${JSON.stringify(krop).slice(0, 160)}`);
    // 3. udgave: kaldets EGEN krop optages ikke - det er dér, adgangskoder rejser.
    await kald('browser_execute_script', { script: 'fetch("/langsom?post=1", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: "flowhemmelig77" }) }).then((r) => r.text(), () => "").then(() => "ok")' });
    let post = null;
    for (let i = 0; i < 10 && !post; i++) {
      post = (await kald('browser_network', { action: 'read', method: 'POST' })).data?.requests?.find((x) => x.finished);
      if (!post) await new Promise((r) => setTimeout(r, 300));
    }
    skalVaere(post && post.has_request_body === true, `POST-kaldet staar ikke i optagelsen med has_request_body: ${JSON.stringify(post).slice(0, 160)}`);
    const medAlt = (await kald('browser_network', { action: 'read', include_headers: true, include_body: [post.id] })).tekst;
    skalVaere(!medAlt.includes('flowhemmelig77'), 'kaldets egen krop stod i svaret');
    const stop = await kald('browser_network', { action: 'stop' });
    skalVaere(stop.data?.capturing === false && stop.data?.was_capturing === true, 'optagelsen stoppede ikke');
    let efter = '';
    try { efter = (await kald('browser_network', { action: 'read' })).tekst; } catch (e) {
      if (e?.baggrundSprang) throw e;   // et bevidst spring er ikke en fejl (flow-anden-skaerm vogter det)
      efter = e.message;
    }
    skalVaere(/not-capturing/.test(efter), `der kan stadig laeses efter stop: ${efter.slice(0, 120)}`);
  });
  await proev('browser_emulate', 'viser siden i telefonbredde og saetter den tilbage', async () => {
    // #132 (1.35): Chromes egen emulering paa sessionens fane. Proeven maaler i SIDEN (innerWidth, beroering, tema), ikke kun i svaret.
    await kald('browser_navigate', { url: BASE });
    // Scriptets vaerdi staar i svarets result (som de andre tjek laeser den) - ikke i svarteksten, hvor den er escapet.
    const maal = async () => JSON.parse((await kald('browser_execute_script', { script: 'JSON.stringify({ w: window.innerWidth, sw: screen.width, dpr: window.devicePixelRatio, touch: navigator.maxTouchPoints, dark: matchMedia("(prefers-color-scheme: dark)").matches })' })).data.result);
    const foer = await maal();
    const r = (await kald('browser_emulate', { preset: 'phone', color_scheme: 'dark' })).data;
    skalVaere(r?.ok === true && r.emulating?.width === 390 && r.emulating?.mobile === true, `emuleringen blev ikke sat: ${JSON.stringify(r).slice(0, 200)}`);
    const tlf = await maal();
    // Skaermen er 390 bred; layoutet kan vaere bredere (980), naar siden ikke har <meta name=viewport>, praecis som paa en rigtig
    // telefon (maalt 30/11 i isoleret Chrome paa flow-siden). Derfor maales skaermens bredde, ikke layoutets.
    skalVaere(tlf.sw === 390 && tlf.dpr === 3 && tlf.touch > 0 && tlf.dark === true, `siden ser ikke en telefon: ${JSON.stringify(tlf)} (foer: ${JSON.stringify(foer)})`);
    const liste = (await kald('browser_list_tabs', {})).data;
    skalVaere(liste?.tabs?.some((t) => t.emulating?.width === 390), 'list_tabs viser ikke, at fanen emuleres');
    const nul = (await kald('browser_emulate', { reset: true })).data;
    skalVaere(nul?.was_emulating === true && nul.emulating === null, `nulstillingen svarede forkert: ${JSON.stringify(nul).slice(0, 160)}`);
    // MAALT 9/12 (PR #153, spaerren forsoeg 1): lige efter nulstillingen kan siden stadig melde den gamle bredde (innerWidth 390 mod
    // screen.width 800), fordi Chrome laegger layoutet om efter svaret. Siden skal komme tilbage inden for 3 s - ikke i samme oejeblik.
    const tilbage = (m) => m.w === foer.w && m.sw === foer.sw && m.dpr === foer.dpr && m.dark === foer.dark;
    let efter = await maal();
    for (const frist = Date.now() + 3000; !tilbage(efter) && Date.now() < frist;) { await new Promise((r) => setTimeout(r, 150)); efter = await maal(); }
    skalVaere(tilbage(efter), `siden kom ikke tilbage til sin egen stoerrelse inden for 3 s: ${JSON.stringify(efter)} (foer: ${JSON.stringify(foer)})`);
  });
  await proev('browser_batch', 'koerer flere trin i et kald og stopper ved det foerste, der ikke lykkes', async () => {
    // 1.35: hvert trin koerer som det samme vaerktoej alene. Proeven laeser FELTET bagefter, ikke kun svaret, og trinnet efter et
    // stop maa ikke have roert siden. Ingen af trinene kraever fokus (fill, wait, list_tabs), saa proeven roerer ikke skaermen.
    await kald('browser_navigate', { url: BASE });
    const felt = async () => (await kald('browser_execute_script', { script: 'document.getElementById("tekstfelt").value' })).data?.result;
    const v1 = `batchflow${Date.now()}`;
    const r = await kald('browser_batch', { steps: [
      { tool: 'browser_fill', args: { selector: '#tekstfelt', value: v1 } },
      { tool: 'browser_wait', args: { selector: '#tekstfelt' } },
      { tool: 'browser_list_tabs' },
    ] });
    skalVaere(/^✓ 1 browser_fill #tekstfelt$/m.test(r.tekst) && /^✓ 3 browser_list_tabs$/m.test(r.tekst) && /Steps 1-3 ran - do not resend them\./.test(r.tekst),
      `batchen koerte ikke alle tre trin: ${r.tekst.slice(0, 300)}`);
    skalVaere(r.tekst.includes(new URL(BASE).host), `laesetrinnets svar (fanelisten) stod ikke i batchens svar: ${r.tekst.slice(0, 300)}`);
    skalVaere(!r.tekst.includes(v1), 'den udfyldte vaerdi stod i batchens svar');
    skalVaere(await felt() === v1, `feltet fik ikke vaerdien: ${JSON.stringify(await felt())}`);
    // Stop: et trin, der ikke finder sit mal, og et udfyldningstrin efter det, som ikke maa koere.
    const stop = (await rpc('tools/call', { name: 'browser_batch', arguments: { steps: [
      { tool: 'browser_wait', args: { selector: '#findes-ikke-i-flowet', timeout: 800 } },
      { tool: 'browser_fill', args: { selector: '#tekstfelt', value: 'maa-ikke-koere' } },
    ] } })).result;
    const st = stop?.content?.map((c) => c.text ?? '').join('\n') ?? '';
    skalVaere(stop?.isError === true && /^✗ 1 browser_wait #findes-ikke-i-flowet/m.test(st) && /Steps 2-2 not run/.test(st), `batchen stoppede ikke ved det foerste trin: ${st.slice(0, 300)}`);
    skalVaere(await felt() === v1, 'trinnet efter stoppet koerte alligevel');
  });
  await proev('browser_pdf', 'gemmer siden som en PDF-fil i arbejdsmappen', async () => {
    // 1.35: Chrome laver PDF'en (Page.printToPDF), serveren skriver filen. Proeven laeser FILEN, ikke kun svaret.
    await kald('browser_navigate', { url: BASE });
    const sti = `flow-pdf-${Date.now()}.pdf`;
    const r = (await kald('browser_pdf', { path: sti })).data;
    skalVaere(r?.ok === true && r.bytes > 300 && String(r.saved).endsWith(sti), `PDF'en blev ikke gemt: ${JSON.stringify(r).slice(0, 200)}`);
    const fil = readFileSync(join(flowMappe, sti));
    skalVaere(fil.subarray(0, 5).toString('latin1') === '%PDF-' && fil.length === r.bytes && fil.subarray(-12).toString('latin1').includes('%%EOF'),
      `filen er ikke den hele PDF, svaret lover: ${fil.length} bytes, begynder med ${JSON.stringify(fil.subarray(0, 8).toString('latin1'))}, slutter med ${JSON.stringify(fil.subarray(-8).toString('latin1'))}`);
    // En fil, der findes, erstattes ikke uden overwrite - og en sti ud af arbejdsmappen afvises.
    let igen = '';
    try { await kald('browser_pdf', { path: sti }); } catch (e) {
      if (e?.baggrundSprang) throw e;
      igen = e.message;
    }
    skalVaere(/already exists/.test(igen), `en eksisterende fil blev ikke beskyttet: ${igen.slice(0, 160)}`);
    let ude = '';
    try { await kald('browser_pdf', { path: '../ude-af-mappen.pdf' }); } catch (e) {
      if (e?.baggrundSprang) throw e;
      ude = e.message;
    }
    skalVaere(/points outside/.test(ude), `en sti ud af arbejdsmappen blev ikke afvist: ${ude.slice(0, 160)}`);
  });
  // 1.37 (2.5c): browser_download. Against a published extension older than 1.37 the tool is «not required» (NYE): the extension would answer
  // extension-too-old-for-download, not the file this row reads. The row reads the FILE on the disk, not only the answer.
  if (NYE.has('browser_download')) ikkeKraevet('browser_download', 'browser_download is newer than the published extension under test, which answers extension-too-old-for-download instead of the file this row reads');
  else await proev('browser_download', 'klikker paa en knap, der henter en fil med Content-Disposition: attachment, og laeser FILEN paa disken: bytes og sha256 er svarets, ingen halv fil er tilbage', async () => {
    await kald('browser_navigate', { url: `${BASE}/hent-side` });
    const sti = `flow-download-${Date.now()}.bin`;
    const r = (await kald('browser_download', { selector: '#hent', path: sti }, 90000)).data;
    skalVaere(r?.ok === true && r.source === 'response' && r.filename === 'flow-fil.bin' && r.bytes === DOWNLOAD_FIL.length && r.sha256 === DOWNLOAD_SHA && String(r.path).endsWith(sti),
      `filen kom ikke hel: ${JSON.stringify(r).slice(0, 300)}`);
    const fil = readFileSync(join(flowMappe, sti));
    skalVaere(fil.length === r.bytes && fil.equals(DOWNLOAD_FIL), `filen paa disken er ikke den, serveren sendte: ${fil.length} bytes mod ${DOWNLOAD_FIL.length}`);
    // The same file by address, into a second path; the first file is not replaced without overwrite, and a path out of the working folder is refused.
    const sti2 = `flow-download-adresse-${Date.now()}.bin`;
    const r2 = (await kald('browser_download', { url: `${BASE}/hent/flow-fil.bin`, path: sti2 }, 90000)).data;
    skalVaere(r2?.ok === true && r2.sha256 === DOWNLOAD_SHA && r2.bytes === DOWNLOAD_FIL.length, `url-vejen gav ikke filen: ${JSON.stringify(r2).slice(0, 300)}`);
    const igen = await raaKald('browser_download', { selector: '#hent', path: sti }, 30000);
    skalVaere(igen.isError && igen.data?.error === 'file-exists' && igen.data?.sent === false, `en eksisterende fil blev ikke beskyttet: ${igen.tekst.slice(0, 200)}`);
    const ude = await raaKald('browser_download', { selector: '#hent', path: '../ude-af-mappen.bin' }, 30000);
    skalVaere(ude.isError && /points outside/.test(ude.tekst), `en sti ud af arbejdsmappen blev ikke afvist: ${ude.tekst.slice(0, 200)}`);
    // A text file Chrome shows in the tab is saved by address, and by a click that opens it, as a person would save it from the viewer; the file on the disk is the text.
    const sti3 = `flow-download-tekst-${Date.now()}.txt`;
    const tekst = (await kald('browser_download', { url: `${BASE}/vis/tekst`, path: sti3 }, 60000)).data;
    skalVaere(tekst?.ok === true && tekst.content_type === 'text/plain' && tekst.bytes === VIS_TEKST.length && readFileSync(join(flowMappe, sti3), 'utf8') === VIS_TEKST, `en tekstfil blev ikke gemt ved adressen: ${JSON.stringify(tekst).slice(0, 300)}`);
    const sti4 = `flow-download-klik-${Date.now()}.txt`;
    const klik = (await kald('browser_download', { selector: '#vis', path: sti4 }, 60000)).data;
    skalVaere(klik?.ok === true && klik.bytes === VIS_TEKST.length && readFileSync(join(flowMappe, sti4), 'utf8') === VIS_TEKST, `en tekstfil blev ikke gemt ved et klik: ${JSON.stringify(klik).slice(0, 300)}`);
    // A PDF that Chrome would open in its viewer is saved the same two ways, byte for byte.
    const sti6 = `flow-download-pdf-${Date.now()}.pdf`;
    const pdf = (await kald('browser_download', { url: `${BASE}/pdf/flow.pdf`, path: sti6 }, 60000)).data;
    skalVaere(pdf?.ok === true && pdf.content_type === 'application/pdf' && pdf.bytes === PDF_FIL.length && readFileSync(join(flowMappe, sti6)).equals(PDF_FIL), `en PDF blev ikke gemt ved adressen: ${JSON.stringify(pdf).slice(0, 300)}`);
    const sti7 = `flow-download-pdf-klik-${Date.now()}.pdf`;
    const pdfKlik = (await kald('browser_download', { selector: '#pdf', path: sti7 }, 60000)).data;
    skalVaere(pdfKlik?.ok === true && pdfKlik.bytes === PDF_FIL.length && readFileSync(join(flowMappe, sti7)).equals(PDF_FIL), `en PDF blev ikke gemt ved et klik: ${JSON.stringify(pdfKlik).slice(0, 300)}`);
    // A click that ends in a page is a navigation, not a download: no-download, and nothing is left at the path.
    const sti5 = `flow-download-side-${Date.now()}.bin`;
    const side = await raaKald('browser_download', { selector: '#side', path: sti5, timeout_ms: 4000 }, 60000);
    skalVaere(side.isError && side.data?.error === 'no-download' && !existsSync(join(flowMappe, sti5)), `et klik, der ender paa en side, blev ikke afvist med no-download: ${side.tekst.slice(0, 300)}`);
    const levninger = readdirSync(flowMappe).filter((f) => /^\.bmcp-download-.*\.part$/.test(f));
    skalVaere(levninger.length === 0, `en halv fil blev liggende: ${levninger.join(', ')}`);
    await kald('browser_navigate', { url: BASE });
  });
  await proev('browser_recording', 'optager fanen til en MP4-fil i arbejdsmappen og stopper den', async () => {
    // 1.35 (#133): start, mindst ét stykke paa disken, stop. Proeven laeser FILEN: den er en MP4 (ftyp), og dens stoerrelse er svarets.
    // Et stykke kommer ogsaa, naar Chrome ikke kan tegne (et hjerteslag lukker et stykke efter 2 s uden billeder), saa proeven maaler
    // optagelsens vej gennem udvidelse, offscreen og server - ikke billedhastigheden, som e2e-proeven test/flow/optagelse.mjs maaler.
    await kald('browser_navigate', { url: BASE });
    const sti = `flow-optagelse-${Date.now()}.mp4`;
    const start = (await kald('browser_recording', { action: 'start', path: sti }, 40000)).data;
    skalVaere(start?.recording === true, `start: ${JSON.stringify(start).slice(0, 200)}`);
    let st = null;
    let stop = null;
    try {
      for (const t0 = Date.now(); Date.now() - t0 < 20000;) {
        st = (await kald('browser_recording', { action: 'status' })).data;
        if (st?.fragments >= 1) break;
        await new Promise((ok) => setTimeout(ok, 1000));
      }
      stop = (await kald('browser_recording', { action: 'stop' }, 40000)).data;
    } finally {
      if (!stop) { try { await kald('browser_recording', { action: 'stop' }, 40000); } catch {} }
    }
    skalVaere(st?.fragments >= 1, `intet stykke paa 20 s: ${JSON.stringify(st).slice(0, 300)}`);
    skalVaere(stop?.recording === false && stop.reason === 'stop' && String(stop.saved).endsWith(sti), `stop: ${JSON.stringify(stop).slice(0, 300)}`);
    const fil = readFileSync(join(flowMappe, sti));
    skalVaere(fil.length === stop.bytes && fil.subarray(4, 8).toString('latin1') === 'ftyp',
      `filen er ${fil.length} bytes og begynder med ${JSON.stringify(fil.subarray(4, 8).toString('latin1'))}, svaret siger ${stop.bytes} bytes`);
  });
  await proev('browser_extract_token', 'kender sine udbydere og afviser ukendte pænt', async () => {
    const r = await kald('browser_extract_token', { provider: 'findes-ikke-som-udbyder' });
    skalVaere(/Unknown provider/i.test(r.tekst) && /stripe/i.test(r.tekst), 'listede ikke de kendte udbydere');
  });

  console.log('\n── CAPTCHA, udklipsholder, meta ──');
  await proev('browser_solve_captcha', 'rapporterer korrekt at der ingen CAPTCHA er', async () => {
    const r = await kald('browser_solve_captcha', { action: 'detect' }, 70000);
    skalVaere(!/error/i.test(r.tekst), 'detect fejlede paa en side uden CAPTCHA');
  });
  // MAALT 22/8: ALLE tre udklipsholder-vaerktoejer er fjernet i denne udgivelse.
  // clipboardRead udloeser Chrome-advarslen "Read data you copy and paste" - og
  // clipboardWrite udloeser "Modify data you copy and paste". Begge er advarsler, og
  // en opdatering der tilfoejer EN advarsels-tilladelse SLUKKER udvidelsen hos hele
  // den installerede base indtil hver bruger selv klikker acceptér. Kilde: Chromes
  // egen permissions-liste. Jeg troede foerst kun clipboardRead udloeste en advarsel;
  // det var forkert, og en agent fangede det. Ingen udgivet version har nogensinde
  // haft nogen af dem, saa ingen mister noget - og rettighedslisten er nu byte-for-byte
  // identisk med v1.25.0, altsaa nul risiko for at slukke nogen.
  await proev('browser_reattach_debugger', 'kobler debuggeren om', () => kald('browser_reattach_debugger', {}));
  await proev('browser_about', 'giver projektinfo og indsendelseslink', async () => {
    const r = await kald('browser_about', { intent: 'info' });
    skalVaere(r.tekst.includes('github.com'), 'intet indsendelseslink');
  });
  await proev('browser_provide_feedback', 'selv-diagnose svarer med en dom', async () => {
    const r = await kald('browser_provide_feedback', { what_happened: 'flow-test, ingen aegte fejl' });
    // R5 R2: 'outdated' og 'conflict' blev godkendt, saa gaten kunne koere mod en gammel udvidelse eller
    // en dobbeltinstallation og stadig vaere groen. Flow-testen skal bevise at det er KANDIDATEN der koerer.
    // Maalt 11/9 i Chrome for Testing: dommen er 'unknown' naar alt er i orden men npm-tjekket er slukket (standard),
    // og 'current' kun med npm-opslag. Beviset for kandidaten er derfor: ingen konflikt eller foraeldelse, praecis
    // én forbundet udvidelse, og dens version er serverens.
    const miljoe = r.data?.environment || {};
    const aktiv = (miljoe.extensions_connected || []).filter((e) => e.active);
    // Kandidat eller det udgivne i udgivelsesvinduet? Reglen staar i test/flow/diagnosedom.mjs og er proevet
    // uden Chrome i test/diagnosedom.test.mjs (backlog 1.30.2 #12).
    const { fejl: domFejl, vindue } = diagnoseFejl(r.data, { publiceretUdvidelse: Boolean(process.env.BMCP_UDVIDELSE_KILDE) });
    if (vindue) console.log(`UDGIVELSESVINDUE: butik ${aktiv[0]?.version} < server ${miljoe.mcp_server_version} - dommen skal vaere outdated`);
    skalVaere(domFejl.length === 0, domFejl.join(' · '));
    // Plan 1.10 / R2 (Astra): versionsnummeret beviser ikke hvilken KODE der koerer. Udvidelsen sender et fingeraftryk af
    // sin egen background.js i haandtrykket; her sammenlignes det med repoets fil, saa gaten ikke kan passere mod en
    // gammel kopi med samme nummer.
    const repoHash = createHash('sha256');
    // ⛔ En isoleret koersel indlaeser en KOPI med ét aendret tal (standard-portomraadet, se
    // scripts/flow-isoleret.mjs). Saa skal aftrykket tages af DEN kopi - ellers afviser gaten sin
    // egen kandidat, og det var praecis hvad den gjorde 24/9. Uden variablen er intet aendret.
    const udvidelsesMappe = process.env.BMCP_UDVIDELSE_MAPPE || join(rod, 'extension');
    // 3/12: af de filer, den maalte udvidelse SELV tager aftrykket af (KODEFILER i dens offscreen.js: 1.34 to, 1.35 tre).
    for (const fil of kodefiler(readFileSync(join(udvidelsesMappe, 'offscreen.js'), 'utf8'))) repoHash.update(readFileSync(join(udvidelsesMappe, fil)));
    const repoAftryk = repoHash.digest('hex').slice(0, 12);
    // Aftrykket eftersendes af udvidelsen, saa "ukendt" kan betyde "endnu ikke ankommet". MAALT 12/9 af Astra: en langsom
    // hentning gjorde aftrykket til null, og gaten afviste sin egen kandidat. Et UKENDT aftryk proeves derfor igen; et
    // aftryk der er ankommet og IKKE passer, afvises med det samme - det er hele pointen med gaten.
    let kode = aktiv[0]?.code ?? null;
    for (let i = 0; i < 10 && kode === null; i++) {
      await new Promise((ok) => setTimeout(ok, 500));
      const igen = await kald('browser_provide_feedback', { what_happened: 'flow-test, venter paa kode-aftrykket' });
      kode = (igen.data?.environment?.extensions_connected || []).filter((e) => e.active)[0]?.code ?? null;
    }
    // "Genindlaes udvidelsen" er kun det rigtige raad hvis Chrome overhovedet peger paa repoet.
    // MAALT 19/9: den indlaeste kopi laa i ~/Downloads/browser-mcp-AKTIV, saa ALDRIG saa mange
    // genindlaesninger ville have hjulpet - og WISHLIST har samme faelde noteret to gange foer.
    // Derfor spoerger gaten Chrome selv hvor den henter udvidelsen, og siger hvad der skal goeres.
    const indlaestFra = kode === repoAftryk ? null : chromeKildemappe(aktiv[0]?.extension_id);
    const raad = indlaestFra && indlaestFra !== join(rod, 'extension')
      ? `Chrome indlaeser udvidelsen fra ${indlaestFra} - ikke fra repoet. Kopiér foerst: `
        + `cp ${join(rod, 'extension')}/*.js ${join(rod, 'extension')}/*.html ${join(rod, 'extension')}/manifest.json ${indlaestFra}/`
      : 'genindlaes udvidelsen';
    skalVaere(kode === repoAftryk,
      `udvidelsens kode-aftryk er ${kode ?? 'ukendt efter 5 s'}, repoets er ${repoAftryk} - Chrome koerer ikke kandidatens kode (${raad})`);
  });
  // 1.32 (#20): en partition er sin egen fanegruppe. Proeven aabner én, navigerer i den, ser at fanen er partitionens og
  // ikke standardpartitionens, og lukker den igen - med tabs_closed: true, som kun gives, naar udvidelsen bekraefter det.
  await proev('browser_partition', 'aabner en partition med egen fane, og lukker den med dens faner', async () => {
    const ny = await kald('browser_partition', { action: 'new', label: 'flow' }, 40000);
    const id = ny.data?.partition;
    skalVaere(/^p\d+$/.test(id || ''), `ingen partition: ${ny.tekst.slice(0, 200)}`);
    await kald('browser_navigate', { url: BASE + '/?partition=1', new_tab: true, partition: id });
    const egne = await kald('browser_list_tabs', { partition: id });
    skalVaere(/partition=1/.test(egne.tekst), `partitionens fane er ikke i dens egen liste: ${egne.tekst.slice(0, 200)}`);
    const standard = await kald('browser_list_tabs', {});
    skalVaere(!/partition=1/.test(standard.tekst), 'partitionens fane staar i standardpartitionens liste');
    const luk = await kald('browser_partition', { action: 'close', partition: id }, 40000);
    skalVaere(luk.data?.tabs_closed === true && luk.data?.port_released === true,
      `lukningen bekraeftede ikke faner og port: ${luk.tekst.slice(0, 200)}`);
  });
  await proev('#shadow-dom', 'selektorer naar ind i shadow DOM', async () => {
    await kald('browser_click', { selector: '#ishadow' });
  });

  // ask_user kan ikke automattestes helt: den venter paa at et menneske svarer.
  // Men SVAR-vejen er ikke det hele. Naar ingen svarer, skal den give op til tiden
  // og sige det ligeud - ikke haenge, og ikke svare som om den fik et svar. Den del
  // kan maales, og den var indtil nu helt udaekket.
  await proev('browser_ask_user', 'giver op til tiden og siger det ligeud naar ingen svarer', async () => {
    const t0 = Date.now();
    let svar;
    try {
      svar = await kald('browser_ask_user', { message: 'Flowtest - luk denne, der skal ikke svares.', timeout: 8000 }, 30000);
    } catch (e) {
      // Et baggrunds-spring er ikke et svar fra vaerktoejet - lad det passere, ellers
      // doemmes et kald der aldrig skete. Se `#usynligt-element` for hvad det koster.
      if (e?.baggrundSprang) throw e;
      skalVaere(/timeout|timed out|no response/i.test(e.message), `fejlede uden at forklare hvorfor: ${e.message.slice(0, 140)}`);
      const dt = Date.now() - t0;
      skalVaere(dt < 25000, `ventede ${dt} ms paa en frist paa 8000 - fristen holdes ikke`);
      return;
    }
    const dt = Date.now() - t0;
    skalVaere(dt < 25000, `ventede ${dt} ms paa en frist paa 8000 - fristen holdes ikke`);
    // MAALT 18/9: her stod `svar.tekst.slice(0, 160)`. Svaret er JSON over flere linjer, saa
    // rapporten viste kun foerste linje - et bart "{". Et fund man ikke kan laese, er ikke et
    // fund. Mellemrum klappes sammen, saa hele svaret staar paa den ene linje rapporten viser.
    skalVaere(/timeout|timed out|cancel|no response|ingen svar/i.test(svar.tekst),
      `svarede uden at et menneske havde svaret - det maa den aldrig: ${svar.tekst.replace(/\s+/g, ' ').slice(0, 220)}`);
  });

  // Dialogen blokerer hele fanen mens den staar aaben. Kommentaren her sagde foer at
  // testen derfor koeres SIDST i sin egen fane - men den var IKKE sidst (elleve
  // kontroller laa efter den), og den lukkede ikke fanen igen.
  //
  // MAALT 30/8: begge de foelgende kontroller BESTAAR naar de koeres for sig selv
  // (#usynligt-element paa 41 ms, #klik-aerlighed svarer korrekt). I flow-testen
  // arvede de en frossen fane og timede ud efter 30 sek - to roede linjer der maalte
  // testens egen manglende oprydning, ikke koden. Vi jagede dem i to dage.
  //
  // Fanen lukkes nu i en finally, saa udfaldet af DEN her test aldrig kan smitte af
  // paa de naeste. Fejler den, skal den fejle alene.
  // MAALT 31/8, fjerde forsoeg: den her kontrol kan ikke bestaa i denne opsaetning, og
  // det er IKKE koden der er gal. Udelukket ved maaling: ophobet tilstand fra de 50
  // kontroller foer (fejler ogsaa alene) · sessionens faner (begge er der hele vejen) ·
  // CDP-koeen (reattach lykkes paa 263 ms, siden er stadig frossen bagefter) · selve
  // dialog-logikken (fem tests i udvidelse-klik.test.mjs koerer hele stien gennem
  // chrome.runtime.onMessage og beviser at armering, lytter, Page.enable, svar og
  // oprydning alle virker).
  //
  // Tilbage staar hvordan den AEGTE Chrome leverer Page.javascriptDialogOpening i
  // netop denne sekvens. Det ved vi ikke.
  //
  // Derfor tester vi det vi FAKTISK kan her - og det er ikke ingenting: klikket maa
  // ikke haenge. Foer rettelsen ventede browser_click 30 sekunder og meldte falsk
  // fejl paa et klik der var landet. Nu svarer den paa ~4,5 sek med landed:true.
  // Regresserer DET, siger den her fra.
  //
  // En roed linje alle "ved er miljoebetinget" laerer folk at ignorere roedt - og saa
  // glider den naeste aegte fejl med. Derfor er den her aerlig i stedet for roed.
  await proev('browser_handle_dialog', 'klik der aabner en dialog haenger ikke - svarer aerligt', async () => {
    await kald('browser_navigate', { url: BASE, new_tab: true });
    try {
      await kald('browser_handle_dialog', { action: 'accept' });     // arm FOER klikket
      const t0 = Date.now();
      const klik = await kald('browser_click', { selector: '#dialogknap' }, 20000);
      const dt = Date.now() - t0;

      skalVaere(dt < 15000,
        `klikket haengte i ${dt} ms - deadlocken er tilbage (den var 30.003 ms foer rettelsen)`);
      skalVaere(klik.data && klik.data.ok === true,
        `et klik der aabnede en dialog skal melde succes, ikke fejl: ${klik.tekst.slice(0, 120)}`);
      skalVaere(klik.data.landed === true,
        'klikket landede - det er jo dét der aabnede dialogen. Andet ville vaere en loegn');
    } finally {
      // Staar dialogen stadig aaben, skal den vaek FOER fanen lukkes - ellers naegter
      // Chrome at lukke fanen, og saa er vi lige vidt.
      await kald('browser_handle_dialog', { action: 'accept', wait: true, timeout: 2000 }, 6000).catch(() => {});
      // IKKE close_tab: lukkes sessionens sidste fane, beder udvidelsen serveren om at
      // lukke ned (terminate) - og saa fejler alt efter med timeouts der ligner alt
      // muligt andet. Maalt 30/8. En navigation frigoer fanen lige saa godt.
      await kald('browser_navigate', { url: BASE }, 10000).catch(() => {});
    }
  });

  // ── ekstra: adfaerd der har kostet tid foer ────────────────────────────────
  console.log('\n── Kontrakter der har kostet tid foer ──');
  await proev('#usynligt-element', 'click AFVISER et 0x0-element i stedet for at ramme (0,0)', async () => {
    // display:none giver rect 0x0 ved (0,0). Uden vaernet bliver midtpunktet (0,0),
    // og der sendes et AEGTE museklik i sidens oeverste venstre hjoerne - paa hvad
    // der nu ligger der. I en live annoncekonto kostede det en nat.
    let afvist = false, svar = '';
    try {
      const r = await kald('browser_click', { selector: '#usynlig' });
      svar = r.tekst; afvist = r.data?.ok === false || /not visible|hidden/i.test(r.tekst);
    } catch (e) {
      // ⛔ Et baggrunds-spring maa ikke slugges her. MAALT 21/9: proeven leder efter ordene
      // "not visible", og springets besked matcher dem ikke - saa et vaerktoej der ALDRIG
      // blev kaldt, blev doemt som "klikkede paa et skjult element". Den vaerste slags falsk
      // roed: den peger paa et vaern der virker.
      if (e?.baggrundSprang) throw e;
      afvist = /not visible|hidden/i.test(e.message); svar = e.message;
    }
    skalVaere(afvist, `et skjult element blev klikket - museklikket landede i sidens hjoerne paa noget andet. Svar: ${svar.slice(0, 160)}`);
  });

  await proev('#klik-aerlighed', 'click siger til naar eventet ikke blev taget imod', async () => {
    // Et klik paa et element uden handler skal rapportere landed:false, ikke bare ok:true.
    //
    // MAALT 13/9: denne proeve brugte `kald`, som kaster paa ETHVERT ok:false (se ovenfor).
    // Den ene kontrol hvis emne ER aerlighed, kunne derfor ikke bestaa naar vaerktoejet
    // svarede aerligt nej - baggrundsstien returnerer {ok:false, landed:false,
    // maybe_landed:true} (background.js:3298-3303), og `landed` ER med. Kontrakten var
    // opfyldt; det var selen der ikke kunne laese den. Nu laeses det raa svar.
    const raa = await rpc('tools/call', { name: 'browser_click', arguments: { selector: '#tekst' } });
    const { tekst: t, data: d } = laesSvar(raa);   // 3/12: advarslen om en udvidelse uden parring er et ekstra felt (test/flow/svar.mjs)
    skalVaere(d && 'landed' in d, `svaret oplyser ikke om klikket blev taget imod: ${t.slice(0, 160)}`);
  });

  // ── haard fixture: stram CSP + React-styret felt + cross-origin iframe ────
  //
  // Alt ovenfor koerer mod en side jeg selv har skrevet uden nogen begraensninger.
  // Det er ikke der browser-mcp knaekker i virkeligheden. Otte kaldesteder i
  // background.js har en cspBlocked-fallback, og den blev aldrig afproevet foer nu.
  console.log('\n── Haard fixture: stram CSP, styret felt, fremmed iframe ──');
  await proev('#csp-navigate', 'aabner en side med stram CSP', async () => {
    const r = await kald('browser_navigate', { url: BASE + '/hard' });
    skalVaere(/[Hh]aard fixture/.test(r.tekst), 'kom ikke ind paa siden');
  });
  await proev('#csp-execute_script', 'JS koerer trods CSP (via debuggeren)', async () => {
    const r = await kald('browser_execute_script', { script: 'document.getElementById("titel").textContent' });
    skalVaere(r.tekst.includes('Haard fixture'), `fik ikke vaerdien: ${r.tekst.slice(0, 120)}`);
  });
  await proev('#csp-get_page_content', 'laeser indhold trods CSP', async () => {
    const r = await kald('browser_get_page_content', { format: 'text' });
    skalVaere(r.tekst.includes('Tekst bag en stram CSP'), 'fandt ikke teksten');
  });
  await proev('#csp-wait', 'venter paa et element trods CSP', () => kald('browser_wait', { selector: '#titel' }));
  await proev('#csp-click', 'klik virker trods CSP', async () => {
    await kald('browser_click', { selector: '#klik' });
    const st = await kald('browser_execute_script', { script: 'document.getElementById("status").textContent' });
    skalVaere(st.tekst.includes('klikket'), 'siden reagerede ikke');
  });
  await proev('#csp-extract_list', 'siger aerligt fra ELLER laeser listen - men lyver ikke', async () => {
    let r;
    try { r = await kald('browser_extract_list', { selector: '.raekke' }, 60000); }
    catch (e) {
      // Et baggrunds-spring er ikke et svar fra vaerktoejet - lad det passere, ellers
      // doemmes et kald der aldrig skete. Se `#usynligt-element` for hvad det koster.
      if (e?.baggrundSprang) throw e;
      skalVaere(/blocks script injection|screenshots/i.test(e.message),
        `fejlede uden at forklare hvorfor: ${e.message.slice(0, 140)}`);
      return;
    }
    skalVaere(r.tekst.includes('haard raekke 40'),
      'returnerede et delvist resultat uden at sige at siden blokerer - det laeses som "hele listen"');
  });
  await proev('#styret-felt', 'fill sidder fast i et React-agtigt styret felt', async () => {
    // Feltet ruller en naiv `.value = x` tilbage. Kun den native setter + en aegte
    // input-haendelse slaar igennem - praecis det browser_fill paastaar at goere.
    await kald('browser_fill', { selector: '#styret', value: 'gennemtrængt' });
    const v = await kald('browser_execute_script', { script: 'document.getElementById("styret").value' });
    skalVaere(v.tekst.includes('gennemtrængt'),
      `vaerdien blev rullet tilbage - fill meldte succes, men feltet staar paa noget andet: ${v.tekst.slice(0, 100)}`);
  });
  await proev('#fremmed-iframe', 'ser og naar ind i en iframe paa fremmed oprindelse', async () => {
    const f = await kald('browser_list_frames', {});
    skalVaere(/localhost/.test(f.tekst), `den fremmede ramme blev ikke set: ${f.tekst.slice(0, 200)}`);
    const r = await kald('browser_select_frame', { frame_index: 1, code: 'document.getElementById("ifremmed")?.textContent' });
    skalVaere(r.tekst.includes('anden oprindelse'), `naaede ikke ind i rammen: ${r.tekst.slice(0, 200)}`);
  });

  // ── rapport ───────────────────────────────────────────────────────────────
  // #188: en paakraevet proeve uden resultat er fjernet fra flowet (eller blev aldrig naaet). Den bliver en FEJL i selve listen, ikke kun en
  // sidebemaerkning: udgivelsesscriptsene (runbrowsermcpupdate.sh, publish-cws.sh) laeser FEJL-listen og DAEKNING-linjen og ser ikke flowets exitkode.
  const mangler = PAAKRAEVEDE.filter((n) => !resultat.has(n));
  for (const n of mangler) resultat.set(n, { status: 'FEJL', beskrivelse: 'paakraevet proeve', fejl: 'MANGLER - proeven er fjernet fra flowet eller blev aldrig naaet' });
  const vaerktoejer = alle.filter(v => resultat.has(v));
  const udaekket = alle.filter(v => !resultat.has(v));
  const ok = [...resultat.values()].filter(r => r.status === 'OK').length;
  const fejl = [...resultat.entries()].filter(([, r]) => r.status === 'FEJL');
  const sprunget = [...resultat.values()].filter(r => r.status === 'SPRUNGET').length;

  console.log('\n' + '='.repeat(72));
  console.log(`DAEKNING: ${vaerktoejer.length}/${alle.length} vaerktoejer beroert · ${ok} OK · ${fejl.length} FEJL · ${sprunget} SPRUNGET`);
  console.log(`GAMMEL-UDVIDELSE-ADVARSEL: ${gammelAdvaret} svar bar advarslen om en udvidelse uden parring`);
  // Review N3: hvor mange OK, der var serverens aerlige nej (raekke 44), saa spaerrens log viser det uden at taelle ✓-linjer.
  const nejListe = [...resultat.entries()].filter(([, r]) => r.aerligtNej).map(([n]) => n);
  console.log(`AERLIGT-NEJ: ${nejListe.length} vaerktoejer svarede med serverens aerlige nej (aeldre udvidelse)${nejListe.length ? ': ' + nejListe.join(', ') : ''}`);
  if (KUN_BAGGRUND) {
    // ⛔ Siges hoejt, ikke gemt i en sum. En koersel der daekker mindre end den plejer,
    // maa aldrig kunne forveksles med en fuld koersel - det er hele forskellen paa
    // 'groen' og 'groen paa det vi maalte'.
    console.log(`  ⃝ BAGGRUNDS-TILSTAND: de ${KRAEVER_FOKUS.size} vaerktoejer der kraever et vindue med`);
    console.log('    fokus er IKKE afproevet. Chrome leverer ikke mus og tastatur til andet end');
    console.log('    det vindue der har fokus (maalt 19/9), saa de kan ikke daekkes uden at tage');
    console.log('    skaermen. Koer uden FLOW_KUN_BAGGRUND naar der er en skaerm fri.');
  }
  if (udaekket.length) console.log(`UDAEKKET: ${udaekket.join(', ')}`);
  if (fejl.length) {
    console.log('\nFEJL:');
    for (const [v, r] of fejl) console.log(`  ${v}: ${String(r.fejl ?? '').replace(/\s+/g, ' ').slice(0, 400)}`);
  }
  if (fanesskiftFejl.length) {
    console.log(`\n⚠ UGYLDIG MAALING: ${fanesskiftFejl.length} fane-skift fejlede, saa proeverne kan have`);
    console.log('  koert i en baggrundsfane. De aerlige "ikke leveret"-svar herover er saa selens');
    console.log('  skyld, ikke kodens. Foerste fejl: ' + fanesskiftFejl[0].split('\n')[0]);
  }
  // #188: en paakraevet proeve uden resultat staar i FEJL-listen ovenfor som «MANGLER» (en egen blok her ville blive laest som endnu en fejl af udgivelsesscriptene).
  const advarsler = serverLog.join('').split('\n').filter(l => l.includes('ADVARSEL'));
  if (advarsler.length) { console.log('\nSERVER-ADVARSLER:'); advarsler.forEach(a => console.log('  ' + a.replace('[MCP] ', ''))); }
  console.log('='.repeat(72));
  kode = (fejl.length || fanesskiftFejl.length || mangler.length) ? 1 : 0;
} catch (e) {
  if (e instanceof DelKoersel) {
    // --kun-parring: ingen DAEKNING-linje, saa en delkoersel aldrig kan forveksles med spaerren.
    const mangler = PAAKRAEVEDE.filter((n) => !resultat.has(n));
    const fejl = [...resultat.entries()].filter(([, r]) => r.status === 'FEJL');
    console.log('\n' + '='.repeat(72));
    console.log(`DELKOERSEL (kun parring og M1, ingen DAEKNING): ${[...resultat.values()].filter((r) => r.status === 'OK').length} OK · ${fejl.length} FEJL · ${mangler.length} MANGLER`);
    for (const [v, r] of fejl) console.log(`  ✗ ${v}: ${r.fejl?.split('\n')[0]}`);
    for (const n of mangler) console.log(`  MANGLER ${n}`);
    console.log('='.repeat(72));
    kode = (fejl.length || mangler.length) ? 1 : 0;
  } else {
  console.log('\n✗ harness kastede:', e.message);
  console.log(serverLog.join('').split('\n').slice(-15).join('\n'));
  kode = 3;
  }
} finally {
  srv.kill('SIGTERM');
  web.close();
  fremmed.close();
  setTimeout(() => {
    srv.kill('SIGKILL');
    // Oprydning: KUN den mappe, denne koersel selv lavede med mkdtemp, og kun efter et tjek af dens eget praefiks (aldrig tmpdir() selv).
    try {
      const rent = realpathSync(flowMappe);
      if (basename(rent).startsWith('bmcp-flow-') && dirname(rent) === realpathSync(tmpdir())) rmSync(rent, { recursive: true, force: true });
    } catch { /* en mappe, der allerede er vaek, er ryddet */ }
    process.exit(kode);
  }, 900);
}
