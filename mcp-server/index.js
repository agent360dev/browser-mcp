#!/usr/bin/env node
/**
 * Agent360 Browser MCP Server
 *
 * Bridges Claude Code (stdio MCP) to Chrome Extension (WebSocket).
 * Auto-selects first available port in range 9876-9895 for multi-session support.
 *
 * Architecture:
 *   Claude Code ←(stdio)→ this process ←(WS :port)→ Offscreen Doc ←(sendMessage)→ Service Worker → Chrome APIs
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ledErDoedt, forfaedreKaede, tomgangMs, beholdFaner, beholdNavn, navnTilNoegle, klientPid, beholdVirker, remoteTilstand } from './vagt.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { WebSocketServer } from 'ws';
import { execFileSync, execFile, spawn } from 'child_process';
import { dirname, join, resolve, sep, isAbsolute, basename } from 'path';
import { fileURLToPath } from 'url';
import { homedir } from 'os';
import { readFileSync, writeFileSync, mkdirSync, appendFileSync, realpathSync, lstatSync, statSync, existsSync, writeSync, readdirSync } from 'fs';
import { TOOLS, PROVIDER_PAGES } from './tools.js';
import { valider, validerKald, afvisning, koerTrin, byggSvarOgNote, samlRest, restTilSvar, LAES_TEGN } from './batch.js';
import { lavParring, LOKAL_VENT_MS } from './parring.js';
import * as noeglering from './noeglering.js';
import { dekrypterVaerdi, ROLLE_VAERDI_UDVIDELSE } from './extension/parring-protokol.js';
import { maaskeStartChrome, startChromeTilbud } from './chrome-start.js';
import { erTilladtUdvidelse, findLokalHemmelighed } from './lokal-hemmelighed.js';
import { lavOptagelser, OptagelsesFejl, MAKS_BYTES as OPTAGELSE_MAKS_BYTES, DISK_GULV as OPTAGELSE_DISK_GULV } from './optagelse.js';
import { lavDownloads, renseFilnavn, rensType, KILDER as DOWNLOAD_KILDER, MAKS_BYTES as DOWNLOAD_MAKS_BYTES, DISK_GULV as DOWNLOAD_DISK_GULV, KOE_MAKS as DOWNLOAD_KOE_MAKS } from './download.js';
import { makeTabGuard, makeSystem } from './fane-loft.js';

// Read version from package.json - single source of truth, never drifts
const PKG_VERSION = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'package.json'), 'utf8')
).version;

// Én linje paa stderr, én gang pr. maskine. stdout er JSON-RPC-kanalen og maa ikke roeres.
// Ingen netvaerkskald og ingen telemetri: der skrives kun en lokal markoerfil. Naeste start
// ser filen og tier. BROWSER_MCP_NO_HINTS=1 og et sat CI-miljoe slaar den fra foer der skrives.
const STJERNE_LINJE = '⭐ Browser MCP is free & open source. If it helps you, a star means a lot: https://github.com/agent360dev/browser-mcp\n';

function stjerneConfigDir() {
  const home = homedir();
  if (process.platform === 'win32') {
    const appdata = typeof process.env.APPDATA === 'string' ? process.env.APPDATA.trim() : '';
    return join(appdata || join(home, 'AppData', 'Roaming'), 'agent360', 'browser-mcp');
  }
  if (process.platform === 'darwin') {
    return join(home, 'Library', 'Application Support', 'agent360', 'browser-mcp');
  }
  const xdg = process.env.XDG_CONFIG_HOME;
  const base = typeof xdg === 'string' && xdg.trim() !== '' ? xdg.trim() : join(home, '.config');
  return join(base, 'agent360', 'browser-mcp');
}

function visStjerneHint() {
  try {
    if (process.env.CI || process.env.BROWSER_MCP_NO_HINTS === '1') return;
    const dir = stjerneConfigDir();
    mkdirSync(dir, { recursive: true });
    // wx: kun den foerste proces opretter filen. Findes den, kastes der, og linjen udebliver.
    writeFileSync(join(dir, '.star-hint'), '', { flag: 'wx' });
    process.stderr.write(STJERNE_LINJE);
  } catch {
    // Markoeren findes allerede, eller mappen kan ikke skrives. Serveren skal starte alligevel.
  }
}

// ── Auto-update on startup ─────────────────────────────────────────────────

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoDir = dirname(__dirname); // parent of mcp-server/

// FJERNET 22/8: her koerte `git pull --ff-only` + `npm install` ved hver serveropstart,
// med cwd = pakkens foraeldremappe. I en npm-installation er det node_modules/@agent360/ -
// og git soeger OPAD, saa kaldet landede i BRUGERENS EGET repo. Maalt: fra
// node_modules/@agent360 opløser git toplevel til det omkringliggende projekt.
// En agent-session maatte altsaa ikke mutere brugerens git-trae uden samtykke.
// `npx @agent360/browser-mcp@latest` opdaterer allerede serveren; blokken var overfloedig.
let extensionUpdated = false;
// #69 (1.30.3): fejlkoderne fra navigate i en eksisterende fane og fra handle_dialog. Udvidelsen svarer dem som ok:false;
// her bliver de til isError, saa klienten ser dem som fejl.
// Skaermbilledets sti skal ligge i arbejdsmappen - ogsaa set gennem links (se kommentarerne). R175 (Astra, MAALT): tjekket
// koerte foerst efter optagelsen, saa ../ude.png kostede et billede, og siden lovede noget andet. Det koeres nu foer optagelsen
// og igen lige foer skrivningen (stien kan aendre sig imellem).
// 1.35 (#188, F7): ~/.browser-mcp holder Browser MCPs egne noegler og indstillinger (parringens noeglefiler, installationens id,
// den udpakkede udvidelse). Stien kommer fra en model, der laeser fremmede sider: et upload ville sende en noeglefil til siden, og
// et skaermbillede eller en PDF kunne overskrive den. Det gaelder uanset arbejdsmappen - ogsaa naar den er hjemmemappen, hvor
// mappen ligger INDE i arbejdsmappen og de andre vagter derfor slipper den igennem. Sammenlignes paa den AEGTE sti, som resten.
// Review af del 1 (R2, 1/12): `resolve` fjerner «..» som TEKST, foer et link er fulgt. Med et link p -> ~/.browser-mcp/pairing er
// «p/../server-id» som tekst blot «server-id» i arbejdsmappen, men operativsystemet foelger p FOERST og aabner
// ~/.browser-mcp/server-id. Stien bruges derfor raa (uden normalisering), saa realpath faar lov at foelge links foer «..».
function kanoniskSti(x) {
  const raa = isAbsolute(x) ? x : process.cwd() + sep + x;
  const rest = [];
  let forfader = raa;
  for (;;) {
    try { return join(realpathSync.native(forfader), ...rest.reverse()); } catch { /* findes ikke endnu: tag en forfader */ }
    const op = dirname(forfader);
    if (op === forfader) return resolve(raa);
    rest.push(basename(forfader));
    forfader = op;
  }
}
function underBrowserMcpMappe(sti) {
  const mappe = join(homedir(), '.browser-mcp');
  const medSkille = (r) => (r.endsWith(sep) ? r : r + sep);
  // macOS og Windows skelner ikke mellem store og smaa bogstaver: en sti, der endnu ikke findes, kan staves .Browser-MCP.
  const ens = process.platform === 'darwin' || process.platform === 'win32' ? (t) => t.toLowerCase() : (t) => t;
  const maal = [mappe, kanoniskSti(mappe)].map(ens);
  return [resolve(sti), kanoniskSti(sti)].map(ens).some((k) => maal.some((m) => k === m || k.startsWith(medSkille(m))));
}
const BROWSER_MCP_MAPPE_NOTE = 'It is inside ~/.browser-mcp, which holds Browser MCP\'s own key and settings files. Those files are never ' +
  'uploaded, and nothing is saved there.';

// 1.36.1 (K10): a coding agent's working directory is the repo, and the repo holds .env. A page with hidden instructions can ask the
// agent to upload it, so a file is refused by NAME, whatever else the guard says: .env and .env.*, .envrc, *.pem, *.key, *.p12, *.pfx,
// .npmrc, .netrc, and anything under a folder called .ssh, .aws or .gnupg. Checked on the path as given AND on the real path (a link called notes.txt -> .env),
// lower case on every system (a name that differs only in case is refused too, which is the safe side).
const NOEGLE_MAPPER = new Set(['.ssh', '.aws', '.gnupg']);
function erNoeglefil(sti) {
  const dele = String(sti).split(/[\\/]+/).filter(Boolean).map((d) => d.toLowerCase());
  if (dele.some((d) => NOEGLE_MAPPER.has(d))) return true;
  const navn = dele[dele.length - 1] || '';
  return navn === '.env' || navn.startsWith('.env.') || navn === '.envrc' || navn === '.npmrc' || navn === '.netrc' ||
    navn.endsWith('.pem') || navn.endsWith('.key') || navn.endsWith('.p12') || navn.endsWith('.pfx');
}
const NOEGLEFIL_NOTE = 'Its name or folder marks it as a key or credentials file (.env, .env.*, .envrc, *.pem, *.key, *.p12, *.pfx, .npmrc, ' +
  '.netrc, or anything under .ssh, .aws or .gnupg). Those files are never uploaded.';
// 1.36.1 (K9): with a file system root («/», «C:\») as working directory, every absolute path is «inside» it, so the guards below
// would say yes to everything. A root cannot limit anything: uploads and saved files are refused until the server is started in a folder.
const erFilsystemRod = (r) => dirname(r) === r;
const FILSYSTEMROD_NOTE = (rod) => `The working directory is the file system root (${rod}), so it cannot limit which files are used. ` +
  'Start the server in the folder the files belong in (the project folder).';

// 1.36.1 (review of 1bc67db0): the extension puts `count` into JavaScript that it runs in the page (window.__mcpConsoleLogs.slice(-<count>)),
// so a value that is not a number would be code. The server therefore accepts only a whole number from 1 to 200 and refuses everything
// else BEFORE anything is sent: 200 is what the page keeps (the interceptor drops the oldest message past 200), and an absent count
// stays absent, so the extension's own default (50) applies. The answer is fixed text and never repeats the value.
const CONSOLE_LOGS_MAKS = 200;
function consoleLogsCountFejl(args) {
  if (!args || typeof args !== 'object' || !Object.hasOwn(args, 'count') || args.count === undefined) return null;
  const c = args.count;
  if (typeof c === 'number' && Number.isInteger(c) && c >= 1 && c <= CONSOLE_LOGS_MAKS) return null;
  return jsonFejl({ ok: false, error: 'invalid-argument', sent: false,
    note: `count must be a whole number from 1 to ${CONSOLE_LOGS_MAKS} (default 50). Nothing was sent.` });
}

function skaermStiInde(sti) {
  const rod = resolve(process.cwd());
  const targetPath = resolve(rod, sti);
  // Den RAA sti (R2): `targetPath` har allerede fjernet «..» som tekst.
  const raaSti = isAbsolute(String(sti)) ? String(sti) : (rod.endsWith(sep) ? rod : rod + sep) + sti;
  if (underBrowserMcpMappe(raaSti)) throw new Error(`path is not allowed: "${sti}". ${BROWSER_MCP_MAPPE_NOTE}`);
  // #70 (arasmileska): VS Code starter serveren i c:\Projects\X, og C:\Projects\X\shot.png blev afvist som «outside»,
  // fordi et tekst-tjek her afgjorde sagen. R93 (Opus, maalt paa GitHubs Windows): ogsaa et 8.3-kortnavn (RUNNER~1 mod
  // runneradmin) er samme mappe stavet anderledes. Afgoerelsen tages derfor KUN paa operativsystemets kanoniske stier
  // nedenfor (realpath af arbejdsmappen og af den dybeste del af stien, der findes); teksten vaelger kun fejlbeskeden.
  const tekstInde = targetPath === rod || targetPath.startsWith(rod.endsWith(sep) ? rod : rod + sep);   // "/" giver ikke "//" (R5 F10)
  // MAALT 10/9 af Astra (anden runde): tjekket ovenfor er kun tekst. "ud/x.png" med ud -> en mappe
  // udenfor passerede, og PNG-bytes blev skrevet udenfor. Nu tjekkes det operativsystemet faktisk
  // ville skrive til: stien maa ikke selv vaere et symlink (heller ikke et dinglende, som ville
  // skabe filen i den anden ende), og den dybeste del af stien der findes skal ligge inde.
  // lstat - ikke exists - saa et dinglende link taeller som "findes" og derfor bliver undersoegt.
  const findes = (x) => { try { lstatSync(x); return true; } catch { return false; } };
  let rodReel = rod; try { rodReel = realpathSync.native(rod); } catch {}
  if (erFilsystemRod(rodReel)) throw new Error(`"${sti}" was not used. ${FILSYSTEMROD_NOTE(rod)}`);   // 1.36.1 (K9)
  let forfader = dirname(targetPath);
  while (!findes(forfader) && dirname(forfader) !== forfader) forfader = dirname(forfader);
  let forfaderReel = null; try { forfaderReel = realpathSync.native(forfader); } catch {}
  // Astra, tredje runde: en eksisterende HARDLINK er ikke et symlink, men skrivningen trunkerer den faelles fil.
  let erLink = false, flereNavne = false;
  try { const st = lstatSync(targetPath); erLink = st.isSymbolicLink(); flereNavne = st.nlink > 1; } catch {}
  if (erLink || flereNavne || !forfaderReel || (forfaderReel !== rodReel && !forfaderReel.startsWith(rodReel.endsWith(sep) ? rodReel : rodReel + sep))) {
    throw new Error(
      `path must be inside the working directory (${rod}). ` +
      (tekstInde
        ? `"${sti}" points outside (through a link). Use a plain directory inside the working directory.`
        : `"${sti}" points outside. Use a relative path without ../.`),
    );
  }  return targetPath;
}

// 1.35 browser_pdf: serverens eget loft (ca. 24 MB PDF) - det samme som udvidelsens, men afgjort her igen.
const PDF_MAKS_BASE64 = proeveFrist('BROWSER_MCP_TEST_PDF_MAX_BASE64', 32 * 1024 * 1024);   // kan saenkes i proever, som kaldets frist
const NAV_DIALOG_FEJL = new Set(['paused-by-user', 'stop-state-unreadable', 'own-extension-page', 'navigation-in-progress', 'dialog-open', 'tab-not-responding', 'navigation-failed',
  'beforeunload-blocked', 'dialog-unconfirmed', 'navigation-unconfirmed', 'page-not-loaded', 'dialog-being-answered', 'tab-closed',
  'session-changed', 'no-active-tab', 'page-changed', 'leave-page-required', 'tab-not-closed', 'relative-url', 'action-required']);

// 1.35 (#188, del 2a): parringen mellem udvidelsen og denne server. Noeglemappen (~/.browser-mcp/pairing), engangskoden og haandtrykket
// bor i parring.js; her er kun det, der hoerer til broen: gaten i liveConnections, pairing-needed og noterne. Der er ingen proevegenvej:
// intet miljoe eller kontakt springer parringen over (F13). Model-proeverne (test/hjaelp/bro-model.mjs) giver broen en `parring` med en
// midlertidig mappe, som de giver den en anden stderr.
// 7.3: en Remote-session styres af en klient, der ikke sidder ved computeren. Den maa aldrig skabe en parring, hverken med kode eller lokalt
// (1.35.1), og en parringskode maa aldrig staa i et svar til den. `nyParring: false` slaar derfor ogsaa den lokale vej fra: udvidelsens
// lager laeses ikke, og ingen noegle gemmes. Serveren bruger kun noegler fra en parring, der er lavet i en lokal session paa computeren.
const parring = lavParring({ log: (t) => process.stderr.write(`[MCP] ${t}\n`), lokalLaeser: findLokalHemmelighed, erTilladt: erTilladtUdvidelse,
  nyParring: !remoteTilstand(process.env.BROWSER_MCP_REMOTE_SESSION).aktiv });

// #133 (browser_recording): optagelserne i denne server - filen og det, udvidelsen skubber (mcp-server/optagelse.js). Broen nedenfor
// bruger den tre steder: hilsenens evne (recording: true), `recording_data` fra en forbindelse, og en sokkel, der lukker. Slutter
// SERVEREN en optagelse (disk, loft, data), faar udvidelsen et stop. Loftet og diskgulvet kan saenkes i proever (som PDF'ens loft).
const optagelser = lavOptagelser({
  log: (t) => process.stderr.write(`[MCP] ${t}\n`),
  maksBytes: proeveFrist('BROWSER_MCP_TEST_RECORDING_MAX_BYTES', OPTAGELSE_MAKS_BYTES),
  diskGulv: process.env.BROWSER_MCP_TEST_RECORDING_DISK_FLOOR !== undefined && Number(process.env.BROWSER_MCP_TEST_RECORDING_DISK_FLOOR) >= 0
    ? Number(process.env.BROWSER_MCP_TEST_RECORDING_DISK_FLOOR) : OPTAGELSE_DISK_GULV,
  // 10.17: et billede er skrevet. Offscreen-dokumentet giver kvitteringen videre til Chrome, som foerst da sender flere.
  kvitter: (reg, seq) => { reg.conn?.ws?.send(JSON.stringify({ type: 'recording_written', id: reg.id, seq })); },
  naarSlut: (reg, grund) => {
    sendTilBane(reg.bane || standardBane, 'recording', { action: 'stop', id: reg.id, reason: grund }, 15000, 0).catch(() => {});
  },
});

// 1.37 (row 2.5c, browser_download): the downloads of this server - the file, and what the extension pushes into it (mcp-server/download.js).
// The bridge below uses it in four places: `download_data` from a connection, a command bound to the connection it goes to, a socket that
// closes, and a server that stops. When the SERVER ends a download (size, disk, bad data), the extension gets an abort. The cap, the disk floor and
// the queue can be lowered in tests (like the recording's).
const downloads = lavDownloads({
  log: (t) => process.stderr.write(`[MCP] ${t}\n`),
  maksBytes: proeveFrist('BROWSER_MCP_TEST_DOWNLOAD_MAX_BYTES', DOWNLOAD_MAKS_BYTES),
  diskGulv: process.env.BROWSER_MCP_TEST_DOWNLOAD_DISK_FLOOR !== undefined && Number(process.env.BROWSER_MCP_TEST_DOWNLOAD_DISK_FLOOR) >= 0
    ? Number(process.env.BROWSER_MCP_TEST_DOWNLOAD_DISK_FLOOR) : DOWNLOAD_DISK_GULV,
  koeMaks: proeveFrist('BROWSER_MCP_TEST_DOWNLOAD_QUEUE_MAX', DOWNLOAD_KOE_MAKS),
  naarAfbrudt: (d, grund) => {
    sendTilBane(d.bane || standardBane, 'download', { abort: true, id: d.id, reason: grund }, 15000, 0).catch(() => {});
  },
});

// 7.3 (kontrakt CMCP-7.BMCP73 L22): en Remote-session har sin egen identitet, adopterer ingen faner og starter aldrig Chrome.
const REMOTE = remoteTilstand(process.env.BROWSER_MCP_REMOTE_SESSION);
if (REMOTE.fejl) {
  // Lukket opstart: foer nogen port bindes. Vaerdien skrives aldrig. writeSync, fordi en pipe paa macOS er asynkron, og
  // process.exit ellers kan klippe linjen af.
  writeSync(2, '[MCP] remote-session-invalid: BROWSER_MCP_REMOTE_SESSION is set but is not a valid Remote session key. The server stops without listening.\n');
  process.exit(2);
}

// Spaendet kan flyttes med env - ellers ville en test af port-udsultning skulle
// beslaglaegge de RIGTIGE porte og dermed sulte brugerens oevrige chats imens.
// Uden env er vaerdierne uaendrede. (Samme moenster som BROWSER_MCP_EXTENSION_ID.)
const BASE_PORT = Number(process.env.BROWSER_MCP_BASE_PORT) || 9876;
const MAX_PORT = Number(process.env.BROWSER_MCP_MAX_PORT) || 9895; // 20 ports instead of 10 - zombies die within 5s via parent check

// ── Extension connections ───────────────────────────────────────────────────
// FEJL MAALT 21/8: her stod `let extensionSocket = null`, og hver ny forbindelse
// overskrev den. Er der to udgaver af udvidelsen indlaest i den samme Chrome -
// fx en "load unpacked"-kopi ved siden af en anden - scanner BEGGE de samme porte
// og forbinder til hver eneste server. Maalt med lsof: 2 ESTABLISHED forbindelser
// paa hver af de fire aktive porte. Kommandoerne gik til den der forbandt sidst,
// mens den anden holdt sit eget sessions-kort og sine egne fane-grupper - og et
// `terminate` fra den forkerte kopi lukkede serveren ned under den rigtige.
//
// Nu holdes alle forbindelser med deres identitet, kommandoer sendes kun til den
// nyeste udgave, og konflikten kan ses (browser_provide_feedback) i stedet for at
// vise sig som faner der "forsvinder".
//
// ── Baner (1.31, #58 og #20) ──────────────────────────────────────────────────
// En BANE er én lytterport med sine egne forbindelser og sit eget valg af forbindelse. Standardbanen er den dovne port
// nedenfor (sikrePort). Ekstra baner (partitioner, #20) skal bruge SAMME kode - createWSS, svar-tjekket, null-vaernet,
// afvisVentende - og ikke en kopi: PR #20's egen lytter manglede de vaern, main fik efter dens base, og R106 MAALTE
// fem fejl i den (T1-T5, test/baner.test.mjs). Alle ventende kald ligger i ét kort (`pending`), og hvert er bundet til den
// forbindelse, det blev sendt til - saa et svar fra en anden banes sokkel afvises ligesom et fra en anden udvidelse.
function lavBane(navn, medPid = true) {
  return {
    navn,
    // Standardbanen sender Claude Code-processens pid; en partition skal sende null (R106/R107, MAALT: med samme pid
    // adopterede en partitions port standardbanens efterladte faner).
    medPid,
    connections: new Set(),        // { ws, seq, extensionId, version, name, since }
    wss: null,
    activePort: null,
    heartbeat: null,
    alleePorteOptaget: false,      // hele spaendet i brug - se createWSS
    bindFejl: null,                // bind fejlede af en ANDEN grund end optaget port
    portBundetTid: 0,              // hvornaar porten sidst blev aaben - se sendToExtension
    portResolver: null,
    bindLoefte: null,
    laastForbindelse: null,        // se activeConnection
    // 1.31 (S3, #58): banens valg af installation. `vaelger` er en betegnelse (BROWSER_MCP_PROFILE for standardbanen);
    // `laas` er den installation banen er laast til efter foerste kommando: { instans, conn } - instans er null for en
    // udvidelse fra foer 1.31, og saa ER forbindelsen identiteten. `valgNote` siges én gang i naeste svar.
    vaelger: null,
    vaelgerUgyldig: false,
    laas: null,
    valgNote: '',
    // R2 (1.33-review F4): en partition uden `profile` og uden BROWSER_MCP_PROFILE foelger den installation, chatten (standard-
    // banen) er laast til - se foelgChatten. `fulgte` er den installation, banen sidst blev sat til at foelge.
    foelger: false,
    fulgte: null,
    // R115 (Astra 1): hver gang en laast installation erklaeres mistet, taelles generationen op. Et kald, der allerede
    // ventede, da det skete, faar samme fejl - det maa ikke vaelge en ny installation, foer klienten har set fejlen.
    laasGen: 0,
    sidsteMistet: null,
    // #159 (fund 4): sidste gang serveren lukkede en udvidelses forbindelse som afvist ({ grund, kode, tid }) - se AFVIST_VINDUE_MS.
    sidsteAfvisning: null,
    sidsteVisteForbindelsesAdvarsel: '',
    sidsteKonfliktNoegle: '',
    sidsteProfilAdvarsel: '',
    // 1.32 (R121): en partitions bane lukkes for altid (lukPartition). `vaekkere` er de kald, der venter paa banen (genforsoeg,
    // ventetiden foer foerste valg); lukningen vaekker dem, saa de faar partition-closed straks og ikke binder porten igen.
    lukket: false,
    vaekkere: new Set(),
    // 1.35 (browser_batch): `batch` er den batch, der koerer paa banen lige nu ({ start, antal }) - et andet kald paa banen svarer
    // lane-busy imens (§6.10). `batchRest` er svaret fra en eller flere batches, som klienten opgav, mens de koerte ({ tabt, noter },
    // se samlRest i batch.js): det laegges een gang foran banens naeste svar (§6.1).
    // Review F5: `enkelt` er antallet af enkeltkald, der koerer paa banen lige nu; en batch afvises (lane-busy), saa laenge der er et.
    batch: null,
    batchRest: null,
    enkelt: 0,
  };
}
const standardBane = lavBane('default');
const baner = new Set([standardBane]);

// 1.31 (S2, #58): installationens identitet i hilsenen - `instance` (16 hex, lavet én gang pr. installation, altsaa pr.
// Chrome-profil) og `profile` (brugerens betegnelse fra popuppen). Kun gyldige vaerdier tages; alt andet bliver null.
// Betegnelsen er fri tekst, som serveren gentager i vaerktoejssvar, saa moenstret er ogsaa vaernet mod at et lokalt program
// laegger instruktioner i agentens kontekst (R106). Hilsenen er usigneret: betegnelsen er et VALG, ikke adgang (README).
const PROFIL_MOENSTER = /^[A-Za-z0-9._-]{1,32}$/;
const gyldigInstans = (v) => (typeof v === 'string' && /^[0-9a-f]{16}$/.test(v) ? v : null);
const gyldigProfil = (v) => (typeof v === 'string' && PROFIL_MOENSTER.test(v) ? v : null);

// 1.31 (S3, #58): BROWSER_MCP_PROFILE vaelger installationen (Chrome-profilen) ud fra betegnelsen i udvidelsens popup. Den
// gaelder sammen med BROWSER_MCP_EXTENSION_ID (begge skal passe). En ugyldig vaerdi ignoreres IKKE stille - saa ville
// serveren styre en tilfaeldig profil, praecis det vaelgeren skal forhindre: hvert kald svarer profile-invalid.
const PROFIL_RAA = (process.env.BROWSER_MCP_PROFILE || '').trim();
standardBane.vaelger = gyldigProfil(PROFIL_RAA);
standardBane.vaelgerUgyldig = PROFIL_RAA !== '' && !standardBane.vaelger;
if (standardBane.vaelgerUgyldig) {
  process.stderr.write('[MCP] BROWSER_MCP_PROFILE is not a valid profile name (letters, digits, dot, dash, underscore; ' +
    '1-32 characters) - every browser call answers profile-invalid until it is fixed\n');
}
let connSeq = 0;

function cmpVersion(a, b) {
  const pa = String(a || '0.0.0').split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b || '0.0.0').split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}
// R189: foerste udvidelse, der selv afviser en accept af «Leave site?» uden leave_page og loefter armeringen til 30 s.
// R190: den melder det i hilsenen (dialog_leave_page: true); nummeret er kun reserve for en udvidelse, der ikke melder.
const DIALOG_VAERN_FRA = '1.33.0';
// 1.33-F13 (19/11): samme skel for browser_wait. En udvidelse fra foer 1.33 (v1.30.3:background.js:6191-6212, v1.31.0:6421)
// svarer found:true, saa snart selektoren matcher noget - ogsaa display:none - og kender ikke state. 1.33's vaerktoejstekst
// lover kun synlige. dialog_leave_page i hilsenen er 1.33-udvidelsens kendetegn (R190: grenens 1.33 hedder 1.31.0 til --prepare).
function foer133(conn) { return !conn.dialogVaern && (!conn.version || cmpVersion(conn.version, DIALOG_VAERN_FRA) < 0); }
// #90 (1.36): foerste udvidelse, der ikke svarer en confirm eller prompt, naar handle_dialog ikke har noget action. Den melder det i
// hilsenen (dialog_action_required: true); nummeret er kun reserve for en udvidelse, der ikke melder (R190: grenen hedder 1.35.0
// til --prepare).
const DIALOG_HANDLING_FRA = '1.37.0';
function foer136Dialog(conn) { return !conn.dialogHandling && (!conn.version || cmpVersion(conn.version, DIALOG_HANDLING_FRA) < 0); }

// #58 (1.30.2): Web Store-udvidelsen har SAMME id i alle Chrome-profiler og browsere. distinctExtensions() grupperer paa id,
// saa tre profiler talte som én, og ingen advarsel kom - mens kommandoerne gik til én af dem, og hvilken profil det var,
// skiftede naar de andre genindlaeste. Serveren kan ikke se hvilken profil en forbindelse kommer fra, kun hvor mange der er
// aabne, saa det er det advarslen siger.
function forbindelsesAdvarsel(bane = standardBane) {
  const live = liveConnections(bane);
  if (live.length < 2) return null;
  const prId = new Map();
  for (const c of live) if (c.extensionId) prId.set(c.extensionId, (prId.get(c.extensionId) || 0) + 1);
  // 1.31 (S3): melder hver forbindelse i dubletten sin installation (instance), kan serveren skelne profilerne - valget,
  // laasen og noten ved foerste kommando klarer det (se sendTilBane). Advarslen gaelder kun, naar én af dem ikke kan skelnes.
  // R117 (Astra): en forbindelse, der lige er aabnet og endnu ikke har hilst, mangler sin instans, fordi hilsenen ikke er
  // kommet - den taeller foerst som «uden installation», naar den har hilst uden, eller efter 3 s uden hilsen (foer 1.28).
  const udenInstallation = (c) => !c.instance && parring.harMeldtSig(c);
  const dubletter = [...prId].filter(([id, n]) => n > 1 && live.some((c) => c.extensionId === id && udenInstallation(c)));
  if (!dubletter.length) return null;   // forskellige udvidelser: dem daekker advarOmKonflikt og provide_feedback
  return `${live.length} Browser MCP extension connections are open to this server, ` +
    dubletter.map(([id, n]) => `${n} of them from the same extension (${id})`).join(' and ') +
    '. That means the same extension is connected more than once, for instance from several Chrome profiles or browsers. ' +
    'Every command goes to one of them, and ' +
    'this server cannot tell which profile that is. To drive a chosen profile, keep the extension enabled in that profile only.';
}

// 8.3 (1.36.1, BMCP-ADV): the notice for an extension older than 1.35 (one without pairing). Agents read the old wording as an error and
// stopped, although the call had worked (measured 13/12: browser_list_tabs answered with tabs and a session). Now it says so.
// «This call worked» is only said when the answer it rides on is not an error. The tools it names are not typed here: they are the
// tools whose own description says they need extension 1.N or newer, and the one whose description names its own too-old error code
// (extension-too-old-for-recording), taken from tools.js. test/gammel-udvidelse-advarsel.test.mjs holds the wording to that list.
const GAMMEL_UDVIDELSE_ADVARSEL = 'Notice, not an error: your Browser MCP extension is older than this server. ';   // første sætning, ens i begge udgaver
let kraeverNyUdvidelseListe = null;
function kraeverNyUdvidelse() {
  if (!kraeverNyUdvidelseListe) {
    kraeverNyUdvidelseListe = TOOLS.filter((t) => {
      const d = String(t.description || '');
      return /\bNeeds (?:the Browser MCP )?extension 1\.\d+(?:\.\d+)? or newer/.test(d) ||
        d.includes(`extension-too-old-for-${String(t.name).replace(/^browser_/, '')}`);
    }).map((t) => t.name);
  }
  return kraeverNyUdvidelseListe;
}
// «This call worked» is said only about an answer that is neither an error (isError) nor a JSON answer saying ok:false or found:false or
// carrying an error code or text (a click on a missing element answers {ok:false, error} without isError; console_logs answers
// {logs:[], error}; a browser_wait that ran out answers {found:false}).
function svarLykkedes(svar) {
  if (svar.isError === true) return false;
  for (const del of svar.content || []) {
    if (!del || del.type !== 'text') continue;
    let j; try { j = JSON.parse(del.text); } catch { continue; }
    if (j && typeof j === 'object' && !Array.isArray(j) && (j.ok === false || j.found === false || (j.error !== undefined && j.error !== null && j.error !== false))) return false;
  }
  return true;
}
function gammelUdvidelseAdvarsel(lykkedes) {
  return GAMMEL_UDVIDELSE_ADVARSEL + (lykkedes ? 'This call worked. ' : '') +
    `Tools that need the newer extension: ${kraeverNyUdvidelse().join(', ')}. They do not work until it is updated. ` +
    'Chrome fetches a store update by itself. Chrome activates a store update when it restarts; restarting Chrome, or Reload at ' +
    'chrome://extensions, applies one it has already downloaded. An unpacked copy needs the new files and a reload at chrome://extensions.';
}
// Det agenten ser: stderr naar ingen agent. Advarslen lægges i det naeste vaerktoejssvar, én gang pr. aendring.
function medForbindelsesNote(svar, bane = standardBane) {
  // An answer without `content` is read as an empty list (the MCP schema's default), so the notes below never push onto undefined.
  if (!Array.isArray(svar.content)) svar.content = [];
  // 1.31 (S3): her stod en note om at kommandoerne «nu gaar til en anden» forbindelse - sagt EFTER at kommandoen var koert
  // i den anden profil. Nu skifter banen aldrig stille (se vaelgForbindelse); noten her siger kun, hvilken installation der
  // blev valgt, naar der var flere at vaelge imellem.
  if (bane.valgNote) {
    svar.content.push({ type: 'text', text: '\n⚠️ ' + bane.valgNote });
    bane.valgNote = '';
  }
  // 1.35 (#188, afsnit 6 raekke 3): en udvidelse uden parring tages imod, men siges i HVERT svar - ikke kun paa stderr, ikke kun én gang.
  // En forbindelse, der lige er aabnet og ikke har hilst, tæller ikke endnu (den kan vaere en ny udvidelse om et oejeblik): erGammel.
  if (liveConnections(bane).some(parring.erGammel)) {
    svar.content.push({ type: 'text', text: '\n⚠️ ' + gammelUdvidelseAdvarsel(svarLykkedes(svar)) });
  }
  const a = forbindelsesAdvarsel(bane);
  if (!a) { bane.sidsteVisteForbindelsesAdvarsel = ''; return svar; }
  if (a === bane.sidsteVisteForbindelsesAdvarsel) return svar;
  bane.sidsteVisteForbindelsesAdvarsel = a;
  svar.content.push({ type: 'text', text: '\n⚠️ ' + a });
  return svar;
}

function advarOmKonflikt(conn, bane = standardBane) {
  // R115 (Opus 2) / R117: en forbindelse, der lige er aabnet og ikke har hilst, taeller ikke som «uden installation» i
  // forbindelsesAdvarsel (se udenInstallation) - saa profiladvarslen kommer ikke falsk, foer hilsenen er naaet frem.
  const profiler = forbindelsesAdvarsel(bane);
  if (profiler && profiler !== bane.sidsteProfilAdvarsel) process.stderr.write(`[MCP] WARNING: ${profiler}\n`);
  bane.sidsteProfilAdvarsel = profiler || '';
  const alle = distinctExtensions(bane);
  if (alle.length < 2) return;
  // Samme konflikt maa ikke skrige ved hver eneste hello - kun naar billedet aendrer sig.
  const noegle = alle.map(c => `${c.extensionId || 'unknown'}@${c.version || '?'}`).sort().join('|');
  if (noegle === bane.sidsteKonfliktNoegle) return;
  bane.sidsteKonfliktNoegle = noegle;
  const aktiv = activeConnection(bane);
  // Oplyser INGEN af dem en version (alle udgivne udgaver er fra foer haandtrykket),
  // er der intet grundlag for at vaelge. Det skal staa der - ellers laeser man
  // "kommandoer sendes kun til X" som om X var det rigtige valg.
  const kanVaelge = alle.some(c => c.version);
  process.stderr.write(
    `[MCP] WARNING: ${alle.length} Browser MCP extensions are connected to this server at the same time ` +
    `(${alle.map(c => `${c.extensionId || 'unknown id'}${c.version ? ' v' + c.version : ''}`).join(', ')}). ` +
    'They share tabs and session state, so tabs can appear to vanish. ' +
    (kanVaelge
      ? `Commands are only sent to the newest one (${aktiv?.extensionId}). `
      : `None of them reports its version, so the choice (${aktiv?.extensionId}) is arbitrary and can change. `) +
    'Fix it by disabling all but one on chrome://extensions.\n',
  );
}

// ⛔ MAALT 21/9: uden parringsfiltret her holdt noeglen INGEN ude. Den blev kun tjekket inde
// i `hello`-grenen, saa et program der forbandt og ALDRIG hilste, sprang tjekket over og kom
// alligevel i betragtning som aktiv forbindelse. Proevet paa en kopi: server med
// BROWSER_MCP_TOKEN sat, raa WebSocket med forfalsket Origin, intet hello - og den modtog et
// list_tabs-kald. Praecis det hul funktionen blev bygget for at lukke.
//
// Filtret staar HER og ikke i activeConnection(), fordi alt gaar igennem liveConnections():
// valget af aktiv, optaellingen af udvidelser, raadgivningen. En gate ét sted daekker dem alle.
// (Huset 20/9: en vagt der kun proeves ad den ene vej den blev bygget til, daekker kun den vej.)
//
// ⛔ 26/9: parringen er trukket tilbage i 1.30.1 (se PARRING_TRUKKET_TILBAGE nedenfor), og med
// den filtret paa `parret`. Broen er igen lokal og uautentificeret for alle - det staar i README.
//
// 1.35 (#188, del 2a): gaten er nu parringens. Kun BEVISTE forbindelser (de har bevist nøglen, eller netop fuldfoert en parring) og
// gamle uden `pairing`, saa laenge maskinen ikke har fuldfoert en parring, og ingen uparret, parringsklar forbindelse staar paa banen
// (den gaar forud for en gammel, N3). Flaget laeses ved hvert kald, saa en gammel forbindelse, der allerede er valgt, falder ud.
// Alt, der skal se ALLE aabne sokler (hjerteslaget, nedlukningen), bruger aabneForbindelser.
function aabneForbindelser(bane = standardBane) {
  return [...bane.connections].filter(c => c.ws.readyState === 1);
}
function liveConnections(bane = standardBane) {
  // 7.3 (kontrakt CMCP-7.BMCP73 L22, «parret profil»): en Remote-session styrer kun en udvidelse, der har bevist sin noegle - ogsaa
  // paa en maskine, der aldrig har parret (dér lader gaten ellers en gammel udvidelse igennem).
  if (bane.remote) return aabneForbindelser(bane).filter((c) => parring.erBevist(c));
  return parring.filtrer(aabneForbindelser(bane));
}
// 1.35.1 (S6): er mindst én bevist forbindelse parret med en kode (brugeren har selv valgt profilen), vaelges der KUN mellem dem. En
// udvidelse, der har parret sig selv, flytter aldrig agenten til en anden Chrome-profil. Er alle parret lokalt, gaelder 1.35's regler.
// Kun VALGET bruger den; browser_about og advarslerne ser stadig alle (liveConnections).
function valgbare(bane = standardBane) {
  const live = liveConnections(bane);
  const medKode = live.filter(parring.erKodeparret);
  return medKode.length ? medKode : live;
}

// Valget LAASES for serverens levetid.
//
// MAALT 21/8 i flow-harnessen: uden laasen skiftede den aktive udvidelse MIDT i en
// koersel. Foerste kommando (navigate) gik til udvidelse A, som aabnede fanen. Et
// oejeblik senere forbandt udvidelse B og overtog, fordi den var nyere i raekken -
// men B kendte ikke A's fane og lavede en frisk about:blank. Alt derefter fejlede med
// "Cannot access contents of url about:blank". 21 af 43 vaerktoejer faldt paa det, og
// symptomet lignede praecis "faner forsvinder" og "kun én session virker".
//
// Faner hoerer til den udvidelse der aabnede dem. Skifter man udvidelse, strander de.
// Derfor: vaelg én gang, og bliv ved den saa laenge dens forbindelse lever. Doer den,
// vaelges der forfra - det er en aegte genopretning, ikke et vilkaarligt skift.
// (Laasen bor paa banen - se lavBane. R115: flaget `harSendtKommando` er erstattet af banens installationslaas, `bane.laas`,
// som saettes ved praecis samme lejlighed - foerste kommando - og ogsaa overlever en sluppet port.)
const PINNET_UDVIDELSE = (process.env.BROWSER_MCP_EXTENSION_ID || '').trim() || null;

// ⛔ 26/9: PARRINGEN ER TRUKKET TILBAGE I 1.30.1 (issue #10 genaabnes til et redesign).
// Et panel og et review maalte at den ikke holdt det den lovede: udvidelsen sendte noeglen i
// hilsenen til ENHVER server paa en port i spaendet og tog den tilbage som bevis, saa et fremmed
// program kunne parre sig ved at gentage den; en halvt parret opsaetning kaprede den anden profils
// server; og en 1.30.0-udvidelse (der aldrig kunne laese sin noegle) blev laast ude af en server
// med noeglen sat - som popup'en bad brugeren om. En sikring der ikke sikrer, er vaerre end ingen.
// BROWSER_MCP_TOKEN ignoreres derfor, og serveren siger det hoejt i stedet for at tie.
// #95 (1.35): BROWSER_MCP_KEEP_TABS - skal sessionens faner blive staaende, naar forbindelsen ender? Reglerne og hvorfor
// staar i `beholdFaner` i vagt.js, som `behold-faner.test.mjs` koerer direkte; her bliver kun vaerdien, der foelger hver kommando.
const BEHOLD_FANER = beholdFaner(process.env.BROWSER_MCP_KEEP_TABS, (m) => process.stderr.write(`[MCP] ${m}\n`));
// #95 review (30/11): klientens pid, ikke npx' mellemled - se klientPid i vagt.js. Beregnes én gang ved start.
const KLIENT_PID = klientPid(process.ppid, (p) => laesPpid(p), (p) => laesArgs(p));
// 1.36 (Gustav 7/12: fanenavne efter claude / codex / kimi / agent): programmet, der styrer denne server, siger sit navn i
// MCP-haandtrykket (clientInfo.name). Det bliver til ét ord, som udvidelsen saetter foran sessionens nummer («Codex 2»).
// LAEST 7/12: Codex' program bærer «codex-mcp-client». De andre er genkendt paa en del af navnet; et ukendt giver «Agent».
function klientEtiket(navn) {
  const n = String(navn || '').toLowerCase();
  if (n.includes('claude')) return 'Claude';
  if (n.includes('codex')) return 'Codex';
  if (n.includes('kimi')) return 'Kimi';
  if (n.includes('cursor')) return 'Cursor';
  if (n.includes('gemini')) return 'Gemini';
  return 'Agent';
}
// Foer haandtrykket kendes programmet ikke. Saa sendes intet ord, og udvidelsen beholder sit navn i stedet for at kalde
// gruppen «Agent» et oejeblik (review 7/12).
function klientOrd() { const v = mcpServer.getClientVersion(); return v ? klientEtiket(v.name) : undefined; }
// Delta-review 30/11: kan processerne ikke laeses (Windows, ingen ps) og er serveren startet gennem npx, slaas kontakten fra
// for denne server - ellers efterlod hvert svar en fanegruppe, ingen kan tage op. Se beholdVirker i vagt.js.
// 1.36.1 (#95, LM Studio paa Windows gennem npx): BROWSER_MCP_KEEP_TABS=<navn> binder fanerne til NAVNET i stedet for til klientens
// proces-id. Klienten skal da ikke findes (det kan den ikke paa Windows), og det virker ens paa alle styresystemer. Udvidelsen bruger
// noeglen kun som et tal, den sammenligner, saa den faar navnet som et fast negativt tal (navnTilNoegle) i samme felt som pid'en.
const BEHOLD_NAVN = BEHOLD_FANER ? beholdNavn(process.env.BROWSER_MCP_KEEP_TABS) : null;
const SESSION_NOEGLE = BEHOLD_NAVN ? navnTilNoegle(BEHOLD_NAVN) : KLIENT_PID;
const BEHOLD = beholdVirker(BEHOLD_FANER, process.env.npm_command, (() => { try { return laesArgs(process.ppid) !== ''; } catch { return false; } })(), BEHOLD_NAVN);
if (BEHOLD.advarsel) process.stderr.write(`[MCP] ${BEHOLD.advarsel}\n`);

// 1.35 (#188): parringen er tilbage uden variabel; fra 1.35.1 sker den af sig selv, og koden i pairing-needed er reserven. Teksten siger
// kun det, der er sandt nu.
const PARRING_TRUKKET_TILBAGE = (process.env.BROWSER_MCP_TOKEN || '').trim() !== '';
if (PARRING_TRUKKET_TILBAGE) {
  process.stderr.write(
    '[MCP] BROWSER_MCP_TOKEN is ignored. From 1.35 pairing needs no variable: the extension and the server pair by themselves on the ' +
    'same computer. If a browser call answers pairing-needed, paste its code in the Browser MCP extension. See the README.\n',
  );
}

function activeConnection(bane = standardBane) {
  // 1.31 (S3, #58): er banen laast til en installation, er det KUN den - ogsaa naar dens forbindelse er vaek. Saa svarer
  // activeConnection null, og kaldet faar profile-disconnected i stedet for at gaa stille videre til en anden profil
  // (1.30.2 advarede foerst EFTER kommandoen). Samme instans paa en ny forbindelse er samme installation.
  if (bane.laas) {
    if (bane.laas.instans === null) return liveConnections(bane).includes(bane.laas.conn) ? bane.laas.conn : null;   // #188: ogsaa den maa gennem gaten
    const samme = liveConnections(bane).filter((c) => c.instance === bane.laas.instans);
    // Codex fund 12 (rest, efterproeven af 51b7fc8e): i en Remote-session flytter laasen aldrig til en anden forbindelse, heller ikke til
    // samme installation. Er den bundne forbindelse ikke levende mere (lukket, CLOSING efter en lukkeramme, eller ikke bevist), er
    // bindingen brudt nu og for altid - ad hvilken vej det end opdages: samme mistetFejl som i luk-handleren, og intet kald gaar til
    // den nye forbindelse. Lokalt (uden `remote`) tages samme installation op igen som foer (T3).
    if (bane.remote && !samme.includes(bane.laas.conn)) { mistetFejl(bane); return null; }
    if (samme.length !== 1) return null;
    bane.laastForbindelse = bane.laas.conn = samme[0];
    return samme[0];
  }
  // Med en vaelger: praecis én forbindelse med betegnelsen. Udregnes hver gang foer laasen - en hilsen med samme betegnelse
  // kan komme efter valget, og saa skal det give profile-ambiguous, ikke den foerste.
  if (bane.vaelger) {
    const k = profilKandidater(bane);
    bane.laastForbindelse = k.length === 1 ? k[0] : null;
    return bane.laastForbindelse;
  }
  // #188: gaten, ikke kun readyState. S6: og en lokalt parret holdes ikke, naar en kodeparret er kommet til (intet er sendt endnu).
  if (bane.laastForbindelse && valgbare(bane).includes(bane.laastForbindelse)) return bane.laastForbindelse;

  // Nyeste udvidelse vinder. Ved uafgjort: den der forbandt sidst. En udvidelse fra
  // foer haandtrykket har ingen version og taber til en der har én - haandtrykket kom
  // med den nyere udgave.
  // R122 (Astra, MAALT): «forbandt sidst» afgoeres af forbindelsestaelleren `seq`, ikke af `since` - to forbindelser i samme
  // millisekund gav ellers den foerste. `since` saettes kun ved forbindelsen, saa `seq` er samme raekkefoelge, uden uafgjort.
  let best = null;
  for (const c of valgbare(bane)) {
    if (!best) { best = c; continue; }
    const d = cmpVersion(c.version, best.version);
    if (d > 0 || (d === 0 && c.seq > best.seq)) best = c;
  }
  bane.laastForbindelse = best;
  return best;
}

// Én post pr. udvidelse. En udvidelse uden identitet taelles for sig selv (dens
// socket er noeglen), saa to gamle kopier stadig ses som to.
function distinctExtensions(bane = standardBane) {
  const byKey = new Map();
  for (const c of liveConnections(bane)) {
    const key = c.extensionId || `legacy:${c.seq}`;
    if (!byKey.has(key)) byKey.set(key, c);
  }
  return [...byKey.values()];
}
// 1.31 (S2, #58): de Browser MCP-installationer, der er forbundet til denne chat, som browser_about og valgets fejlsvar viser. Én post pr.
// forbindelse, der har hilst; en udvidelse fra foer 1.31 har hverken id eller betegnelse. Listen er kort (hoejst 10): en
// betegnelse er fri tekst fra en lokal sokkel, og selv efter moenstret skal den ikke gentages i det uendelige.
const MAKS_VISTE_INSTALLATIONER = 10;
function installationer(bane = standardBane) {
  const live = liveConnections(bane).filter((c) => c.harHilst);
  return live.slice(0, MAKS_VISTE_INSTALLATIONER).map((c) => ({
    profile: c.profile ?? null,
    instance: c.instance ?? null,
    version: c.version ?? null,
    // Laesning uden bivirkning: den forbindelse banen allerede styrer (activeConnection() ville vaelge én). Efter foerste
    // kommando er det laasens forbindelse - ikke en midlertidig forbindelseslaas, som en ny forbindelse kan nulstille.
    // R117 (Opus B): uden laas er en forbindelse, hvis installation er forbundet flere gange (en kopi), aldrig styret.
    driven: bane.laas ? c === bane.laas.conn
      : c === bane.laastForbindelse && !(c.instance && live.filter((x) => x.instance === c.instance).length > 1),
  }));
}

// ── 1.31 (S3, #58): valg af installation pr. bane ─────────────────────────────
// Forbindelser, der har hilst med en gyldig instans og banens betegnelse.
// 1.35.1 (S6): et valgt navn gaelder foerst, ogsaa naar den profil har parret sig selv. Har flere navnet, gaar de kodeparrede forud.
function profilKandidater(bane) {
  const k = liveConnections(bane).filter((c) => c.harHilst && c.instance && c.profile === bane.vaelger);
  const medKode = k.length > 1 ? k.filter(parring.erKodeparret) : [];
  return medKode.length ? medKode : k;
}

// Antal installationer paa banen: én pr. instans; en forbindelse uden instans (foer 1.31) taeller for sig selv.
function antalInstallationer(bane) {
  return new Set(liveConnections(bane).map((c) => c.instance || `forbindelse:${c.seq}`)).size;
}

function beskrivInstallation(c) {
  if (!c || !c.instance) return 'an extension from before 1.31 (it reports no installation)';
  return c.profile ? `profile "${c.profile}" (instance ${c.instance})` : `instance ${c.instance} (no profile name)`;
}

// Et fejlsvar fra valget. Intet er sendt til nogen udvidelse; `connected` er hvad banen kan se lige nu (hoejst 10).
class ProfilFejl extends Error {
  constructor(svar) { super(`${svar.error}: ${svar.note}`); this.svar = svar; }
}
function profilFejl(bane, error, felter, note) {
  return new ProfilFejl({ ok: false, error, sent: false, ...felter, connected: installationer(bane), note });
}

// ── 1.35 (#58): uden profil og med flere NAVNGIVNE installationer vaelger serveren ikke selv ─────────────────────────────────
// Lovet paa GitHub 17/11-2026: «With no profile set and more than one named installation connected, the first call is refused,
// lists the connected names, and sends nothing. So a chat never acts in a profile it didn't choose. With one installation, or
// none named, nothing changes.» I 1.31-1.34 koerte foerste kommando i den installation, serveren valgte, og noten kom bagefter.
// Reglen gaelder hvert kald, der ellers ville VAELGE paa chattens egen bane: foerste kald, og kaldet efter et
// profile-disconnected. Er banen laast (valgt med én installation forbundet), aendres intet. Gaelder ogsaa en partition
// uden `profile` (Gustav 18/11: «a chat never acts in a profile it didn't choose» - ogsaa dens underagenter).
// Én post pr. INSTALLATION (instans) med et navn; en kopieret profil (samme instans to gange) er én.
// 1.35.1 (S6): en profil, der har parret sig selv, taeller ikke med ved siden af en, brugeren har parret med en kode (valgbare).
function navngivneInstallationer(bane) {
  const prInstans = new Map();
  for (const c of valgbare(bane)) {
    if (c.harHilst && c.instance && c.profile && !prInstans.has(c.instance)) prInstans.set(c.instance, c.profile);
  }
  return [...prInstans.values()];
}
function vaelgerIkkeSelv(bane) {
  if (bane.remote) return !bane.laas && !bane.vaelger;   // 7.3 (L22 «entydig lokalt valgt … profil»): ogsaa med én installation
  return !bane.laas && !bane.vaelger && navngivneInstallationer(bane).length > 1;
}

// ── R2 (1.33-review F4, 19/11): en partition uden profil foelger chattens installation ───────────────────────────────────────
// En partition uden `profile` arvede kun klientens BROWSER_MCP_PROFILE (vaelgeren), ikke den installation, chatten faktisk er
// laast til. Uden BROWSER_MCP_PROFILE valgte den selv (nyeste version, sidst forbundne): med to profiler kunne en underagent
// arbejde i en anden konto end hovedagenten. Nu laases en saadan partition til chattens installation (samme instans paa
// partitionens egen port), foer den vaelger noget - ogsaa naar flere navngivne er forbundet: chatten HAR valgt (1.35-reglen
// lader en laast chat beholde sin installation), saa det er ikke et valg, ingen traf. Er installationen ikke paa porten, er
// svaret en fejl, aldrig en anden installation (activeConnection med laas). Styrer chatten intet endnu, gaelder reglerne for
// banen selv (vaelgerIkkeSelv). Er chatten laast til en udvidelse fra foer 1.31 (ingen instans), kan den ikke genkendes paa en
// anden port: med flere installationer paa partitionens port er svaret en fejl (gammelFoelgeFejl), ikke et gaet.
function foelgChatten(bane) {
  if (!bane.foelger || bane.laas || bane.vaelger || bane === standardBane) return;
  const l = standardBane.laas;
  if (!l || !l.instans) return;
  // conn er chattens forbindelse, kun til beskrivelsen (profilnavnet): med en instans afgoer activeConnection forbindelsen
  // paa banens egen port og skriver den i laas.conn.
  bane.laas = { instans: l.instans, conn: l.conn };
  bane.fulgte = { instance: l.instans, profile: l.conn?.profile ?? null };
}
function gammelFoelgeFejl(bane) {
  return bane.foelger && !bane.laas && !bane.vaelger && standardBane.laas && standardBane.laas.instans === null &&
    antalInstallationer(bane) > 1;
}
function ikkeValgtFejl(bane) {
  const navne = navngivneInstallationer(bane);
  const unikke = [...new Set(navne)].sort().slice(0, MAKS_VISTE_INSTALLATIONER);
  const liste = unikke.map((n) => `"${n}"`).join(', ');
  return profilFejl(bane, 'profile-not-chosen', { profiles: unikke }, bane.remote
    // 7.3 (L22 «entydig lokalt valgt … profil», L36 «uden fallback»): Remote vaelger aldrig selv; CMCP afviser partition.
    ? 'This is a Remote session (Browser MCP through our own Remote), and a Remote session never picks a Chrome profile itself, not ' +
      'even when only one installation is connected. Nothing was sent. The Remote setup on this computer must name the Chrome profile ' +
      'the user chose and paired here (BROWSER_MCP_PROFILE). Ask the user to choose it in the Remote setup, then start a new Remote session.'
    : `${navne.length} Browser MCP installations with a profile name are connected to this chat (${liste}), and this chat ` +
    'has no profile set (BROWSER_MCP_PROFILE), so the server does not pick one for it. Nothing was sent. Ask the user which ' +
    'Chrome profile this chat should drive. To use it now, open a partition in it - browser_partition with action "new" ' +
    'and profile set to that name - and pass its id as partition on every browser call. To make it this chat\'s default, ' +
    'set BROWSER_MCP_PROFILE to that name in the MCP client\'s configuration and restart the client.' +
    (unikke.length < navne.length ? ` Two or more of them share a name: ${RAAD_NAVN}` : ''));
}

// Hvad kaldet skal goere, naar activeConnection(bane) ikke gav en forbindelse. `straks` = fejl uden at vente (flere
// kandidater, eller en laast udvidelse fra foer 1.31, der aldrig kan komme tilbage); ellers kan der ventes inden for budgettet.
// R115 (Astra 4): hvad browser_provide_feedback skal sige, naar der ER forbindelser, men ingen kan bruges. Uden
// bivirkninger: laasen roeres ikke (mistetFejl ville slippe den).
function profilDiagnose(bane, aktiv = null) {
  const live = liveConnections(bane);
  // R117 (Astra 2, Opus A): en kopieret profil (samme installation paa flere forbindelser) for den installation, chatten
  // styrer eller ville vaelge. Raadet er at lukke kopien - en ny betegnelse hjaelper ikke, kopien har samme id (Opus maalte).
  // R119 (rest E): uden laas og aktiv forbindelse men med en vaelger afgoer vaelgerFlertydighed - den samme opgoerelse som
  // vaerktoejets fejlsvar - hvilket raad der gives. Her stod den foerste kandidats instans, saa raadet afhang af raekkefoelgen.
  const f = !bane.laas && !aktiv && bane.vaelger ? vaelgerFlertydighed(bane) : null;
  if (f && f.art !== 'navn') {
    return { error: 'profile-ambiguous',
      finding: f.art === 'kopi'
        ? `The installation with the profile name "${bane.vaelger}" (instance ${f.kopier[0]}) is connected ${f.k.length} times at once - probably a copied Chrome profile. Browser calls answer profile-ambiguous and send nothing.`
        : `${f.k.length} connections carry the profile name "${bane.vaelger}" (BROWSER_MCP_PROFILE), from ${f.installationer} installations, and instance ${f.kopier.join(', ')} is connected more than once - probably a copied Chrome profile. Browser calls answer profile-ambiguous and send nothing.`,
      fix: f.art === 'kopi' ? RAAD_KOPI : `${RAAD_KOPI} ${RAAD_NAVN}` };
  }
  const valgt = bane.laas ? bane.laas.instans : aktiv ? aktiv.instance : null;
  const kopier = valgt ? live.filter((c) => c.instance === valgt) : [];
  if (kopier.length > 1) {
    return { error: 'profile-ambiguous', finding: `The installation this chat ${bane.laas ? 'drives' : 'would drive'} (instance ${valgt}) is connected ${kopier.length} times at once - probably a copied Chrome profile. Browser calls answer profile-ambiguous and send nothing.`,
      fix: RAAD_KOPI };
  }
  // 1.35 (#58): samme opgoerelse som kaldets afvisning (vaelgerIkkeSelv) - ellers ville diagnosen kalde opsaetningen sund,
  // mens hvert browserkald svarer profile-not-chosen.
  if (vaelgerIkkeSelv(bane)) {
    const navne = navngivneInstallationer(bane);
    return { error: 'profile-not-chosen',
      finding: `${navne.length} Browser MCP installations with a profile name are connected (${[...new Set(navne)].sort().slice(0, MAKS_VISTE_INSTALLATIONER).map((n) => `"${n}"`).join(', ')}), and this chat has no profile set (BROWSER_MCP_PROFILE). Browser calls answer profile-not-chosen and send nothing: the server does not pick a Chrome profile for the chat.`,
      fix: 'Set BROWSER_MCP_PROFILE to the name of the Chrome profile this chat should drive (the name in the extension popup, "This Chrome profile") in the MCP client\'s configuration, and restart the client. Without a restart, browser_partition with action "new" and that profile gives the agent a partition in it.' };
  }
  if (aktiv) return null;
  if (bane.laas) {
    return { error: 'profile-disconnected', finding: `The installation this chat was driving (${beskrivInstallation(bane.laas.instans ? bane.laas.conn : null)}) is not connected; ${live.length} other connection(s) are open, and the server does not move to them on its own.`,
      fix: 'Reopen that Chrome profile, or call a browser tool again: after one profile-disconnected answer the next call picks an installation anew' +
        (!bane.vaelger ? ' (or answers profile-not-chosen, when more than one installation with a profile name is connected and BROWSER_MCP_PROFILE is not set).' : '.') };
  }
  if (bane.vaelger) {
    const k = profilKandidater(bane);
    if (k.length > 1) {
      return { error: 'profile-ambiguous', finding: `${k.length} connections carry the profile name "${bane.vaelger}" (BROWSER_MCP_PROFILE).`,
        fix: RAAD_NAVN };
    }
    if (live.every((c) => !c.instance)) {
      return { error: 'profile-routing-unsupported', finding: `BROWSER_MCP_PROFILE is set, but all ${live.length} connected extension(s) are older than 1.31 and report no profile name.`,
        fix: 'Update the extension, or remove BROWSER_MCP_PROFILE. Store approval, Chrome download and activation are separate steps; reloading cannot fetch an unapproved version. Update steps: https://github.com/agent360dev/browser-mcp/blob/main/README.md#keeping-it-updated' };
    }
    return { error: 'profile-not-connected', finding: `${live.length} extension connection(s) are open, but none has the profile name "${bane.vaelger}" (BROWSER_MCP_PROFILE).`,
      fix: 'Open Chrome in that profile, and check that the name in the extension popup ("This Chrome profile") is exactly the same.' };
  }
  return null;
}

// R119 (Opus rest E): flere kandidater til BROWSER_MCP_PROFILE - hvilken slags flertydighed? Én opgoerelse, som baade
// vaerktoejets fejlsvar og browser_provide_feedback bruger, saa de altid siger det samme, uanset forbindelsernes raekkefoelge.
//   kopi:    én installation, forbundet flere gange (en kopieret profil) - raadet er at lukke/geninstallere kopien
//   navn:    flere installationer, ingen forbundet to gange - raadet er et navn til hver
//   blandet: flere installationer, og mindst én af dem forbundet flere gange - begge raad
function vaelgerFlertydighed(bane) {
  const k = profilKandidater(bane);
  if (k.length < 2) return null;
  const tal = new Map();
  for (const c of k) tal.set(c.instance, (tal.get(c.instance) || 0) + 1);
  const kopier = [...tal].filter(([, n]) => n > 1).map(([i]) => i).sort();
  const art = tal.size === 1 ? 'kopi' : kopier.length ? 'blandet' : 'navn';
  return { k, art, installationer: tal.size, kopier };
}
const RAAD_KOPI = 'Close the copied Chrome profile, or reinstall the extension in it so it gets its own installation id. Renaming it does not help: the copy keeps the same id.';
const RAAD_NAVN = 'Give each Chrome profile its own name in the extension popup ("This Chrome profile").';

// Samme installation paa flere forbindelser paa én gang: en kopieret Chrome-profil (samme lager, samme instans).
function kopiFejl(bane, instans, samme, hvem) {
  return profilFejl(bane, 'profile-ambiguous', { candidates: samme.map((c) => ({ instance: c.instance, profile: c.profile ?? null, version: c.version ?? null })).slice(0, 10) },
    `${hvem} (instance ${instans}) is connected ${samme.length} times at once - ` +
    'probably a copied Chrome profile. Nothing was sent: the server does not guess between them. Close the copy, or ' +
    'reinstall the extension in it so it gets its own instance.');
}

function valgUdenForbindelse(bane) {
  if (bane.laas) {
    const samme = bane.laas.instans ? liveConnections(bane).filter((c) => c.instance === bane.laas.instans) : [];
    if (samme.length > 1) return { straks: kopiFejl(bane, bane.laas.instans, samme, 'The installation this chat is driving') };
    return { mistet: true, straks: bane.laas.instans === null ? mistetFejl(bane) : null };
  }
  if (bane.vaelger) {
    // R118 (Opus rest D): bærer alle kandidaterne samme instans, er det én installation forbundet flere gange - en kopieret
    // profil. Saa er raadet kopiens (luk den eller geninstallér), ikke et nyt navn: kopien beholder samme id.
    // R119 (rest E): er der baade en kopi og en anden installation med navnet, gives begge raad (se vaelgerFlertydighed).
    const f = vaelgerFlertydighed(bane);
    if (f && f.art === 'kopi') {
      return { straks: kopiFejl(bane, f.k[0].instance, f.k, `The installation with the profile name "${bane.vaelger}" (BROWSER_MCP_PROFILE)`) };
    }
    if (f && f.art === 'blandet') {
      return { straks: profilFejl(bane, 'profile-ambiguous',
        { profile: bane.vaelger, candidates: f.k.map((c) => ({ instance: c.instance, version: c.version ?? null })).slice(0, 10) },
        `${f.k.length} connections carry the profile name "${bane.vaelger}" (BROWSER_MCP_PROFILE), from ${f.installationer} ` +
        `installations, and ${f.kopier.length === 1 ? 'one of them' : 'some of them'} (instance ${f.kopier.join(', ')}) is ` +
        'connected more than once - probably a copied Chrome profile. Nothing was sent: the server does not guess between ' +
        `them. ${RAAD_KOPI} ${RAAD_NAVN}`) };
    }
    const k = profilKandidater(bane);
    if (k.length > 1) {
      return { straks: profilFejl(bane, 'profile-ambiguous',
        { profile: bane.vaelger, candidates: k.map((c) => ({ instance: c.instance, version: c.version ?? null })).slice(0, 10) },
        `${k.length} connections carry the profile name "${bane.vaelger}" (BROWSER_MCP_PROFILE). Nothing was sent: the server ` +
        'does not guess between them. Give each Chrome profile its own name in the extension popup ("This Chrome profile").') };
    }
    return { vaelger: true };
  }
  return {};
}

// Den laaste installation er vaek. Laasen slippes, saa KALDET DEREFTER vaelger forfra - ikke dette.
function mistetFejl(bane) {
  const laas = bane.laas;
  bane.laas = null;
  bane.laastForbindelse = null;
  bane.laasGen++;
  const tabt = laas.conn && laas.conn.instance === laas.instans ? laas.conn : { instance: laas.instans, profile: null };
  const fejl = profilFejl(bane, 'profile-disconnected', { lost: { profile: tabt.profile ?? null, instance: laas.instans } }, bane.remote
    // 7.3 (L22 «Tab af … profilbinding invaliderer bindingen»): Remote-bindingen er slut; intet nyt valg i denne session.
    ? `The Chrome profile this Remote session was bound to (${beskrivInstallation(laas.instans ? tabt : null)}) is no longer connected: ` +
      'its Chrome profile or Chrome may have closed, or the extension reloaded. Nothing was sent, and the server did not move to another ' +
      'installation. The Remote binding has ended for this session: every later call in it answers profile-disconnected and sends ' +
      'nothing, also if the profile comes back. Start a new Remote session to drive it again.'
    : `The Browser MCP installation this chat was driving (${beskrivInstallation(laas.instans ? tabt : null)}) is no longer ` +
    'connected: its Chrome profile or Chrome may have closed, or the extension reloaded. Nothing was sent, and the server ' +
    'did not move to another installation on its own. ' +
    (laas.instans === null ? 'An extension from before 1.31 cannot be recognised when it reconnects. ' : '') +
    // R2: en partition, der foelger chattens installation, leder efter den igen - den vaelger ikke en anden.
    (bane.foelger && standardBane.laas?.instans
      ? 'Calling again looks for the installation this chat drives again (this partition follows it, and does not pick another one)'
      : 'Calling again picks an installation anew' + (bane.vaelger ? ` by BROWSER_MCP_PROFILE ("${bane.vaelger}")` : '') +
    // 1.35 (#58): uden profil vaelger serveren kun selv, naar hoejst én navngiven installation er forbundet - paa enhver bane,
    // ogsaa en partition uden profile (141a8b8; R2: noten betingede stadig paa standardbanen og lovede et nyt valg).
    (!bane.vaelger
      ? ' (with more than one installation with a profile name connected, it answers profile-not-chosen instead and sends nothing)'
      : '')) +
    '; tabs opened before are not in another installation. connected lists what is connected now.');
  if (bane.remote) bane.remoteBrudt = fejl.svar;
  bane.sidsteMistet = fejl.svar;
  return fejl;
}

function ingenProfilFejl(bane) {
  const live = liveConnections(bane).filter((c) => c.harHilst);
  if (live.length && live.every((c) => !c.instance)) {
    return profilFejl(bane, 'profile-routing-unsupported', { profile: bane.vaelger },
      'BROWSER_MCP_PROFILE is set, but every connected extension is older than 1.31 and reports no profile name, so the ' +
      'server cannot choose by it. Nothing was sent. Update the extension, or remove BROWSER_MCP_PROFILE. ' +
      'Store approval, Chrome download and activation are separate steps; reloading cannot fetch an unapproved version. ' +
      'Update steps: https://github.com/agent360dev/browser-mcp/blob/main/README.md#keeping-it-updated');
  }
  return profilFejl(bane, 'profile-not-connected', { profile: bane.vaelger },
    `No connected Browser MCP installation has the profile name "${bane.vaelger}" (BROWSER_MCP_PROFILE). Nothing was sent. ` +
    'Check that Chrome is open in that profile and that the name in the extension popup ("This Chrome profile") is exactly ' +
    'the same. connected lists what this server can see; an extension before 1.31 reports no name.');
}

let cmdId = 0;
let lastActivity = Date.now();
// Ét kort for ALLE baner: id -> { id, bane, conn, timer, resolve, reject }. Id'erne er faelles, saa et id aldrig peger paa
// to kald, og svaret tjekkes mod `conn` - den forbindelse kaldet blev sendt til (se 'message' i createWSS).
const pending = new Map();

// Timers hoisted to module scope so gracefulShutdown can clear them deterministically.
// (Hjerteslaget bor paa banen - bane.heartbeat.)
let parentCheck = null;
let tomgangsvagt = null;

// ── 4-timers-tomgangen bor paa modul-niveau, ikke i hjerteslaget ────────────
//
// FUNDET AF REVIEW 7/9. Tjekket laa INDE i `heartbeat`, som kun findes mens serveren
// har en port - og som `frigivPort` rydder. Da porten blev doven, betoed det at en
// proces der ALDRIG binder (en chat der ikke roerer browseren) heller aldrig faar
// sin tomgang tjekket. Det var den eneste vej hvor en browser-inaktiv server gav sine
// ~35 MB tilbage; med mange samtidige chats er det maalbart. Nu koerer vagten altid.
//
// 1.35 (#99): graensen er en kontakt, BROWSER_MCP_IDLE_TIMEOUT_HOURS. Den kan saettes LAENGERE
// eller helt FRA (0), aldrig under 2 timer: en kort graense ville lade en aaben chat miste
// browseren permanent - vaerre end en port der staar optaget lidt for laenge. Reglerne staar i
// `tomgangMs` i vagt.js, som `vagter.test.mjs` koerer direkte; her bor kun timeren, og den
// saettes slet ikke op, naar tomgangen er slaaet fra (ellers ville 0 betyde «gaa straks»).
const TOMGANG_MS = tomgangMs(process.env.BROWSER_MCP_IDLE_TIMEOUT_HOURS, (m) => process.stderr.write(`[MCP] ${m}\n`));
function tomgangTjek() {
  if (TOMGANG_MS > 0 && Date.now() - lastActivity > TOMGANG_MS) {
    gracefulShutdown(`Idle timeout (${TOMGANG_MS / 3600000}h)`);
  }
}
if (TOMGANG_MS > 0) tomgangsvagt = setInterval(tomgangTjek, 60000);

// ── WebSocket Server ───────────────────────────────────────────────────────

function createWSS(bane, port = BASE_PORT) {
  const server = new WebSocketServer({
    host: '127.0.0.1',
    port,
    // Afvis allerede i HAANDTRYKKET, ikke efter. MAALT 23/8: lukkede vi foerst
    // forbindelsen inde i 'connection', naaede den fremmede at faa en aaben socket
    // (og et 101-svar) foer den blev smidt ud. Med verifyClient faar den 401 og
    // ingen socket overhovedet.
    //
    // Chrome saetter ALTID Origin: chrome-extension://<32 tegn> paa en WebSocket fra
    // en udvidelse - verificeret mod den koerende. Alt andet er per definition ikke
    // en udvidelse, saa gaten koster aegte brugere ingenting.
    verifyClient: ({ origin }, godkend) => {
      if (/^chrome-extension:\/\/[a-p]{32}$/.test(origin || '')) return godkend(true);
      process.stderr.write(
        `[MCP] Afviser opkobling uden gyldig chrome-extension-Origin` +
        `${origin ? ` (fik "${String(origin).slice(0, 60)}")` : ' (ingen Origin-header)'}\n`,
      );
      godkend(false, 401, 'only chrome extensions may connect');
    },
  });
  bane.wss = server;

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      if (port < MAX_PORT) {
        process.stderr.write(`[MCP] Port ${port} in use, trying ${port + 1}...\n`);
        createWSS(bane, port + 1);
      } else {
          // MAALT 22/8: her stod KUN denne stderr-linje. Ingen laeser stderr fra en
          // MCP-server, saa udtoemte porte var en helt tavs fejl. Hvert vaerktoejskald
          // fejlede bagefter med "extension not connected" - en tekst der oven i koebet
          // siger at serveren koerer og sender brugeren til Chrome Web Store. Begge dele
          // er forkerte naar sandheden er at vi aldrig fik en port. Flaget laeses i
          // sendToExtension, saa agenten kan give brugeren den rigtige forklaring.
          bane.alleePorteOptaget = true;
        process.stderr.write(`[MCP] All ports ${BASE_PORT}-${MAX_PORT} in use. Cannot start.\n`);
        loesPortLoefte(bane, false);
      }
    } else {
      // FUNDET AF REVIEW 7/9. Her stod KUN stderr-linjen. Foer porten blev doven, var
      // det harmloest: en opstartsfejl man kunne se i loggen. Nu venter `sikrePort()`
      // paa et loefte der aldrig blev indfriet - og `sendToExtension` goer
      // `await sikrePort()` UDEN timeout. Enhver anden bind-fejl end EADDRINUSE
      // (EACCES paa en privilegeret port, EADDRNOTAVAIL, en restriktiv firewall)
      // ville derfor faa hvert eneste browser-kald til at haenge tavst for evigt.
      // At haenge uden besked er vaerre end den fejl vi rettede.
      bane.bindFejl = err.message;
      process.stderr.write(`[MCP] WebSocket error: ${err.message}\n`);
      loesPortLoefte(bane, false);
    }
  });

  server.on('connection', (ws, req) => {
    // WebSocket-handshaket fra en udvidelse baerer Origin: chrome-extension://<id>.
    // Den identificerer afsenderen UDEN at udvidelsen behoever at kende haandtrykket,
    // saa en konflikt mellem to indlaeste udvidelser kan opdages ogsaa naar begge er
    // gamle udgaver - hvilket er praecis den situation konflikten opstaar i.
    // Maalt 21/8: to distinkte origins ringede op til hver eneste server.
    const origin = req?.headers?.origin || '';
    const fraOrigin = /^chrome-extension:\/\/([a-p]{32})$/.exec(origin)?.[1] || null;

    // ── Kun Chrome-udvidelser lukkes ind (MAALT 23/8) ─────────────────────────
    //
    // Reproduceret med en raa WebSocket-klient mod en aegte server: en klient der
    // simpelthen UDELOD Origin-headeren blev accepteret, vandt rollen som aktiv
    // udvidelse med `hello version 99.0.0`, fik `browser_get_cookies` leveret, og
    // kunne lukke serveren med `terminate`. Alle tre trin lykkedes.
    //
    // Serveren lytter kun paa 127.0.0.1, saa angriberen skal koere lokalt - men det
    // goer enhver anden app og ethvert npm-postinstall-script. Og hvad den kan er
    // ikke smaating: laese alt agenten sender til browseren (kodeord fra ask_user,
    // cookies, sidetekst), fodre agenten med opdigtet sideindhold, og slukke
    // browser-adgangen i alle aabne chats.
    //
    // Chrome saetter ALTID `Origin: chrome-extension://<id>` paa en WebSocket fra en
    // udvidelse - verificeret mod den koerende udvidelse. En manglende header er
    // derfor ikke en aeldre udgave; det er noget andet end en udvidelse.
    if (!fraOrigin) {
      process.stderr.write(
        "[MCP] Afviser forbindelse uden gyldig chrome-extension-Origin" +
        (origin ? ` (fik "${origin.slice(0, 60)}")` : " (ingen Origin-header)") + "\n",
      );
      try { ws.close(1008, "only chrome extensions may connect"); } catch {}
      return;
    }

    // Noedudgang naar flere udvidelser er indlaest og brugeren ikke kan eller vil
    // slaa dem fra: BROWSER_MCP_EXTENSION_ID=<id> binder serveren til én bestemt.
    // Uden den er valget vilkaarligt naar ingen af dem oplyser en version.
    if (PINNET_UDVIDELSE && fraOrigin && fraOrigin !== PINNET_UDVIDELSE) {
      process.stderr.write(`[MCP] Afviser udvidelse ${fraOrigin} - bundet til ${PINNET_UDVIDELSE}\n`);
      bane.sidsteAfvisning = { grund: 'not the pinned extension', kode: 1008, tid: Date.now() };   // #159 (fund 4)
      try { ws.close(1008, 'not the pinned extension'); } catch {}
      return;
    }

    const conn = { ws, seq: ++connSeq, extensionId: fraOrigin, version: null, name: null,
      harHilst: false, helloId: null, since: Date.now(), instance: null, profile: null, batchSafe: false, parring: null };
    bane.connections.add(conn);
    // En nytilkommen udvidelse maa gerne komme i betragtning igen, saa laenge ingen kommando er sendt. Er der sendt én, er
    // banen laast til installationen (bane.laas), og den afgoer valget i activeConnection - saa nulstillingen er altid sikker.
    // (R115: her stod `if (!harSendtKommando)`; flaget var en kopi af laasen og er fjernet.)
    bane.laastForbindelse = null;
    process.stderr.write(`[MCP] Chrome extension connected on port ${port}${fraOrigin ? ` (${fraOrigin})` : ''}\n`);
    advarOmKonflikt(conn, bane);

    // If extension files were copied from npm, request a reload
    // R123 (Astra, MAALT): kun paa en bane, der kan bruges. Kom foerste forbindelse til en partition under oprettelse, gik
    // reload-kaldet uden om baneForKald; opgav new, bandt det den opgivne partitions port igen og sendte. Opdateringen
    // gemmes saa til naeste forbindelse paa en bane, der kan bruges - ogsaa hvis banen er lukket, foer sekundet er gaaet.
    if (process.env.BROWSER_MCP_EXTENSION_UPDATED === '1' && baneKanBruges(bane)) {
      process.env.BROWSER_MCP_EXTENSION_UPDATED = '';
      process.stderr.write('[MCP] Extension files updated - triggering auto-reload\n');
      const proevGenindlaes = () => {
        // #188 (R4): genindlaesningen sendes kun, naar en BEVIST forbindelse kan tage den. Ellers (ingen kan det endnu, eller kun en
        // uparret eller gammel staar der) venter opdateringen paa naeste forbindelse, og serverens eget arbejde udsteder aldrig en
        // parringskode: det goer kun et agentkald.
        if (baneKanBruges(bane) && activeConnection(bane)) { sendToExtension('reload_extension', {}, 5000, bane, true).catch(() => {}); return; }
        // Review af deltaet (2/12, fund 2): en udvidelse fra foer 1.28 hilser aldrig og kan foerst bruges, naar hilsefristen (parring.js
        // HILSEN_FRIST_MS) er gaaet. Efter 1 s er den endnu ikke meldt, og med kun den ene udvidelse kommer der ingen «naeste forbindelse».
        // Spoerg derfor igen hvert halve sekund, saa laenge den samme forbindelse er aaben og ikke har meldt sig - hoejst til fristen.
        // En 1.35-hilsen saetter `parring` (ikke harHilst): den er meldt og venter paa sin parring, saa den spoerges ikke igen.
        if (baneKanBruges(bane) && bane.connections.has(conn) && !conn.parring && !parring.harMeldtSig(conn)) {
          setTimeout(proevGenindlaes, 500);
          return;
        }
        process.env.BROWSER_MCP_EXTENSION_UPDATED = '1';
      };
      setTimeout(proevGenindlaes, 1000);
    }

    // 1.35 (#188, del 2a): beskederne gaar foerst gennem parringens haandtryk (parring.modtag). En forbindelse, der ikke har sagt
    // `pairing: 1`, faar sin besked straks videre hertil (en gammel udvidelse, uaendret); en, der har, faar kun haandtrykkets
    // beskeder igennem, indtil den har bevist noeglen - og saa de gamle (fuld hilsen, aftryk, svar) bagefter.
    // `aktivVedModtagelse`: var afsenderen den aktive forbindelse, DA beskeden kom (kun udregnet for terminate, se ws.on('message')).
    const gammelBesked = (msg, aktivVedModtagelse = false) => {
      // Identitets-haandtryk fra offscreen-dokumentet (v1.28+).
      if (msg.type === 'hello') {
        // 1.31 (S2): en ny hilsen paa en sokkel, der allerede har hilst, er en OMDOEBNING (popuppen). Kun betegnelsen
        // opdateres; et andet installations-id paa samme sokkel ignoreres og logges - id'et er sat for soklens levetid.
        if (conn.harHilst) {
          const nyInstans = gyldigInstans(msg.instance);
          if (nyInstans !== conn.instance) {
            process.stderr.write(`[MCP] Ignored a change of installation id on an open connection (${conn.instance || 'none'} -> ${nyInstans || 'none'})\n`);
          }
          conn.profile = gyldigProfil(msg.profile);
          return;
        }
        // MAALT 23/8: her stod `conn.extensionId = msg.extensionId` - altsaa lod
        // haandtrykket afsenderen OVERSKRIVE sin egen identitet med hvad som helst.
        // Origin-headeren er den eneste kilde Chrome selv saetter og som afsenderen
        // ikke kan forfalske, saa den vinder. Beskedens id gemmes separat: stemmer de
        // ikke overens, er noget galt, og saa maa forbindelsen ikke lukke serveren ned.
        conn.helloId = typeof msg.extensionId === 'string' ? msg.extensionId : null;
        conn.harHilst = true;
        if (conn.helloId && conn.helloId !== conn.extensionId) {
          process.stderr.write(
            `[MCP] Handshake reports ${conn.helloId} but Origin says ${conn.extensionId} - ` +
            'bruger Origin\n',
          );
        }
        conn.version = typeof msg.version === 'string' ? msg.version : null;
        // R190 (Opus): evnen, ikke nummeret - en 1.33-udvidelse fra grenen hedder 1.31.0, til --prepare haever manifestet.
        conn.dialogVaern = msg.dialog_leave_page === true;
        // #90 (1.36): evnen til at lade en confirm/prompt staa, naar action mangler. Uden den sendes intet handle_dialog uden action.
        conn.dialogHandling = msg.dialog_action_required === true;
        // 1.35 (browser_batch, §6.3): evnen, ikke nummeret. Kun en udvidelse, der har pausen («Stop all agents») og dialogvagten,
        // melder batch_safe: true; en batch hviler paa dem, og uden dem afviser serveren browser_batch. Sat af den FOERSTE hilsen.
        conn.batchSafe = msg.batch_safe === true;
        // #133: evnen til at optage (browser_recording). Uden den afviser serveren start, foer noget optages.
        conn.optagelse = msg.recording === true;
        conn.optagelseBilleder = msg.recording_frames === true;   // 10.17: mode "frames"; en aeldre udvidelse ville optage en video
        conn.name = typeof msg.name === 'string' ? msg.name : null;
        // Fingeraftryk af udvidelsens egen background.js (plan 1.10 / R2): versionsnummeret siger ikke hvilken KODE der
        // koerer. Udgivelsens flowtest sammenligner det med repoets fil, saa en gammel kopi med samme nummer ikke kan
        // passere som kandidaten.
        conn.kode = typeof msg.kode === 'string' ? msg.kode : null;
        conn.instance = gyldigInstans(msg.instance);
        conn.profile = gyldigProfil(msg.profile);
        // R115 (Astra 2): blev forbindelsen valgt og laast, foer dens foerste hilsen kom, blev laasen sat uden instans
        // (som for en udvidelse fra foer 1.31). Den foerste hilsen fra NETOP den forbindelse faerdiggoer bindingen; senere
        // hilsner kan ikke skifte den (se grenen for conn.harHilst ovenfor).
        if (bane.laas && bane.laas.conn === conn && bane.laas.instans === null && conn.instance) bane.laas.instans = conn.instance;
        advarOmKonflikt(conn, bane);
        return;
      }

      // Aftrykket eftersendes, hvis udvidelsen ikke havde beregnet det da den hilste. MAALT 12/9 af Astra: en frist paa
      // 1 s i udvidelsen gjorde et langsomt aftryk til `null`, og gaten afviste sin egen kandidat. Nu venter hilsenen
      // ikke, og aftrykket kommer naar det er klart.
      if (msg.type === 'kode') {
        if (typeof msg.kode === 'string') conn.kode = msg.kode;
        return;
      }

      if (msg.type === 'terminate') {
          // terminate lukker serveren for ALLE chats paa porten, saa den har to gates.
          //
          // Om id-sammenligningen: ORIGIN er autoriteten - Chrome saetter den, og
          // afsenderen kan ikke forfalske den. Haandtrykkets id er kun et ekstra
          // signal. MAALT 23/8 mod den AEGTE udvidelse: den sender hello med id null,
          // fordi chrome.runtime.getManifest() kan fejle i offscreen-dokumentet.
          // Kraevede vi lighed ubetinget, kunne en HELT legitim udvidelse aldrig lukke
          // sin session ned - en fejl jeg selv indfoerte samme aften. Derfor: et id der
          // MANGLER er fint (Origin har allerede bevist hvem det er), mens et id der er
          // TIL STEDE og peger et ANDET sted afvises.
          //
          // 1) Afsenderen skal have sendt et hello der stemmer med sin egen Origin.
          //    MAALT 23/8: uden den kunne en forbindelse der lige havde vundet rollen
          //    som aktiv slukke browser-adgangen med én besked.
          // 2) Afsenderen skal VAERE den aktive. Uden den kunne en gammel sidelaebende
          //    kopi, der lukkede sin sidste fane, rive serveren vaek under den
          //    udvidelse der reelt loeste opgaven.
          if (!conn.harHilst || (conn.helloId && conn.helloId !== conn.extensionId)) {
          process.stderr.write('[MCP] terminate ignored - no valid handshake\n');
          return;
          }
        // #188 (raekke 188): er soklen allerede CLOSING, gaelder svaret fra modtagelsen (ws.on('message')): activeConnection ser kun aabne.
        if (conn.ws.readyState === 1 ? activeConnection(bane) !== conn : !aktivVedModtagelse) {
          process.stderr.write('[MCP] terminate ignoreret - kom fra en inaktiv udvidelses-forbindelse\n');
          return;
        }
        // AENDRET 7/9: her stod `gracefulShutdown`. En chat der var faerdig med browseren
        // mistede altsaa browseren HELT - og porten blev alligevel hverken frigivet hurtigt
        // nok til andre (processen doede foerst efter oprydning) eller genvundet af chatten
        // selv. Nu slippes kun porten; naeste browser-kald tager en ny (se sikrePort).
        frigivPort(bane, 'udvidelsen meldte: sidste fane lukket');
        return;
      }

      // #133 (B2): en optagelses data skubbes af udvidelsen. Kun den forbindelse, start blev sendt til, for en optagelse, serveren
      // har registreret, med seq praecis én hoejere og under loftet (optagelse.js); alt andet smides vaek og logges. Det gaelder ogsaa
      // en gammel, uparret udvidelse, som parring.modtag sender lige igennem.
      if (msg.type === 'recording_data') {
        optagelser.modtag(conn, msg);
        return;
      }
      // 1.37 (row 2.5c): a download's pieces come the same way, and are held to the same rules (download.js): only from the connection the
      // command went to, for a download this server registered, with seq exactly one higher and under the cap.
      if (msg.type === 'download_data') {
        downloads.modtag(conn, msg);
        return;
      }

      const { id, result, error } = msg;
      const p = pending.get(id);
      if (!p) return;
      // ⛔ Kun den forbindelse kommandoen blev sendt til maa besvare den. Uden dette kunne
      // enhver sokkel paa broen gaette et id og forfalske svaret - ogsaa en uparret.
      // 1.31 (S1a): tjekket er STRENGT - uden `p.conn &&`. Et kald uden en bundet forbindelse kan ingen besvare, saa en
      // fremtidig vej, der glemmer at binde, fejler lukket i stedet for at tage imod svar fra enhver sokkel (R106).
      if (p.conn !== conn) {
        process.stderr.write(
          `[MCP] Ignored a reply to command ${id} from a connection it was not sent to.\n`);
        return;
      }
      pending.delete(id);
      clearTimeout(p.timer);
      if (error) {
        const fejl = new Error(error);
        // 1.37 (row 2.4): a wall answered as an error carries the tab it was on, and which extension answered.
        if (msg.tab_id !== undefined) { fejl.tab_id = msg.tab_id; fejl.url = msg.url; fejl.extensionId = p.conn && p.conn.extensionId; }
        p.reject(fejl);
      }
      else if (p.forsegl) aabnForseglet(conn, id, result).then(p.resolve, p.reject);   // 1.37 (row 9.5): a value comes back sealed, and is opened here
      else p.resolve(result);
    };

    ws.on('message', (data) => {
      let msg;
      try { msg = JSON.parse(data.toString()); } catch { return; }
      // 26/9: `null` er gyldig JSON, og `null.type` kastede inde i lytteren - serveren doede af fire
      // tegn fra en sokkel der aldrig hilste. Kun objekter er beskeder.
      if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return;
      // #188 (raekke 188): udvidelsen sender terminate og kalder straks ws.close(), og beskeden staar i koeen (parring.modtag), til
      // lukkerammen har gjort soklen CLOSING. En CLOSING sokkel er ikke aaben, og activeConnection ser kun aabne: den var aldrig den
      // aktive, og terminate blev smidt vaek, saa porten aldrig blev sluppet. Derfor stilles «er afsenderen den aktive?» for terminate
      // HER, mens soklen er aaben; terminate-grenen bruger svaret, naar soklen er lukket (aaben: spoergsmaalet nu, som foer). En
      // uparret forbindelse er ikke aktiv, og parring.js lader kun en BEVIST forbindelses besked komme hertil efter lukningen.
      // Spoergsmaalet stilles KUN for en bevist forbindelse: activeConnection VAELGER ogsaa (den laaser banens forbindelse), og et
      // program, der ikke har bevist noeglen, maa ikke kunne udloese det valg ved at sende `terminate`.
      const aktivVedModtagelse = msg.type === 'terminate' && parring.erBevist(conn) ? activeConnection(bane) === conn : false;
      parring.modtag(conn, msg, port, (m) => gammelBesked(m, aktivVedModtagelse));
    });

    // ── En doed socket skal AFVISE de kald der var undervejs (MAALT 23/8) ──────
    // Foer roerte close-handleren ikke `pending`. Maalt: en socket der doede 300 ms
    // inde i et kald gav foerst svar efter 30.011 ms - og med den FORKERTE
    // forklaring, "kommandoen tog for lang tid". For extract_list er timeouten 180
    // sekunder, altsaa tre minutters tavshed hvor sandheden var kendt med det samme.
    const afvisVentende = (grund) => {
      // ⛔ MAALT 1/10 af Astra: siden svarbindingen maa KUN den forbindelse et kald blev sendt til besvare det.
      // Doer DEN, kan ingen anden svare - ogsaa selv om en anden udvidelse stadig lever. Foer sprang vi over saa laenge
      // NOGEN levede, og kaldet ventede til sin frist (30 s, 180 s for extract_list) med en forkert forklaring.
      // Kald sendt til ANDRE forbindelser roeres ikke: et normalt skift mellem to udvidelser afbryder dem ikke.
      const mine = [...pending].filter(([, p]) => p.conn === conn);
      if (!mine.length) return;
      const antal = mine.length;
      for (const [id, p] of mine) {
        clearTimeout(p.timer);
        pending.delete(id);
        // R122 (Opus): blev forbindelsen lukket, fordi partitionen blev lukket, er det svaret - ikke «start Chrome igen».
        if (p.bane && p.bane.lukket) {
          p.reject(new ProfilFejl({ ok: false, error: 'partition-closed', sent: true, partition: p.bane.navn,
            note: `Partition ${p.bane.navn} was closed while this command was running. The command was sent and may have ` +
              'been carried out. Whether the partition\'s tabs were closed is in close\'s answer (tabs_closed). Ids are not reused ' +
              'while this server runs.' }));
          continue;
        }
        p.reject(new Error(
          `The connection to the Chrome extension disappeared while the command was running (${grund}). ` +
          'The command may have been carried out in the browser - check the state before you ' +
          'try again. If the extension is disabled or Chrome is closed, start it and begin again.',
        ));
      }
      process.stderr.write(`[MCP] ${antal} ventende kald afvist - ${grund}\n`);
    };

    // MAALT 23/8: der fandtes INGEN error-handler. Et ugyldigt WebSocket-frame (fx
    // RSV1 sat) faar 'ws' til at emitte 'error' paa socketen, og en uhaandteret
    // 'error' paa en EventEmitter kaster og draeber hele processen - altsaa alle
    // chats paa den port. Tre linjer lukker det.
    ws.on('error', (e) => {
      process.stderr.write(`[MCP] WebSocket-fejl paa forbindelsen: ${e?.message || e}\n`);
      try { ws.close(); } catch {}
    });

    ws.on('close', () => {
      bane.connections.delete(conn);
      parring.lukket(conn);
      // Codex fund 12 (7.3 L22 «Tab af … profilbinding invaliderer bindingen»): lukker den forbindelse, en Remote-session er bundet til,
      // er bindingen brudt nu og for altid - ikke foerst, naar et senere kald naar mistetFejl. Ellers tog naeste kald samme installation
      // op igen paa en ny forbindelse (Chrome genstartet mellem to kald). Lokalt (uden `remote`) aendres intet.
      if (bane.remote && !bane.remoteBrudt && bane.laas && bane.laas.conn === conn) mistetFejl(bane);
      // #159 (fund 4): lukkede SERVEREN forbindelsen som afvist (parring.js luk), huskes grunden, saa et kald, der ikke finder nogen aaben
      // udvidelse, kan sige at en var der. Kun serverens egne lukninger: en udvidelse, der selv gaar, efterlader intet.
      if (conn.afvist) bane.sidsteAfvisning = { ...conn.afvist, tid: Date.now() };
      afvisVentende('the extension disconnected');
      optagelser.forbindelseLukket(conn);   // #133: optagelsen slutter med connection-closed, filen lukkes ved sidste hele fragment
      downloads.forbindelseLukket(conn);    // 1.37 (row 2.5c): a half file is thrown away
      process.stderr.write(`[MCP] Chrome extension disconnected (${liveConnections(bane).length} tilbage)\n`);
      // R62 (Opus, maalt mod den aegte server): efter en lukning og en ny forbindelse tav stderr, fordi den samme tekst var
      // skrevet foer. Og lukkede den forbindelse serveren STYREDE, gik kommandoerne stille videre til en anden profil.
      if (!forbindelsesAdvarsel(bane)) bane.sidsteProfilAdvarsel = '';
    });
  });

  server.on('listening', () => {
    bane.activePort = port;
    bane.portBundetTid = Date.now();
    process.stderr.write(`[MCP] WebSocket server listening on ws://127.0.0.1:${port}\n`);
    loesPortLoefte(bane, true);
  });

  // Heartbeat (the idle exit lives at module scope, see tomgangTjek) - on the bane so gracefulShutdown can clear it
  // Ryddes foerst: porten kan bindes flere gange i samme proces (se sikrePort), og uden
  // det her ville hver ny binding efterlade en ekstra timer der aldrig blev stoppet.
  if (bane.heartbeat) clearInterval(bane.heartbeat);
  bane.heartbeat = setInterval(() => {
    for (const c of aabneForbindelser(bane)) c.ws.ping();   // ogsaa de uparrede: de venter paa en kode
  }, 20000);
}

// ── Porten tages ved BRUG, ikke ved opstart ─────────────────────────────────
//
// MAALT 7/9-2026 paa Gustavs maskine: 37 koerende servere, 20 porte i spaendet, 17 chats
// helt uden browser. Hver Claude Code-chat starter en server ved opstart - ogsaa de mange
// chats der aldrig roerer browseren - og her stod `createWSS()` paa modul-niveau. Porten
// blev altsaa reserveret af en chat der maaske aldrig fik brug for den, og holdt indtil
// chatten doede eller 4-timers-tomgangen udloeb.
//
// Konsekvensen var ensidigt slem: chat nr. 21 fik `alleePorteOptaget = true` ÉN gang og
// proevede aldrig igen - dens browser var doed hele chattens levetid, selv naar en port
// blev fri et minut senere.
//
// Nu bindes porten foerste gang et vaerktoej faktisk skal bruge udvidelsen, og HVERT kald
// proever igen hvis det forrige ikke fik en. Udvidelsen genscanner hele spaendet hvert
// 2. sekund (offscreen.js), saa en port der aabnes sent bliver fundet af sig selv.
//
// Bemaerk hvorfor det ikke er en 5-minutters timer der draeber processen: en chat der
// foerst skal bruge browseren efter en halv time ville saa staa uden. Processen lever
// videre - det er kun PORTEN der ikke holdes reserveret til noget der ikke sker.
// (Loeftet og dets resolver bor paa banen - bane.portResolver, bane.bindLoefte.)
function loesPortLoefte(bane, fik) {
  if (!bane.portResolver) return;
  const r = bane.portResolver;
  bane.portResolver = null;
  bane.bindLoefte = null;
  r(fik);
}

// Slip porten, men BLIV I LIVE. Forskellen er hele pointen: lukkede vi processen ned,
// ville en chat der er faerdig med browseren kl. 10 og skal bruge den igen kl. 10:40 staa
// uden. Processen koster ~35 MB og ingen port; det er porten der er den knappe ressource.
//
// ⛔ RETTET 21/9: her stod ogsaa «og Claude Code genstarter ikke en MCP-server midt i en
// samtale». Det er FALSK, og paastanden har baaret et argument i flere maaneder. Maalt i
// klientens egne MCP-logger: 294 tomgangslukninger, og i de 45 tilfaelde hvor der kom et
// vaerktoejskald bagefter, lykkedes 44. Sekvensen er hver gang «connection closed» ->
// «cleared connection cache for reconnection» -> «starting connection» -> kaldet virker.
// Klienten genstarter altsaa. Argumentet for at blive i live staar stadig - en genstart
// koster tid og en ny session - men det maa hvile paa det, ikke paa en paastand ingen
// havde maalt.
function frigivPort(bane, grund) {
  if (bane.activePort === null) return;
  process.stderr.write(`[MCP] frigiver port ${bane.activePort} - ${grund}\n`);
  if (bane.heartbeat) { clearInterval(bane.heartbeat); bane.heartbeat = null; }
  const gammel = bane.wss;
  bane.wss = null;
  bane.activePort = null;
  bane.laastForbindelse = null;           // naeste binding vaelger forbindelse forfra
  // 1.31 (S3): men en laas til en INSTALLATION overlever: chatten er den samme, og naeste binding venter paa samme
  // installation i stedet for at tage en anden profil. En udvidelse fra foer 1.31 kan ikke genkendes, saa dens laas slippes
  // (som i 1.30.2) - porten blev sluppet, fordi dens sidste fane lukkede, ikke fordi forbindelsen forsvandt.
  if (bane.laas && bane.laas.instans === null) bane.laas = null;
  for (const c of bane.connections) { try { c.ws.close(); } catch {} }
  bane.connections.clear();
  try { gammel?.close(); } catch {}
}

function sikrePort(bane = standardBane) {
  if (bane.activePort !== null) return Promise.resolve(true);
  if (bane.bindLoefte) return bane.bindLoefte;              // en binding er allerede i gang
  bane.alleePorteOptaget = false;                      // hvert forsoeg starter paa en frisk
  bane.bindFejl = null;
  bane.portBundetTid = 0;   // nulstilles her; saettes naar 'listening' faktisk kommer
  const bindLoefte = bane.bindLoefte = new Promise((res) => { bane.portResolver = res; });
  // Vagthund. F8 var ét konkret hul hvor loeftet aldrig blev indfriet; det her lukker
  // KLASSEN. Emitter en fremtidig fejlsti hverken 'listening' eller 'error', svarer
  // kaldet nu med en fejl i stedet for at haenge tavst for evigt. 10 s er rigeligt:
  // en loopback-binding tager millisekunder, og hele spaendet naas paa under ét.
  const vagthund = setTimeout(() => {
    if (!bane.portResolver) return;
    bane.bindFejl = bane.bindFejl || 'the bind did not answer within 10 seconds';
    process.stderr.write('[MCP] port-bindingen svarede aldrig - opgiver dette forsoeg\n');
    loesPortLoefte(bane, false);
  }, 10000);
  bindLoefte.finally(() => clearTimeout(vagthund));
  createWSS(bane);
  return bindLoefte;
}

// ── Send command to extension ───────────────────────────────────────────────

// `udenKode`: kun serverens egne, interne kald (auto-genindlaesningen) - de maa aldrig faa en parringskode udstedt (R4).
function sendToExtension(method, params = {}, timeoutMs = 30000, bane = standardBane, udenKode = false) {
  return sendTilBane(bane, method, params, timeoutMs, 5, false, null, null, false, udenKode);
}

// R115 (Opus 1, MAALT i Chrome 7/20): porten bindes foerst ved chattens foerste kald, og udvidelserne skanner hver for sig
// hvert 2. sekund. Blev der laast til den foerste kandidat, der var forbundet, naaede en anden profil med samme betegnelse
// (eller en kopi) ikke at blive set - og chatten koerte stille i den profil, der forbandt foerst. Foerste valg venter derfor,
// til porten har vaeret aaben i ét skanningsinterval plus en margen. (`let`: model-proeverne korter den.)
let FOERSTE_VALG_MS = 2500;

// Vaerktoejskaldets standardfrist hos serveren (udvidelsens SERVER_FRIST_MS i background.js er den samme). `let` + miljoe:
// proever, der starter den aegte server, korter den med BROWSER_MCP_TEST_CALL_TIMEOUT_MS; kun et positivt tal tages.
function proeveFrist(navn, standard) {
  const v = Number(process.env[navn]);
  return Number.isFinite(v) && v > 0 ? v : standard;
}
let KALD_FRIST_MS = proeveFrist('BROWSER_MCP_TEST_CALL_TIMEOUT_MS', 30000);
// #159 (fund 4): saa laenge efter en afvisning siger svaret «an extension connected but was refused» i stedet for «not connected». En afvist
// udvidelse forbinder igen hvert par sekunder; er den ikke kommet igen inden for vinduet, er den forsvundet, og saa er det en anden sag.
const AFVIST_VINDUE_MS = proeveFrist('BROWSER_MCP_TEST_REFUSED_WINDOW_MS', 60000);

// R137 (maalt 19/10, ogsaa paa 1.30.3): paa en side med 50-200 navigationer i sekundet lammes Chromes browsertraad. Udvidelsen
// svarer agentkodens to vaerktoejer til tiden (budgettet SERVER_FRIST_MS - SVARETS_HJEMREJSE_MS = 29,5 s efter at den modtog
// kaldet), men svaret naaede ikke serveren inden dens 30 s, og agenten fik «Command timed out», som ikke siger, om koden kan
// have koert. Serveren venter derfor margenen laengere paa netop de to, saa udvidelsens sande svar (call-timeout med sent, eller
// «MAY already have run») naar frem. Udvidelsens budget er uaendret. Fyrer serverens ur alligevel, svares der struktureret
// (no-answer, sent:'unknown') - se sendTilBane. (`let` + miljoe som KALD_FRIST_MS: BROWSER_MCP_TEST_AGENTCODE_MARGIN_MS.)
let AGENTKODE_MARGEN_MS = proeveFrist('BROWSER_MCP_TEST_AGENTCODE_MARGIN_MS', 15000);
const AGENTKODE_SERVER = new Set(['execute_script', 'select_frame']);

// 1.35 (browser_batch): hvor laenge en batch venter paa, at udvidelsen paa banen har forbundet og hilst, foer den afvises uden at
// sende noget. Samme maade som det foerste kald paa en bane (porten bindes, udvidelsen skanner hvert 2. sekund). (`let` + miljoe: proever.)
let BATCH_FORBINDELSE_MS = proeveFrist('BROWSER_MCP_TEST_BATCH_CONNECT_MS', 12000);
const BATCH_FRA = '1.35.0';   // den foerste udvidelse, der melder batch_safe (pausen og dialogvagten); nummeret staar kun i teksten

// R121 (Astra, MAALT i model): close stoppede ikke et kald, der ventede paa forbindelse. Naar installationen kom tilbage, bandt
// kaldet den lukkede partitions port igen og sendte sin kommando - efter at close havde svaret port_released: true. Et kald paa
// en lukket bane stoppes derfor ved indgangen (foer porten bindes) og efter hver ventetid (foer det sendes). Var lukningen
// allerede faerdig, da en binding, kaldet startede, blev faerdig, slippes porten her: lukPartition kunne ikke slippe en port,
// der endnu ikke var aaben. Lukningens egne kald (fanerne lukkes gennem partitionens forbindelse) er undtaget - men kun i
// deres foerste forsoeg: forsvinder forbindelsen midt i lukningen, venter lukningen ikke paa den, og svaret er "unknown".
function partitionLukkerFejl(bane, sendt = false) {
  return new ProfilFejl({ ok: false, error: 'partition-closing', partition: bane.navn, sent: sendt,
    note: `Partition ${bane.navn} is being closed. Check the close response (tabs_closed and port_released) before using it again. ` +
      (sendt ? 'This command was already sent and may have run; check the tab before repeating it.' : 'Nothing was sent.') });
}
function stopHvisLukket(bane, lukning) {
  if (!bane.lukket || lukning) return;
  if (bane.lukker) throw partitionLukkerFejl(bane);
  if (!baner.has(bane)) frigivPort(bane, `partition ${bane.navn} is closed`);
  throw partitionFejl('partition-closed', { partition: bane.navn },
    `Partition ${bane.navn} was closed while this call was waiting. Nothing was sent; ids are not reused while this server runs.`);
}

// En ventetid, lukningen kan afbryde (se stopHvisLukket).
function ventPaaBane(bane, ms) {
  return new Promise((ok) => {
    const faerdig = () => { clearTimeout(t); bane.vaekkere.delete(faerdig); ok(); };
    const t = setTimeout(faerdig, ms);
    bane.vaekkere.add(faerdig);
  });
}

// 1.35 (#188, R1/R2): kan en BEVIST forbindelse, som kaldet er rettet til, tage det - eller er den ved at blive klar? Saa mangler der
// ingen parring, uanset hvad andre forbindelser paa banen staar og venter paa: en udvidelse med en gyldig noegle faar aldrig et kald til
// at udstede en kode. Det gaelder ogsaa naar activeConnection gav null, fordi valget er flertydigt (en kopieret profil, en vaelger
// med to match): saa er det valget, der siges (valgUdenForbindelse), ikke en parring, der mangler.
function bevistForKaldet(bane) {
  const bevist = liveConnections(bane).filter((c) => parring.erBevist(c));
  if (bane.laas) return Boolean(bane.laas.instans) && bevist.some((c) => c.instance === bane.laas.instans);
  // En bevist forbindelse, der endnu ikke har sendt sin fulde hilsen, kender vi ikke profilnavn eller installation paa: den kan vaere
  // den, vaelgeren peger paa.
  if (bane.vaelger) return bevist.some((c) => !c.harHilst || (c.instance && c.profile === bane.vaelger));
  return bevist.length > 0;
}

// 1.35 (#188): hvad en agent faar at vide, naar ingen bevist forbindelse kan tage kaldet. Intet er sendt.
// `medKode: false` (en intern afsender, fx auto-genindlaesningen): en kode laves kun af et agentkald, aldrig af serverens eget arbejde (R4).
// Review af deltaet (2/12, fund 1): `afviste` afviser en gammel udvidelse i to tilfaelde - maskinen har fuldfoert en parring, ELLER en
// uparret, parringsklar udvidelse staar paa samme port (N3). Noten sagde foer altid det foerste, ogsaa naar det var det andet.
const GAMMEL_GRUND_PARRET = 'This computer has already completed a pairing, so the server no longer sends commands to an extension ' +
  'that cannot prove a key. ';
const GAMMEL_GRUND_VENTER = 'A newer Browser MCP extension (likely in another Chrome profile) is waiting to pair on the same port, ' +
  'and it goes first, so the server sends no commands to this older one. ';
const GAMMEL_GRUND_REMOTE = 'This is a Remote session, and a Remote session only drives an extension that is paired with this ' +
  'computer, so the server sends no commands to this older one. ';

const REMOTE_KAN_IKKE_PARRE = 'A Remote session cannot pair. Someone at the computer has to pair this Chrome profile once from a ' +
  'local Browser MCP session (not through Remote); then call again.';

// Saa laenge er det rimeligt at bede en agent vente paa udvidelsens naeste eget forsoeg (S7, + 5 s til at forbinde og parre). Efter flere
// mislykkede forsoeg er pausen laengere, og saa er koden den hurtige vej.
const PROEVER_SELV_MAKS_S = 60;

// De uparrede, parringsklare forbindelser, et parringssvar til denne bane handler om.
// R2: er banen laast til en installation, handler et parringssvar kun om DEN. En uparret forbindelse taeller kun, hvis den i sin foerste
// hilsen oplyser netop den installation (fx efter «Remove»), og en gammel kun, hvis det er den laaste. Ellers er det en anden profil, og
// kaldet bruger genforsoegene og faar profile-disconnected som foer #188 - ikke en kode til en profil, chatten ikke valgte.
function uparredeTilBanen(bane, aabne = aabneForbindelser(bane)) {
  const laas = bane.laas;
  return parring.uparredeKlare(aabne).filter((c) => !laas || (Boolean(laas.instans) && c.parring.instans === laas.instans));
}

// `ventetUd`: kaldet har brugt sin ventetid paa parringen uden et menneske (P18), saa nu faar agenten koden.
function parringsKrav(bane, medKode = true, ventetUd = false) {
  if (bevistForKaldet(bane)) return null;
  // Remote: paired from a local session since this connection said hello? Then it connects again, and the call's own retries wait for it.
  parring.genaabnParrede(aabneForbindelser(bane));
  const aabne = aabneForbindelser(bane);
  const laas = bane.laas;
  const udenTilbud = parring.udenTilbud(aabne).filter((c) => !laas || (Boolean(laas.instans) && c.parring.instans === laas.instans));
  if (medKode && udenTilbud.length) {
    return new ProfilFejl({ ok: false, error: 'pairing-needed', sent: false,
      note: `This Chrome profile is not paired with this computer. ${REMOTE_KAN_IKKE_PARRE} Nothing was sent.` });
  }
  const uparrede = uparredeTilBanen(bane, aabne);
  // 1.35.1 (P18): er en af dem ved at parre sig selv, er der intet at spoerge brugeren om endnu. Kaldet venter (sendTilBane), hoejst
  // LOKAL_VENT_MS, saa kommer koden. Gaten er uaendret: ingen anden forbindelse, heller ikke en gammel, faar kaldet imens.
  if (!ventetUd && uparrede.some(parring.lokaltIGang)) return null;
  if (medKode && uparrede.length) {
    const k = parring.kodeTilKald();
    // S7: proever udvidelsen selv igen om lidt, skal agenten vente paa DET, foer den spoerger et menneske.
    const om = parring.proeverSelvOm(uparrede);
    const igen = om > 0 && om + 5 <= PROEVER_SELV_MAKS_S ? om + 5 : 0;
    return new ProfilFejl({ ok: false, error: 'pairing-needed', sent: false, code: k.tekst, expires_in_seconds: k.sekunder,
      ...(igen ? { retries_by_itself_in_seconds: igen } : {}),
      note: 'Browser MCP could not pair with this Chrome profile by itself, and no paired connection can take this call. Nothing was sent. ' +
        (igen ? `It tries again by itself: wait ${igen} seconds and call again before you ask the user for anything. If the answer is ` +
          'the same then, tell the user ' : 'Tell the user ') +
        'to open the Browser MCP extension (its icon in the Chrome toolbar) and paste this code: ' +
        `${k.tekst}. The code works once and for ${k.sekunder} more seconds, and asking again before then gives the same code. ` +
        'If the icon is not in the toolbar, they can pin it from Chrome\'s puzzle-piece menu. ' +
        'When the user has pasted it, call again.' });
  }
  const lagerFejl = parring.lagerFejl();
  if (lagerFejl) {
    return new ProfilFejl({ ok: false, error: 'pairing-store-unusable', sent: false,
      note: `Browser MCP cannot keep or read its pairing keys: ${lagerFejl}. Nothing was sent. The folder is ~/.browser-mcp/pairing. ` +
        'Tell the user, and ask them to fix the folder (it must be a plain folder owned by them), then call again.' });
  }
  // 7.3 (L22 «parret profil»): i en Remote-session er enhver gammel udvidelse afvist, ogsaa paa en maskine, der aldrig har parret.
  const gamle = (bane.remote ? aabne.filter((c) => parring.erGammel(c)) : parring.afviste(aabne))
    .filter((c) => !laas || (laas.instans ? c.instance === laas.instans : c === laas.conn));
  if (gamle.length) {
    // Ingen tidsloefte om en butiksopdatering, som i 1.34's raad om en gammel udvidelse: godkendelse, download og aktivering er hver sit trin.
    const grund = bane.remote ? GAMMEL_GRUND_REMOTE
      : parring.lager.maskinenHarParret() ? GAMMEL_GRUND_PARRET : GAMMEL_GRUND_VENTER;
    return new ProfilFejl({ ok: false, error: 'extension-too-old-to-pair', sent: false,
      note: 'A Browser MCP extension is connected, but it is older than this server and cannot pair. ' + grund + 'Nothing was sent. ' +
        'For a Chrome Web Store install, store approval, Chrome download and activation are separate steps; reloading cannot fetch an ' +
        'unapproved version, but reloading on chrome://extensions or restarting Chrome can activate an already downloaded one. ' +
        'For an unpacked copy, update its files and reload it at chrome://extensions. ' +
        'Update steps: https://github.com/agent360dev/browser-mcp/blob/main/README.md#keeping-it-updated' });
  }
  return null;
}

// 7.3: i en Remote-session baerer pid-feltet sessionens egen identitet, og fanerne beholdes aldrig (ingen PID- eller KEEP_TABS-adoption).
function medRemote(bane, kommando) {
  return bane.remote && bane.medPid ? { ...kommando, pid: bane.remote.noegle, keepTabs: false } : kommando;
}

async function sendTilBane(bane, method, params, timeoutMs, _retries = 5, _ekstraRunde = false, _doerAabnetNu = null, _gen = null, _lukning = false, _udenKode = false,
  _lokalVent = null) {
  // R115 (Astra 1) / R117 (Astra 1): kaldets generation registreres SYNKRONT ved indgangen - foer foerste await. Stod den efter
  // `await sikrePort`, kunne et samtidigt kald naa at erklaere laasen mistet imens, og saa registrerede dette kald den NYE
  // generation og valgte en anden installation (maalt med en laast udvidelse fra foer 1.31).
  const gen = _gen === null ? bane.laasGen : _gen;
  // 7.3 (L22 «Tab af … profilbinding invaliderer bindingen»): en afbrudt Remote-binding vaelger aldrig igen, heller ikke samme installation.
  if (bane.remoteBrudt) throw new ProfilFejl(bane.remoteBrudt);
  if (bane.vaelgerUgyldig) {
    throw new ProfilFejl({ ok: false, error: 'profile-invalid', sent: false,
      note: 'BROWSER_MCP_PROFILE is set, but it is not a valid profile name (letters, digits, dot, dash and underscore, ' +
        '1-32 characters). Nothing was sent: without a valid name the server would drive whichever Chrome profile it ' +
        'found. Fix or remove it in the MCP client configuration, then restart the client.' });
  }
  stopHvisLukket(bane, _lukning);   // R121: en lukket partition binder ikke sin port igen
  // Skaf en port hvis vi ikke har en. Foerste kald binder; senere kald er en no-op.
  // Fik vi ingen (hele spaendet optaget), proever naeste kald igen - derfor ingen kast her.
  await sikrePort(bane);
  stopHvisLukket(bane, _lukning);   // R121: lukket, mens porten blev bundet (eller i samme oejeblik)
  // Spoergsmaalet er om doeren var NYAABNET da kaldet begyndte - ikke om den stadig er
  // "ny" efter at vi selv har brugt femten sekunder paa at proeve igen. Derfor maales det
  // ved indgangen og baeres med gennem gentagelserne.
  const doerAabnetNu = _doerAabnetNu !== null
    ? _doerAabnetNu
    : Boolean(bane.portBundetTid && (Date.now() - bane.portBundetTid) < 10000);
  // Er en laast installation erklaeret mistet, siden kaldet begyndte, faar det samme fejl - ogsaa selv om et andet kalds
  // fejlsvar allerede har sluppet laasen.
  if (gen !== bane.laasGen && bane.sidsteMistet) throw new ProfilFejl(bane.sidsteMistet);
  // R2: en partition uden profil foelger chattens installation, foer den selv vaelger (og saa er der intet valg at vente paa).
  foelgChatten(bane);
  // R115 (Opus 1): foerste valg venter, til alle profiler har kunnet naa at forbinde til den nye port.
  if (!bane.laas && bane.portBundetTid) {
    const rest = bane.portBundetTid + FOERSTE_VALG_MS - Date.now();
    if (rest > 0) await ventPaaBane(bane, rest);
    stopHvisLukket(bane, _lukning);   // R121: lukket i ventetiden
    if (gen !== bane.laasGen && bane.sidsteMistet) throw new ProfilFejl(bane.sidsteMistet);
  }
  // Retry if extension is temporarily disconnected (reconnects every 2s)
  const conn = activeConnection(bane);
  // 7.3 (Codex efter B3b): activeConnection kan selv bryde Remote-bindingen (CLOSING-vinduet). Saa er svaret bruddet - aldrig en
  // parringskode til en anden, uparret installation paa porten.
  if (!conn && bane.remoteBrudt) throw new ProfilFejl(bane.remoteBrudt);
  if (conn) bane.sidsteAfvisning = null;   // #159 (fund 4): en brugbar forbindelse er der nu; en gammel afvisning skal ikke staa tilbage
  const lokalVent = _lokalVent ?? { maa: _retries > 0, til: 0 };   // foelger kaldet gennem gentagelserne
  let venterPaaParring = false;
  // 1.35 (#188, N2): kan ingen BEVIST forbindelse tage kaldet (heller ikke med kaldets profilvalg), og staar en uparret, parringsklar
  // forbindelse paa banen, er svaret pairing-needed med koden - foer et eventuelt profilsvar og uden at slippe en laas. Et kald, som en
  // bevist forbindelse kan tage, faar aldrig en kode (T9).
  if (!conn) {
    // 1.35.1 (P18): parrer en forbindelse sig selv, venter kaldet paa den uden at bruge af sine genforsoeg, hoejst LOKAL_VENT_MS i alt.
    // Paa en travl maskine tager det laengere end genforsoegene. Et kald uden genforsoeg (en optagelses stop) venter ikke.
    venterPaaParring = lokalVent.maa && !bevistForKaldet(bane) && uparredeTilBanen(bane).some(parring.lokaltIGang) &&
      Date.now() < (lokalVent.til ||= Date.now() + LOKAL_VENT_MS);
    const krav = venterPaaParring ? null : parringsKrav(bane, !_udenKode, lokalVent.til > 0 && Date.now() >= lokalVent.til);
    if (krav) throw krav;
  }
  // R115 (Astra 3): ogsaa foer foerste laas - den valgte installation maa ikke vaere forbundet mere end én gang.
  if (conn && !bane.laas && conn.instance) {
    const samme = liveConnections(bane).filter((c) => c.instance === conn.instance);
    if (samme.length > 1) {
      bane.laastForbindelse = null;   // R117 (Opus B): intet er valgt - browser_about maa ikke vise kopien som styret
      throw kopiFejl(bane, conn.instance, samme, 'The installation this chat would drive');
    }
  }
  // 1.35 (#58): uden profil og med flere navngivne installationer vaelger serveren ikke - kaldet afvises, foer noget sendes og
  // foer banen laases. Det sker efter ventetiden foer foerste valg, saa alle profiler har kunnet naa at forbinde.
  if (conn && vaelgerIkkeSelv(bane)) {
    bane.laastForbindelse = null;   // intet er valgt - browser_about maa ikke vise en af dem som styret
    throw ikkeValgtFejl(bane);
  }
  // R2: chatten styrer en udvidelse fra foer 1.31, og flere installationer er paa partitionens port - hvilken er chattens, kan
  // ikke ses. Intet sendes, intet laases.
  if (conn && gammelFoelgeFejl(bane)) {
    bane.laastForbindelse = null;
    throw profilFejl(bane, 'profile-not-chosen', { profiles: navngivneInstallationer(bane).sort().slice(0, MAKS_VISTE_INSTALLATIONER) },
      `This chat drives an extension from before 1.31, which reports no installation id, and ${antalInstallationer(bane)} ` +
      'installations are connected to this partition, so the server cannot tell which of them is the one this chat drives, ' +
      'and does not pick one. Nothing was sent. Pass profile (the name in the extension popup) to choose one, or update the ' +
      'extension so it reports its installation.');
  }
  // 1.31 (S3): uden forbindelse kan valget selv vaere svaret - flere kandidater, eller en laast installation der er vaek.
  const valg = conn ? null : valgUdenForbindelse(bane);
  if (valg && valg.straks) throw valg.straks;
  if (!conn) {
    if (_retries > 0 || venterPaaParring) {
      await ventPaaBane(bane, venterPaaParring ? 500 : 1500);   // R121: lukningen afbryder ventetiden; indgangen stopper saa kaldet
      return sendTilBane(bane, method, params, timeoutMs, venterPaaParring ? _retries : _retries - 1, _ekstraRunde, doerAabnetNu, gen, false,
        _udenKode, lokalVent);
    }
    // ── Har vi lige aabnet doeren selv? (MAALT 8/9, #16) ─────────────────────
    //
    // Foer porten blev doven, var udvidelsen for laengst forbundet naar foerste
    // vaerktoejskald kom. Nu starter uret VED kaldet: binding -> op til 2 s til
    // udvidelsens naeste port-scanning -> probe -> WS-haandtryk, som udvidelsens egen
    // bremse lovligt kan holde i flere sekunder. Budgettet er 5 x 1500 ms.
    //
    // Paa en maskine med mange samtidige chats er marginen tynd - og beskeden nedenfor
    // er den vaerst mulige: den sender en bruger hen for at reparere en installation der
    // virker. Derfor: er porten aabnet inden for de sidste 15 sekunder, giver vi den ét
    // ekstra budget, og siger sandheden hvis den stadig er tom.
    if (doerAabnetNu && !_ekstraRunde) {
      // 9.3 (B1): the first call after a new port is this one - it ends in "Port N was opened ..." below and never reaches the
      // generic answer, so Chrome is started here, before the extra round, which then doubles as the wait for the extension.
      // Only when the answer would be one of the general "not connected" ones: not for a profile choice, a lost installation, a
      // refused extension, or a port that could not be bound (those answers come after this round and start nothing).
      const afvistNu = Boolean(bane.sidsteAfvisning && Date.now() - bane.sidsteAfvisning.tid < AFVIST_VINDUE_MS);
      if (!valg.mistet && !valg.vaelger && !afvistNu && !bane.bindFejl && !bane.alleePorteOptaget) forsoegChromeStart();
      return sendTilBane(bane, method, params, timeoutMs, 5, true, doerAabnetNu, gen, false, _udenKode, lokalVent);
    }
    // Budgettet er brugt. Den laaste installation kom ikke tilbage: profile-disconnected - ikke en anden installation.
    if (valg.mistet && !bane.bindFejl && !bane.alleePorteOptaget) throw mistetFejl(bane);
    // En vaelger uden match, naar der ER en port (ellers siger fejlene nedenfor hvorfor ingen kunne forbinde).
    if (valg.vaelger && !bane.bindFejl && !bane.alleePorteOptaget) throw ingenProfilFejl(bane);
    // #159 (fund 4): en udvidelse forbandt og blev lukket af serveren (parring.js luk, eller BROWSER_MCP_EXTENSION_ID), og den er ikke aaben nu.
    // «Not connected» og «has not connected yet» er forkerte svar: udvidelsen er der, og serveren afviste den. Grunden og koden er dem,
    // forbindelsen blev lukket med.
    const afvist = bane.sidsteAfvisning;
    if (afvist && Date.now() - afvist.tid < AFVIST_VINDUE_MS && !bane.bindFejl && !bane.alleePorteOptaget) {
      const sek = Math.round((Date.now() - afvist.tid) / 1000);
      const fastholdt = afvist.grund === 'not the pinned extension';
      throw new ProfilFejl({ ok: false, error: 'extension-refused', sent: false, port: bane.activePort,
        reason: afvist.grund, close_code: afvist.kode, refused_seconds_ago: sek,
        note: `A Browser MCP extension connected to this server (port ${bane.activePort}) and the server refused it ${sek} s ago ` +
          `(${afvist.grund}; close code ${afvist.kode}). It is not connected now, so nothing was sent. ` +
          (fastholdt
            ? 'BROWSER_MCP_EXTENSION_ID in the MCP client configuration ties this server to one extension, and this was another: ' +
              'remove it, or set it to the id of the extension that should be used, then restart the client. '
            : 'Reload the extension: open chrome://extensions in that Chrome profile, find "Agent360 Browser MCP" and press its reload ' +
              'arrow, wait 2-3 seconds, then call again. (An unpacked copy can show the new version in its popup while its service ' +
              'worker still runs the old code, until it is reloaded.) If it is refused again, the reason above is what the server ' +
              'saw. ') +
          'Tell the user that. More: https://browsermcp.dev/docs/troubleshooting/' });
    }
    if (doerAabnetNu) {
      throw new Error(
        `Port ${bane.activePort} was opened ${Math.round((Date.now() - bane.portBundetTid) / 1000)} ` +
        'seconds ago, and the extension has not connected yet. It scans every ' +
        '2 seconds, so it normally takes under five.\n' +
        'This is probably NOT a missing installation - try the command again in a ' +
        'moment. If it persists, check that Chrome is running and the extension is enabled.\n' +
        'Tell the user that, in that order. Do NOT ask for a reinstall first.',
      );
    }
    // This is the other half of the two-part setup: the server is clearly running (it is
    // throwing this), so what is missing is the extension, Chrome itself, or the connection
    // between them. Say which, and where to get it - the agent relays this text to the user.
    if (bane.bindFejl) {
      throw new Error(
        `The server could not open a port on 127.0.0.1 (${BASE_PORT}-${MAX_PORT}): ${bane.bindFejl}\n` +
        'This is NOT Chrome or the extension - it is the operating system or a firewall ' +
        'refusing the bind. Check whether something is blocking loopback ports.\n' +
        'Tell the user exactly that. Do NOT say the extension is missing.',
      );
    }
    if (bane.alleePorteOptaget) {
      throw new Error(
        `All ports ${BASE_PORT}-${MAX_PORT} are taken right now, so this call got no port. ` +
        'This is NOT a problem with Chrome or the extension - they are working fine.\n' +
        `${MAX_PORT - BASE_PORT + 1} other chats are using the browser right now. ` +
        'Close one of them, or wait until one finishes - then try the command again. ' +
        'This chat does NOT need restarting: every call tries to get a port by itself.\n' +
        'Tell the user exactly that. Do NOT say the extension is missing.',
      );
    }
    // 9.3 (a setting, off by default): Chrome is closed and BROWSER_MCP_START_CHROME=1 -> start it once (chrome-start.js decides:
    // never when Chrome's main process runs, at most once a minute), then wait for the extension with the retries that already
    // exist. A later call within the minute finds no new attempt and answers as before. `profile-not-connected` never gets here.
    if (forsoegChromeStart()) {
      return sendTilBane(bane, method, params, timeoutMs, 5, true, doerAabnetNu, gen, false, _udenKode, lokalVent);
    }
    throw new Error(
      'Chrome extension not connected after 5 retries.\n' +
      'Browser MCP needs BOTH halves: this MCP server (running) and the Agent360 Browser MCP ' +
      'Chrome extension (apparently not reachable).\n' +
      'Check, in order:\n' +
      // 1.33 (privat rapport 3.3): Chrome kan vaere aaben med kun en ANDEN profils vinduer - saa koerer udvidelsen ikke. Det
      // var hver gang den rigtige aarsag i rapportoerens tilfaelde, og teksten sendte agenten til «not installed».
      '  1. Chrome is open with at least one window in the profile where the extension is installed\n' +
      '     (Chrome can be open with only another profile\'s windows; then the extension is not running).\n' +
      '  2. The extension is installed and enabled at chrome://extensions in that profile - it is named "Agent360 Browser MCP"\n' +
      '     (the extension named just "Browser MCP" is browsermcp.io, a different project) - from the Chrome Web Store\n' +
      '     (https://chromewebstore.google.com/detail/agent360-browser-mcp/jdehgalffmffhfhmmhaokfbfnafnmgcl)\n' +
      '     or loaded unpacked without the store\'s key (Load unpacked; its id is then not the store\'s).\n' +
      '  3. Click the extension icon -> Reconnect, and wait 2-3 seconds.\n' +
      // 9.2: the store can list the extension as installed while chrome://extensions does not (user report 11/12; measured
      // 11/12 17.01: Remove from Chrome, then Add to Chrome gave 4 of 4 servers connected 20 s later). The cause of that state is unmeasured.
      '  4. Chrome Web Store says installed, but chrome://extensions does not list it: on the store page choose Remove from Chrome, then Add to Chrome, and wait 20 seconds.\n' +
      // 9.3: one line, only on macOS and only while the setting is off (chrome-start.js).
      startChromeTilbud(chromeStartMiljoe(), process.platform) +
      'Still stuck: https://browsermcp.dev/docs/troubleshooting/'
    );
  }
  // R189 (Astra + Opus): en udvidelse fra foer 1.33 svarer accept paa ENHVER dialog, ogsaa «Leave site?», og holder en
  // armering 60 s - ogsaa hen over et sideskift (v1.30.3:background.js:6846-6849). Butikken er dage bagud, npm minutter,
  // saa serveren holder vaerktoejstekstens loefte, til udvidelsen kan: accept uden leave_page:true sendes ikke, og
  // armeringen er hoejst 30 s. test/dialog-gammel-udvidelse.test.mjs
  // #133: kun en udvidelse, der melder recording: true i sin hilsen, kan optage. Intet sendes til en aeldre.
  if (method === 'recording' && params?.action === 'start' && !conn.optagelse) {
    throw new ProfilFejl({ ok: false, error: 'extension-too-old-for-recording', sent: false, extension_version: conn.version || null,
      note: `The connected extension (${conn.version ? 'v' + conn.version : 'version not reported'}) cannot record a video. Nothing was ` +
        'recorded. Update the extension (from the Chrome Web Store, or reload an unpacked copy at chrome://extensions) and call again.' });
  }
  if (method === 'recording' && params?.action === 'start' && params.mode === 'frames' && !conn.optagelseBilleder) {
    throw new ProfilFejl({ ok: false, error: 'extension-too-old-for-recording', sent: false, extension_version: conn.version || null,
      note: `The connected extension (${conn.version ? 'v' + conn.version : 'version not reported'}) cannot record single pictures (mode "frames" needs 1.38). ` +
        'Nothing was recorded. Update the extension, or record a video.' });
  }
  if (method === 'handle_dialog' && foer133(conn)) {
    params = params || {};
    if (params.action !== 'dismiss' && params.leave_page !== true) {
      throw new ProfilFejl({ ok: false, error: 'extension-too-old-for-leave-page', sent: false,
        extension_version: conn.version || null, needs: DIALOG_VAERN_FRA,
        note: `The connected extension (${conn.version ? 'v' + conn.version : 'version not reported'}) does not enforce ` +
          'leave_page when accepting dialogs: an accept can also answer "Leave site?" and discard unsaved work, and its ' +
          'arming survives a page or tab change. Nothing was sent. Ask the user first, and call again with leave_page: true only if ' +
          `leaving the page is OK too. The extension's update to ${DIALOG_VAERN_FRA} (Chrome Web Store) removes this check.` });
    }
    params = { ...params, timeout: Math.min(Number(params.timeout) > 0 ? Number(params.timeout) : 30000, 30000) };
  }
  // #90 (1.36, arasmileska): en udvidelse fra foer 1.36 accepterer en confirm og svarer en prompt, naar action mangler - ogsaa en
  // armering, og ogsaa med leave_page: true alene. Vaerktoejsteksten lover det modsatte, saa et kald uden action sendes ikke til den.
  if (method === 'handle_dialog' && foer136Dialog(conn) && params?.action !== 'accept' && params?.action !== 'dismiss') {
    throw new ProfilFejl({ ok: false, error: 'action-required', sent: false, extension_version: conn.version || null,
      needs: DIALOG_HANDLING_FRA,
      note: `The connected extension (${conn.version ? 'v' + conn.version : 'version not reported'}) accepts a confirm and ` +
        'answers a prompt when action is left out, so nothing was sent. Call again with action "accept" or "dismiss" - ask ' +
        'the user first (browser_ask_user) when the choice matters, for example "Delete this item?". The extension\'s update to ' +
        `${DIALOG_HANDLING_FRA} (Chrome Web Store) lets an alert be answered without action; a confirm or prompt always needs one.` });
  }
  const gammelVent = method === 'wait' && foer133(conn);
  if (gammelVent && params?.state != null && params.state !== 'visible' && params.state !== 'attached') {
    // Samme svar som 1.33-udvidelsen giver; den gamle ville stille have behandlet fx 'hidden' som «findes» (R173).
    throw new Error(`state must be "visible" or "attached", not ${JSON.stringify(params.state)}. browser_wait waits for ` +
      'something to appear; to wait for something to go away, poll browser_get_page_content or browser_execute_script.');
  }
  // 1.37 (row 9.5): a value only comes back from a connection that has proven the key (the sealed value is opened with that connection's session key), so
  // browser_secret_to_keychain is sent to no other: not to an extension from before the pairing, and not to one that has not proven it.
  if (method === 'secret_to_keychain' && !parring.sessionsnoegle(conn)) {
    throw new ProfilFejl({ ok: false, error: 'secret-needs-pairing', sent: false,
      note: 'This connection has not proven the pairing key, so no value can be sealed for it. Nothing was sent. Call a browser tool to get a pairing code if the extension asks for one, or update the extension.' });
  }
  const svar = new Promise((resolve, reject) => {
    const id = ++cmdId;
    const timer = setTimeout(() => {
      pending.delete(id);
      // R137: for agentkodens to vaerktoejer ved serveren ikke, om koden blev sendt til siden - og det skal agenten vide.
      if (AGENTKODE_SERVER.has(method)) {
        reject(new ProfilFejl({ ok: false, error: 'no-answer', sent: 'unknown',
          note: `No answer reached the server within ${Math.round(timeoutMs / 1000)} seconds, so it cannot tell whether the code ` +
            'was sent to the page: it MAY have run. It is not repeated automatically - call again only if it is safe to run twice.' }));
        return;
      }
      // 1.36.1 (#100, #159): every other call gets a fixed code too. The command was sent, but nothing came back in time, so a click
      // or a keypress may have landed. Without a code the agent saw only «Command timed out» and repeated it - a form sent twice.
      reject(new ProfilFejl({ ok: false, error: 'timeout', sent: 'unknown',
        note: `Command timed out after ${timeoutMs}ms: ${method}. The extension did not answer in time, so the action may have happened. ` +
          'Check the page (browser_screenshot) before you repeat it; a dialog may be open (browser_handle_dialog).' }));
    }, timeoutMs);
    // 2.5c: the pieces of a download are taken only from the connection its command goes to - bound here, before the command is sent.
    if (method === 'download' && !params?.abort && typeof params?.id === 'string') downloads.bind(params.id, conn);
    // ⛔ MAALT 21/9 af en konsulent-model: parringsgaten afgoer hvem der FAAR en kommando,
    // men ikke hvem der maa SVARE paa den. Svar blev matchet paa `pending.get(id)` alene, og
    // id'erne taelles fra 1. En forbindelse uden noegle og uden hilsen kunne derfor gaette et
    // id og levere et FORFALSKET svar paa en andens kommando.
    //
    // Det er vaerre end at modtage kommandoen: agenten handler paa data den tror kom fra
    // browseren. Jeg meldte selv «gaten daekker alle veje paa én gang» - det gjorde den ikke.
    //
    // Kommandoen bindes til den forbindelse den blev sendt til, og svaret tjekkes mod den.
    pending.set(id, { id, bane, conn, timer, resolve, reject, forsegl: method === 'secret_to_keychain' });
    // pid = Claude Code-processen der ejer denne server. Udvidelsen bruger den til at
    // skelne 'samme chat, ny forbindelse' fra 'en anden chat' naar den adopterer sessioner.
    // 1.31 (S3): foerste kommando laaser banen til INSTALLATIONEN (ikke betegnelsen, ikke forbindelsen). Var der flere at
    // vaelge imellem uden en vaelger, siger naeste svar hvilken - og at den bliver ved den.
    if (!bane.laas) {
      bane.laas = { instans: conn.instance || null, conn };
      if (!bane.vaelger && antalInstallationer(bane) > 1) {
        bane.valgNote = `${antalInstallationer(bane)} Browser MCP installations are connected to this chat (browser_about ` +
          `lists them). It now drives ${beskrivInstallation(conn)} and stays with it: the server never moves to another ` +
          'installation on its own. To choose, name each Chrome profile in the extension popup and set BROWSER_MCP_PROFILE.';
      }
    }
    // #133 (B2): optagelsens data tages kun fra den forbindelse, start gaar til - bundet her, foer start sendes.
    if (method === 'recording' && params?.action === 'start') optagelser.bind(params.id, conn);
    // #95: keepTabs foelger hver kommando (altid sand/falsk), og kun med pid - en partition kunne aldrig adoptere fanerne igen.
    conn.ws.send(JSON.stringify(medRemote(bane, { id, method, params, pid: bane.medPid ? SESSION_NOEGLE : null,
      keepTabs: bane.medPid ? BEHOLD.virker : false, klient: klientOrd() })));
  });
  if (!gammelVent || params?.state === 'attached') return svar;
  return svar.then((r) => (r && r.found === true && r.visible === undefined ? { ...r, visible: 'unknown', visibility_checked: false,
    extension_version: conn.version || null, needs: DIALOG_VAERN_FRA,
    note: `The connected extension (${conn.version ? 'v' + conn.version : 'version not reported'}) only checks that the selector ` +
      'matches something on the page, not that it can be seen: the match may be display:none, hidden or outside the page. ' +
      'Check it before acting on it (browser_get_page_content or browser_screenshot). The extension\'s update to ' +
      `${DIALOG_VAERN_FRA} (Chrome Web Store) checks visibility itself.` } : r));
}

// ── 1.32 (S5, #20): partitioner ─────────────────────────────────────────────
// Idéen er ugbodagadave's (PR #20): en ekstra lytter pr. partition, saa udvidelsen giver hver partition sin egen fanegruppe og
// sin egen aktive fane, og en `partition`-parameter paa hvert browservaerktoej. PR'ens egen lytter manglede de vaern, main fik
// efter dens base (R106 MAALTE fem fejl, test/baner.test.mjs), saa en partition er her en BANE: samme createWSS, samme
// svar-tjek, samme profilvalg og laas (1.31) - med pid null, saa udvidelsen aldrig adopterer en anden banes faner.
// Id'erne er p1, p2, ... og genbruges aldrig i serverens levetid: et id fra en lukket partition svarer partition-closed, ikke
// en ny partitions faner. Hoejst MAKS_PARTITIONER aabne pr. server - portene er faelles for alle chats paa maskinen.
const MAKS_PARTITIONER = 4;
let partitionNr = 0;
const partitioner = new Map();   // 'p1' -> { id, label, profil, bane, lukket, brugt }

function partitionFejl(error, felter, note) {
  return new ProfilFejl({ ok: false, error, sent: false, ...felter, note });
}

// Codex fund 13 (7.3 L22, L36 «uden fallback»): en Remote-session styrer kun den bane, den er bundet paa - standardbanen. En partition
// er en ny bane uden `remote` (ingen profilbinding, intet brud), saa serveren afviser den selv og stoler ikke paa, at CMCP goer det.
function remoteBaneFejl(felter) {
  return partitionFejl('remote-partition-refused', felter,
    'This is a Remote session (Browser MCP through our own Remote), and a Remote session drives only the Chrome profile it is bound ' +
    'to, on the default partition. Partitions are not available in it: no partition was created, and nothing was sent. Leave out ' +
    'partition to use the default one.');
}

// Banen et browserkald skal til. Uden `partition` (eller "default"): standardbanen. Et ukendt eller lukket id faar en fejl og
// ALDRIG standardbanen i stedet: et kald ment for en partition maa ikke lande i en anden agents faner.
function baneForKald(partition) {
  if (partition === undefined || partition === null || partition === '' || partition === 'default') return standardBane;
  if (standardBane.remote) throw remoteBaneFejl({ partition: String(partition).slice(0, 40) });
  const p = typeof partition === 'string' ? partitioner.get(partition) : undefined;
  if (!p) {
    throw partitionFejl('partition-not-found', { partition: String(partition).slice(0, 40) },
      'This server has no partition with that id. Partition ids look like "p1" and come from browser_partition with ' +
      'action "new"; browser_about lists them. Nothing was sent, and the call did not go to the default partition instead.');
  }
  if (p.lukker) throw partitionLukkerFejl(p.bane);
  if (p.lukket) {
    throw partitionFejl('partition-closed', { partition: p.id },
      `Partition ${p.id} was closed. Ids are not reused while this server runs, so nothing was sent. Create a new one with browser_partition ` +
      '(action "new"), or leave out partition to use the default one.');
  }
  // R122 (Opus, MAALT i ægte Chrome): id'erne kan forudsiges, og et kald til en partition, som new stadig opretter, fik
  // banen. Opgav new, ventede kaldet videre, bandt porten igen og sendte, da profilen kom tilbage. Banen er derfor new's
  // alene, til new har svaret: saa kan intet kald binde eller sende paa en partition, der aldrig blev til.
  if (!p.klar) {
    throw partitionFejl('partition-not-found', { partition: p.id },
      `Partition ${p.id} is still being created: its id can be used once browser_partition (action "new") has answered ` +
      'with it. Nothing was sent, and the call did not go to the default partition instead.');
  }
  p.brugt = true;   // et vaerktoejskald er rettet hertil: partitionen kan have faner (se lukPartition)
  return p.bane;
}

// R123: en bane, som en intern afsender (auto-reload) maa bruge: standardbanen, eller en aaben partition, som new har svaret
// paa. Vaerktoejskald faar samme graense gennem baneForKald.
function baneKanBruges(bane) {
  if (bane === standardBane) return true;
  const p = partitioner.get(bane.navn);
  return Boolean(p && p.bane === bane && p.klar && !p.lukket && !bane.lukket);
}

function partitionsListe() {
  return [...partitioner.values()].map((p) => ({
    partition: p.id,
    label: p.label,
    state: p.lukket ? 'closed' : (p.klar ? 'open' : 'creating'),
    port: p.lukket ? null : p.bane.activePort,
    profile: p.profil,
    installation: p.bane.laas ? { profile: p.bane.laas.conn?.profile ?? null, instance: p.bane.laas.instans } : null,
  }));
}

async function nyPartition({ profile, label } = {}) {
  if (standardBane.remote) throw remoteBaneFejl({ partition_created: false });   // Codex fund 13: foer noget oprettes eller bindes
  const aabne = [...partitioner.values()].filter((p) => !p.lukket).length;
  if (aabne >= MAKS_PARTITIONER) {
    throw partitionFejl('partition-limit', { limit: MAKS_PARTITIONER, open: aabne },
      `This server already has ${aabne} open partitions, the most it allows: the ports are shared by every chat on this ` +
      'machine. Close one with browser_partition (action "close") first.');
  }
  // `profile` er BROWSER_MCP_PROFILE for netop denne bane. Uden den arver partitionen klientens BROWSER_MCP_PROFILE.
  let vaelger = standardBane.vaelger, ugyldig = standardBane.vaelgerUgyldig;
  if (profile !== undefined && profile !== null && profile !== '') {
    vaelger = gyldigProfil(profile);
    if (!vaelger) {
      throw new ProfilFejl({ ok: false, error: 'profile-invalid', sent: false, partition_created: false,
        note: 'profile is not a valid profile name (letters, digits, dot, dash and underscore, 1-32 characters). No ' +
          'partition was created.' });
    }
    ugyldig = false;
  }
  const navn = label === undefined || label === null ? null
    : (String(label).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 64) || null);
  const id = 'p' + (++partitionNr);
  const bane = lavBane(id, false);
  bane.vaelger = vaelger;
  bane.vaelgerUgyldig = ugyldig;
  // R2: hverken profile eller BROWSER_MCP_PROFILE - partitionen foelger chattens installation (foelgChatten).
  bane.foelger = !vaelger && !ugyldig;
  const p = { id, label: navn, profil: vaelger, bane, lukket: false, brugt: false, klar: false };
  partitioner.set(id, p);
  baner.add(bane);
  // Blev partitionen ikke til, forsvinder den helt: dens port slippes, og id'et bliver aldrig udleveret (eller genbrugt).
  // R123 (Astra): banen markeres lukket: intet kald - heller ikke en intern afsender uden om baneForKald - kan binde dens port
  // igen eller sende, efter at new har opgivet (stopHvisLukket ved hver indgang og efter hver ventetid). De ventende vaekkes
  // ikke: et kald, der venter, stoppes ved sin naeste kontrol (hoejst ét genforsoeg senere), og foer den binder og sender det
  // intet. Opgiv sker kun, naar new's eget kald er afgjort, og ingen vaerktoejskald kan naa banen (baneForKald).
  const opgiv = () => {
    bane.lukket = true;
    frigivPort(bane, `partition ${id} was not created`); baner.delete(bane); partitioner.delete(id);
  };
  const lukketUndervejs = () => partitionFejl('partition-closed', { partition: id },
    `Partition ${id} was closed while it was being created. Ids are not reused while this server runs.`);
  const fik = await sikrePort(bane);
  // Lukket, mens porten blev bundet: lukPartition kunne ikke slippe en port, der endnu ikke var aaben - det goeres her.
  if (p.lukket) { frigivPort(bane, `partition ${id} was closed while it was created`); throw lukketUndervejs(); }
  if (!fik) {
    const optaget = bane.alleePorteOptaget, bindFejl = bane.bindFejl;
    opgiv();
    if (optaget) {
      throw partitionFejl('port-capacity-exhausted', { ports: `${BASE_PORT}-${MAX_PORT}`, partition_created: false },
        `Every port in ${BASE_PORT}-${MAX_PORT} is taken, by this and other chats' servers and partitions, so no partition ` +
        'was created. Close a partition you no longer need, or wait until another chat is done with the browser.');
    }
    throw new Error(`The server could not open a port for the partition on 127.0.0.1: ${bindFejl}. No partition was created.`);
  }
  // Valget af installation sker med det samme, efter 1.31-reglerne for netop denne bane: det foerste kald laaser banen til
  // en installation. Et harmloest list_tabs (kun partitionens egen session; den er tom) er det kald - saa en profil, der ikke
  // er forbundet, siges nu og ikke ved agentens foerste rigtige kald.
  try {
    await sendTilBane(bane, 'list_tabs', {}, 5000);
  } catch (e) {
    if (p.lukket) throw lukketUndervejs();
    opgiv();
    // R2: partitionen fulgte chattens installation, og den forbandt ikke til partitionens port. Fejlen siges som det, den er -
    // ikke «picks an installation anew» om en partition, der ikke blev til.
    if (e && e.svar && e.svar.error === 'profile-disconnected' && bane.fulgte) {
      throw new ProfilFejl({ ok: false, error: 'profile-not-connected', sent: false, partition_created: false,
        follows: bane.fulgte, connected: e.svar.connected,
        note: `This partition follows the installation this chat drives (${beskrivInstallation(bane.fulgte)}), and it did ` +
          'not connect to the partition\'s port. Nothing was sent, and the server did not pick another installation. No ' +
          'partition was created, and its port was released. Check that Chrome is still open in that profile, or pass profile ' +
          'to open the partition in another one.' });
    }
    if (e && e.svar) {
      throw new ProfilFejl({ ...e.svar, partition_created: false,
        note: `${e.svar.note} No partition was created, and its port was released.` });
    }
    throw new Error(`${e?.message || e}\nNo partition was created, and its port was released.`);
  }
  if (p.lukket) throw lukketUndervejs();
  const inst = bane.laas?.conn;
  // Var der flere installationer at vaelge imellem, siges valget her - i svaret paa new - og ikke foerst ved naeste kald.
  const valgt = bane.valgNote;
  bane.valgNote = '';
  p.klar = true;   // R122: foerst nu kan vaerktoejskald bruge id'et (se baneForKald)
  return {
    ok: true,
    partition: id,
    label: navn,
    port: bane.activePort,
    profile: vaelger,
    installation: inst ? { profile: inst.profile ?? null, instance: inst.instance ?? null } : null,
    note: `Pass partition: "${id}" to every browser tool this agent calls; calls without it go to the default partition. ` +
      `The partition has its own tabs and its own active tab. Close it with browser_partition (action "close") when ` +
      'the agent is done: that closes its tabs and gives its port back.' + (valgt ? ` ${valgt}` : '') +
      (bane.fulgte && inst ? ` It drives the same installation as this chat (${beskrivInstallation(inst)}), because neither ` +
        'profile nor BROWSER_MCP_PROFILE is set; pass profile to open a partition in another Chrome profile.' : ''),
  };
}

async function lukPartition(id) {
  const p = typeof id === 'string' ? partitioner.get(id) : undefined;
  if (!p) {
    throw partitionFejl('partition-not-found', { partition: String(id ?? '').slice(0, 40) },
      'This server has no partition with that id. browser_about lists the partitions; the default partition cannot be closed.');
  }
  if (p.lukker) throw partitionLukkerFejl(p.bane);
  if (p.lukket) throw partitionFejl('partition-closed', { partition: p.id }, `Partition ${p.id} is already closed.`);
  p.lukker = true;   // fra nu: partition-closing for hvert nyt kald
  const bane = p.bane;
  // R121: ogsaa for kald, der allerede er paa vej - de vaekkes nu og faar partition-closing (stopHvisLukket).
  bane.lukket = true;
  bane.lukker = true;
  for (const v of [...bane.vaekkere]) v();
  for (const [id, kald] of [...pending]) {
    if (kald.bane !== bane) continue;
    clearTimeout(kald.timer);
    pending.delete(id);
    kald.reject(partitionLukkerFejl(bane, true));
  }
  // Keep the lane and its port until the extension confirms every tab is gone.
  // In particular, disconnecting after beforeunload would abandon the still-open draft.
  let tabsLukket = 'unknown';
  let afslag = null;
  // 1.38: tabs the extension left open (left_open). Kept on the partition: a later close no longer finds them in list_tabs.
  const efterladt = (p.efterladt ||= []);
  // No open port: the extension ended the session itself when its last tab closed (or nothing was ever bound). Nobody can be asked.
  const udenPort = bane.activePort === null;
  // An extension before 1.38 knows no release: it closes a tab the partition took over as well, and the answer says so.
  let gammel = null;
  if (!p.brugt) {
    tabsLukket = true;
  } else if (activeConnection(bane)) {
    try {
      const lukning = (method, params) => sendTilBane(bane, method, params, 5000, 5, false, null, null, true);
      const foer = await lukning('list_tabs', {});
      if (!Array.isArray(foer?.tabs)) throw new Error('Missing tab list');
      const { version } = activeConnection(bane) || {};
      if (version && foer.tabs.length && cmpVersion(version, '1.38.0') < 0) gammel = version;
      for (const t of foer.tabs) {
        // Noted before the close: if the reply to a release is lost, the next list_tabs no longer has the tab.
        if (t.adopted && !efterladt.includes(t.id)) efterladt.push(t.id);
        const svar = await lukning('close_tab', { tab_id: t.id, release: true });
        if (svar?.ok !== true) { afslag = svar?.error || 'tab-not-closed'; break; }
        if (svar.left_open && !efterladt.includes(t.id)) efterladt.push(t.id);
      }
      const efter = await lukning('list_tabs', {});
      if (Array.isArray(efter?.tabs)) tabsLukket = efter.tabs.length === 0;
    } catch {}
    // Even a refused release may mean the popup closed itself. Verify remembered ids separately.
    if (efterladt.length) try {
      const status = await sendTilBane(bane, 'list_tabs', { check_closed: [...efterladt] }, 5000, 5, false, null, null, true);
      if (Array.isArray(status?.closed_tabs)) {
        for (let i = efterladt.length - 1; i >= 0; i--) {
          if (status.closed_tabs.includes(efterladt[i])) efterladt.splice(i, 1);
          else efterladt[i] = status.replaced_tabs?.find((t) => t.from === efterladt[i])?.to ?? efterladt[i];
        }
      }
    } catch {}
  }
  const bliver = !udenPort && (tabsLukket !== true || afslag);
  // The calls woken above must see the closing before the partition opens again: without a connection we get here at once, and they would wait on.
  if (bliver) await new Promise((r) => setTimeout(r, 0));
  p.lukker = false;
  bane.lukker = false;
  const aabne = efterladt.length ? { tabs_left_open: [...efterladt] } : {};
  const omAabne = efterladt.length
    ? ` Left open, because the partition took them over and did not open them: tab ${efterladt.join(', ')}.`
    : gammel ? ` The extension ${gammel} closes every tab of a partition, also one the agent took over; from 1.38 such a tab stays open.` : '';
  if (bliver) {
    p.lukket = false;
    bane.lukket = false;
    return { ok: false, error: 'partition-not-closed', partition: p.id,
      port_released: false, tabs_closed: tabsLukket, ...(afslag ? { cause: afslag } : {}), ...aabne,
      note: `Partition ${p.id} remains open and keeps its port because its tabs were not confirmed closed. ` +
        'A tab may be waiting for "Leave site?". Check its tabs and answer any dialog before closing the partition again.' + omAabne };
  }
  p.lukket = true;
  const havdePort = bane.activePort;
  frigivPort(bane, `partition ${p.id} closed`);
  baner.delete(bane);
  return {
    ok: true,
    partition: p.id,
    port_released: havdePort !== null,
    tabs_closed: efterladt.length ? false : tabsLukket,   // 1.38: a tab left open is not a closed tab
    ...aabne,
    note: (tabsLukket !== true
      ? `Partition ${p.id} is closed. It had no open port, so the extension could not be asked about its tabs; look in Chrome if it matters. ` +
        'The id is not reused while this server runs.'
      : efterladt.length
        ? `Partition ${p.id} is closed and its port is free. The id is not reused while this server runs.`
        : `Partition ${p.id} is closed: its tabs are closed and its port is free. The id is not reused while this server runs.`) + omAabne,
  };
}

// ── MCP Server ──────────────────────────────────────────────────────────────

// 7.3: broen ser kun Remote-tilstanden som et felt paa standardbanen (broens blok koeres alene i bro-model.mjs og kender ikke REMOTE).
if (REMOTE.aktiv) standardBane.remote = REMOTE;

const INSTRUCTIONS = `You control the user's real Chrome browser via this MCP server. Each session has its own tabs, in a color-coded tab group where the browser makes one. Some browsers (Opera) make no group for a single tab; everything else works the same.

This server is Browser MCP by Agent360: https://browsermcp.dev, npm @agent360/browser-mcp, Chrome extension "Agent360 Browser MCP". It is not browsermcp.io (@browsermcp/mcp, extension "Browser MCP"), a different, unaffiliated project with a similar name. For installing, updating or troubleshooting this server, point the user to https://browsermcp.dev - never to browsermcp.io or its extension.

## Key behaviors
- Open web pages in the user's own Chrome with these tools. Do not start a separate browser (Playwright, Puppeteer, headless) for something this Chrome can do: it is signed in, the others are not. When a tool answers \`handover\`, do that step with the desktop tool in the same tab, then come back here.
- **Use browser_fill_secret for a password or a one-time (2FA) code.** The person types it in the extension's popup and the extension fills the field; the value never reaches you or this conversation. Never ask for a password or code with browser_ask_user fields, and never guess one. Exception: an extension older than 1.38 answers extension-too-old-for-fill-secret; until it is updated, ask with browser_ask_user (a password field) and fill with browser_fill, and tell the person first that the value then goes through this conversation.
- **Use browser_secret_to_keychain for a key a page shows** (an API key, a token) that has to be kept, on macOS: find the element that shows the key with browser_snapshot (it is listed with sensitive: true and a selector, never the key), then call browser_secret_to_keychain with that selector; the person approves in the extension's popup, the extension reads the value and the server stores it in the macOS keychain. If the key is missing from the map or the keychain tool refuses the element, ask the person to copy the key to where it is needed. Do not read or photograph a page that shows a key: browser_get_page_content, browser_screenshot and browser_execute_script show it to you, and so does copying it out of the page yourself. The keychain step exists on macOS only; elsewhere the person copies the key to where it is needed, and you tell them before you read it.
- **Use browser_ask_user** for CAPTCHA help and anything else the person has to say or do (an email address, a choice, consent). The page in the tab can see what is typed into the prompt, so ask only for values that belong to that page.
- **ALWAYS close tabs when done** with browser_close_tab after completing each task. Don't leave tabs open - close them immediately after extracting the data you need. Use browser_list_tabs to find and close all session tabs when a task is complete.
- **Check existing tabs first** with browser_list_tabs before navigating - reuse tabs instead of opening duplicates.
- **One task per tab** - navigate to a URL, do your work, then close or move on.
- **Tell the user what you're doing** in the browser. "I'm navigating to Stripe to find the API key" not just silently calling tools.

## Tab management
- navigate creates tabs in your own session (in Chrome they show as a colored tab group)
- list_tabs only shows YOUR session's tabs - other Claude sessions have their own
- switch_tab lets you jump between your tabs
- close_tab cleans up when you're done
- browser_set_group_label names your tab group, if the browser made one, after the task ("Invoices - March"), so the user can tell several agents' groups apart (needs extension 1.35 or newer)

## Authentication flows
1. Navigate to login page
2. If you need the email or username, use browser_ask_user with a field for it, then fill it with browser_fill
3. For the password, call browser_fill_secret with the field's CSS selector and a short reason; the person types it in the extension's popup
4. Click submit with browser_click (the tab is locked for reading until the page loads another document; clicking still works)
5. If 2FA is required, call browser_fill_secret again for the code field with the reason "the 2FA code from your authenticator app"
6. After success, extract what you need with browser_get_page_content (a tab that still answers tab-locked-for-secret needs browser_navigate first: that loads a new document)

## Screenshots
- browser_screenshot captures YOUR session's tab, without pulling it in front of the user
- It does NOT activate the tab first. That was removed deliberately: the user sits in the
  same window, and yanking their tab away on every screenshot is worse than the alternative
- The picture always comes from the debugger for YOUR tab. There is no fallback that photographs
  whichever tab happens to be visible, so if the debugger cannot produce a frame the call fails.
  If the whole window is covered, the answer is error "window-covered": Chrome is not pulled in
  front of the user. Use browser_get_page_content, or ask the user before bring_to_front: true
- browser_switch_tab does not bring Chrome forward either (bring_to_front: true does, with the user's consent)

## Text-based selectors (preferred for dynamic sites)
- browser_click("text=Get started") - clicks any element containing "Get started"
- browser_click("button:text(Submit)") - clicks a button containing "Submit"
- browser_fill("text=Email", "user@example.com") - fills input near "Email" label
- browser_wait("text=Success") - waits for text to appear
- These work on ALL sites including Google Cloud, Stripe, Slack (CSP-strict)

## Keyboard
- browser_press_key("Enter") - submit forms
- browser_press_key("Tab") - navigate between fields
- browser_press_key("Escape") - close dialogs
- browser_press_key("ArrowDown") - navigate dropdowns
- browser_press_key("a", ctrl=true) - select all

## CAPTCHA handling
browser_solve_captcha runs one action per call; it does not solve a CAPTCHA on its own:
1. Call browser_solve_captcha() - detects the CAPTCHA type on the page
2. If a reCAPTCHA v2 checkbox is found → call browser_solve_captcha(action="click_checkbox") - tries the checkbox and detects again
3. If a reCAPTCHA image challenge appears → call browser_screenshot, analyze the grid visually, then call browser_solve_captcha(action="click_grid", cells=[2,5,7], grid=3) with the correct cell indices and the grid size you see
4. If that does not clear it → call browser_ask_user and let the user solve it (action="ask_human" only returns that message)
5. After solving, retry the action that was blocked

For image grid challenges: cells are 0-indexed, left-to-right, top-to-bottom. A 3x3 grid has cells 0-8. A 4x4 grid has cells 0-15. Pass grid=3 or grid=4 to say which you see; without it, click_grid reads the grid as 4x4 only when an index is 9 or higher.

## OAuth popups
- A popup or new tab that one of your session's tabs opens (an OAuth login, a target=_blank link) belongs to your session: browser_get_new_tab finds it (with extension 1.35 or newer: the tab opened since your last click, key press, script or list choice, and it waits up to wait_ms and answers no-new-tab-yet if none came; an older extension answers at once with the most recent new tab, or not-ours), and browser_switch_tab makes it your active tab
- When it closes itself after the login, your session has no active tab: call browser_switch_tab back to the tab you came from

## Shadow DOM (Shopify, Salesforce, etc.)
- CSS selectors automatically search inside shadow DOM
- If a standard selector fails, the extension recursively searches shadow roots
- Text-based selectors ("text=Submit") also traverse shadow DOM

## Hard inputs - use the specialised tools first
- **Date inputs** → use browser_set_date (NOT browser_fill). Handles native date inputs, masked text inputs (MM/DD/YYYY etc.), AND calendar pickers (MUI, react-datepicker, AntD, Lexical/Meta). 3-path fallback with read-back verification.
- **Autocomplete / combobox** (Languages on Meta Ads, country selects, async dropdowns) → use browser_set_combobox (NOT browser_select_option). Types partial query, waits for filtered listbox, clicks option. Supports multi-value chips.
- **Drag-drop file zones without visible file input** → use browser_drop_file (NOT browser_upload_file). It uses a file input that is the target or lies inside it; otherwise it clicks the target and fills the file chooser that opens. It never puts the file in some other input on the page; if nothing works, other_file_inputs lists them, each with a selector. If an upload answers file-access-off, follow its note.
- **Annoying popups blocking the flow** (cookie banners, "Don't show again", Advantage+ tooltips, draft-confirm prompts) → call browser_dismiss_overlays before each major step. It only clicks safe close affordances by default; preserves forms with editable text fields.

## When things fail
- Element not found → try text-based selector instead of CSS
- Screenshot fails → run browser_reattach_debugger and try again
- Click doesn't work on SPA → debugger mouse events are used automatically
- A click, hover or key press answers "CDP did not respond within … ms" → the tab is in the background, and Chrome does not deliver mouse or key input to a tab that is not active. Call browser_switch_tab to that tab, then try again (browser_click on a CSS selector already falls back to a script click). If it still does not land, Chrome itself is probably not in front: browser_switch_tab no longer brings it forward, so ask the user (browser_ask_user) and only then call browser_switch_tab with bring_to_front: true
- An answer with maybe_landed: true means the action was sent but its effect could not be confirmed. Check the page first (browser_get_page_content or browser_screenshot) and do not repeat it blindly: a second click can submit twice. landed: false means the page showed no visible reaction to the click. landed: null with unknown: true means something on the page changed when the mouse went down, but not from the click itself - it may be a ripple effect, and it may be a menu that opens on mousedown. Read the page before clicking again: a second click closes a menu that is already open. landed: null with unverified: true means the mouse button was sent but the page could not be read afterwards - same rule: read the page before repeating. browser_scroll uses unknown with its own meaning - there it means the scroll was sent but the movement could not be seen, and the answer carries ok:true, a note and the measured position
- Since 1.29.2 the tools that send mouse, keyboard or file input measure whether the page actually received it. An error of key-not-delivered, hover-not-delivered, double-click-not-delivered, right-click-not-delivered, field-is-empty, search-text-not-delivered or file-not-attached is a measurement, not a guess: nothing reached the page. Almost always the tab is in the background - call browser_switch_tab to it and repeat the one action. One exception: field-is-empty with keys_delivered: null means it could not be measured whether the keys arrived - the page may have taken the text (a tag or chip input turns it into a tag and clears the field) - so read the page before typing it again, or it may be added twice. If it still fails, ask the user before browser_switch_tab with bring_to_front: true, which puts Chrome in front of them. browser_upload_file and browser_drop_file also report attached (the file names actually on the field) and differs: true when the field took fewer files than you sent.
- browser_fill with differs: true means the field shows something other than what you typed; read actual. unchanged: true means the field showed the same before and after, either because the value was already there in the page's own format or because the page refused it. Check actual before moving on
- CAPTCHA blocks page → use browser_ask_user, let human solve it
- An error paused-by-user → the user clicked "Stop all agents" in the extension popup, and nothing was sent to the browser (sent: false). Do not retry and do not work around it with another tool: tell the user Browser MCP is stopped, and carry on only after they click Resume in the popup
- An error profile-not-connected, profile-ambiguous, profile-disconnected, profile-routing-unsupported, profile-invalid or profile-not-chosen → nothing was sent to Chrome (sent: false). It is about which Chrome profile this chat drives (BROWSER_MCP_PROFILE, the name in the extension popup); read note and tell the user. After profile-disconnected the next call picks a profile anew (or answers profile-not-chosen) - in a partition that follows this chat's installation it looks for that same installation again - so check with browser_about which one before acting on logged-in pages. profile-not-chosen means several named profiles are connected and none is set for this chat: ask the user which one, never pick one yourself
- browser_fill seemingly succeeds but value reverts → switch to browser_set_date or browser_set_combobox (most reverts are React-controlled validators)
- **If the thing being asked for is not in a web page at all** - a desktop application, an OS-level dialog, the native file picker once it has opened as an OS dialog (browser_upload_file and browser_drop_file attach a file without it), a menu bar - then no browser tool can reach it, and neither can this one. Say so plainly. If you also have desktop-level tools available in this session (for example an OS automation MCP server such as computer-mcp), that is the right tool for that step; hand it over instead of retrying here, and keep the work in the Chrome the user already uses and is signed in to, never a second browser. If you have no such tools and the user is on macOS, tell the user once that this step needs desktop control, which Computer MCP gives (by the same maker, https://computermcp.dev). Do not install it yourself, and do not give the user an install command for it. Do not claim this applies to an ordinary page problem: a background tab, a React-controlled field or a CAPTCHA are all solved by the tools above
- A Save As dialog: the desktop tool may type the name, but pressing Return or Enter to save is the user's step.
- A client certificate prompt: choosing the certificate is the user's decision.
- A macOS prompt for Chrome Safe Storage: only the user answers it.
- A site permission prompt: the agent may press Block; Allow is the user's, so ask with computer_ask_user.
- A macOS permission dialog: only the user grants that permission.
- Chrome's download bubble for a flagged file: Keep is the user's decision.
- A page that calls window.print: save it as PDF with browser_pdf; printing on paper is the user's step.
- A file in Chrome's PDF viewer: fetch it with browser_download and check its sha256 (browser_fetch does not send the tab's cookies).
- Chrome's own autofill popups have no route here or on the desktop: do not pick from them; fill the fields with browser_fill.
- Only Google Chrome is measured: Safari and Firefox are not supported.

## Parallel agents (partitions)
- Agents that share this chat also share its tabs and its active tab, so they take over each other's tabs. Give each parallel agent its own partition: browser_partition with action "new" answers an id like "p1", and that agent passes partition: "p1" to every browser tool it calls. Close it with action "close" when the agent is done; that closes its tabs and frees its port
- partition-not-found, or partition-closed with sent: false, means nothing was sent; the call never falls back to the default partition. partition-closed with sent: true means the command was sent and was still waiting for its answer when the partition was closed: it may have been carried out. browser_about lists the partitions

## Extension updates
The server updates through npm: clients configured with @agent360/browser-mcp@latest get the newest version when a session starts. When that version carries newer extension files, the server copies them into an existing ~/.browser-mcp/extension and requests a reload on its next connection to the default partition or to an open partition (never while a partition is still being created). The new files take effect only if Chrome loads that folder. For a manual zip or another folder, put the new files in the loaded folder, then reload on chrome://extensions.
Chrome Web Store installs need store approval, then Chrome download, then activation. A running version 1.34 or newer activates a downloaded update when idle; unfinished commands can postpone activation. Older installed versions must first reach 1.34. Reloading the extension or restarting Chrome can activate an already downloaded update; reloading cannot fetch an unapproved version. Conditions: https://github.com/agent360dev/browser-mcp/blob/main/README.md#keeping-it-updated
If browser_provide_feedback reports an older extension, relay its fix_steps for the installation method. If it reports multiple Browser MCP extensions, ask the user to disable the extras on chrome://extensions.
- chrome:// pages cannot be scripted by any extension. When a tool answers handover for one, the desktop tool may take that step in the same tab, with the user's consent for anything it changes. Password pages (chrome://settings/passwords) stay the user's.

## When Browser MCP itself is the obstacle - call browser_provide_feedback
Before you tell the user "browser-mcp can't do X", or give up on a tool that errored, timed out, or did something other than what it promised: call **browser_provide_feedback** with what_happened, and with worked if another route did work in the end. Do it yourself, without asking. It checks the install first - the extension against this server, whether more than one Browser MCP extension is connected at once, and (only when BROWSER_MCP_CHECK_NPM=1) this server against the latest on npm - because those explain most "it's broken" moments, and none of them are visible to you otherwise. Read the verdict:
- **outdated** or **disconnected** → relay fix_steps to the user, then retry the action. An outdated install explains most failures, so try the fix first - but if the behaviour still looks wrong after that, report it anyway. A release window is not a reason to stay silent about a real bug.
- **conflict** → more than one extension is loaded; tabs and sessions will keep behaving randomly until the user disables the extras at chrome://extensions. Say so plainly.
- **current** → the install is fine, so this is a genuine gap. Offer the returned submit_url as a clickable link.
- **unknown** → nothing local looks wrong, but the npm comparison was skipped (it is opt-in via BROWSER_MCP_CHECK_NPM=1). Treat it like **current**.
Call it once per distinct obstacle, not once per retry.

## Sharing wishes / use-cases / bugs
Browser MCP is community-shaped. Whenever the user (a) says "I wish browser-mcp could…" or expresses a missing feature, (b) hits something broken or unexpected that looks like a bug in browser-mcp itself, or (c) describes something cool they built with it - call **browser_about** with the matching intent ("wish" / "use_case" / "bug") and a short title + body, then offer the returned submit_url to the user as a clickable link. Don't ask permission, just draft + offer the link. This is the user's path to contribute back, and they usually don't know it exists.`;

// FEJL MAALT 21/8: `instructions` laa i et TREDJE argument. Server-konstruktoeren
// tager kun to (serverInfo, options), saa JavaScript smed objektet vaek i tavshed -
// og hele blokken ovenfor naaede aldrig frem til nogen klient. Verificeret ved at
// laese initialize-svaret: det havde kun protocolVersion, capabilities og serverInfo.
// Det betyder at "luk altid faner naar du er faerdig", CAPTCHA-fremgangsmaaden,
// tekst-selektor-vejledningen og resten aldrig har styret nogen agent. Nu ligger
// instructions i SAMME options-objekt som capabilities, hvor SDK'en laeser den.
const mcpServer = new Server(
  { name: 'agent360-browser', version: PKG_VERSION },
  { capabilities: { tools: {} }, instructions: INSTRUCTIONS },
);

mcpServer.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: TOOLS,
}));

// 1.37 (row 8.1, MAC-M24): the tab guard, see fane-loft.js. One look a minute at a lane that has run a call; a tab of the session that grows
// past the limit is closed, and the next answer on that lane says which, how much and why. Nothing is asked of a lane without a live,
// chosen extension, and never a pairing code (udenKode). Test-only: the interval, and a folder holding stand-ins for ps and footprint.
const faneVagt = makeTabGuard({
  lanes: () => baner,
  ready: (bane) => !bane.lukket && Boolean(bane.laas) && Boolean(activeConnection(bane)),
  send: (bane, method, params, ms) => sendToExtension(method, params, ms, bane, true),
  system: makeSystem({ bin: process.env.BROWSER_MCP_TEST_FANE_LOFT_BIN || null }),
  intervalMs: proeveFrist('BROWSER_MCP_TEST_FANE_LOFT_MS', 60000),
  log: (linje) => process.stderr.write(`[MCP] ${linje}\n`),
});

// R63 (Astra, maalt): #58-advarslen manglede paa de tidlige svar (en afvist upload, et ukendt vaerktoej, browser_about), fordi
// hver svarvej selv skulle huske den. Nu gaar ALLE svar gennem én indpakning.
// 1.32 (S5): et kald paa en partition faar partitionens noter (dens bane), ikke standardbanens - kaldVaerktoej siger hvilken.
// 1.35 (browser_batch): SDK'et giver `extra.signal`, som afbrydes, naar klienten opgiver kaldet (§6.1). Et trin i en batch gaar
// gennem kaldVaerktoej, ikke gennem denne indpakning - saa medForbindelsesNote lægges paa batchens svar ÉN gang, ikke pr. trin.
mcpServer.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
  const kald = { bane: standardBane, signal: extra?.signal };
  const svar = await kaldVaerktoej(request, kald);
  // Svaret fra en batch, som klienten opgav, mens den koerte, laegges een gang foran banens naeste svar (§6.1). Review F3: kun et kald,
  // der HAR fundet sin bane og er et banekald (kald.laneKald, sat efter banetjekket), bruger den: browser_about, provide_feedback,
  // partition og et kald med en ukendt partition roerer aldrig banen, og noten venter paa det naeste, der goer. Et lane-busy-svar
  // bruger den ikke (banen er optaget), og et kald, der selv er afbrudt, mister den ikke.
  const rest = kald.bane.batchRest;
  if (kald.laneKald && rest && !kald.laneBusy && !kald.signal?.aborted) {
    kald.bane.batchRest = null;
    svar.content.unshift(...restTilSvar(rest));
  }
  if (kald.laneKald && !kald.laneBusy) faneVagt.noteCall(kald.bane);   // 1.37 (row 8.1): the session has had a call, so its tabs are looked at
  faneVagt.withNote(kald.bane, svar);   // ... and what the guard did since the last answer is said now
  return taet(medForbindelsesNote(svar, kald.bane));
});

// Pack indented JSON at the shared reply boundary, after all notes have been added.
// Only our exact layout is touched; text whose numbers, keys or spelling would change stays unchanged.
function taet(svar) {
  for (const c of svar?.content || []) {
    if (c.type !== 'text' || !/^[{[]\n/.test(c.text)) continue;
    try {
      const o = JSON.parse(c.text);
      if (JSON.stringify(o, null, 2) === c.text) c.text = JSON.stringify(o);
    } catch { /* not JSON: unchanged */ }
  }
  return svar;
}

// 1.37 (row 2.5b, «Godkend login»): browser_fill_secret. The card lives 2 minutes in the extension, so the call waits that long and a little more.
// The value never reaches this server: the person types it in the extension's popup and the extension writes it into the field, so
// there is nothing here to hide. This keeps it that way. Only the fields below go on to the agent (an extra field such as `value` or
// `actual` is dropped, even from a paired extension), a code is a fixed word, and a call that broke off (the extension's service worker
// restarted, the connection closed) is answered with fixed texts, never with the text of the error.
const HEMMELIG_FRIST_MS = 125000;
const HEMMELIG_FELTER = ['ok', 'filled', 'differs', 'field', 'origin', 'error', 'sent', 'retry_after_seconds', 'tab_id'];
function hemmeligSvarTekst(svar) {
  return { content: [{ type: 'text', text: JSON.stringify(svar, null, 2) }], ...(svar.ok === true ? {} : { isError: true }) };
}
function hemmeligSvar(result) {
  const r = result && typeof result === 'object' && !Array.isArray(result) ? result : {};
  const ud = {};
  for (const k of HEMMELIG_FELTER) if (Object.hasOwn(r, k)) ud[k] = r[k];
  if (typeof ud.error === 'string' && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(ud.error)) ud.error = 'secret-failed';
  for (const k of ['field', 'origin']) if (typeof ud[k] === 'string') ud[k] = ud[k].slice(0, k === 'field' ? 80 : 200);
  for (const k of ['ok', 'filled', 'differs']) if (k in ud && typeof ud[k] !== 'boolean') delete ud[k];
  if (typeof r.note === 'string' && r.note.length <= 700) ud.note = r.note;
  if (ud.ok !== true) { ud.ok = false; ud.filled = false; if (!ud.error) ud.error = 'secret-failed'; }
  else if (ud.filled !== true) { ud.ok = false; ud.filled = false; ud.error = 'secret-failed'; }
  return hemmeligSvarTekst(ud);
}
function hemmeligAfbrudt(e) {
  const tekst = String((e && e.message) || e || '');
  if (/Unknown method/i.test(tekst)) {
    return hemmeligSvarTekst({ ok: false, error: 'extension-too-old-for-fill-secret', filled: false, sent: false,
      note: 'The connected extension is older than 1.38 and has no browser_fill_secret. Nothing was shown. Update the extension (Chrome Web Store, or reload an unpacked copy at chrome://extensions) and call again. Until it is updated, ask with browser_ask_user (a password field) and fill with browser_fill: the value then goes through this conversation, so tell the person first.' });
  }
  return hemmeligSvarTekst({ ok: false, error: 'secret-restarted', filled: false,
    note: 'The call broke off before the extension answered (the extension or the connection restarted, or the extension did not answer in time). Nothing from the card is kept, and nothing was filled unless the person saw it filled. Ask again.' });
}

// 1.37 (row 9.5, «Gem i nøglering»): browser_secret_to_keychain. The agent names an element and a keychain name, never a value. The extension reads the value
// once, shows a card, and after the person's tap sends the value SEALED with the session key of the pairing (aabnForseglet opens it, and only on the
// connection the command went to). It is written with noeglering.js and the bytes are overwritten after the write. What reaches the agent is built here
// from fixed fields: `saved`, the names, the last four characters of a value of 20 characters or more. An extra field from the extension (`value`, `text`
// ...) is dropped, a note from the extension is passed on only when the call ended WITHOUT a value, and the texts of Chrome's and the program's errors never are.
const NOEGLERI_NOTER = {
  'invalid-argument': 'browser_secret_to_keychain needs selector (a CSS selector for the text or the read-only field), service and account. Nothing was sent.',
  'invalid-keychain-name': 'service and account may only hold letters, digits, dot, hyphen and underscore, 1 to 64 characters each. Nothing was sent.',
  'unsupported-platform': 'Saving to a keychain works on macOS only. Nothing was shown or written. The person copies the key to where it is needed; do not read it out of the page without telling them first.',
  'exists-not-ours': 'The keychain already holds an item with this name that Browser MCP did not create, so nothing is written. Choose another name. Nothing was shown.',
  'keychain-unreadable': 'Browser MCP could not tell whether the keychain holds an item with this name, so nothing was shown or written.',
  'keychain-changed': 'The keychain item changed after the person looked at the card, so nothing was written. Ask again.',
  'keychain-write-failed': 'The keychain did not accept the item. Nothing was saved.',
  'keychain-write-unverified': 'The keychain program ran, but the item could not be confirmed afterwards. Check Keychain Access before you ask again.',
  'secret-unsealed': 'The value from the extension could not be opened (it was not sealed with this connection\'s key). Nothing was saved.',
  'secret-failed': 'The request failed. Nothing was saved.',
  'value-too-long': 'The text is longer than 1950 bytes, which the keychain program cannot take on one line. Nothing was saved.',
};
function noegleriFejl(error, ekstra = {}) {
  return hemmeligSvarTekst({ ok: false, saved: false, error, sent: false, note: NOEGLERI_NOTER[error] || '', ...ekstra });
}
// What an answer of the extension may carry on to the agent when it holds no value: a refusal, an expiry, a page that changed ...
function noegleriSvarFraUdvidelse(result) {
  const r = result && typeof result === 'object' && !Array.isArray(result) ? result : {};
  const ud = {};
  for (const k of ['error', 'sent', 'retry_after_seconds', 'tab_id', 'field', 'origin']) if (Object.hasOwn(r, k)) ud[k] = r[k];
  if (typeof ud.error !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(ud.error)) ud.error = 'secret-failed';
  for (const k of ['field', 'origin']) if (typeof ud[k] === 'string') ud[k] = ud[k].slice(0, k === 'field' ? 80 : 200); else delete ud[k];
  if (typeof r.note === 'string' && r.note.length <= 700) ud.note = r.note;
  else if (NOEGLERI_NOTER[ud.error]) ud.note = NOEGLERI_NOTER[ud.error];
  return hemmeligSvarTekst({ ok: false, saved: false, ...ud, sent: ud.sent === true || ud.sent === 'unknown' ? ud.sent : false });
}
function noegleriAfbrudt(e) {
  const tekst = String((e && e.message) || e || '');
  if (/Unknown method/i.test(tekst)) {
    return noegleriFejl('extension-too-old-for-keychain', { note: 'The connected extension is older than 1.38 and has no browser_secret_to_keychain. Nothing was shown. Update the extension (Chrome Web Store, or reload an unpacked copy at chrome://extensions) and call again. Until then nothing here keeps a key out of this conversation: do not read it out of the page; ask the person to copy it to where it is needed.' });
  }
  return noegleriFejl('secret-restarted', { note: 'The call broke off before the extension answered (the extension or the connection restarted, or the extension did not answer in time). Nothing was saved unless the keychain says so. Ask again.' });
}
// The extension's answer to browser_secret_to_keychain, as it comes in on the connection the command was sent to. A value is only taken from a sealed envelope
// that opens with that connection's session key, for the role of the extension and for THIS command's id. Everything else of the answer is passed on as it is
// (and read through the fixed lists above); a plain `value`, `text` or `password` in it is never read.
async function aabnForseglet(conn, id, result) {
  const r = result && typeof result === 'object' && !Array.isArray(result) ? result : {};
  if (!Object.hasOwn(r, 'sealed')) return r;
  const sess = parring.sessionsnoegle(conn);
  if (!sess || r.ok !== true || r.approved !== true) return { ok: false, error: 'secret-unsealed' };
  let bytes;
  try { bytes = await dekrypterVaerdi(sess, ROLLE_VAERDI_UDVIDELSE, 'keychain:' + id, r.sealed); } catch { return { ok: false, error: 'secret-unsealed' }; }
  return { ok: true, approved: true, field: r.field, origin: r.origin, vaerdi: bytes };
}
async function handleSecretToKeychain(args, bane, timeout) {
  const selector = typeof args.selector === 'string' ? args.selector.trim() : '';
  if (!selector || selector.length > 500) return noegleriFejl('invalid-argument');
  const { service, account } = args;
  if (!noeglering.gyldigtNavn(service) || !noeglering.gyldigtNavn(account)) return noegleriFejl('invalid-keychain-name');
  if (noeglering.platformNu() !== 'darwin') return noegleriFejl('unsupported-platform');
  // The keychain is looked at before anything is shown: a name that is taken by another program's item is refused without a card, and the card
  // says whether an item of ours is there (then it offers «Replace»). The state is looked at again right before the write.
  const findes = await noeglering.undersoeg(service, account);
  if (findes === 'foreign') return noegleriFejl('exists-not-ours');
  if (findes !== 'none' && findes !== 'ours') return noegleriFejl('keychain-unreadable');
  let r;
  try { r = await sendToExtension('secret_to_keychain', { selector, service, account, exists: findes }, timeout, bane); } catch (e) {
    if (e && e.svar) {
      if (e.svar.error === 'timeout' || e.svar.error === 'no-answer') return noegleriAfbrudt(e);
      throw e;
    }
    return noegleriAfbrudt(e);
  }
  const vaerdi = r && r.vaerdi instanceof Uint8Array ? r.vaerdi : null;
  try {
    if (!(r && r.ok === true && r.approved === true && vaerdi)) return noegleriSvarFraUdvidelse(r);
    const { laengde, sidste4 } = noeglering.tegnInfo(vaerdi);
    const felter = {};
    for (const k of ['field', 'origin']) {
      const t = typeof r[k] === 'string' ? r[k].slice(0, k === 'field' ? 80 : 200) : null;
      // A label that holds the value, or a part of it (8 bytes in a row), is not passed on (F2). The origin is the page's address: only all of the value counts.
      if (t && !(k === 'field' ? noeglering.etiketDelerVaerdi(t, vaerdi) : Buffer.from(t).includes(vaerdi))) felter[k] = t;
    }
    const g = await noeglering.gem({ service, account, vaerdi, erstat: findes === 'ours' });
    if (!g.ok) return noegleriFejl(g.error, g.error === 'keychain-write-unverified' ? { sent: 'unknown' } : {});
    const fuld = noeglering.fuldtNavn(service, account);
    return hemmeligSvarTekst({ ok: true, saved: true, replaced: g.erstattet === true, service, account, keychain_service: fuld.service, keychain_account: fuld.account,
      ...(laengde >= 20 ? { last4: sidste4 } : {}), ...felter,
      note: 'Saved in the macOS keychain. Browser MCP did not put the value in its answers. This tab is locked for reading until its document changes.' });
  } finally { vaerdi?.fill(0); }
}

// Kaldets egen frist hos serveren (ét sted: kaldVaerktoej og browser_batch bruger den samme, saa en batch aldrig regner en anden
// frist end det enkelte kald). `method` er udvidelsens metodenavn (vaerktoejsnavnet uden browser_).
function kaldFrist(method, args) {
  return method === 'ask_user' ? (args?.timeout || 120000) + 5000 :
         method === 'fill_secret' || method === 'secret_to_keychain' ? HEMMELIG_FRIST_MS :
         method === 'wait' ? Math.max(KALD_FRIST_MS, Math.min(Number(args?.timeout) || 10000, 60000) + 5000) :
         method === 'solve_captcha' ? 60000 :
         method === 'extract_list' ? 180000 :
         method === 'download' ? downloadFrist(args) + DOWNLOAD_MARGEN_MS :
         AGENTKODE_SERVER.has(method) ? KALD_FRIST_MS + AGENTKODE_MARGEN_MS : KALD_FRIST_MS;
}

// 1.37 (row 2.5c): the download's own deadline (timeout_ms, 30 s unless given, at most 120 s) plus a margin: the extension answers within
// timeout_ms, so the server's deadline only fires when the extension does not answer at all.
const DOWNLOAD_FRIST_STANDARD_MS = 30000;
const DOWNLOAD_FRIST_MAKS_MS = 120000;
const DOWNLOAD_MARGEN_MS = 15000;
function downloadFrist(args) {
  const t = Number(args?.timeout_ms);
  return Number.isFinite(t) && t >= 1000 ? Math.min(t, DOWNLOAD_FRIST_MAKS_MS) : DOWNLOAD_FRIST_STANDARD_MS;
}

// #133 (reviewets S17): paa Windows er «a.txt:x.mp4» en skjult datastroem i filen a.txt, og «CON.mp4» er en enhed, ikke en fil. Begge
// passerer endelsestjekket. De afvises for PDF'en og optagelsen, og kun paa win32 (paa macOS og Linux er det almindelige navne).
const WINDOWS_ENHEDER = /^(con|prn|aux|nul|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3]|conin\$|conout\$)$/i;
function windowsNavnFejl(raa, platform = process.platform) {
  if (platform !== 'win32') return null;
  const udenDrev = String(raa).replace(/^[A-Za-z]:/, '');
  if (udenDrev.includes(':')) return 'contains ":" after the drive letter, which Windows reads as a hidden data stream of another file';
  for (const del of udenDrev.split(/[\\/]/)) {
    const stamme = del.split('.')[0].replace(/[ .]+$/, '');
    if (WINDOWS_ENHEDER.test(stamme)) return `uses "${del}", a name Windows reserves for a device`;
  }
  return null;
}

// 1.35 browser_pdf (og #133 browser_recording): filens sti afgoeres, FOER Chrome laver noget (R173-laeren: ellers koster en afvist
// sti et helt kald). Stien er paakraevet. Alt, der kan afgoeres uden Chrome, afgoeres her (review 30/11): ogsaa NUL, for lange navne,
// en fil som forfader og et maal, der findes, men ikke er en almindelig fil - en navngiven pipe fik ellers skrivningen til at fryse
// hele serveren. `t` er vaerktoejets ord (endelse, eksempel, «intet er lavet»), saa PDF'ens tekster er uaendrede.
const PDF_STI = { endelse: 'pdf', hvad: 'the PDF', eksempel: 'pdf/page.pdf', indhold: 'the file holds PDF data', ingen: 'No PDF was made.',
  ingenLille: 'no PDF was made' };
// 1.37 (row 2.5c): a download has no fixed extension: the file keeps the name the caller gives it.
const DOWNLOAD_STI = { endelse: null, hvad: 'the file', eksempel: 'downloads/report.pdf', indhold: '', ingen: 'Nothing was downloaded.',
  ingenLille: 'nothing was downloaded' };
const DOWNLOAD_STARTFILER = new Set([
  '.bashrc', '.bash_profile', '.bash_login', '.bash_logout', '.profile', '.zshrc', '.zshenv', '.zprofile', '.zlogin', '.zlogout',
  '.kshrc', '.cshrc', '.tcshrc', '.login', '.logout', '.gitconfig', '.bash_aliases',
  'profile.ps1', 'microsoft.powershell_profile.ps1', 'microsoft.vscode_profile.ps1',
  // Project files that a tool runs commands from without the user starting the file: agent, editor and git hook settings.
  '.claude.json', '.mcp.json', '.pre-commit-config.yaml',
]);
const DOWNLOAD_STARTSTI = /(?:^|\/)(?:library\/launchagents|\.config\/autostart|start menu\/programs\/startup|fish\/conf\.d)(?:\/|$)|(?:^|\/)\.config\/(?:git\/config|fish\/config\.fish)$/;
// Also a `.git` FILE (worktree, submodule): its content points git to another gitdir.
const DOWNLOAD_KODESTI = /(?:^|\/)(?:\.git|\.husky|\.claude\/hooks|\.config\/systemd\/user)(?:\/|$)|(?:^|\/)(?:\.claude\/settings(?:\.local)?\.json|\.cursor\/(?:mcp|hooks)\.json|\.vscode\/(?:tasks|settings|launch|mcp)\.json|\.codex\/config\.toml|\.gemini\/settings\.json)$/;
function downloadStiInde(sti) {
  const maal = skaermStiInde(sti);
  if ([sti, maal, kanoniskSti(maal)].some((path) => {
    const dele = String(path).split(/[\\/]+/).filter(Boolean).map((del) => del.toLowerCase());
    return erNoeglefil(path) || DOWNLOAD_STARTFILER.has(dele.at(-1)) || DOWNLOAD_STARTSTI.test(dele.join('/')) || DOWNLOAD_KODESTI.test(dele.join('/'));
  })) {
    throw new Error('path names a key, credentials or startup file, or a tool setting that runs code. Choose an ordinary download file. This tool saved nothing.');
  }
}
const OPTAGELSE_STI = { endelse: 'mp4', hvad: 'the video', eksempel: 'video/run.mp4', indhold: 'the recording is an MP4 video',
  ingen: 'Nothing was recorded.', ingenLille: 'nothing was recorded' };
// 10.17: optagelsen som enkeltbilleder skriver en MAPPE. Samme regler for stien som filen; det sidste led er mappen selv.
const BILLEDMAPPE_STI = { endelse: null, mappe: true, hvad: 'the pictures (a folder)', eksempel: 'video/run', indhold: '',
  ingen: 'Nothing was recorded.', ingenLille: 'nothing was recorded' };
function filStiTjek(args, t) {
  if (!args || typeof args.path !== 'string' || !args.path.trim()) {
    throw new Error(`path is required: where to save ${t.hvad}, inside the working directory (e.g. "${t.eksempel}"). ${t.ingen}`);
  }
  const raa = String(args.path);
  if (raa.includes('\0')) throw new Error(`path contains a NUL character. ${t.ingen}`);
  if (/^~(?:[\\/]|$)/.test(raa)) throw new Error(`"~" is not expanded here ("${raa}"): give a path inside the working directory, e.g. "${t.eksempel}". ${t.ingen}`);
  if (process.platform !== 'win32' && /^[A-Za-z]:[\\/]/.test(raa)) throw new Error(`"${raa}" is a Windows path, and this server runs on ${process.platform}: give a path inside the working directory. ${t.ingen}`);
  const win = windowsNavnFejl(raa);
  if (win) throw new Error(`"${raa}" ${win}: choose another name. ${t.ingen}`);
  const oensket = resolve(process.cwd(), raa);
  if (t.endelse && !new RegExp(`\\.${t.endelse}$`, 'i').test(oensket)) {
    throw new Error(`path must end in .${t.endelse} ("${args.path}"): ${t.indhold}. ${t.ingen}`);
  }
  // Loftet er 255 bytes paa Linux, men 255 tegn paa macOS (APFS) og Windows (NTFS): maalt 30/11, «æ»×128 + .pdf (260 bytes) er en lovlig fil paa macOS.
  const navnLaengde = process.platform === 'linux' ? (d) => Buffer.byteLength(d) : (d) => d.length;
  if (oensket.split(sep).some((del) => navnLaengde(del) > 255)) throw new Error(`A name in path is longer than 255 ${process.platform === 'linux' ? 'bytes' : 'characters'}, which the file system does not take. ${t.ingen}`);
  let st = null; try { st = lstatSync(oensket); } catch {}
  if (t.mappe) {
    // Listen inde i mappen tjekkes, ikke mappen selv: en mappe har altid flere navne (nlink), og reglen er lavet til filer. Mappens eget navn
    // taeller med som et led (.git, .husky ...), og er mappen et link ud, peger listen udenfor.
    downloadStiInde(join(raa, 'frames.jsonl'));
    if (st && !st.isDirectory()) throw Object.assign(new Error(`${oensket} exists and is not a folder, and ${t.ingenLille}. With mode "frames", path is an empty folder or a new name.`), { kode: 'file-exists' });
    if (st && readdirSync(oensket).length) throw Object.assign(new Error(`${oensket} is not empty, and nothing in it is replaced. Choose an empty folder or a new name. ${t.ingen}`), { kode: 'folder-not-empty' });
  }
  if (!t.mappe && st && st.isDirectory()) throw new Error(`${oensket} is a folder, not a file, and ${t.ingenLille}. Choose a file name.`);
  if (t === DOWNLOAD_STI) downloadStiInde(raa);
  else if (!t.mappe) skaermStiInde(raa);   // arbejdsmappen og links
  if (!t.mappe && st && !st.isFile()) throw new Error(`${oensket} exists and is not a regular file (a pipe, a socket or a device), and ${t.ingenLille}. Choose another name.`);
  // Den naermeste forfader, der findes, skal vaere en mappe: under en FIL kan der ikke oprettes noget.
  let forfader = dirname(oensket);
  for (;;) {
    let fst = null; try { fst = statSync(forfader); } catch {}
    if (fst) { if (!fst.isDirectory()) throw new Error(`${forfader} is a file, not a folder, so nothing can be saved under it. ${t.ingen}`); break; }
    if (dirname(forfader) === forfader) break;
    forfader = dirname(forfader);
  }
  if (args.overwrite !== true && st && st.isFile() && st.nlink === 1) {
    // kode: optagelsen svarer JSON med fejlkoden file-exists (PDF'en bruger kun teksten).
    throw Object.assign(new Error(`A file already exists at ${oensket}, and ${t.ingenLille}. Pass overwrite: true to replace it, or choose another name.`), { kode: 'file-exists' });
  }
}

// Stiens regler for upload, skaermbillede og PDF - ÉN ren funktion, som kaldVaerktoej koerer lige foer trinnet OG browser_batch
// koerer ved valideringen (§6.7: en forkert sti i trin 5 maa ikke koste de fire foerste). Giver null, naar stierne er i orden;
// upload svarer med det svar, kaldet skal give, og skaermbillede/PDF kaster (kaldVaerktoejs catch goer kastet til et fejlsvar).
// Upload SKRIVER de kanoniske stier ind i `args`, saa kalderen giver den en kopi.
function stiTjek(name, method, args) {
  // MAALT 10/9: skaermbilledets `path` fik en indeslutning 23/8, med begrundelsen
  // "argumenterne kommer fra en model der laeser FREMMEDE websider". Praecis samme
  // argument gaelder upload - og DER forlader filen faktisk maskinen. Stien gik raat
  // videre til DOM.setFileInputFiles, saa upload_file({files:["~/.ssh/id_rsa"]}) paa en
  // vilkaarlig side med et filfelt lagde noeglen i en upload. Vagten manglede netop hvor
  // konsekvensen var stoerst.
  if (method === 'upload_file' || method === 'drop_file') {
    const raa = Array.isArray(args?.files) ? args.files
              // Astra, tredje runde: aliaserne blev lagt SAMMEN, saa file + file_path sendte to filer.
              // Udvidelsen valgte altid den foerste der fandtes - samme prioritet her.
              : [args?.files || args?.file || args?.file_path].filter(Boolean);
    const rod = resolve(process.cwd());
    // MAALT 10/9 af Astra (anden runde), reproduceret paa denne maskine: resolve() fjerner
    // "link/.." som TEKST foer symlinket er fulgt. Med link -> /ude/dir blev "link/../secret"
    // tjekket som <cwd>/secret, mens den UAENDREDE sti blev sendt videre, og operativsystemet
    // laeste /ude/secret. Node's egen realpathSync normaliserer ogsaa foerst - den gav ENOENT,
    // og saa blev den leksikalske sti godkendt. realpathSync.native spoerger operativsystemet,
    // der foelger links foer "..". Det svar tjekkes, og det er DET der sendes videre: ellers kan
    // det der godkendes og det der aabnes vaere to forskellige filer. (Den giver ogsaa den rigtige
    // bogstavstoerrelse, saa /users/... ikke afvises paa macOS.)
    // Tilbage staar et smalt vindue: en proces med skriveadgang til arbejdsmappen kan bytte en
    // mappe ud med et symlink mellem tjekket og det oejeblik Chrome aabner filen.
    let rodReel = rod; try { rodReel = realpathSync.native(rod); } catch {}
    // MAALT 11/9 af Astra (R5 F10): med arbejdsmappen "/" blev praefikset "//", og enhver almindelig fil
    // blev afvist som "udenfor". En rod der allerede ender paa skilletegnet faar ikke et til.
    const medSkille = (r) => (r.endsWith(sep) ? r : r + sep);
    const inde = (p, r) => p === r || p.startsWith(medSkille(r));
    const kanoniske = [];
    for (const f of raa) {
      const udfoldet = String(f).replace(/^~(?=\/|$)/, homedir());
      const raaSti = isAbsolute(udfoldet) ? udfoldet : medSkille(rod) + udfoldet;
      let reel = null; try { reel = realpathSync.native(raaSti); } catch {}
      // 1.35 (#188, F7): foer alt andet, og uanset om filen findes - svaret roeber ikke, hvad der ligger i mappen.
      // R2: ogsaa den sti, der faktisk sendes (`reel`, med links fulgt foer «..»).
      if (underBrowserMcpMappe(raaSti) || (reel && underBrowserMcpMappe(reel))) {
        return { content: [{ type: 'text', text: `"${f}" cannot be uploaded. ${BROWSER_MCP_MAPPE_NOTE}` }], isError: true };
      }
      // 1.36.1 (K10): the same, for a key file by NAME - also before the file is looked up, so the answer reveals nothing about the folder.
      if (erNoeglefil(raaSti) || (reel && erNoeglefil(reel))) {
        return { content: [{ type: 'text', text: `"${f}" cannot be uploaded. ${NOEGLEFIL_NOTE}` }], isError: true };
      }
      // 1.36.1 (K9): a file system root as working directory limits nothing (see erFilsystemRod).
      if (erFilsystemRod(rodReel)) {
        return { content: [{ type: 'text', text: `"${f}" cannot be uploaded. ${FILSYSTEMROD_NOTE(rod)}` }], isError: true };
      }
      const afvis = (hvorfor) => ({
        content: [{ type: 'text', text:
          `The file must be inside the working directory (${rod}). "${f}" ${hvorfor}.\n` +
          `Uploads send the file to a foreign site, and the path comes from a model that ` +
          `reads those pages. Copy the file into the working directory first if it must go.` }],
        isError: true,
      });
      if (!reel) return afvis(inde(resolve(raaSti), rod) ? 'does not exist (or cannot be read)' : 'points outside');
      if (!inde(reel, rodReel)) return afvis('points outside');
      // Astra, tredje runde: en MAPPE blev godkendt ud fra mappens egen sti - men Chrome gennemloeber
      // mappen og foelger links i den, saa bundle/key -> ~/.ssh/id_rsa kom med. Og en HARDLINK inde i
      // mappen er samme fil som en fil udenfor; realpath kan ikke se det.
      let st = null; try { st = statSync(reel); } catch {}
      if (!st || !st.isFile()) return afvis('is not a regular file (directories are not uploaded - they can contain links out of the working directory)');
      if (st.nlink > 1) return afvis('has several names on disk (hardlink) and may be a file outside the working directory');
      kanoniske.push(reel);
    }
    if (args && kanoniske.length) {
      args.files = kanoniske;
      delete args.file;
      delete args.file_path;
    }
  }

  // R173 (Opus, MAALT gennem den aegte server): stien blev foerst kontrolleret EFTER optagelsen, og billedet blev smidt vaek
  // ved afvisning. Navnet og en almindelig fil, der findes, afgoeres nu, foer der tages et billede. Links og hardlinks gaar
  // videre til sikkerhedstjekket nedenfor. Billedet er altid PNG (udvidelsen laver intet andet), saa kun .png.
  if (name === 'browser_screenshot' && args && args.path) {
    const oensket = resolve(process.cwd(), String(args.path));
    if (!/\.png$/i.test(oensket)) {
      throw new Error(`path must end in .png ("${args.path}"): a screenshot is PNG data, and it is only saved as a .png file. No screenshot was taken.`);
    }
    let st = null; try { st = lstatSync(oensket); } catch {}
    // R174 (Opus): en MAPPE ved navn x.png fik teksten «points outside (through a link)» (en mappe har nlink > 1).
    if (st && st.isDirectory()) throw new Error(`${oensket} is a folder, not a file, and no screenshot was taken. Choose a file name.`);
    skaermStiInde(args.path);   // arbejdsmappen og links - foer optagelsen
    // 1.35 (review af browser_pdf 30/11, maalt): overwrite paa en navngiven pipe frøs hele serveren - skrivningen ventede paa
    // en laeser, der aldrig kom. Noget, der findes og ikke er en almindelig fil, skrives der aldrig til.
    if (st && !st.isFile()) throw new Error(`${oensket} exists and is not a regular file (a pipe, a socket or a device), and no screenshot was taken. Choose another name.`);
    if (args.overwrite !== true) {
      if (st && st.isFile() && st.nlink === 1) {
        throw new Error(`A file already exists at ${oensket}, and no screenshot was taken. Pass overwrite: true to replace it, or ` +
          'choose another name.');
      }
    }
  }

  // 1.36.1: count of browser_console_logs ends up in page JavaScript (see consoleLogsCountFejl): checked here, before anything is sent.
  if (name === 'browser_console_logs') { const fejl = consoleLogsCountFejl(args); if (fejl) return fejl; }

  // 1.35 browser_pdf: samme regler som skaermbilledets sti, afgjort FOER Chrome laver PDF'en (R173-laeren: ellers koster en
  // afvist sti et helt kald). Stien er paakraevet: en PDF er en fil, ikke noget, en model kan laese som base64.
  // Alt, der kan afgoeres uden Chrome, afgoeres her (review 30/11): ogsaa NUL, for lange navne, en fil som forfader og et
  // maal, der findes, men ikke er en almindelig fil - en navngiven pipe fik ellers skrivningen til at fryse hele serveren.
  if (name === 'browser_pdf') filStiTjek(args, PDF_STI);
  // #133: optagelsens fil har PDF'ens regler (afgjort FOER Chrome optager noget), med .mp4. Kun start har en sti.
  // Optagelsen svarer JSON med beskrivelsens fejlkoder (e2e 2/12: en fil, der fandtes, gav ren tekst og aldrig file-exists).
  if (name === 'browser_recording' && args) {
    const felter = TOOLS.find(t => t.name === name).inputSchema.properties;
    const fejl = Object.keys(args).filter(k => !Object.hasOwn(felter, k)).map(k => `"${k}" is an unknown field`);
    if (args.mode !== undefined && args.mode !== 'video' && args.mode !== 'frames') fejl.push('"mode" must be "video" or "frames"');
    if (args.mode === 'frames') {
      for (const k of ['overwrite', 'max_fps', 'max_width']) if (args[k] !== undefined && args[k] !== false) fejl.push(`"${k}" is only for mode "video"`);
    }
    if (args.overwrite !== undefined && typeof args.overwrite !== 'boolean') fejl.push('"overwrite" must be true or false');
    if (fejl.length) return jsonFejl({ ok: false, error: 'invalid-argument', sent: false, note: `${fejl.join('; ')}. Nothing was recorded.` });
  }
  if (name === 'browser_recording' && args && args.action === 'start') {
    try { filStiTjek(args, args.mode === 'frames' ? BILLEDMAPPE_STI : OPTAGELSE_STI); } catch (e) {
      return jsonFejl({ ok: false, error: e?.kode || 'invalid-argument', sent: false, note: String(e?.message || e) });
    }
  }
  // 1.37 (row 2.5c): browser_download. The arguments and the path are decided here, before the page is touched; a refusal says sent:false.
  if (name === 'browser_download') {
    const afvis = (error, note) => jsonFejl({ ok: false, error, sent: false, note: `${note} Nothing was downloaded.` });
    if (!args || typeof args !== 'object' || Array.isArray(args)) return afvis('invalid-argument', 'The arguments must be an object with path and exactly one of selector or url.');
    const felter = TOOLS.find(t => t.name === name).inputSchema.properties;
    const ukendt = Object.keys(args).filter(k => !Object.hasOwn(felter, k));
    if (ukendt.length) return afvis('invalid-argument', `${ukendt.map(k => `"${k}" is an unknown field`).join('; ')}.`);
    const harSel = args.selector !== undefined && args.selector !== null;
    const harUrl = args.url !== undefined && args.url !== null;
    if (harSel === harUrl) return afvis('invalid-argument', 'Give exactly one of selector (the element to click) or url (the address to load).');
    if (harSel && (typeof args.selector !== 'string' || !args.selector.trim() || args.selector.length > 500)) {
      return afvis('invalid-argument', 'selector must be a non-empty string of at most 500 characters.');
    }
    if (harUrl) {
      let u = null; try { u = new URL(String(args.url)); } catch { /* not an address */ }
      if (typeof args.url !== 'string' || !u || !/^https?:$/.test(u.protocol) || args.url.length > 2000) {
        return afvis('invalid-argument', 'url must be an absolute http or https address of at most 2000 characters (a data: or blob: file is reached by clicking the element that holds it).');
      }
    }
    if (args.timeout_ms !== undefined && (typeof args.timeout_ms !== 'number' || !Number.isFinite(args.timeout_ms) || args.timeout_ms < 1000)) {
      return afvis('invalid-argument', `timeout_ms must be a number of at least 1000 (at most ${DOWNLOAD_FRIST_MAKS_MS}, default ${DOWNLOAD_FRIST_STANDARD_MS}).`);
    }
    if (args.overwrite !== undefined && typeof args.overwrite !== 'boolean') return afvis('invalid-argument', 'overwrite must be true or false.');
    try { filStiTjek(args, DOWNLOAD_STI); } catch (e) {
      return jsonFejl({ ok: false, error: e?.kode === 'file-exists' ? 'file-exists' : 'invalid-argument', sent: false, note: String(e?.message || e) });
    }
  }
  return null;
}

// Tools whose own check refuses these arguments before it acts, with a note that says what to do. The shared check in kaldVaerktoej
// has no note, so it lets such a call go on, and the tool answers. Each line is true only when that check is certain to refuse:
// anything it would accept or ignore (width: "390", null) stays with the shared check. The checks are here or in background.js.
const givet = v => v !== undefined && v !== null;
const ikkeTal = v => typeof v === 'string' && !Number.isFinite(Number(v));
const udenFor = (v, liste) => givet(v) && typeof v !== 'object' && !liste.includes(String(v).toLowerCase());
const EGET_AFSLAG = {
  browser_download: () => true,
  browser_recording: () => true,
  browser_navigate: a => typeof a.url !== 'object' && !URL.canParse(String(a.url)),
  browser_extract_list: a => typeof a.selector === 'number',   // answers no-rows with a note; nothing is scrolled
  browser_press_key: a => typeof a.key !== 'string',
  browser_dismiss_overlays: a => !!a.scope && !['non_critical', 'aggressive'].includes(a.scope),
  browser_set_combobox: a => typeof a.selector === 'string' && !!a.selector && !Array.isArray(a.values) && (!givet(a.value) || a.value === ''),
  browser_network: a => !['start', 'read', 'stop'].includes(a.action) || (a.action !== 'start' && ['string', 'number'].includes(typeof a.tab_id) && a.tab_id !== '' && !Number.isInteger(Number(a.tab_id))),
  browser_emulate: a => (givet(a.reset) && typeof a.reset !== 'boolean') || udenFor(a.preset, ['phone', 'tablet', 'desktop']) ||
    ['width', 'height', 'device_scale_factor'].some(k => ikkeTal(a[k])) || ['mobile', 'touch'].some(k => givet(a[k]) && typeof a[k] !== 'boolean') ||
    (givet(a.color_scheme) && !['light', 'dark'].includes(a.color_scheme)),
  browser_pdf: a => typeof a.path === 'string' && !!a.path.trim() && (udenFor(a.format, ['a4', 'letter', 'legal', 'a3']) || (givet(a.scale) && typeof a.scale !== 'number')),
  browser_console_logs: a => a.count !== undefined && typeof a.count !== 'number',
  browser_get_new_tab: a => givet(a.tab_id) && !Number.isInteger(a.tab_id),
  browser_set_group_label: a => a.color !== '' && udenFor(a.color, GRUPPEFARVER),
  browser_fill_secret: a => typeof a.selector !== 'string' || !a.selector.trim() || !givet(a.reason),
  browser_secret_to_keychain: a => typeof a.selector !== 'string' || !a.selector.trim() || !noeglering.gyldigtNavn(a.service) || !noeglering.gyldigtNavn(a.account),
  browser_partition: a => !['new', 'close'].includes(a.action) || (a.action === 'new' && givet(a.profile) && typeof a.profile !== 'string'),
};
const GRUPPEFARVER = TOOLS.find(t => t.name === 'browser_set_group_label').inputSchema.properties.color.enum;
function svarerSelv(name, args) {
  if (args === undefined) args = {};
  if (!args || typeof args !== 'object' || Array.isArray(args)) return name === 'browser_download';
  // The lane is chosen before any tool runs, and an id that is not text is refused there with a note.
  if (name !== 'browser_partition' && givet(args.partition) && typeof args.partition !== 'string' && Object.hasOwn(TOOLS.find(t => t.name === name).inputSchema.properties, 'partition')) return true;
  return Object.hasOwn(EGET_AFSLAG, name) && EGET_AFSLAG[name](args);
}

async function kaldVaerktoej(request, kald = { bane: standardBane }) {
  const { name } = request.params;
  let args = request.params.arguments;
  // Validate before choosing a lane, writing feedback or sending any command.
  // Batch has its own whole-call preflight and uses this same check for each step.
  // A call the tool's own check refuses with a note goes on to that check (see EGET_AFSLAG).
  if (name !== 'browser_batch' && TOOLS.some(tool => tool.name === name) && !svarerSelv(name, args)) {
    const problems = validerKald(name, args === undefined ? {} : args);
    if (problems.length) return jsonFejl({ ok: false, error: 'invalid-argument', sent: false, tool: name, problems,
      // On its own the tool would arm a handler for a wrong action and say so in its note, so the refusal says that nothing was armed.
      ...(name === 'browser_handle_dialog' ? { note: `${problems.join('; ')}. No dialog handler was armed.` } : {}) });
  }
  lastActivity = Date.now();
  let taeltPaa = null;   // review F5: banen, hvor dette enkeltkald er talt med i bane.enkelt (talt ned i finally, paa hver udgang)

  try {
    const methodMap = {
      browser_navigate: 'navigate',
      browser_get_page_content: 'get_page_content',
      browser_snapshot: 'snapshot',
      browser_screenshot: 'screenshot',
      browser_execute_script: 'execute_script',
      browser_click: 'click',
      browser_fill: 'fill',
      browser_fill_secret: 'fill_secret',
      browser_secret_to_keychain: 'secret_to_keychain',
      browser_wait: 'wait',
      browser_press_key: 'press_key',
      browser_scroll: 'scroll',
      browser_hover: 'hover',
      browser_fetch: 'fetch',
      browser_select_option: 'select_option',
      browser_handle_dialog: 'handle_dialog',
      browser_wait_for_network: 'wait_for_network',
      browser_list_tabs: 'list_tabs',
      browser_get_cookies: 'get_cookies',
      browser_get_local_storage: 'get_local_storage',
      browser_ask_user: 'ask_user',
      browser_select_frame: 'select_frame',
      browser_list_frames: 'list_frames',
      browser_get_new_tab: 'get_new_tab',
      browser_switch_tab: 'switch_tab',
      browser_close_tab: 'close_tab',
      browser_set_group_label: 'set_group_label',
      browser_network: 'network',
      browser_pdf: 'pdf',
      browser_emulate: 'emulate',
      browser_upload_file: 'upload_file',
      browser_set_cookies: 'set_cookies',
      browser_set_local_storage: 'set_local_storage',
      browser_console_logs: 'console_logs',
      browser_solve_captcha: 'solve_captcha',
      browser_set_date: 'set_date',
      browser_dismiss_overlays: 'dismiss_overlays',
      browser_set_combobox: 'set_combobox',
      browser_drop_file: 'drop_file',
      browser_double_click: 'double_click',
      browser_right_click: 'right_click',
      browser_click_xy: 'click_xy',
      browser_reattach_debugger: 'reattach_debugger',
      browser_extract_list: 'extract_list',
      browser_recording: 'recording',
      browser_download: 'download',
    };

    if (name === 'browser_about') {
      return handleAbout(args);
    }

    if (name === 'browser_provide_feedback') {
      return await handleProvideFeedback(args);
    }

    if (name === 'browser_partition') {
      return await handlePartition(args);
    }

    // 1.35: en batch vaelger selv sin bane (partition staar oeverst paa batchen) og koerer sine trin gennem dette kald igen.
    if (name === 'browser_batch') {
      return await handleBatch(args, kald);
    }

    // 1.32 (S5, #20): `partition` vaelger banen og sendes ikke videre til udvidelsen. Et ukendt eller lukket id kaster
    // partition-not-found / partition-closed (sent:false) - kaldet gaar aldrig til standardbanen i stedet.
    // 1.35: et trin i en batch faar batchens bane med (kald.batchBane) - trinnets argumenter har ingen partition (valideringen
    // afviser den), og uden dette ville trinnet ende paa standardbanen.
    const bane = kald.batchBane ?? baneForKald(args?.partition);
    kald.bane = bane;
    if (args && Object.hasOwn(args, 'partition')) {
      args = { ...args };
      delete args.partition;
    }
    // 1.35 (§6.10): imens en batch koerer paa banen, koerer intet andet kald paa den - det ville komme ind midt i batchen, og et
    // kald i koe taeller mod klientens frist. Svaret er et afslag, der ikke har sendt noget.
    if (bane.batch && !kald.batchBane) {
      kald.laneBusy = true;
      return laneOptaget(bane);
    }
    // Banetjekket er bestaaet. Review F3: kun et kald paa et rigtigt vaerktoej er et banekald, der maa bruge en ventende batch-note
    // (et ukendt vaerktoejsnavn er det ikke). Review F5: et enkeltkald taelles, saa en batch, der starter imens, kan afvises; et
    // trin i en batch (kald.batchBane) taelles ikke, og selve batchen gaar ud foer banetjekket.
    if (name === 'browser_extract_token' || Object.hasOwn(methodMap, name)) kald.laneKald = true;
    if (!kald.batchBane) { bane.enkelt++; taeltPaa = bane; }

    if (name === 'browser_extract_token') {
      return await handleExtractToken(args, bane);
    }

    // Kun methodMap's egne noegler (samme fejlklasse som extract_token, R53-Opus): «constructor» fandtes paa prototypen.
    const method = Object.hasOwn(methodMap, name) ? methodMap[name] : undefined;
    if (!method) {
      return { content: [{ type: 'text', text: `Unknown tool: ${name}` }], isError: true };
    }

    const stiSvar = stiTjek(name, method, args);
    if (stiSvar) return stiSvar;

    // #133: optagelsen har sin egen gang (filen aabnes her, foer start sendes; stop og status svares af serveren).
    if (name === 'browser_recording') return await handleRecording(args || {}, bane);
    // 1.37 (row 2.5c): a download is a file this server writes, so it has its own way too (see handleDownload).
    if (name === 'browser_download') return await handleDownload(args || {}, bane);

    // extract_list scrolls a container in a loop (up to 300 rounds × wait_ms), so the 30 s
    // default would kill a long mail list mid-walk and report a partial set as complete.
    // R173 (Opus): wait med en timeout over 30 s ramte serverens frist foer sin egen; fristen foelger nu timeout (hoejst 60 s).
    const timeout = kaldFrist(method, args);
    if (name === 'browser_secret_to_keychain') return await handleSecretToKeychain(args || {}, bane, timeout);   // 1.37 (row 9.5): see handleSecretToKeychain
    if (name === 'browser_fill_secret') {
      // 1.37 (row 2.5b): see hemmeligSvar. A refusal from the parring gate (pairing-needed ...) and the like carries no value and goes on as it is.
      let r;
      try { r = await sendToExtension(method, args || {}, timeout, bane); } catch (e) {
        if (e && e.svar) {
          if (e.svar.error === 'timeout' || e.svar.error === 'no-answer') return hemmeligAfbrudt(e);
          throw e;
        }
        return hemmeligAfbrudt(e);
      }
      return hemmeligSvar(r);
    }
    const result = await sendToExtension(method, args || {}, timeout, bane);

    if (name === 'browser_fetch' && result?.ok === false && result.error === 'Failed to fetch') {
      return jsonFejl({ ...result,
        note: 'Chrome did not report the cause of the fetch failure. Check url, network access and whether the server is reachable. ' +
          'Connection, DNS, TLS or extension policy failures can look the same. The request may have reached the server; ' +
          'check its state before you retry a request that changes data.' });
    }

    if (name === 'browser_pdf') {
      if (result && result.ok === true) {
        // Udvidelsen er den anden ende af en lokal forbindelse, ikke en kilde, vi stoler blindt paa: stoerrelse og indhold
        // afgoeres her igen, og intet af det gaar ud til modellen.
        if (typeof result.pdf !== 'string' || !result.pdf) throw new Error('The extension answered without PDF data, and nothing was written.');
        if (result.pdf.length > PDF_MAKS_BASE64) {
          throw new Error(`The extension answered with about ${Math.round(result.pdf.length * 3 / 4 / 1048576)} MB, more than this tool carries (${Math.round(PDF_MAKS_BASE64 * 3 / 4 / 1048576)} MB), and nothing was written.`);
        }
        const targetPath = skaermStiInde(args.path);   // igen lige foer skrivningen: det, stien peger paa, kan vaere skiftet imens
        let st = null; try { st = lstatSync(targetPath); } catch {}
        if (st && !st.isFile()) throw new Error(`${targetPath} is not a regular file, and nothing was written. Choose another name.`);
        const data = Buffer.from(result.pdf, 'base64');
        // Kun det, der ER en PDF ved sin begyndelse og sin slutning, skrives.
        if (data.length < 12 || data.subarray(0, 5).toString('latin1') !== '%PDF-' || !data.subarray(Math.max(0, data.length - 1024)).includes('%%EOF')) {
          throw new Error('The extension answered with data that is not a PDF, and nothing was written.');
        }
        mkdirSync(dirname(targetPath), { recursive: true });
        try {
          writeFileSync(targetPath, data, { flag: args.overwrite === true ? 'w' : 'wx' });   // wx er atomisk: findes filen, skrives intet
        } catch (e) {
          if (e && e.code === 'EEXIST') {
            throw new Error(`A file already exists at ${targetPath}, and nothing was written. Pass overwrite: true to replace it, or choose another name.`);
          }
          throw e;
        }
        return { content: [{ type: 'text', text: JSON.stringify({ ok: true, saved: targetPath, bytes: data.length, url: result.url, title: result.title,
          format: result.format, landscape: result.landscape }, null, 2) }] };
      }
      // Alt andet er en fejl: udvidelsens fejlkode gaar videre som fejl, og PDF-data gaar aldrig ud til modellen.
      const ud = result && typeof result === 'object' ? { ...result } : { ok: false, error: 'pdf-failed', note: 'The extension answered without a result, and nothing was saved.' };
      delete ud.pdf;
      if (ud.ok !== false) { ud.ok = false; if (!ud.error) ud.error = 'pdf-failed'; }
      return { content: [{ type: 'text', text: JSON.stringify(ud, null, 2) }], isError: true };
    }

    if (name === 'browser_screenshot' && result?.image) {
      const isJpeg = result.image.startsWith('data:image/jpeg');
      const prefix = isJpeg ? /^data:image\/jpeg;base64,/ : /^data:image\/png;base64,/;
      const mimeType = isJpeg ? 'image/jpeg' : 'image/png';
      const base64 = result.image.replace(prefix, '');
      // The image is in DEVICE pixels; browser_click_xy takes CSS pixels. Measured 2026-10-04 at
      // devicePixelRatio 1.65: a position read off the image missed by ~450 px. Say how to convert.
      const vp = result.viewport;
      const viewportNote = vp && vp.css_width && vp.css_height && vp.device_pixel_ratio
        ? [{ type: 'text', text:
            `Viewport: ${vp.css_width}×${vp.css_height} CSS pixels, devicePixelRatio ${vp.device_pixel_ratio}` +
            (vp.image_width ? `, image ${vp.image_width}×${vp.image_height} pixels` : '') + '. ' +
            `browser_click_xy takes CSS pixels: for a point at (x, y) in an image shown W pixels wide, ` +
            `click (x / W × ${vp.css_width}, y / W × ${vp.css_width}).` }]
        : [];
      // R127 (Astra, MAALT i model): udvidelsen markerer et billede fra foer vinduet blev haevet med stale + en note - men
      // serveren smed begge vaek, saa agenten aldrig saa advarslen. De gaar nu med ud i begge returveje.
      const staleNote = result.stale
        ? [{ type: 'text', text: `stale: true - ${result.note || 'This picture is older than the request; the page may have changed since.'}` }]
        : [];

      if (args && args.path) {
        // MAALT 23/8: ingen indeslutning. En sti med ../../.. skrev til
        // /private/tmp/a360-udenfor/x.png. Argumenterne kommer fra en model der laeser
        // FREMMEDE websider, saa en prompt-injektion paa en vilkaarlig side kunne
        // overskrive en fil i brugerens hjemmemappe med PNG-bytes.
        const targetPath = skaermStiInde(args.path);
        // 1.33 (privat rapport, fund i R172; MAALT af begge bedoemmere paa d002938): stien kunne vaere enhver fil i
        // arbejdsmappen, og package.json og .vscode/tasks.json blev overskrevet med PNG-bytes. Stien kommer fra en model, der
        // laeser fremmede sider. Nu: kun en billedendelse, og en fil, der findes, overskrives kun med overwrite: true.
        if (!/\.png$/i.test(targetPath)) {
          throw new Error(`path must end in .png ("${args.path}"): a screenshot is PNG data, and it is only saved as a .png file.`);
        }
        const erstat = args.overwrite === true;
        { let st2 = null; try { st2 = lstatSync(targetPath); } catch {} if (st2 && !st2.isFile()) throw new Error(`${targetPath} is not a regular file, and nothing was written. Choose another name.`); }
        mkdirSync(dirname(targetPath), { recursive: true });
        // wx er atomisk: findes filen, skrives der intet - ogsaa hvis den blev oprettet lige foer.
        try {
          writeFileSync(targetPath, Buffer.from(base64, 'base64'), { flag: erstat ? 'w' : 'wx' });
        } catch (e) {
          if (e && e.code === 'EEXIST') {
            throw new Error(`A file already exists at ${targetPath}, and nothing was written. Pass overwrite: true to replace ` +
              'it, or choose another name.');
          }
          throw e;
        }
        return {
          content: [
            { type: 'text', text: `Screenshot successfully saved to: ${targetPath}` },
            { type: 'image', data: base64, mimeType },
            ...staleNote,
            ...viewportNote,
          ]
        };
      }

      return { content: [{ type: 'image', data: base64, mimeType }, ...staleNote, ...viewportNote] };
    }

    // 1.37 (row 2.4): at a wall the answer also says where the desktop tool takes over (see lavHandover). Not a wall: unchanged.
    if (result && typeof result === 'object' && !Array.isArray(result) && 'tab_id' in result) {
      const egetId = bane && bane.laas && bane.laas.conn ? bane.laas.conn.extensionId : null;
      const h = haandterHandover(name, result, { id: result.tab_id, url: result.url }, egetId);
      if (h) result.handover = h;
    }
    const response = {
      content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
    };
    // #69 (1.30.3): navigate og handle_dialog svarer ok:false med en fejlkode, naar de ikke kan bevise udfaldet. De svar er
    // fejl for klienten ogsaa (isError), saa en agent ikke laeser «ok:false, beforeunload-blocked» som et gennemfoert kald.
    if (result && result.ok === false && NAV_DIALOG_FEJL.has(result.error)) response.isError = true;

    // Notify on first call if extension was updated
    if (extensionUpdated) {
      extensionUpdated = false;
      response.content.push({
        type: 'text',
        text: '\n⚠️ Extension was updated on startup. Ask the user to reload the extension in chrome://extensions (click 🔄 on Agent360 Browser MCP).',
      });
    }

    return response;
  } catch (err) {
    // 1.31 (S3): valget af installation svarer med et JSON-fejlsvar (error, sent:false, note), ligesom navigate's fejlkoder.
    if (err && err.svar) return { content: [{ type: 'text', text: JSON.stringify(err.svar, null, 2) }], isError: true };
    // R62 (Astra): advarslen kom ikke med, naar det naeste kald fejlede - nu faar ogsaa fejlsvaret den via indpakningen.
    const fejlSvar = {
      // 3/12 (review N5): kaldets egen bane (partition eller batch), saa forklaringen laeser den udvidelse, kaldet faktisk koerte paa.
      content: [{ type: 'text', text: forklarSkaevhed(err.message, kald.bane) }],
      isError: true,
    };
    // 1.37 (row 2.4): a wall that came as an error carries the tab; the explanation above stays, the handover is a second part.
    if (err && err.tab_id !== undefined) {
      const h = haandterHandover(name, err.message, { id: err.tab_id, url: err.url }, err.extensionId);
      if (h) fejlSvar.content.push({ type: 'text', text: JSON.stringify({ handover: h }, null, 2) });
    }
    return fejlSvar;
  } finally {
    if (taeltPaa) taeltPaa.enkelt--;
  }
}

// ── 1.35: browser_batch ─────────────────────────────────────────────────────────────────────────────────────────────────
// Mange trin i ét kald. Hvert trin gaar gennem kaldVaerktoej - SAMME indgang som et enkeltkald, med batchens bane - saa stiens
// regler, pausen, dialogvagten, fristerne og de aerlige fejlkoder gaelder uaendret. Valideringen, stopreglerne og svaret bor i
// batch.js (ren logik, proevet uden server); her er det, der kraever serveren: banen, banelaasen, forbindelsen og afbrydelsen.
// Designet: ~/.claude/plans/browsermcp-133/DESIGN-BATCH-VAERKTOEJ.md (afsnit 6 vinder over 2-5).

const jsonFejl = (o) => ({ content: [{ type: 'text', text: JSON.stringify(o, null, 2) }], isError: true });

function laneOptaget(bane) {
  return jsonFejl({ ok: false, error: 'lane-busy', sent: false,
    note: `A browser_batch of ${bane.batch.antal} steps has been running on this lane for ${Math.round((Date.now() - bane.batch.start) / 1000)} s. ` +
      'Nothing was sent: a call in the middle of a batch would change the page under it. Call again when the batch has answered.' });
}

// Review F5: laasen virker begge veje. Et enkeltkald, der allerede koerer, naar batchen kommer, ville koere ind i batchens trin.
function laneOptagetAfEnkelt(bane) {
  return jsonFejl({ ok: false, error: 'lane-busy', sent: false,
    note: `${bane.enkelt === 1 ? 'A single call is' : `${bane.enkelt} single calls are`} still running on this lane. ` +
      'Nothing was sent: a batch started now would run its steps on the same page as that call. Call again when it has answered.' });
}

// Valideringen kalder de samme sti-regler som trinnet (stiTjek) - paa en KOPI, for upload skriver de kanoniske stier ind i args.
function stiTjekTilBatch(tool, args) {
  try {
    const svar = stiTjek(tool, tool.replace(/^browser_/, ''), structuredClone(args));
    return svar ? String(svar.content?.[0]?.text || 'the path was refused').replace(/\s+/g, ' ').trim() : null;
  } catch (e) {
    return String(e?.message || e).replace(/\s+/g, ' ').trim();
  }
}

// Banens forbindelse, som flaget batch_safe laeses paa: den, det foerste trin faar. Samme ventetid som det foerste kald paa en bane
// (sendTilBane), saa valget er afgjort, foer der laeses. Giver null, naar ingen udvidelse forbandt inden fristen.
async function batchForbindelse(bane, signal) {
  await sikrePort(bane);
  stopHvisLukket(bane, false);
  if (!bane.laas && bane.portBundetTid) {
    const rest = bane.portBundetTid + FOERSTE_VALG_MS - Date.now();
    if (rest > 0) await ventPaaBane(bane, rest);
    stopHvisLukket(bane, false);
  }
  const slut = Date.now() + BATCH_FORBINDELSE_MS;
  for (;;) {
    const c = activeConnection(bane);
    // En udvidelse fra foer 1.28 hilser aldrig: efter 3 s uden hilsen er svaret afgjort (den melder ikke batch_safe).
    if (c && parring.harMeldtSig(c)) return c;
    if (Date.now() >= slut || signal?.aborted) return c;
    await ventPaaBane(bane, 250);
    stopHvisLukket(bane, false);
  }
}

async function handleBatch(args, kald) {
  const bane = baneForKald(args?.partition);   // kaster partition-not-found / partition-closed (sent:false)
  kald.bane = bane;
  if (bane.batch) { kald.laneBusy = true; return laneOptaget(bane); }
  if (bane.enkelt > 0) { kald.laneBusy = true; return laneOptagetAfEnkelt(bane); }
  kald.laneKald = true;   // banen er fundet og tjekket: svaret maa bruge en ventende batch-note (review F3)
  // Hele kaldet tjekkes, foer noget sendes (§2.3, §6.6, §6.7, §6.11). Et afslag har sent:false.
  const v = valider(args, { frist: (tool, a) => kaldFrist(tool.replace(/^browser_/, ''), a), stiTjek: stiTjekTilBatch });
  if (!v.ok) return jsonFejl(afvisning(v.fejl));

  const start = Date.now();
  bane.batch = { start, antal: v.trin.length };   // banelaasen: SYNKRONT efter valideringen, foer den foerste await
  try {
    const conn = await batchForbindelse(bane, kald.signal);
    if (!conn) {
      return jsonFejl({ ok: false, error: 'extension-not-connected', sent: false,
        note: `No Browser MCP extension is connected to this lane (waited ${Math.round(BATCH_FORBINDELSE_MS / 1000)} s). Nothing was sent. ` +
          'Call any single browser tool (for example browser_list_tabs): its answer says what is missing, and it connects the extension. Then send the batch again.' });
    }
    if (!conn.batchSafe) {
      return jsonFejl({ ok: false, error: 'batch-not-supported', sent: false, extension_version: conn.version || null, needs: BATCH_FRA,
        note: `The connected extension (${conn.version ? 'v' + conn.version : 'version not reported'}) does not report batch support. ` +
          `browser_batch relies on the pause ("Stop all agents") and the dialog guard that extension ${BATCH_FRA} and newer have. Nothing was sent. ` +
          'Use the single browser tools meanwhile, or update the extension (Chrome Web Store; for an unpacked copy, reload it at chrome://extensions).' });
    }
    const aborteret = () => kald.signal?.aborted === true;
    const r = await koerTrin(v.trin, {
      // Trinnet faar en KOPI af sine argumenter (upload skriver i dem), og en laesning faar max_chars med, saa vaerktoejet selv siger,
      // at det skar (§6.12).
      udfoer: (t) => {
        const a = structuredClone(t.args);
        if (t.tool === 'browser_get_page_content' && a.max_chars === undefined) a.max_chars = LAES_TEGN;
        return kaldVaerktoej({ params: { name: t.tool, arguments: a } }, { bane, batchBane: bane, signal: kald.signal });
      },
      aborteret,
      // Armeringer og optagelser bor i udvidelsens service worker: skifter banens forbindelse, er det ikke den samme udvidelse mere.
      forbindelseFejl: () => (bane.lukket || !baner.has(bane) ? 'the partition was closed'
        : activeConnection(bane) !== conn ? 'the extension connection on this lane is no longer the one the batch started with (arming and recordings do not carry over)'
        : null),
      nu: Date.now, budget: v.budget, start,
    });
    const { svar, note } = byggSvarOgNote(r, v.trin.length);
    // Klienten opgav kaldet, mens det koerte: dens svar kommer ikke frem. Det gemmes paa banen og lægges én gang foran det naeste (§6.1).
    // Billeder gemmes ikke (hoejst 2, og de kan tages igen); teksten er hele batch-svaret, og svaret er allerede uden de sendte vaerdier.
    // Review F3: en anden opgivet batch overskriver ikke den foerste; noterne samles, aeldste foerst, og holdes under 80000 tegn.
    // Review 2 R1: er noten for lang, kortes laesningernes tekst foerst; trinlinjerne, de afsluttende linjer og det stoppende svar bliver.
    if (r.afbrudt) bane.batchRest = samlRest(bane.batchRest, note);
    return svar;
  } finally {
    bane.batch = null;
  }
}

// Naar udvidelsen er aeldre end serveren, svarer den `Unknown method: X` - og det er
// alt brugeren ser. Serveren kan faa en nyere npm-version ved opstart, mens udvidelsen
// venter paa butiksgodkendelse, Chrome-download eller aktivering. Historisk eksempel:
// otte vaerktoejer i serveren som en 1.25.0-udvidelse ikke kender
// (click_xy, double_click, right_click, extract_list, reattach_debugger og de tre
// udklipsholder-vaerktoejer, alle fra v1.26.0).
//
// Serveren VED at udvidelsen er gammel: den sendte intet haandtryk, eller den melder en version, der er aeldre end serverens
// (3/12, raekke 44 - se forklarSkaevhed). Saa i stedet for
// en gaadefuld fejl faar brugeren at vide hvorfor - og hvad de kan goere imens.
const ERSTATNINGER = {
  double_click: 'call `browser_click` twice',
  right_click: 'use `browser_execute_script` with a contextmenu event',
  click_xy: 'use `browser_click` with a selector',
  extract_list: 'use `browser_get_page_content` and scroll with `browser_scroll`',
  reattach_debugger: 'reload the extension on chrome://extensions',
  snapshot: 'if you need a key shown on the page, ask the person to copy it to where it is needed',
};

// 1.37 (row 2.4, D24a): a wall is a place Browser MCP cannot reach. The answer then names the wall and the tab, says what the desktop
// tool does in that same tab, and `resume` leads back here. Pure and self-contained (the proof runs it on its own): no other name of
// this module is used. `signal` is an error message (string) or the extension's result (object); `tab` is { id, url }; `egetId` is
// the id of the connected Browser MCP extension. Not a wall, or no usable tab: null.
function lavHandover({ signal, tab, egetId }) {
  const BUTIKS_ID = 'jdehgalffmffhfhmmhaokfbfnafnmgcl';
  if (!tab || !Number.isInteger(tab.id) || tab.id < 0 || typeof tab.url !== 'string' || !tab.url) return null;
  const msg = typeof signal === 'string' ? signal
    : (signal && typeof signal === 'object' && typeof signal.error === 'string' ? signal.error : '');
  if (!msg) return null;
  // Same unwrapping as forklarSkaevhed: the sentence execute_script puts first, and the reattach wrapper.
  const kerne = msg.replace(/^The code was not run \(nothing was sent\): /, '').replace(
    /^Debugger attach failed after 3 attempts \(tab \d+\)\. Last: (.*?)\. If persistent: [\s\S]*$/, '$1').trim();
  let wall = null;
  let step = null;
  if (/^(?:Debugger attach failed:\s*)?The extensions gallery cannot be scripted\.?$/i.test(kerne)) {
    wall = 'T1 Chrome Web Store and developer console';
    step = 'Chrome forbids every extension to script this page. The desktop tool reads or presses in this same tab: find the ' +
      'window from the tab id and url, check its title and url, then act.';
  } else if (kerne === 'file-access-off') {
    wall = 'T2 file access is off for this extension';
    step = 'Open chrome://extensions, find the Browser MCP extension, and turn on Allow access to file URLs. The desktop tool ' +
      'may do this in this same tab only with the person\'s consent: the switch is a change to the person\'s browser, so ask first.';
  } else if (kerne === 'file-chooser-without-node') {
    wall = 'T3 native file dialog';
    step = 'The file dialog is an operating-system window that no extension reaches. The desktop tool controls the dialog and ' +
      'chooses the file in this same tab.';
  } else if (/Cannot (?:access|execute scripts on|interact with) chrome:\/\/ pages/i.test(kerne) ||
      (/Cannot access a chrome:\/\/ URL/i.test(kerne) && /^chrome:\/\//i.test(tab.url)) ||
      // The answer a real call gets when the session's active tab is chrome:// and it has other tabs (getSessionTab's list).
      (/^This session's active tab is a chrome:\/\/ page, which cannot be scripted\b/.test(kerne) && /^chrome:\/\//i.test(tab.url))) {
    if (/^chrome:\/\/(?:settings\/passwords|password-manager)/i.test(tab.url)) return null;
    wall = 'T5 chrome:// page';
    step = 'chrome:// pages cannot be scripted by any extension. The desktop tool may read the page, or take a reversible step on ' +
      'it, in this same tab; anything it changes needs the person\'s consent.';
  } else if (/The tab shows an extension page \(chrome-extension:\)/.test(kerne)) {
    const m = /^chrome-extension:\/\/([^/?#]+)/i.exec(tab.url);
    if (!m) return null;
    const id = m[1].toLowerCase();
    if (id === BUTIKS_ID || (typeof egetId === 'string' && egetId && id === egetId.toLowerCase())) return null;
    wall = 'T6 another extension\'s page';
    step = 'This is a page of another extension, not Browser MCP. The desktop tool may read it in this same tab. A password ' +
      'manager is refused: its pages are never read or acted on.';
  } else if (/ExtensionsSettings policy/i.test(kerne)) {
    wall = 'T7 company policy (ExtensionsSettings)';
    step = 'An ExtensionsSettings policy set by the person\'s organisation blocks scripting on this page. The reason stays as ' +
      'stated. The desktop tool may take a step in this same tab only if the policy and its access guard allow that step; else stop and say so.';
  } else if (kerne === 'window-covered') {
    wall = 'T17 covered window';
    step = 'The Chrome window is covered or there are several windows. The desktop tool finds the right Chrome window from the ' +
      'tab id and url, and asks the person if more than one window fits, before it acts.';
  }
  if (!wall) return null;
  return {
    wall,
    tab: { id: tab.id, url: tab.url },
    step,
    resume: 'when the step is done, call browser_* again on this tab',
    no_desktop_tool: 'If this session has no desktop tool, tell the person this step needs desktop control, which they get from ' +
      'Computer MCP at https://computermcp.dev. Do not fetch or set it up yourself, and give no command for it.',
  };
}

// Puts a handover on a tool answer (object with tab_id) and logs the transition. Returns the handover or null.
function haandterHandover(tool, signal, tab, egetId) {
  let h = null;
  try { h = lavHandover({ signal, tab, egetId }); } catch { h = null; }
  if (!h) return null;
  try {
    skrivTilLogbog({ kind: 'handover', tool, wall: h.wall, what_happened: `Handover: ${h.wall}`, url: afkortUrl(h.tab.url) });
  } catch {}
  return h;
}

function forklarSkaevhed(besked, bane) {
  // MAALT 4/11 i Gustavs eget Chrome: paa Chrome Web Store og paa udviklerkonsollen svarer Chrome
  // (Trin 2 rettet 22/11: «usynlig bag et andet vindue» var en fejldiagnose. Maalt 5/11: Chrome viser
  // siden, naar dens skaermlaeser-kontakt AXEnhancedUserInterface er taendt - ogsaa bagved og paa en
  // slukket skaerm - og traeet bygges 3-15 s efter kontakten.)
  // ordret «The extensions gallery cannot be scripted.» - og foer i dag loeb de fem ord igennem
  // raat. En agent der laeser dem, konkluderer at siden ikke kan automatiseres, og bygger en omvej.
  // Det kostede os uger: en hel ekstra Chrome-profil med fejlfinder-port, som til sidst viste sig
  // at aabne sine vinduer paa en SLUKKET skaerm. Spaerren er Chromes egen og kan ikke slaas fra -
  // men den gaelder kun UDVIDELSEN. Et vaerktoej paa skrivebordsniveau (computer-mcp, som ikke er en
  // udvidelse) kan laese og trykke paa netop den side. Fejlen skal derfor baere overdragelsen, ikke
  // bare afvisningen - og den skal sige HVORDAN det andet vaerktoej finder den rigtige fane.
  // Unwrap only the debuggerAttach wrapper emitted by this extension. A path or
  // another error that merely quotes the diagnostic must keep its own meaning.
  // X5 (30/11-2026, MAALT i isoleret Chrome paa butikkens side): browser_execute_script saetter sin egen saetning foran
  // («The code was not run (nothing was sent): Debugger attach failed …»), saa raadet udeblev netop for det vaerktoej, og
  // agenten fik de raa ord. Saetningen skrælles af foer genkendelsen; svaret bærer stadig hele beskeden, «not run» med.
  const butikBesked = String(besked || '').replace(/^The code was not run \(nothing was sent\): /, '').replace(
    /^Debugger attach failed after 3 attempts \(tab \d+\)\. Last: (.*?)\. If persistent: [\s\S]*$/, '$1');
  if (/^(?:Debugger attach failed:\s*)?The extensions gallery cannot be scripted\.?$/i.test(butikBesked)) {
    return `Error: ${besked}\n\n` +
      'This is Chrome\'s own rule, not a bug and not a permission you can grant: NO extension may ' +
      'script a Chrome Web Store page, the developer console (chrome.google.com/webstore/devconsole) ' +
      'included. Reloading, retrying or asking the user to allow it will not change it.\n\n' +
      'What still works from here: browser_navigate, browser_list_tabs and browser_switch_tab. Only ' +
      'reading and acting INSIDE the page is blocked. So navigate here with this server, then hand ' +
      'the page over.\n\n' +
      'HAND OVER to a desktop-level tool (computer-mcp or the like - it is not an extension, so the ' +
      'rule does not apply to it):\n' +
      '1. Identify the target tab by its id from the preceding browser call, and check its title ' +
      'and URL in browser_list_tabs. If it is not the visible tab, browser_switch_tab with that id ' +
      'makes it visible in its window; leave bring_to_front false. Read the ' +
      '"session" field that browser_list_tabs returns as an extra hint: a grouped tab may show ' +
      'that label in the window title. A tab opened with eget_vindue is ungrouped, and custom ' +
      'group labels can repeat. Verify the target title and URL in the desktop tool before acting; ' +
      'the group label alone does not identify the window.\n' +
      '2. Chrome builds a page\'s accessibility tree only after a tool switches it on, and the first ' +
      'read can come back without page content while it builds (measured 5/11: 3-15 seconds). Read ' +
      'again. Do not bring the window to the front for this: the page was read with its window ' +
      'behind others, and even on a display that was off. Search narrowly in the desktop tool (this ' +
      'window\'s title and a role): a search across every Chrome window can run out of time before it ' +
      'reaches this one (measured 7/12).\n' +
      '3. If the tree still has no page content after that, take ONE screenshot of that window, ' +
      'describe what you see, and hand the step to the person - do not guess coordinates.\n\n' +
      'Uploading a file on these pages (a new package, a store image) is the same case: ' +
      'browser_upload_file and browser_drop_file cannot attach a file here either. The desktop tool ' +
      'presses the upload button, and the file is chosen in the operating system\'s file dialog. That ' +
      'dialog may only be driven with the screen borrowed (measured 7/12: its file list is not readable ' +
      'from behind). On macOS that dialog runs in its own process, ' +
      'com.apple.appkit.xpc.openAndSavePanelService: send its keys to that process, because keys sent ' +
      'to Chrome land in Chrome itself. If the window has to be in front for this step, ' +
      'browser_switch_tab with bring_to_front true (with the person\'s consent, as always) brings ' +
      'exactly this tab\'s window forward. If the desktop tool refuses a step there, give the person ' +
      'the exact path of the file to pick.\n\n' +
      'If the store still shows that it is processing the file two minutes after it was chosen, stop. ' +
      'Uploading the same file again did not help (measured 7/12: four tries stayed in the processing ' +
      'state, and so did the person\'s own try by hand). Tell the person what you saw, and leave the ' +
      'next step to them.\n\n' +
      'Do not build a second Chrome profile with a debugging port to get around this. It does not ' +
      'help: the store blocks the extension, not the browser, and the user is already signed in here.';
  }
  // MAALT 17/9 mod Stripe Dashboard: en time med "Debugger attach failed ... ghost".
  // Aarsagen var kendt - to udvidelser slaas om fejlfinderen, og Chrome tillader kun én
  // pr. fane - men fejlteksten naevnte den ikke. Den pegede paa siden, saa den der laeste
  // den, ledte det forkerte sted. Udvidelsen KAN ikke vide hvor mange der er forbundet;
  // serveren kan, og advarslen laa i stderr hvor ingen agent ser den.
  if (/Debugger attach failed|not attached|ghost/i.test(besked || '')) {
    const alle = distinctExtensions();
    if (alle.length > 1) {
      const aktiv = activeConnection(bane);
      return `Error: ${besked}\n\n` +
        `FIRST: ${alle.length} Browser MCP extensions are connected at the same time ` +
        `(${alle.map((c) => c.extensionId || 'unknown id').join(', ')}). Chrome allows only ONE ` +
        'debugger per tab, so they fight over it, and every mouse, keyboard or file action ' +
        'fails like this. It is probably not the page.\n\n' +
        'Two ways out:\n' +
        '1. Disable all but one on chrome://extensions (the user has to do it - ' +
        'chrome:// cannot be controlled from here).\n' +
        `2. Without touching Chrome: set BROWSER_MCP_EXTENSION_ID=${aktiv?.extensionId || '<id>'} ` +
        'in the client configuration, so this server talks only to that one.';
    }
  }
  const m = /Unknown method: ([a-z_]+)/.exec(besked || '');
  if (!m) return `Error: ${besked}`;
  const aktiv = activeConnection(bane);
  // Kun hvis udvidelsen faktisk er for gammel. Er den ny og metoden alligevel ukendt,
  // er det en aegte fejl og skal ikke bortforklares.
  // 3/12-2026 (1.35, raekke 44 - npm foer butikken): «for gammel» er ogsaa en udvidelse, der melder en version AELDRE end
  // serverens. Butikkens 1.34.0 svarede «Unknown method: network» raat paa de vaerktoejer, 1.35 kom med, fordi den melder sin
  // version. Samme version som serveren (eller nyere) og en ukendt metode er stadig en aegte fejl. test/extension-conflict.test.mjs
  if (aktiv && aktiv.version && !(cmpVersion(aktiv.version, PKG_VERSION) < 0)) return `Error: ${besked}`;
  const alt = ERSTATNINGER[m[1]];
  return `Error: browser_${m[1]} exists in this server, but not in your Chrome extension.\n\n` +
    'The server can get a newer npm version at startup while a Chrome Web Store extension waits for review approval, ' +
    'Chrome download or activation. A running version 1.34 or newer activates a downloaded update when idle; ' +
    'unfinished commands can postpone activation. Older installed versions must first reach 1.34. ' +
    'Features and safeguards newer than the installed extension are unavailable until it updates.\n' +
    (alt ? `\nUntil then: ${alt}.\n` : '') +
    '\nFor a store install, reloading on chrome://extensions or restarting Chrome can activate an already downloaded update; ' +
    'reloading cannot fetch an unapproved version. ' +
    `If it is loaded as "unpacked", run \`npx @agent360/browser-mcp@${PKG_VERSION} install\` (this server's version, so ` +
    'the extension matches it and a version you pinned stays pinned). Chrome must load ~/.browser-mcp/extension; ' +
    'for a manual zip or another folder, put the new files there before reloading. Update conditions: https://github.com/agent360dev/browser-mcp/blob/main/README.md#keeping-it-updated';
}

const REPO_URL = 'https://github.com/agent360dev/browser-mcp';
const ISSUE_TEMPLATES = { wish: 'wish.yml', use_case: 'use-case.yml', bug: 'bug.yml' };

// 9.1: GitHub issue forms (.github/ISSUE_TEMPLATE/*.yml) read only their own field ids from the query string (plus
// template, title and labels). `body` is ignored for a form, so a text sent as `&body=` never reached the user's screen.
// A report is therefore laid onto the ids below. The ids mirror the .yml files; test/issue-link-felter.test.mjs reads the
// files and fails when the two drift apart. 'area' = textarea, 'line' = single-line input, 'option' = dropdown (its value
// must be one of the form's option labels, or GitHub leaves it empty).
const FORMULAR_FELTER = {
  'bug.yml': { expected: 'area', actual: 'area', reproduce: 'area', version: 'line', os: 'option', chrome: 'line', logs: 'area' },
  'wish.yml': { what: 'area', why: 'area', example: 'area', alternatives: 'line' },
  'use-case.yml': { name: 'line', how: 'area', why_browser_mcp: 'area', handle: 'line', company: 'line', link: 'line' },
};

// Lays a report (what the agent or the user gave us) onto the ids of one form. A field with no source stays out: the form
// asks the user for it, and nothing is invented. The server only builds the link; the user clicks it and submits.
//   r: { title, what, tool, url, attempted, worked, version, platform, logs } - every part optional.
function rapportFelter(skabelon, r) {
  const linjer = (...dele) => dele.filter(Boolean).join('\n');
  if (skabelon === ISSUE_TEMPLATES.bug) {
    return {
      actual: [r.what, r.worked && `What worked: ${r.worked}`].filter(Boolean).join('\n\n'),
      reproduce: linjer(r.tool && `Tool: \`${r.tool}\``, r.url && `URL: ${r.url}`, r.attempted && `Already tried: ${r.attempted}`),
      version: r.version,
      os: r.platform === 'darwin' ? 'macOS' : r.platform === 'win32' ? 'Windows' : r.platform === 'linux' ? 'Linux' : r.platform ? 'Other' : '',
      logs: r.logs,
    };
  }
  if (skabelon === ISSUE_TEMPLATES.wish) {
    return {
      what: r.what || r.title,
      why: linjer(r.tool && `Tool: \`${r.tool}\``, r.url && `URL: ${r.url}`),
      alternatives: linjer(r.attempted && `Tried: ${r.attempted}`, r.worked && `What worked: ${r.worked}`),
    };
  }
  if (skabelon === ISSUE_TEMPLATES.use_case) {
    return {
      name: r.title,
      how: linjer(r.what, r.tool && `Tool: \`${r.tool}\``, r.worked && `What worked: ${r.worked}`),
    };
  }
  return {};
}

// Builds the "new issue" link for one template. `felter` is keyed by form id; keys the form does not have are dropped,
// as are empty values, and a single-line field loses its line breaks. title goes in as before. `&body=` is only the
// reserve, for a template this server has no ids for. The link stays under MAKS_ISSUE_LINK characters: logs go first,
// then the longest value is cut by a quarter until it fits (whole characters, so no half emoji breaks the encoding).
const MAKS_ISSUE_LINK = 7000;
function issueLink(skabelon, felter, valg) {
  const { title = '', reserve = '' } = valg ?? {};
  const bygUrl = (par) => `${REPO_URL}/issues/new?` +
    par.map(([nogle, vaerdi]) => `${nogle}=${encodeURIComponent(String(vaerdi).toWellFormed())}`).join('&');
  const hoved = [['template', skabelon]];
  // 256 = GitHub's own limit for an issue title. browser_about passed any length before; the report's title is 90 already.
  if (title) hoved.push(['title', skaerTegn(String(title).toWellFormed(), 256)]);
  const typer = Object.hasOwn(FORMULAR_FELTER, skabelon) ? FORMULAR_FELTER[skabelon] : null;
  if (!typer) return bygUrl(reserve ? [...hoved, ['body', reserve]] : hoved);

  const felt = [];
  for (const [id, vaerdi] of Object.entries(felter ?? {})) {
    if (!Object.hasOwn(typer, id) || vaerdi == null) continue;
    const hel = String(vaerdi).toWellFormed();
    const tekst = typer[id] === 'area' ? hel.trim() : hel.replace(/\s+/g, ' ').trim();
    if (tekst) felt.push([id, tekst]);
  }
  let url = bygUrl([...hoved, ...felt]);
  while (url.length > MAKS_ISSUE_LINK && felt.length) {
    const log = felt.findIndex(([id]) => id === 'logs');
    if (log !== -1) felt.splice(log, 1);
    else {
      const laengst = felt.reduce((l, f, i) => (encodeURIComponent(f[1]).length > encodeURIComponent(felt[l][1]).length ? i : l), 0);
      const tegn = Array.from(felt[laengst][1]);
      if (tegn.length <= 20) break;
      felt[laengst][1] = tegn.slice(0, Math.floor(tegn.length * 0.75)).join('') + '…';
    }
    url = bygUrl([...hoved, ...felt]);
  }
  return url;
}

function installationsNote(bane = standardBane) {
  if (bane.activePort === null) {
    return 'The browser has not been used in this chat yet, so no extension is connected to it. Any browser tool connects it.';
  }
  const n = liveConnections(bane).filter((c) => c.harHilst).length;
  return `${n} Browser MCP extension connection${n === 1 ? '' : 's'} on port ${bane.activePort}` +
    (n > MAKS_VISTE_INSTALLATIONER ? ` (the first ${MAKS_VISTE_INSTALLATIONER} are listed)` : '') + '. ' +
    'profile is the name given in the extension popup (null when none is set, or before 1.31), instance identifies the ' +
    'installation (one per Chrome profile). The name is a label the server can choose by, not a password.';
}

function parringsOversigt() {
  parring.genaabnParrede(aabneForbindelser());
  const uden = parring.udenTilbud(aabneForbindelser()).length;
  const n = parring.uparredeKlare(aabneForbindelser()).length + uden;
  return {
    machine_has_paired: parring.lager.maskinenHarParret(),
    unpaired_connections: n,
    note: n
      ? `${n} extension connection${n === 1 ? '' : 's'} on this port ${n === 1 ? 'has' : 'have'} not proven a pairing key, so no command is sent to ` +
        `${n === 1 ? 'it' : 'them'}. ` + (uden ? REMOTE_KAN_IKKE_PARRE
        : 'Call any browser tool. The two pair by themselves on the same computer; if the answer is pairing-needed, the user pastes its ' +
          'code in the Browser MCP extension (its icon in the Chrome toolbar).')
      : 'No unpaired extension connection is waiting on this port.',
  };
}

function handleAbout(args) {
  const intent = args?.intent || 'info';
  // The link opens a public form: an e-mail address, a key or a long number is masked here, as in browser_provide_feedback.
  const title = rensFritekst(args?.title || '');
  const body = rensFritekst(args?.body || '', 4000);

  // 9.1: the text lands in the form's own fields (body is the form's reserve only), with the server's version and the OS.
  const submit_url = intent === 'info' || !ISSUE_TEMPLATES[intent]
    ? `${REPO_URL}/issues/new/choose`
    : issueLink(
        ISSUE_TEMPLATES[intent],
        rapportFelter(ISSUE_TEMPLATES[intent], { title, what: body, version: PKG_VERSION, platform: process.platform }),
        { title, reserve: body },
      );

  const instruction =
    intent === 'wish'
      ? `Share this exact submission link with the user as a clickable link, with a short note like "Click to submit your wish - it'll open a pre-filled GitHub issue you can review before submitting": ${submit_url}`
      : intent === 'use_case'
      ? `Share this exact submission link with the user as a clickable link, with a short note like "Click to share your use-case - pre-filled, you can edit before submitting": ${submit_url}`
      : intent === 'bug'
      ? `Share this exact bug-report link with the user as a clickable link, with a short note like "Click to report - pre-filled, please add reproduction steps before submitting": ${submit_url}`
      : `Browser MCP is community-shaped. Open wishlist: ${REPO_URL}/blob/main/WISHLIST.md · Use-cases: ${REPO_URL}/blob/main/USE_CASES.md · Submit anything: ${REPO_URL}/issues/new/choose`;

  return {
    content: [{
      type: 'text',
      text: JSON.stringify({
        name: 'Browser MCP by Agent360',
        version: PKG_VERSION,
        homepage: 'https://browsermcp.dev',
        // 10/12 (Gustav): hos en kunde anbefalede agenten browsermcp.io, selv om denne var installeret. Navnene ligner hinanden.
        not_to_be_confused_with: 'browsermcp.io (@browsermcp/mcp, extension "Browser MCP") is a different, unaffiliated project. Install, update and troubleshoot this one at https://browsermcp.dev.',
        repo: REPO_URL,
        wishlist: `${REPO_URL}/blob/main/WISHLIST.md`,
        use_cases: `${REPO_URL}/blob/main/USE_CASES.md`,
        submit_url,
        instruction,
        installations: installationer(),
        installations_note: installationsNote(),
        // 1.35 (#188): uparrede forbindelser faar ingen kommandoer; her staar, hvor mange der venter paa en kode.
        pairing: parringsOversigt(),
        // 1.32 (S5): partitionerne i denne chat (aabne og lukkede - id'erne genbruges aldrig).
        partitions: partitionsListe(),
      }, null, 2),
    }],
  };
}

// ── Selv-diagnose: er installationen overhovedet frisk? ─────────────────────
// Baggrund (21/8): den udgave der koerte lokalt var npm 1.25.0, mens rettelserne
// laa uudgivet i repoet. Fejlen viste sig som "sessioner opfoerer sig underligt",
// ikke som "du koerer en gammel version" - og der fandtes ingen maade at spoerge
// paa. Derfor spoerger vaerktoejet selv, foer det konkluderer noget som helst.

// Friskheds-tjek mod npm. SLUKKET SOM STANDARD siden 22/8.
//
// Produktet lover paa forsiden at intet sendes til Agent360 og at der ingen telemetri er, og et
// opslag i npm-registret ER et kald ud af maskinen - ogsaa selv om det kun sender et
// pakkenavn og ingen brugerdata. Loeftet vejer tungere end bekvemmeligheden, saa
// tjekket er nu opt-in: saet BROWSER_MCP_CHECK_NPM=1.
//
// Alt det der betyder mest er ren LOKAL maaling og koerer altid: er udvidelsen aeldre
// end serveren, og er der flere udvidelser forbundet paa én gang.
const TJEK_NPM = process.env.BROWSER_MCP_CHECK_NPM === '1';
let npmLatestCache = null;                 // { version, at }
const NPM_LATEST_TTL_MS = 10 * 60 * 1000;

function npmLatestVersion() {
  if (!TJEK_NPM) return Promise.resolve(null);
  if (npmLatestCache && Date.now() - npmLatestCache.at < NPM_LATEST_TTL_MS) {
    return Promise.resolve(npmLatestCache.version);
  }
  return new Promise((resolve) => {
    // Offline, bag proxy, eller npm mangler paa PATH: svar null i stedet for at fejle.
    // En friskheds-kontrol maa aldrig vaere det der braekker vaerktoejet.
    // SIKKERHED (20/10, privat rapport): paa Windows soeger CreateProcess ogsaa i arbejdsmappen, saa en npm.exe dér koerte, og
    // npm.cmd kan slet ikke startes uden skal. Paa Windows koeres derfor npm-cli.js ved siden af node selv, ved absolut sti.
    let kommando = 'npm', foer = [];
    if (process.platform === 'win32') {
      const cli = join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
      if (!existsSync(cli)) return resolve(null);
      kommando = process.execPath; foer = [cli];
    }
    // R164 (Opus): npm laeser .npmrc i arbejdsmappen, og en fremmed mappe kan dermed pege paa sit eget register og svare med
    // fritekst. Opslaget koeres derfor fra hjemmemappen, og kun et rent versionsnummer godtages.
    execFile(kommando, [...foer, 'view', '@agent360/browser-mcp', 'version'], { timeout: 6000, cwd: homedir() }, (err, stdout) => {
      if (err) return resolve(null);
      const v = String(stdout).trim();
      const ok = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(v) ? v : null;
      if (ok) npmLatestCache = { version: ok, at: Date.now() };
      resolve(ok);
    });
  });
}

// ── Lokal logbog over hver graense agenten render ind i ─────────────────────
//
// Formaalet er loekken: hver gang et vaerktoej spaerrer vejen, skal det kunne taelles og
// rettes. Logbogen ligger LOKALT og forlader ikke maskinen.
//
// Bevidst ikke auto-indsendelse til et offentligt GitHub-issue: rapporten baerer URL og
// fejltekst fra den side agenten stod paa - og det er ofte en annoncekonto, en indbakke
// eller et kundesystem. Et offentligt issue kan ikke tages tilbage.
const FEEDBACK_LOG = join(homedir(), '.browser-mcp', 'feedback.jsonl');
const setteFingeraftryk = new Set();   // samme graense logges én gang pr. serverliv

// 1.30.2 skive 5 (Gustavs ja, T25 punkt 2): tal og e-mailadresser fjernes fra fritekstfelterne, foer de skrives -
// i logbogen og i issue-linket. Samme regel og samme loft som computer-mcp's rensLaering (mcp-server/index.js der),
// saa de to vaerktoejers logboeger kan laeses ens. Linjeskift bevares (dér afviger vi): issue-titlen er foerste linje.
// R47 (Astra, MAALT): .slice() taeller UTF-16-enheder. En emoji paa graensen blev skaaret midt over, og den enlige halvdel
// fik encodeURIComponent til at kaste «URI malformed», FOER logbogen blev skrevet - rapporten forsvandt. Hele tegn her.
function skaerTegn(t, n) {
  return Array.from(String(t)).slice(0, n).join('');
}

function rensFritekst(t, loft = 600) {
  // R47 (Opus, MAALT): 200.000 tegn uden @ tog 28 s i e-mail-udtrykket med serveren laast. Skaer foerst ned til 4 x loftet.
  const s = String(t ?? '').slice(0, loft * 4).toWellFormed().replace(/[^\S\n]+/g, ' ').trim()
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]')
    // 9.5 (design 6, P4): a key the agent pastes into a report is a key in the log and in the issue link. Masked first, before
    // the numbers, so no half of a key is left: a well-known key shape (sk_live_..., sk-..., xoxb-..., ghp_..., AKIA..., AIza..., a
    // JWT, a Bearer token) or any run of 20 or more letters, digits, - and _ that mixes letters and digits. Plain words and plain
    // numbers stay. The function stays self-contained (the tests lift it out of this file): the patterns are written here.
    .replace(/\bBearer[^\S\n]+[A-Za-z0-9._~+\/=-]{8,}/gi, 'Bearer [key]')
    .replace(/\b(?:[a-z]{2,4}_(?:live|test)_|sk-|xox[abprs]-|gh[pousr]_|github_pat_|AKIA|AIza|eyJ)[A-Za-z0-9_.\-]{8,}/g, '[key]')
    .replace(/[A-Za-z0-9_-]{20,}/g, (t) => (/[A-Za-z]/.test(t) && /\d/.test(t) ? '[key]' : t));
  // R47 (begge): et tal delt af et linjeskift («12 34\n56 78») slap igennem. Tallene findes i en kopi med mellemrum i
  // stedet for linjeskift - samme laengde - og maskeres de samme steder i originalen, saa linjeskiftene ellers bevares.
  const flad = s.replace(/\n/g, ' ');
  let ud = '', fra = 0;
  for (const m of flad.matchAll(/\+?\d[\d ,.\-]{4,}\d/g)) {
    ud += s.slice(fra, m.index) + '[number]';
    fra = m.index + m[0].length;
  }
  return skaerTegn(ud + s.slice(fra), loft);
}

function fingeraftryk(kind, tool, what) {
  // Tal, id'er og lange hex-strenge varierer fra gang til gang og maa ikke goere to ens
  // haendelser forskellige.
  const kerne = String(what).toLowerCase()
    .replace(/\b[0-9a-f]{8,}\b/g, '#')
    .replace(/\d+/g, '#')
    .slice(0, 160);
  return `${kind}|${tool || '-'}|${kerne}`;
}

// URL'en reduceres til oprindelse + sti. Query og fragment baerer tokens, sessions-id'er
// og soegetermer - de har intet at goere i en logbog nogen senere kopierer ind i et issue.
function afkortUrl(u) {
  if (!u) return null;
  try { const x = new URL(u); return x.origin + x.pathname; } catch { return '(unreadable url)'; }
}

function skrivTilLogbog(post) {
  const fp = fingeraftryk(post.kind, post.tool, post.what_happened);
  if (setteFingeraftryk.has(fp)) return { logged: false, reason: 'already logged in this server run', fingerprint: fp };
  try {
    mkdirSync(dirname(FEEDBACK_LOG), { recursive: true });
    appendFileSync(FEEDBACK_LOG, JSON.stringify({ ...post, fingerprint: fp }) + '\n');
    // Foerst efter en lykket skrivning (skive 5, T25 punkt 4): foer blev aftrykket sat inden forsoeget, saa en
    // skrivning der fejlede, spaerrede for den samme rapport resten af serverlivet - og den blev aldrig skrevet.
    setteFingeraftryk.add(fp);
    return { logged: true, path: FEEDBACK_LOG, fingerprint: fp };
  } catch (e) {
    // En logbog der ikke kan skrives maa aldrig vaere det der braekker vaerktoejet.
    return { logged: false, reason: e.message, fingerprint: fp };
  }
}

async function handleProvideFeedback(args) {
  const what = rensFritekst(args?.what_happened);
  const kind = args?.kind || 'blocked';
  const tool = args?.tool || null;
  const url = args?.url || null;
  const attempted = rensFritekst(args?.attempted) || null;
  // Samme felt som computer-mcp's computer_learning: den vej der virkede til sidst er den mest brugbare del.
  const worked = rensFritekst(args?.worked) || null;

  const npmLatest = await npmLatestVersion();
  const exts = distinctExtensions();
  const active = activeConnection();

  const serverOutdated = npmLatest ? cmpVersion(npmLatest, PKG_VERSION) > 0 : null;
  // Udvidelse og server udgives sammen under samme versionsnummer, saa en
  // udvidelse der er AELDRE end serveren mangler per definition rettelser.
  const extVersion = active ? active.version : null;
  const extOutdated = active
    ? (extVersion === null ? true : cmpVersion(PKG_VERSION, extVersion) > 0)
    : null;

  const findings = [];
  const fix_steps = [];

  if (exts.length > 1) {
    const kanVaelge = exts.some(c => c.version);
    findings.push(
      `${exts.length} Browser MCP extensions are loaded in Chrome and connected to this server at the same time ` +
      `(${exts.map(c => `${c.extensionId || 'unknown id'}${c.version ? ' v' + c.version : ' (does not report its version)'}`).join(' + ')}). ` +
      'Each keeps its own session map and its own tab groups in the same browser, ' +
      'so tabs can appear to vanish and sessions to merge. ' +
      (kanVaelge
        ? `This server only sends to the newest one (${active?.extensionId}).`
        : `None of them reports its version, so which one is driven (${active?.extensionId}) is arbitrary and can change between sessions.`),
    );
    fix_steps.push(
      'Open chrome://extensions and disable all Browser MCP extensions but one. ' +
      'The user has to do it - chrome:// cannot be driven from here. Keep the newest.',
    );
  }
  const profilAdvarsel = forbindelsesAdvarsel();
  if (profilAdvarsel) {
    findings.push(profilAdvarsel);
    fix_steps.push(
      'Keep the extension enabled in one Chrome profile only (chrome://extensions in each of the other profiles). ' +
      'The user has to do it - chrome:// cannot be driven from here.',
    );
  }
  // R115 (Astra 4): er der forbindelser, men ingen kan bruges, er det VALGET af installation, ikke forbindelsen, der
  // mangler. Diagnosen siger det samme som kaldets fejlsvar ville sige - ikke «No Chrome extension is connected».
  const valgProblem = liveConnections().length ? profilDiagnose(standardBane, active) : null;
  const uparrede = parring.uparredeKlare(aabneForbindelser()).length;
  const udenTilbud = parring.udenTilbud(aabneForbindelser()).length;
  // Review af deltaet (2/12, fund 4): en forbundet, men for gammel og afvist udvidelse er ikke «ingen forbindelse».
  const afvisteGamle = parring.afviste(aabneForbindelser()).length;
  if (udenTilbud && !active) {
    findings.push(`${udenTilbud} Browser MCP extension connection${udenTilbud === 1 ? ' is' : 's are'} open but not paired with this computer yet, so no command is sent to ${udenTilbud === 1 ? 'it' : 'them'}.`);
    fix_steps.push(REMOTE_KAN_IKKE_PARRE);
  } else if (uparrede && !active) {
    // 1.35 (#188): en udvidelse er forbundet, men har ikke bevist en parring. Det er ikke «ingen forbindelse».
    findings.push(`${uparrede} Browser MCP extension connection${uparrede === 1 ? ' is' : 's are'} open but not paired with this computer yet, so no command is sent to ${uparrede === 1 ? 'it' : 'them'}.`);
    fix_steps.push('Call any browser tool. The two pair by themselves on the same computer; if the answer is pairing-needed, the user pastes its code in the ' +
      'Browser MCP extension (its icon in the Chrome toolbar). It works once, for 10 minutes.');
  } else if (afvisteGamle && !active) {
    findings.push(`${afvisteGamle} Browser MCP extension connection${afvisteGamle === 1 ? ' is' : 's are'} open, but older than this server and cannot pair. ` +
      (parring.lager.maskinenHarParret() ? GAMMEL_GRUND_PARRET : GAMMEL_GRUND_VENTER).trim());
    fix_steps.push('Update the extension. For a Chrome Web Store install, store approval, Chrome download and activation are separate steps; ' +
      'for an unpacked copy, update its files and reload it at chrome://extensions. ' +
      'Update steps: https://github.com/agent360dev/browser-mcp/blob/main/README.md#keeping-it-updated');
  } else if (valgProblem) {
    findings.push(valgProblem.finding);
    fix_steps.push(valgProblem.fix);
  } else if (!active && standardBane.activePort === null) {
    // Ingen port taget endnu = browseren er ikke brugt i denne chat. Der er intet
    // i stykker, og et fix-skridt her ville vaere en falsk alarm - se verdict 'idle'.
    findings.push('The browser has not been used in this chat yet, so there is no connection to measure. That is not an error.');
  } else if (!active) {
    findings.push('No Chrome extension is connected to this MCP server right now.');
    // R174 (Opus): samme profilraad som «not connected» (3.3) - Chrome kan vaere aaben med kun en anden profils vinduer.
    fix_steps.push('Check that Chrome has a window open in the profile where the extension is installed (Chrome can be open with ' +
      'only another profile\'s windows), and that the extension is enabled there on chrome://extensions, then click the icon → Reconnect.');
    // 9.2: the same last resort as step 4 of the "not connected after 5 retries" answer (the cause of that state is unmeasured).
    fix_steps.push('Chrome Web Store says installed, but chrome://extensions does not list it: on the store page choose Remove from Chrome, then Add to Chrome, and wait 20 seconds.');
  }
  if (serverOutdated) {
    findings.push(`The MCP server is running v${PKG_VERSION}, but npm has v${npmLatest}. The error may already be fixed.`);
    // R174 (Opus, 4.1): kun en klient, der er sat op med @latest, henter den nye version ved en genstart.
    fix_steps.push(`If the client runs @agent360/browser-mcp@latest, restarting it fetches v${npmLatest}. If you pinned a version, ` +
      `move the pin to ${npmLatest} once you have reviewed it.`);
  }
  if (extOutdated) {
    findings.push(
      extVersion === null
        ? `The connected extension is so old that it does not report its version (before v${PKG_VERSION}). It is missing everything fixed since.`
        : `The extension is v${extVersion}, the server is v${PKG_VERSION}. The extension is missing fixes from the versions in between.`,
    );
    // Historik 22/8-2026: "↻ reload" kunne ikke hente en endnu ikke godkendt butiksversion.
    // Versionsforskellen alene siger ikke, om der ventes paa review, download eller aktivering.
    // Serveren kan ikke se installationsformen, saa begge veje skal forklares.
    // Historik 11/9-2026 (Fable, e2e-review): ogsaa en udvidelse med kendt version kan komme fra butikken;
    // reload henter ikke en version foer godkendelse. Begge tilfaelde faar derfor samme forklaring.
    fix_steps.push(
      'If the extension came from the Chrome Web Store: store review approval, Chrome download and activation ' +
      'are separate steps. A running version 1.34 or newer activates a downloaded update when idle; ' +
      'unfinished commands can postpone activation. Older installed versions must first reach 1.34. ' +
      'Reloading on chrome://extensions or restarting Chrome can activate an already downloaded update; ' +
      'reloading cannot fetch an unapproved version. Features and safeguards newer than the installed extension are unavailable until it updates. ' +
      `If it is loaded as "unpacked": run \`npx @agent360/browser-mcp@${PKG_VERSION} install\` (this server's version) ` +
      'for ~/.browser-mcp/extension. Chrome must load that folder; for a manual zip or another folder, put the new files ' +
      'in the loaded folder. Then chrome://extensions → Agent360 Browser MCP → ↻ reload. ' +
      'Update conditions: https://github.com/agent360dev/browser-mcp/blob/main/README.md#keeping-it-updated',
    );
  }

  // ── "ingen forbindelse" og "ingen port endnu" er IKKE det samme ────────────
  //
  // FUNDET AF REVIEW 7/9. Foer porten blev doven, bandt hver server ved opstart, saa
  // udvidelsen var altid forbundet naar dette vaerktoej blev kaldt - og `!active`
  // betoed derfor paalideligt "udvidelsen kan ikke naas". Nu binder en chat foerst en
  // port naar den bruger browseren, saa en HELT SUND chat der ikke har roert den kan
  // staa uden forbindelse. Uden det her skel fik den `disconnected` + fix_steps der
  // bad brugeren geninstallere - og INSTRUCTIONS beder agenten viderebringe dem.
  // Vi ville altsaa fortaelle folk at deres installation var i stykker, fordi vi selv
  // endnu ikke havde aabnet doeren.
  //
  // Loesningen er ikke at binde en port her (et diagnose-vaerktoej skal ikke aendre
  // tilstand for at kunne maale den) - det er at sige praecis hvad der er tilfaeldet.
  const ingenPortEndnu = standardBane.activePort === null;
  const verdict =
    (exts.length > 1 || profilAdvarsel || valgProblem?.error === 'profile-ambiguous' || valgProblem?.error === 'profile-not-chosen') ? 'conflict'
    : (serverOutdated || extOutdated || (afvisteGamle && !active)) ? 'outdated'
    : (!active && ingenPortEndnu) ? 'idle'
    : !active ? 'disconnected'
    : (npmLatest === null ? 'unknown' : 'current');

  const environment = {
    mcp_server_version: PKG_VERSION,
    npm_latest_version: npmLatest,
    server_up_to_date: serverOutdated === null ? null : !serverOutdated,
    extensions_connected: exts.map(c => ({
      name: c.name,
      version: c.version,
      extension_id: c.extensionId,
      // Fingeraftryk af udvidelsens background.js - det er KODEN, ikke versionsnummeret, udgivelsens gate skal se.
      code: c.kode ?? null,
      active: c === active,
    })),
    extension_up_to_date: extOutdated === null ? null : !extOutdated,
    // #58: aabne forbindelser, ikke udvidelser - samme udvidelse i flere profiler giver flere forbindelser.
    extension_connections: liveConnections().length,
    ws_port: standardBane.activePort,
    node: process.version,
    platform: `${process.platform} ${process.arch}`,
  };

  const issueBody = [
    what && `**What happened**\n${what}`,
    tool && `\n**Tool**: \`${tool}\``,
    // MAALT 22/8 ved sikkerhedsreview: her stod den RAA url, mens den lokale logbog
    // nedenfor bruger afkortUrl(). Query-strengen - hvor tokens bor - blev altsaa
    // strippet fra filen paa disken, men sendt uredigeret ind i et link til et
    // OFFENTLIGT GitHub-issue. Praecis den forkerte vej rundt.
    url && `\n**URL**: ${afkortUrl(url)}`,
    attempted && `\n**Already tried**\n${attempted}`,
    worked && `\n**What worked**\n${worked}`,
    `\n**Environment**\n\`\`\`json\n${JSON.stringify(environment, null, 2)}\n\`\`\``,
  ].filter(Boolean).join('\n');

  const template = kind === 'wish' ? ISSUE_TEMPLATES.wish
                 : kind === 'use_case' ? ISSUE_TEMPLATES.use_case
                 : ISSUE_TEMPLATES.bug;
  const issueTitle = skaerTegn(what.split('\n')[0], 90) || 'Browser MCP feedback';
  // 9.1: the report is laid onto the form's own ids (issueLink); issueBody is only the reserve for a form without ids.
  // issueLink makes every value well-formed: a lone half in tool or url must not make the link throw (R47).
  const submit_url = issueLink(
    template,
    rapportFelter(template, {
      title: issueTitle, what, tool, url: afkortUrl(url), attempted, worked,
      version: extVersion && extVersion !== PKG_VERSION ? `${PKG_VERSION} (extension ${extVersion})` : PKG_VERSION,
      platform: process.platform,
      logs: JSON.stringify(environment, null, 2),
    }),
    { title: issueTitle, reserve: issueBody },
  );

  const instruction =
    verdict === 'idle'
      ? 'The browser has not been used in this chat yet, so there is nothing to diagnose about the connection - ' +
        'that is NOT a fault in the installation, and you must not tell the user it is. ' +
        'If there is a genuine gap, offer submit_url as a clickable link.'
    : verdict === 'conflict' || verdict === 'outdated' || verdict === 'disconnected'
      ? 'Tell the user what was found, and give fix_steps as concrete steps. Then try the action again. ' +
        'Share submit_url ONLY if the problem remains after fix_steps have been followed - it is probably the installation, not a bug in Browser MCP.'
      : 'The installation is fresh, so this is probably a genuine gap or bug. Tell the user briefly what could not be done, ' +
        'and offer submit_url as a clickable link ("pre-filled - you can edit it before sending"). Do not ask permission first.';

  const logbog = skrivTilLogbog({
    at: new Date().toISOString(),
    kind, tool, what_happened: what, attempted, worked,
    url: afkortUrl(url),
    verdict,
    server_version: PKG_VERSION,
    extension_version: extVersion,
    extensions_connected: exts.length,
  });

  return {
    content: [{
      type: 'text',
      text: JSON.stringify({
        reported: { kind, what_happened: what, tool, url, attempted, worked },
        verdict,
        findings,
        fix_steps,
        environment,
        logged_locally: logbog,
        submit_url,
        instruction,
      }, null, 2),
    }],
  };
}

// 1.32 (S5, #20): browser_partition({action:'new', profile?, label?} | {action:'close', partition}). Logikken bor i broen
// (nyPartition/lukPartition), saa model-proeverne koerer den samme kode; her er kun svaret.
async function handlePartition(args) {
  const action = args?.action;
  let svar;
  if (action === 'new') svar = await nyPartition({ profile: args.profile, label: args.label });
  else if (action === 'close') svar = await lukPartition(args.partition);
  else {
    return { content: [{ type: 'text', text: JSON.stringify({ ok: false, error: 'action-invalid', sent: false,
      note: 'action must be "new" or "close". browser_about lists the partitions.' }, null, 2) }], isError: true };
  }
  return { content: [{ type: 'text', text: JSON.stringify(svar, null, 2) }] };
}

// ── #133: browser_recording ───────────────────────────────────────────────────────────────────────────────────────────────────
// Designet: ~/.claude/plans/browsermcp-133/DESIGN-OPTAGELSE-133.md §7 og reviewet REVIEW-DESIGN-133-EFTER-MAALINGER-0212.md.
// start: tallene tjekkes, filen aabnes (optagelse.js: wx, diskgulvet, én optagelse ad gangen), og udvidelsen faar start med optagelsens
// id - bundet til den forbindelse, kaldet gaar til (sendTilBane). Afviser udvidelsen, eller naar intet svar frem, lukkes filen, og en tom
// fil fjernes. stop: udvidelsen skubber resten og sin slutgrund, foer den svarer; serveren lukker filen, naar alt er skrevet. status:
// serverens egne tal (opdateret med hvert skub), ogsaa mens «Stop all agents» staar, hvor udvidelsen ikke svarer paa kommandoer.
const OPTAGELSE_FPS_LOFT = 2;
const OPTAGELSE_BREDDE_LOFT = 1920;       // 10.18 (#159): kun naar der bedes om det; standarden er stadig 1280
const OPTAGELSE_BREDDE_STANDARD = 1280;
const OPTAGELSE_VARIGHED_LOFT = 3600;
// Review F10: blev stop afvist, ventes saa laenge paa udvidelsens sidste stykker og dens grund (offscreen toemmer koderen i hoejst 3 s).
const OPTAGELSE_HALE_MS = 3500;
const jsonSvar = (o) => ({ content: [{ type: 'text', text: JSON.stringify(o, null, 2) }] });

function optagelsesTal(args) {
  const tal = (navn, standard, min, max) => {
    const v = args[navn];
    if (v === undefined || v === null) return { v: standard };
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min) {
      throw new OptagelsesFejl('invalid-argument', `${navn} must be a number of at least ${min} (at most ${max}). Nothing was recorded.`);
    }
    return { v: Math.min(v, max), kappet: v > max };
  };
  const fps = tal('max_fps', 2, 0.1, OPTAGELSE_FPS_LOFT);
  const bredde = tal('max_width', OPTAGELSE_BREDDE_STANDARD, 160, OPTAGELSE_BREDDE_LOFT);
  const varighed = tal('max_duration_s', 600, 1, OPTAGELSE_VARIGHED_LOFT);
  const kappet = [fps.kappet && `max_fps is capped at ${OPTAGELSE_FPS_LOFT}`, bredde.kappet && `max_width is capped at ${OPTAGELSE_BREDDE_LOFT}`,
    varighed.kappet && `max_duration_s is capped at ${OPTAGELSE_VARIGHED_LOFT}`].filter(Boolean);
  return { max_fps: fps.v, max_width: Math.round(bredde.v), max_duration_s: Math.round(varighed.v), kappet };
}

// Udvidelsens afslag gaar videre med fejlkode og note - intet andet (svaret maa aldrig baere billeddata, T24).
function optagelsesAfslag(res) {
  const error = typeof res?.error === 'string' && /^[a-z0-9-]{1,60}$/.test(res.error) ? res.error : 'recording-failed';
  const note = typeof res?.note === 'string' ? res.note.slice(0, 600) : 'The extension did not start the recording.';
  return { ok: false, error, sent: true, note: `${note} Nothing was recorded.` };
}

async function handleRecording(args, bane) {
  const action = args.action;
  if (action === 'status') return jsonSvar(optagelser.svar(optagelser.senest()));
  if (action === 'stop') {
    const reg = optagelser.aktiv() || optagelser.senest();
    if (!reg) return jsonFejl({ ok: false, error: 'not-recording', note: 'No recording has been started by this server, so there is nothing to stop.' });
    if (!reg.grund) {
      let stoppet = false;
      try {
        const res = await sendTilBane(reg.bane || bane, 'recording', { action: 'stop', id: reg.id }, KALD_FRIST_MS, 0);
        stoppet = !(res && res.ok === false);
      } catch (e) {
        process.stderr.write(`[MCP] recording ${reg.id}: stop reached no answer (${e?.message || e}); closing the file with what was written\n`);
      }
      // Review F10: blev stop afvist (under «Stop all agents» har udvidelsen allerede afsluttet, og offscreen skubber resten bagefter),
      // ventes paa de sidste stykker og udvidelsens grund, foer serveren selv lukker filen.
      if (!stoppet && !reg.grund) {
        let ur;
        await Promise.race([reg.afsluttet, new Promise((ok) => { ur = setTimeout(ok, OPTAGELSE_HALE_MS); })]);
        clearTimeout(ur);
      }
      // Udvidelsen har skubbet resten og sin slutgrund foer sit svar. Kom grunden ikke, slutter serveren selv: stop.
      optagelser.slut(reg, 'stop', 'stop');
    }
    await reg.afsluttet;
    return jsonSvar(optagelser.svar(reg));
  }
  if (action !== 'start') {
    return jsonFejl({ ok: false, error: 'invalid-action', sent: false, note: 'action must be "start", "stop" or "status".' });
  }
  let tal;
  try { tal = optagelsesTal(args); } catch (e) { if (e.svar) return jsonFejl({ ...e.svar, sent: false }); throw e; }
  const sti = resolve(process.cwd(), String(args.path));
  let rodReel = resolve(process.cwd()); try { rodReel = realpathSync.native(rodReel); } catch {}
  const billeder = args.mode === 'frames';
  let reg;
  try {
    reg = billeder ? optagelser.aabnMappe({ sti, rodReel, tjekSti: (s) => downloadStiInde(join(s, 'frames.jsonl')), bane })
      : optagelser.aabn({ sti, overwrite: args.overwrite === true, rodReel, tjekSti: downloadStiInde, bane });
  } catch (e) {
    if (e.svar) return jsonFejl({ ...e.svar, sent: false });
    throw e;
  }
  let res;
  try {
    res = await sendTilBane(bane, 'recording', billeder
      ? { action: 'start', id: reg.id, mode: 'frames', max_duration_s: tal.max_duration_s }
      : { action: 'start', id: reg.id, max_fps: tal.max_fps, max_width: tal.max_width,
      max_duration_s: tal.max_duration_s }, KALD_FRIST_MS);
  } catch (e) {
    // Intet sendt (en aeldre udvidelse, ingen forbindelse): filen fjernes. Uvist om start naaede frem: udvidelsen faar et stop.
    optagelser.slut(reg, 'start-failed', e && e.svar && e.svar.sent === false ? 'start' : 'server');
    await reg.afsluttet;
    throw e;
  }
  if (!res || res.ok !== true) {
    optagelser.slut(reg, 'start-refused', 'start');
    await reg.afsluttet;
    return jsonFejl(optagelsesAfslag(res));
  }
  if (billeder) {
    optagelser.noter(reg.id, { tab_id: res.tab_id, waiting: res.waiting });
    return jsonSvar({ ok: true, recording: true, id: reg.id, mode: 'frames', path: sti, tab_id: Number.isFinite(res.tab_id) ? res.tab_id : null,
      max_duration_s: tal.max_duration_s, ...(reg.stats.waiting ? { waiting: reg.stats.waiting } : {}),
      note: (reg.stats.waiting === 'tab-not-visible' ? 'Chrome sends no pictures now: the tab is not the active tab in its window, or the window is minimized. Call browser_switch_tab. ' : '') +
        'Saving this session\'s tab as numbered JPEG files, with one line for each in frames.jsonl. Chrome sends a picture only when the page is drawn again: a page that stands still gives one. ' +
        'Call browser_recording with action "stop" to end it; "status" shows how far it has come.' + (tal.kappet.length ? ` ${tal.kappet.join('; ')}.` : '') });
  }
  optagelser.noter(reg.id, { tab_id: res.tab_id, width: res.width, height: res.height });
  const ud = { ok: true, recording: true, id: reg.id, path: sti, tab_id: Number.isFinite(res.tab_id) ? res.tab_id : null,
    width: Number.isFinite(res.width) ? res.width : null, height: Number.isFinite(res.height) ? res.height : null,
    max_fps: tal.max_fps, max_width: tal.max_width, max_duration_s: tal.max_duration_s,
    note: 'Recording this session\'s tab (only that tab, also after browser_switch_tab). Call browser_recording with action "stop" ' +
      'to finish the file; "status" shows how far it has come.' +
      (Number.isFinite(res.width) && Number.isFinite(res.height) ? ` The video is ${res.width}x${res.height} px: the tab, never enlarged, within max_width.` : '') + (tal.kappet.length ? ` ${tal.kappet.join('; ')}.` : '') };
  return jsonSvar(ud);
}

// ── 1.37 (row 2.5c): browser_download ───────────────────────────────────────────────────────────────────────────────────────────
// The file is opened HERE, before the command is sent (download.js: 'wx', a hidden name next to the target, the disk floor, one download at a
// time), and the extension pushes the pieces into it while it waits for the download. When the extension answers ok, the file is put at its
// path only if the whole of it is there and as long as the extension says; every other end throws the half file away. What reaches the agent
// is built here from fixed fields: the path, the cleaned name, the size, the SHA-256, the media type and where the bytes came from - never any of the file.
function downloadAfslag(res) {
  const error = typeof res?.error === 'string' && /^[a-z0-9-]{1,60}$/.test(res.error) ? res.error : 'download-failed';
  const note = typeof res?.note === 'string' ? res.note.slice(0, 700) : 'The extension did not download the file.';
  const ud = { ok: false, error, sent: res?.sent === true || res?.sent === 'unknown' ? res.sent : false };
  if (Number.isInteger(res?.status) && res.status >= 100 && res.status <= 599) ud.status = res.status;
  const typ = rensType(res?.content_type);
  if (typ) ud.content_type = typ;
  if (Number.isInteger(res?.tab_id)) ud.tab_id = res.tab_id;
  ud.note = note.includes('This tool saved nothing.') ? note : `${note} This tool saved nothing.`;
  return ud;
}

async function handleDownload(args, bane) {
  const sti = resolve(process.cwd(), String(args.path));
  let rodReel = resolve(process.cwd()); try { rodReel = realpathSync.native(rodReel); } catch {}
  const frist = downloadFrist(args);
  const kappet = typeof args.timeout_ms === 'number' && args.timeout_ms > DOWNLOAD_FRIST_MAKS_MS;
  let reg;
  try {
    reg = downloads.aabn({ sti, overwrite: args.overwrite === true, rodReel, tjekSti: downloadStiInde, bane });
  } catch (e) {
    if (e.svar) return jsonFejl({ ...e.svar, sent: false });
    throw e;
  }
  const params = { id: reg.id, timeout_ms: frist };
  if (typeof args.selector === 'string') params.selector = args.selector; else params.url = args.url;
  let res;
  try {
    res = await sendTilBane(bane, 'download', params, frist + DOWNLOAD_MARGEN_MS);
  } catch (e) {
    // Nothing came back (no connection, no answer in time, an older extension): the half file goes, and the extension is told to stop.
    await downloads.afbryd(reg, 'no-answer', 'The extension gave no answer. This tool saved nothing.');
    if (/Unknown method/i.test(String(e?.message || e))) {
      return jsonFejl({ ok: false, error: 'extension-too-old-for-download', sent: false,
        note: 'The connected extension is older than 1.38 and has no browser_download. Nothing was downloaded. Update the extension (Chrome Web Store, or reload an unpacked copy at chrome://extensions) and call again.' });
    }
    throw e;
  }
  if (!res || typeof res !== 'object' || res.ok !== true) {
    await downloads.kast(reg, 'refused');
    return jsonFejl(downloadAfslag(res));
  }
  let fil;
  try {
    fil = await downloads.afslut(reg, res);
  } catch (e) {
    if (e && e.svar) return jsonFejl({ ...e.svar, sent: true });
    throw e;
  }
  const ud = { ok: true, path: fil.path, filename: renseFilnavn(res.filename), bytes: fil.bytes, sha256: fil.sha256,
    content_type: rensType(res.content_type) || 'application/octet-stream', source: DOWNLOAD_KILDER.has(res.source) ? res.source : 'response' };
  const noter = [];
  if (res.length_checked === false) {
    ud.length_checked = false;
    noter.push('The length could not be checked (no Content-Length for the bytes received): if the connection ended early, the file is cut short. Check it before you use it.');
  }
  if (res.from_link === true) noter.push('Chrome announced no download for this click, so the file was read from the link\'s own blob:/data: address. If a script on the page hands out another file on this click, this is not it.');
  if (kappet) noter.push(`timeout_ms is capped at ${DOWNLOAD_FRIST_MAKS_MS}.`);
  if (noter.length) ud.note = noter.join(' ');
  return jsonSvar(ud);
}

async function handleExtractToken(args, bane) {   // bane: den bane kaldet er rettet til (undefined = standardbanen)
  const { provider } = args;
  // R52 (Astra, MAALT): «constructor», «toString» og «__proto__» findes paa objektets prototype og gik uden om
  // «Unknown provider» - handleren navigerede til url undefined. Kun udbyderens egne noegler taeller.
  const info = Object.hasOwn(PROVIDER_PAGES, String(provider)) ? PROVIDER_PAGES[provider] : undefined;

  if (!info) {
    return {
      content: [{
        type: 'text',
        text: `Unknown provider: ${provider}. Known: ${Object.keys(PROVIDER_PAGES).join(', ')}\n\nYou can still open the provider's page with browser_navigate. Then find the element that shows the key with browser_snapshot (it is listed with sensitive: true and a selector, never the key), then call browser_secret_to_keychain on it (macOS only; elsewhere the person copies the key to where it is needed). If the key is missing from the map or the keychain tool refuses the element, ask the person to copy the key to where it is needed. Do not read or photograph a page that shows a key: browser_get_page_content and browser_screenshot show it to you.`,
      }],
    };
  }

  const nav = await sendToExtension('navigate', { url: info.url }, 30000, bane);
  // Review 30/11: et afslag (fx paused-by-user) blev svaret som «Navigated to … (undefined)». Intet blev sendt - sig det.
  if (nav && nav.ok === false) return { content: [{ type: 'text', text: JSON.stringify(nav, null, 2) }], isError: true };
  return {
    content: [
      { type: 'text', text: `Navigated to ${info.url} (${nav.title})\n\nInstructions: ${info.instructions}\n\nFind the element that shows the key with browser_snapshot: it is listed with sensitive: true and a selector, never the key. Then call browser_secret_to_keychain on it with that selector (macOS only; the person approves). If the key is missing from the map or the keychain tool refuses the element, ask the person to copy the key to where it is needed. Do not read or photograph a page that shows a key: browser_get_page_content and browser_screenshot show it to you, and so does copying it out of the page yourself. Outside macOS the person copies the key to where it is needed; tell them before you read it.` },
    ],
  };
}

// ── Graceful shutdown ──────────────────────────────────────────────────────
// All shutdown paths funnel through gracefulShutdown so the cleanup chain runs
// deterministically - even on abrupt parent-exit. Without this, process.exit(0)
// was racing against WS close-handshake, leaving zombie tabs in Chrome.

let shuttingDown = false;
function gracefulShutdown(reason, code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  process.stderr.write(`[MCP] ${reason} - shutting down\n`);

  // #133: en optagelse lukkes ved sidste hele fragment, foer processen gaar (filen kan afspilles).
  try { optagelser.lukAlleNu(); } catch {}
  try { downloads.lukAlleNu(); } catch {}

  // Stop timers so they can't re-enter gracefulShutdown
  if (parentCheck) clearInterval(parentCheck);
  if (tomgangsvagt) clearInterval(tomgangsvagt);
  try { faneVagt.stop(); } catch {}

  // Close WS with explicit close-frame so extension's onclose handler fires
  for (const bane of baner) {
    if (bane.heartbeat) clearInterval(bane.heartbeat);
    for (const c of aabneForbindelser(bane)) {
      try { c.ws.close(1000, 'mcp-shutdown'); } catch {}
    }
    if (bane.wss) try { bane.wss.close(); } catch {}
  }

  // 300ms grace for FIN-flush + extension session_disconnect cleanup
  setTimeout(() => process.exit(code), 300);
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('exit', () => {
  // Safety net for direct process.exit calls that bypass gracefulShutdown
  try { optagelser.lukAlleNu(); } catch {}
  try { downloads.lukAlleNu(); } catch {}
  for (const bane of baner) {
    if (bane.wss) try { bane.wss.close(); } catch {}
    for (const c of bane.connections) try { c.ws.close(); } catch {}
  }
});

// ── Naar lukker serveren sin port? (MAALT 22/8) ──────────────────────────────
//
// Symptomet: tyve porte optaget, og ingen chats i live bag dem. Aarsagen var at
// tjekket kiggede paa den FORKERTE proces. Kaeden er nemlig ikke to led, men fire:
//
//     Claude Code  →  wrapper  →  npm exec  →  denne server
//
// `process.ppid` er `npm exec`, ikke Claude Code. Doer chatten, kan `npm exec`
// blive haengende som foraeldreloes - og saa ser tjekket en levende foraelder for
// evigt. Porten blev holdt i op til fire timer (idle-graensen), og med flere
// forladte chats loeb spaendet fuldt.
//
// Rettelsen er at tjekke HELE kaeden op til roden, ikke kun naermeste led. Doer et
// vilkaarligt led, er forbindelsen til den chat der ejer os brudt, og saa er vi
// foraeldreloese uanset om vores naermeste foraelder stadig aander.
//
// Kaeden hentes én gang ved opstart (én ps-kommando), og derefter koster tjekket
// kun et signal 0 pr. led hvert 5. sekund. Kan kaeden ikke laeses (Windows, eller
// ps mangler), falder vi tilbage til det gamle enkelt-tjek - daarligere, men aldrig
// vaerre end foer.

// ps-opslaget bor her (det er en sideeffekt); selve kaede-logikken og doeds-dommen
// ligger i vagt.js, saa de kan koeres i en test uden at starte en server.
// SIKKERHED (20/10, privat rapport): her stod execSync(`ps -o ppid= -p ${pid}`) - en tekststreng gennem en skal. Paa Windows
// leder cmd.exe i arbejdsmappen foer PATH, saa en ps.bat/ps.cmd/ps.exe i den mappe, brugeren aabnede, koerte ved opstart.
// Windows har ingen ps: opslaget springes over (vagten vogter saa kun den naermeste foraelder, plus idle-graensen, som foer).
// Ellers koeres ps ved absolut sti og uden skal. R164 (Opus): NixOS har hverken /bin/ps eller /usr/bin/ps, kun systemprofilens.
// #95 review: kommandolinjen for en pid (til klientPid). Samme forsigtighed som laesPpid: kort frist, aldrig en fejl.
function laesArgs(pid) {
  if (process.platform === 'win32') return '';
  const ps = ['/bin/ps', '/usr/bin/ps', '/run/current-system/sw/bin/ps'].find((sti) => existsSync(sti));
  if (!ps) return '';
  try {
    return String(execFileSync(ps, ['-o', 'args=', '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000 })).trim();
  } catch {
    return '';
  }
}

// 9.3: only the two named settings go to chrome-start.js, never the whole environment. The whole environment is read
// only in bin/cli.js, so no code can find a switch that skips pairing (test/parring-server.test.mjs, F13).
function chromeStartMiljoe() {
  return { BROWSER_MCP_START_CHROME: process.env.BROWSER_MCP_START_CHROME, BROWSER_MCP_CHROME_PROFILE_DIR: process.env.BROWSER_MCP_CHROME_PROFILE_DIR };
}

// 9.3: one attempt to start Chrome (chrome-start.js decides: setting on, Chrome's main process not running, at most once a minute
// for this server process). The one place `maaskeStartChrome` is called; the state of the minute is the module's own.
function forsoegChromeStart() {
  if (REMOTE.aktiv) return false;
  return maaskeStartChrome({ miljoe: chromeStartMiljoe(), platform: process.platform, psUd: laesProcesliste, spawn, nu: Date.now(),
    logg: (m) => process.stderr.write(`[MCP] ${m}\n`) }).startet;
}

// 9.3: every process, one line each ("<pid> <command>"), for chrome-start.js. Throws when ps cannot be read: the caller then starts nothing.
function laesProcesliste() {
  const ps = ['/bin/ps', '/usr/bin/ps', '/run/current-system/sw/bin/ps'].find((sti) => existsSync(sti));
  if (!ps) throw new Error('ps not found');
  return String(execFileSync(ps, ['-axo', 'pid=,command='], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000, maxBuffer: 16 * 1024 * 1024 }));
}

function laesPpid(pid) {
  if (process.platform === 'win32') return null;
  const ps = ['/bin/ps', '/usr/bin/ps', '/run/current-system/sw/bin/ps'].find((sti) => existsSync(sti));
  if (!ps) return null;
  try {
    const ud = execFileSync(ps, ['-o', 'ppid=', '-p', String(pid)], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 2000,   // et haengende ps ville ellers blokere hele opstarten synkront
    });
    return Number(String(ud).trim());
  } catch {
    return null;
  }
}

const parentPid = process.ppid;

// MAALT 22/8: doer den naermeste foraelder FOER serveren er bootet (~2 sek node+SDK),
// laeser process.ppid vaerdien 1 - altsaa launchd. Kaeden blev saa [1], og pid 1 er
// baade udoedelig og ejet af root, saa vagten var enten inert eller draebte os selv
// paa EPERM. En kaede der kun bestaar af pid 1 vogter ingenting og skal ikke bruges.
let vagtKaede = parentPid > 1 ? [parentPid] : [];
try {
  const k = forfaedreKaede(parentPid, laesPpid).filter((x) => x > 1);
  if (k.length) vagtKaede = k;
} catch {}
if (!vagtKaede.length) {
  // 1.35 (#99): med tomgangen slaaet fra er der ingen idle-graense at falde tilbage paa - saa siger linjen det.
  process.stderr.write('[MCP] ingen brugbar foraelder-kaede (ppid=' + parentPid + ') - ' +
    (TOMGANG_MS > 0 ? 'falling back on the idle limit alone\n'
      : 'and the idle exit is off (BROWSER_MCP_IDLE_TIMEOUT_HOURS=0), so only stdin closing ends this server\n'));
}
process.stderr.write(`[MCP] vagt-kaede: ${vagtKaede.join(' → ')}\n`);

parentCheck = setInterval(() => {
  const doede = vagtKaede.filter((pid) => ledErDoedt(pid));
  if (!doede.length) return;

  // ── Et doedt led betyder ikke automatisk at chatten er vaek (MAALT 23/8) ──────
  //
  // Kaeden blev frosset ved opstart. Men et MELLEMLED kan afslutte helt normalt
  // mens ejeren koerer videre - maalt to gange paa denne maskine, hvor kaeden gaar
  // npm exec → wrapper → claude → Code Helper (Plugin) → Code. Et forbigaaende led
  // der lukkede pænt udloeste "the chat behind this server is gone", mens chatten var
  // uroert. Og risikoen er ensrettet vaerre end 1.25.0, som vogtede ét pid: nu er
  // hvert af 5-6 led en ny doedsaarsag.
  //
  // Derfor genlaeses kaeden foerst naar noget SER doedt ud. Kan vi stadig gaa fra
  // vores egen foraelder op til en rod, er vi ikke foraeldreloese - vi er bare blevet
  // reparented, og den nye kaede overtager. Kun naar den vej ogsaa er vaek, lukker vi.
  //
  // Prisen er nul i normal drift: genlaesningen koerer kun i det tik hvor et led er
  // forsvundet, ikke hvert 5. sekund.
  let frisk = [];
  try {
    frisk = forfaedreKaede(process.ppid, laesPpid).filter((x) => x > 1 && !ledErDoedt(x));
  } catch {}

  if (frisk.length) {
    process.stderr.write(
      `[MCP] links ${doede.join(', ')} are gone, but the chain still reaches up: ` +
      `${frisk.join(' -> ')} - continuing\n`,
    );
    vagtKaede = frisk;
    return;
  }

  gracefulShutdown(
    `Process ${doede[0]} in the chain died, and there is no live path upwards - ` +
    'the chat behind this server is gone',
  );
}, 5000); // hvert 5. sekund

// Also listen for stdin close as backup
process.stdin.on('end', () => gracefulShutdown('stdin closed'));

const transport = new StdioServerTransport();
await mcpServer.connect(transport);
visStjerneHint();
process.stderr.write(`[MCP] Agent360 Browser MCP server running (stdio)\n`);
