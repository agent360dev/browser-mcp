/**
 * Laeser et vaerktoejssvar i flowet: hele teksten (til fejlbeskeder og tekst-tjek) og svarets JSON.
 *
 * MAALT 3/12-2026 (flowet med 1.35-serveren mod butikkens 1.34-udvidelse, forproeven til raekke 44): serveren laegger
 * advarslen om en udvidelse, der ikke kan parre, som et EKSTRA tekstfelt efter svaret (mcp-server/index.js,
 * GAMMEL_UDVIDELSE_ADVARSEL). Flowet satte alle felter sammen og laeste JSON af det hele, saa intet svar kunne laeses,
 * mens advarslen stod der: 52 roede, og «det foerste kald svarer pairing-needed» kunne aldrig blive groent. Spaerren mod
 * butikkens udvidelse - npm-foerst-betingelsen - ville derfor aldrig kunne blive groen.
 * Advarslen skilles nu fra, foer JSON laeses, og taelles, saa flowet kan sige, hvor mange svar der bar den.
 */
// 1.36.1 (8.3): serverens nye ordlyd begynder saadan (de to udgaver, med og uden «This call worked», har samme foerste saetning).
export const GAMMEL_ADVARSEL = 'Notice, not an error: your Browser MCP extension is older than this server';

export function erGammelAdvarsel(c) {
  return c?.type === 'text' && typeof c.text === 'string' && c.text.replace(/^\s*⚠️\s*/u, '').startsWith(GAMMEL_ADVARSEL);
}

/** r = JSON-RPC-svaret paa tools/call. Giver { tekst, data, advaret }. */
export function laesSvar(r) {
  const indhold = Array.isArray(r?.result?.content) ? r.result.content : [];
  const tekstAf = (liste) => liste.map((c) => c.text ?? `<${c.type}>`).join('\n');
  const egne = indhold.filter((c) => !erGammelAdvarsel(c));
  let data = null; try { data = JSON.parse(tekstAf(egne)); } catch {}
  return { tekst: tekstAf(indhold), data, advaret: egne.length !== indhold.length };
}

// ── En udgivet udvidelse, der er AELDRE end serveren (npm foer butikken, raekke 44) ─────────────────────────────────────────────
//
// MAALT 3/12-2026 (1.35-serveren mod butikkens 1.34.0): de seks vaerktoejer, 1.35 kom med, kan 1.34-udvidelsen ikke. Flowet kraever
// 0 FEJL, saa spaerren mod butikken - npm-foerst-betingelsen - kunne aldrig blive groen. Undtagelsen er smal:
//  · den gaelder KUN, naar den maalte udvidelses manifest (i mappen, flowet indlaeser) har en version, der er aeldre end serverens
//  · listen er forskellen mellem serverens vaerktoejer og vaerktoejerne i tools.js paa udvidelsens egen udgivelse i git (ikke haandskrevet)
//  · et vaerktoej paa listen maa kun svare med serverens AERLIGE nej; «Unknown method» raat er stadig roedt
//  · hvert gammelt vaerktoej skal stadig vaere helt groent
// test/flow-svar.test.mjs holder hver af de fire regler med en proeve, der er roed, naar reglen brydes - baade i funktionerne her
// (udledUndtagelse goer hele afledningen, med laeserne givet ind) og i flowets kobling til dem (eksakte kildetjek af run.mjs).

/** Versioner sammenlignes tal for tal, som serverens cmpVersion (mcp-server/index.js). */
export function sammenlign(a, b) {
  const pa = String(a || '0.0.0').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '0.0.0').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

/** Vaerktoejsnavnene i en tools.js-kilde. */
export function vaerktoejsnavne(toolsKilde) {
  return new Set([...String(toolsKilde || '').matchAll(/name: *['"](browser_[a-z_]+)['"]/g)].map((m) => m[1]));
}

/** De vaerktoejer, serveren har, og den maalte (aeldre) udvidelses udgivelse ikke havde. Tom, naar udvidelsen ikke er aeldre. */
export function nyeVaerktoejer({ serverVaerktoejer, gamleVaerktoejer, udvidelse, server }) {
  if (!udvidelse || !server || !(sammenlign(udvidelse, server) < 0)) return new Set();
  return new Set([...serverVaerktoejer].filter((n) => !gamleVaerktoejer.has(n)));
}

/** Regler, en afledt liste skal holde; en tom liste betyder, at den kan bruges. */
export function tjekNye(nye, gamleVaerktoejer, serverVaerktoejer) {
  const brud = [];
  for (const n of nye) {
    if (gamleVaerktoejer.has(n)) brud.push(`${n} fandtes allerede i den maalte udvidelses udgivelse`);
    if (!serverVaerktoejer.has(n)) brud.push(`${n} er ikke et af serverens vaerktoejer`);
  }
  return brud;
}

// De to vaerktoejer, der selv svarer med en fejlkode, naar udvidelsen er for gammel - hver kode hoerer kun til sit eget vaerktoej
// (review 3/12, S2: foer godtog «batch-not-supported» ogsaa for browser_network).
const AERLIGE_KODER = { browser_batch: 'batch-not-supported', browser_recording: 'extension-too-old-for-recording' };

/** Serverens aerlige nej til et vaerktoej, udvidelsen ikke har (aldrig den raa «Unknown method»). */
export function aerligtNej(navn, besked) {
  const t = String(besked || '');
  if (t.startsWith(`Error: ${navn} exists in this server, but not in your Chrome extension.`)) return true;
  const fejl = /"error":\s*"([a-z-]+)"/.exec(t)?.[1];
  return Boolean(fejl) && AERLIGE_KODER[navn] === fejl && /"sent":\s*false/.test(t);
}

/** Maa et roedt trin taelle som et aerligt nej? Kun for et vaerktoej paa den afledte liste, og kun med det aerlige svar. */
export function godtagNej({ navn, besked, nye }) {
  return Boolean(nye?.has(navn)) && aerligtNej(navn, besked);
}

/**
 * Hele afledningen for en udgivet udvidelse (BMCP_UDVIDELSE_KILDE), med laeserne givet ind, saa hver vej kan proeves (review S1):
 *   laesManifest()  -> teksten i den maalte udvidelses manifest.json (kaster, hvis den ikke kan laeses)
 *   gitShow(spec)   -> filens tekst i git, fx 'v1.34.0:mcp-server/tools.js' (kaster, hvis den ikke findes)
 * Alt, der goer listen usikker, giver en TOM liste - ingen undtagelse, hvert vaerktoej skal vaere groent - aldrig en bredere:
 * intet manifest (og ingen ref; review N1: git show uden ref laeser indekset), en ref, git ikke kender, en ref givet i haanden,
 * hvis udvidelse ikke har den maalte version (review S3), samme eller nyere version end serveren.
 * Giver { nye, linje, ugyldig }: ugyldig er brud paa reglerne (saa er maalingen ugyldig, exit 3); linje er loglinjen.
 */
export function udledUndtagelse({ laesManifest, gitShow, ref: givetRef, serverVersion, serverVaerktoejer }) {
  let udv = null;
  try { udv = JSON.parse(laesManifest()).version || null; } catch {}
  const ref = givetRef || (udv ? `v${udv}` : '');
  let gamle = null;
  let grund = null;
  if (!ref) grund = 'ingen ref: manifestet kunne ikke laeses';
  if (!grund && givetRef) {
    let refVersion = null;
    try { refVersion = JSON.parse(gitShow(`${ref}:extension/manifest.json`)).version || null; } catch {}
    if (!udv || refVersion !== udv) grund = `ref ${ref} har udvidelsen ${refVersion ?? '?'}, ikke den maalte ${udv ?? '?'}`;
  }
  if (!grund) {
    try { gamle = vaerktoejsnavne(gitShow(`${ref}:mcp-server/tools.js`)); } catch { grund = 'findes ikke i git'; }
    if (gamle && !gamle.size) { gamle = null; grund = 'tools.js har ingen vaerktoejer'; }
  }
  const nye = gamle ? nyeVaerktoejer({ serverVaerktoejer, gamleVaerktoejer: gamle, udvidelse: udv, server: serverVersion }) : new Set();
  const ugyldig = gamle ? tjekNye(nye, gamle, serverVaerktoejer) : [];
  const linje = `UNDTAGELSE-AELDRE-UDVIDELSE: udvidelse ${udv ?? '?'} · server ${serverVersion ?? '?'} · ref ${ref || '-'} ` +
    `(${gamle ? gamle.size + ' vaerktoejer' : grund}) · aerligt nej godtages for ${nye.size && !ugyldig.length ? [...nye].join(', ') : 'ingen'}`;
  return { nye: ugyldig.length ? new Set() : nye, linje, ugyldig };
}

/** De filer, en udvidelse selv tager sit kode-aftryk af (KODEFILER i dens offscreen.js): 1.34 tager to, 1.35 tre. */
export function kodefiler(offscreenKilde) {
  const m = /const KODEFILER = \[([^\]]*)\]/.exec(String(offscreenKilde || ''));
  if (!m) throw new Error('udvidelsens offscreen.js har ingen KODEFILER - aftrykket kan ikke tages som udvidelsen selv tager det');
  return [...m[1].matchAll(/['"]([^'"]+)['"]/g)].map((x) => x[1]);
}

// ── Standardnavnet paa en sessions fanegruppe (1.36) ─────────────────────────────────────────────────────────────────────────────
//
// Delta-review 8/12 (D1): flowet krævede «Claude N», men 1.36 navngiver efter programmet. Flowets MCP-klient hedder «flow»
// (clientInfo i run.mjs), serveren goer et ukendt navn til «Agent» (mcp-server/index.js, klientEtiket) og sender ordet med hver kommando,
// og broen (extension/offscreen.js) skal sende det videre til baggrunden, der bruger det i navnet. Mangler ET led, hedder gruppen
// «Claude N» som foer 1.36. Derfor afgoer flowet ordet af, hvad der MAALES - det accepterer aldrig begge:
//  · kandidatens egen server og egen udvidelse (ingen BMCP_SERVER_INDEX, ingen BMCP_UDVIDELSE_KILDE) SKAL give «Agent N». Det er flowets
//    bevis i ægte Chrome for, at ordet naar frem gennem broen (F1). Giver den «Claude N», er broen eller baggrunden brudt, og flowet er roedt.
//  · en UDGIVET udvidelse eller server (butikkens, npm's) kender ordet fra og med 1.36.0. En aeldre giver «Claude N».

/** Foerste udgivne version, hvor serveren sender programmets ord, og udvidelsens bro bærer det videre. */
export const ORDET_KOM_I = '1.36.0';

/**
 * Ordet foran nummeret i en sessions standardnavn. Begge felter er versionen af en UDGIVET udvidelse/server, der maales, eller null,
 * naar det er kandidatens egen kode i repoet (den kender ordet, og det er netop det, flowet skal bevise). Er en udgivet version tom eller
 * ulaeselig, regnes den for aeldre (saa er svaret «Claude»).
 */
export function standardOrd({ udgivetUdvidelse, udgivetServer }) {
  const kenderOrdet = (v) => v === null || sammenlign(v, ORDET_KOM_I) >= 0;
  return kenderOrdet(udgivetUdvidelse) && kenderOrdet(udgivetServer) ? 'Agent' : 'Claude';
}

// ── The two tools that need a person (1.37): the extension's own refusal, before any card ───────────────────────────────────────
//
// browser_fill_secret and browser_secret_to_keychain show a card in the extension's popup and wait for a tap, so no row can run them through. What a row
// can do without a person is ask for something the EXTENSION refuses itself before it shows a card, and read the refusal's own code. That answer holds only
// if the call went through the server and the pairing to an extension of 1.37 or newer that looked at the element, and it leaves nothing locked, filled or
// saved. Everything else is something other than that refusal and does not pass: «Unknown tool», an extension older than 1.37
// (extension-too-old-for-fill-secret / extension-too-old-for-keychain), the server's own refusals (invalid-keychain-name, unsupported-platform,
// keychain-unreadable, exists-not-ours ...), a card that was shown (secret-expired), and a success. The reading is kept here, in one place, so a row cannot
// be made green by a looser one.

/**
 * Is `r` (a tool's answer as the flow reads it: { tekst, data, isError }) the refusal `kode`, with nothing sent, filled or saved?
 * `udfald` names the field that says whether the tool did its work: `filled` (browser_fill_secret) or `saved` (browser_secret_to_keychain).
 * Gives null when it is; otherwise a sentence that says what was there instead, for the row to throw.
 */
export function afslag(r, kode, udfald) {
  const d = r?.data;
  const set = () => `got: ${String(r?.tekst ?? '').replace(/\s+/g, ' ').slice(0, 300) || '(no text)'}`;
  const vil = `expected the extension's refusal ${kode} (isError, ok: false, sent: false, ${udfald}: false)`;
  if (!d || typeof d !== 'object' || Array.isArray(d)) return `${vil}, ${set()}`;
  if (r.isError !== true || d.ok !== false || d.error !== kode || d.sent !== false || d[udfald] !== false) return `${vil}, ${set()}`;
  return null;
}
