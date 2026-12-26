/**
 * Foraeldre-vagten - hvornaar er en proces i kaeden faktisk doed?
 *
 * Ligger i sit eget modul UDEN sideeffekter, saa den kan importeres og koeres i en
 * test. `index.js` starter en WebSocket-server, forbinder MCP-transporten og saetter
 * timere op ved import - den kan ikke importeres af en test uden at haenge. Derfor
 * blev vagt-logikken tidligere kun grepped efter som tekst, og en regex kan ikke se
 * om FORTOLKNINGEN af en fejl er rigtig.
 *
 * MAALT 22/8 mod en levende server:
 *
 *     [MCP] vagt-kaede: 1
 *     [MCP] Chrome extension connected on port 9882
 *     [MCP] Proces 1 i kaeden doede - chatten bag denne server er vaek
 *
 * Pid 1 er launchd. Den doede ikke. `process.kill(1, 0)` kaster EPERM for en
 * almindelig bruger, og koden tolkede ENHVER exception som doed. Vagten der skulle
 * frigive tomme porte draebte i stedet levende chats fem sekunder efter opstart.
 */

import { createHash } from 'node:crypto';

// 7.3 (BMCP-R2 del 2, kontrakt CMCP-7.BMCP73 L22): Remote-sessionens egen identitet. CMCP's adapter giver hver initialize en ny,
// serverstyret noegle. Identiteten er et fast tal under -2147483647: en rigtig pid er > 0, og et KEEP_TABS-navn (navnTilNoegle)
// ligger i [-2147483647, -1], saa en Remote-session kan aldrig adoptere en lokal sessions faner eller omvendt.
// Funktionen logger intet og skriver aldrig noeglen nogen steder.
export function remoteTilstand(raa) {
  if (raa === undefined || raa === '') return { aktiv: false, noegle: null, fejl: null };
  if (typeof raa !== 'string' || !/^[A-Za-z0-9_-]{32,128}$/.test(raa)) return { aktiv: true, noegle: null, fejl: 'remote-session-invalid' };
  const n = createHash('sha256').update('browser-mcp-remote:' + raa).digest().readUIntBE(0, 6);   // 48 bit
  return { aktiv: true, noegle: -(2147483648 + n), fejl: null };
}

/**
 * @param pid   processen der skal tjekkes
 * @param kill  injicerbar for test; default er den aegte process.kill
 * @returns true KUN naar processen beviseligt ikke findes
 */
export function ledErDoedt(pid, kill = process.kill.bind(process)) {
  try {
    kill(pid, 0);          // signal 0 = findes processen?
    return false;          // svarede uden fejl → lever
  } catch (e) {
    // ESRCH ("no such process") er den ENESTE fejl der betyder doed.
    // EPERM betyder at processen LEVER og bare ejes af en anden bruger.
    // Alt andet er ukendt, og paa tvivl draeber vi ikke: at lukke en levende chat
    // ned er en vaerre fejl end at holde en port lidt for laenge.
    if (e?.code === 'ESRCH') return true;
    return false;
  }
}

/**
 * Gaar kaeden op fra `start` til roden. Hvert led hentes med ét `ps`-kald.
 * Doer et vilkaarligt led, er forbindelsen til den chat der ejer os brudt.
 *
 * @param start    pid at gaa op fra
 * @param laesPpid injicerbar for test; skal returnere forældrens pid eller null
 */
export function forfaedreKaede(start, laesPpid) {
  const kaede = [];
  let p = start;
  for (let i = 0; i < 12 && p > 1; i++) {
    kaede.push(p);
    const naeste = laesPpid(p);
    if (!Number.isFinite(naeste) || naeste <= 1 || naeste === p) break;
    p = naeste;
  }
  return kaede;
}

// ── Tomgangs-graensen er en kontakt (#99, lovet paa GitHub 14/11-2026) ───────────
//
// Serveren gik selv efter 4 timer uden et vaerktoejskald. Det er en BAGSTOPPER, ikke den
// primaere vagt - den aegte vagt er foraeldre-kaeden ovenfor og stdin. Dens eneste gevinst
// paa macOS/Linux er de ~35 MB en browser-inaktiv server holder. Prisen betales af en chat
// der lever natten over: naar den fyrer, er browser-vaerktoejerne vaek til nogen skriver /mcp.
//
// Lovet ordret 14/11: «Unset keeps 4 hours, a number sets the hours (`24`), and `0` turns the
// idle exit off ... Anything under 2 hours, or not a number, is refused with a line on stderr,
// and the default is used.»
//
//   (ikke sat / tom)     standarden, 4 timer, uden en linje
//   0                    slaaet fra - serveren gaar kun, naar chatten der ejer den gaar
//   >= 2                 det antal timer (ogsaa decimaler: 12.5)
//   alt andet            standarden, med en linje paa stderr: under 2 (1, 0.5), og alt der
//                        ikke er et decimaltal (24h, -3, 0x0, 1e2, Infinity)
//
// Kun cifre med et valgfrit decimalpunktum taeller som et tal. Number() alene ville tage
// «0x0» og «-0» som 0 og slaa vagten fra paa en slaafejl; her falder de tilbage paa
// standarden, aldrig paa «fra» og aldrig paa en kort graense.
export const TOMGANG_STANDARD_TIMER = 4;
export const TOMGANG_MINDST_TIMER = 2;

/**
 * @param raa    vaerdien af BROWSER_MCP_IDLE_TIMEOUT_HOURS (eller undefined)
 * @param advar  injicerbar; kaldes med én engelsk linje til brugerens log
 * @returns millisekunder, eller 0 naar tomgangen er slaaet fra
 */
export function tomgangMs(raa, advar = () => {}) {
  const time = 60 * 60 * 1000;
  const standard = TOMGANG_STANDARD_TIMER * time;
  if (raa === undefined || raa === null) return standard;
  const t = String(raa).trim();
  if (t === '') return standard;
  const vist = JSON.stringify(t.length > 40 ? t.slice(0, 40) + '...' : t);
  if (!/^\d+(\.\d+)?$/.test(t)) {
    advar(`BROWSER_MCP_IDLE_TIMEOUT_HOURS=${vist} is not a number of hours, so it was refused. ` +
      `Using the default, ${TOMGANG_STANDARD_TIMER} hours. Use a number like 24, or 0 to turn the idle exit off.`);
    return standard;
  }
  const n = Number(t);
  if (n === 0) {
    advar('BROWSER_MCP_IDLE_TIMEOUT_HOURS=0: the idle exit is off. This server leaves only when the chat that owns it ' +
      'does: its stdin closes or a process in its parent chain exits (on Windows only the nearest parent is watched).');
    return 0;
  }
  if (n < TOMGANG_MINDST_TIMER) {
    advar(`BROWSER_MCP_IDLE_TIMEOUT_HOURS=${vist} is under ${TOMGANG_MINDST_TIMER} hours, so it was refused: a short limit ` +
      `would let an open chat lose its browser tools. Using the default, ${TOMGANG_STANDARD_TIMER} hours. Use 0 to turn ` +
      'the idle exit off.');
    return standard;
  }
  return Math.round(n * time);
}

/**
 * Skal en sessions faner blive staaende, naar forbindelsen ender? (#95)
 *
 * Rapportoeren (#95) koerer serveren under LM Studio, som STOPPER den naar et svar er
 * faerdigt. Hvert svar ender dermed en session, og udvidelsen lukker sessionens faner et
 * oejeblik efter. Med kontakten taget er en uventet afbrydelse behandlet som den FRIVILLIGE
 * frigivelse, der allerede findes: fanerne bliver, sessionen beholdes, og naeste start
 * adopterer den (samme klient-pid).
 *
 *   (ingen/tom)      slukket - en chat der er forbi, skal ikke efterlade faner
 *   1 / true / yes / on   taendt (ogsaa med store bogstaver og mellemrum omkring); fanerne bindes til klientens proces-id
 *   0 / false / no / off / none / disabled  slukket, udtrykkeligt
 *   et navn          taendt, og fanerne bindes til NAVNET (1.36.1, #95): bogstaver, tal, punktum, bindestreg og understreg, starter med
 *                    et bogstav, hoejst 64 tegn. Navnet virker ens paa alle styresystemer, ogsaa naar klienten ikke kan findes.
 *                    KLIENTER MED SAMME NAVN DELER FANER, MED VILJE: navnet er det, der binder dem sammen (to klienter, der skal se
 *                    de samme faner, faar samme navn; to, der ikke skal, faar hver sit). Navnet bliver et tal (navnTilNoegle), og
 *                    tallet er ikke en garanti for, at to forskellige navne faar forskellige noegler (se der)
 *   alt andet        slukket, med en linje paa stderr. Et ord, der starter med et bogstav, er et navn, ogsaa «flase»: derfor staar de
 *                    almindelige ord for «fra» i listen over nej (1.35 slukkede ved «none» og «disabled», og det skal blive ved)
 *
 * @param raa    vaerdien af BROWSER_MCP_KEEP_TABS (eller undefined)
 * @param advar  injicerbar; kaldes med en engelsk linje til brugeren
 * @returns true naar fanerne skal blive staaende
 */
const BEHOLD_JA = new Set(['1', 'true', 'yes', 'on']);
const BEHOLD_NEJ = new Set(['0', 'false', 'no', 'off', 'none', 'disabled']);
const BEHOLD_NAVN = /^[A-Za-z][A-Za-z0-9._-]{0,63}$/;
export function beholdFaner(raa, advar = () => {}) {
  if (raa === undefined || raa === null || String(raa).trim() === '') return false;
  const t = String(raa).trim().toLowerCase();
  if (BEHOLD_JA.has(t)) return true;
  if (BEHOLD_NEJ.has(t)) return false;
  if (BEHOLD_NAVN.test(String(raa).trim())) return true;
  advar(`BROWSER_MCP_KEEP_TABS="${String(raa).trim()}" is not 1, 0 or a name (a letter first, then letters, digits, dot, dash or underscore; up to 64 characters). Tabs will be closed when a connection ends. Use 1 to keep them, or a name of your choice.`);
  return false;
}

/**
 * Navnet i BROWSER_MCP_KEEP_TABS, hvis vaerdien er et navn (og ikke et ja/nej). Smaa bogstaver, saa «LMStudio» og «lmstudio» er ét navn.
 * @returns navnet, eller null
 */
export function beholdNavn(raa) {
  if (raa === undefined || raa === null) return null;
  const t = String(raa).trim();
  if (BEHOLD_JA.has(t.toLowerCase()) || BEHOLD_NEJ.has(t.toLowerCase())) return null;
  return BEHOLD_NAVN.test(t) ? t.toLowerCase() : null;
}

/**
 * Noeglen, et navn bliver til i stedet for klientens proces-id (1.36.1, #95). Udvidelsen bruger pid'en som et tal, den kun sammenligner
 * (extension/background.js: getSession, adoptOrphanedSession, parkerBeholdtVedFremmed, husketPlads) - den slaar aldrig en proces op. Et
 * navn bliver derfor et fast NEGATIVT heltal (FNV-1a af navnet): samme navn giver samme tal ved hver start, paa alle styresystemer, og
 * et rigtigt proces-id er aldrig negativt, saa et navn aldrig rammer en klient UDEN navn.
 *
 * Det er ikke en garanti for forskellige noegler til forskellige navne: navnet koges ned til 31 bit (FNV-1a, modulo 2147483647), saa to
 * forskellige navne kan i princippet faa samme noegle og dermed dele faner uden at ville det (en kollision). Med faa navne er det
 * usandsynligt, men ikke udelukket. Omvendt er det MED VILJE, at klienter med SAMME navn faar samme noegle og deler faner.
 * @returns et heltal under 0
 */
export function navnTilNoegle(navn) {
  let h = 0x811c9dc5;
  for (const b of Buffer.from(`browser-mcp-keep-tabs:${String(navn).toLowerCase()}`, 'utf8')) {
    h ^= b;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return -((h % 2147483647) + 1);
}

/**
 * Hvem er klienten? (#95 review, 30/11-2026)
 *
 * MAALT paa denne Mac 30/11: startes serveren med npx, er kaeden «server -> npm exec <pakke> -> klienten», og
 * process.ppid er `npm exec` - en ny proces ved HVER start. Adoptionen (samme klient finder sine faner igen) og
 * BROWSER_MCP_KEEP_TABS matcher paa den pid, saa en klient, der genstarter serveren (LM Studio efter hvert svar), blev
 * aldrig genkendt. Klienten er den foerste forfader over npx-laget (npm exec, npx, en skal der kun koerer npx).
 * Startes serveren med node direkte, er det foraelderen selv - uaendret. Kan processerne ikke laeses (Windows, ps
 * mangler, en model uden ps), er svaret foraelderen som foer.
 *
 * @param start     process.ppid
 * @param laesPpid  pid -> foraelderens pid (eller null)
 * @param laesArgs  pid -> processens kommandolinje (eller '')
 */
export function klientPid(start, laesPpid, laesArgs) {
  const npxLag = (a) => /^(npm exec|npx)(\s|$)/.test(a) || /[\/\\]npm-cli\.js\s+exec(\s|$)/.test(a) || /[\/\\]npx-cli\.js(\s|$)/.test(a)
    || /^(\S*\/)?(ba|z|da)?sh\s+-c\s+.*\b(npx|npm exec)\b/.test(a)
    // Review 30/11 (LAEST i @npmcli/promise-spawn): paa Linux starter npm exec bin'en gennem `sh -c browser-mcp`.
    || /^(\S*\/)?(ba|z|da)?sh\s+-c\s+(\S*\/)?browser-mcp(\s|$)/.test(a);
  let p = start;
  try {
    for (let i = 0; i < 4 && p > 1; i++) {
      if (!npxLag(String(laesArgs(p) || '').trim())) return p;
      const op = laesPpid(p);
      if (!Number.isFinite(op) || op <= 1) return start;   // en kaede der peger paa sig selv, stoppes af loekkens 4 runder
      p = op;
    }
  } catch { return start; }
  return start;
}

/**
 * Virker BROWSER_MCP_KEEP_TABS for denne server? (#95 delta-review, 30/11-2026)
 *
 * Gennem npx paa et system, hvor processerne ikke kan laeses (Windows, ingen ps), kan klienten ikke findes: pid'en er
 * npx-laget, ny ved hver start, saa hvert svar ville efterlade en fanegruppe, ingen kan tage op igen. Da er kontakten slaaet
 * FRA for denne server, og det siges. `npm_command` alene beviser intet - den arves af en klient, der selv blev startet
 * med npx og starter serveren med node direkte - derfor kun naar processerne IKKE kan laeses.
 *
 * @param navn  navnet i BROWSER_MCP_KEEP_TABS (beholdNavn), eller null naar vaerdien er et ja
 * @returns { virker, advarsel } - advarsel er en engelsk linje til stderr eller null
 */
export function beholdVirker(behold, npmCommand, kanLaeseProcesser, navn = null) {
  if (!behold) return { virker: false, advarsel: null };
  // 1.36.1 (#95): med et navn skal klienten ikke findes - navnet er noeglen. Virker ens overalt, ogsaa gennem npx paa Windows.
  if (navn) return { virker: true, advarsel: null };
  if (npmCommand === 'exec' && !kanLaeseProcesser) {
    return { virker: false, advarsel: 'BROWSER_MCP_KEEP_TABS is off for this server: it was started through npx on a system ' +
      'where the client cannot be found, so kept tabs could never be picked up again. Set BROWSER_MCP_KEEP_TABS to a name of your ' +
      'choice (for example lmstudio) instead of 1: tabs are then kept under that name on every system. Or start the server with ' +
      'node directly.' };
  }
  return { virker: true, advarsel: null };
}
