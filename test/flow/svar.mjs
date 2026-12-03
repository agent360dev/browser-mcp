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
export const GAMMEL_ADVARSEL = 'Your Browser MCP extension is older than this server and cannot pair yet';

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
//  · den gaelder KUN, naar den maalte udvidelse melder en version, der er aeldre end serverens
//  · listen er forskellen mellem serverens vaerktoejer og vaerktoejerne i tools.js paa udvidelsens egen udgivelse i git (ikke haandskrevet)
//  · et vaerktoej paa listen maa kun svare med serverens AERLIGE nej; «Unknown method» raat er stadig roedt
//  · hvert gammelt vaerktoej skal stadig vaere helt groent
// test/flow-svar.test.mjs holder hver af de fire regler med en proeve, der er roed, naar reglen brydes.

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

/** Serverens aerlige nej til et vaerktoej, udvidelsen ikke har (aldrig den raa «Unknown method»). */
export function aerligtNej(navn, besked) {
  const t = String(besked || '');
  if (t.startsWith(`Error: ${navn} exists in this server, but not in your Chrome extension.`)) return true;
  const fejl = /"error":\s*"([a-z-]+)"/.exec(t)?.[1];
  return ['batch-not-supported', 'extension-too-old-for-recording'].includes(fejl) && /"sent":\s*false/.test(t);
}

/** Maa et roedt trin taelle som et aerligt nej? Kun for et vaerktoej paa den afledte liste, og kun med det aerlige svar. */
export function godtagNej({ navn, besked, nye }) {
  return Boolean(nye?.has(navn)) && aerligtNej(navn, besked);
}

/** De filer, en udvidelse selv tager sit kode-aftryk af (KODEFILER i dens offscreen.js): 1.34 tager to, 1.35 tre. */
export function kodefiler(offscreenKilde) {
  const m = /const KODEFILER = \[([^\]]*)\]/.exec(String(offscreenKilde || ''));
  if (!m) throw new Error('udvidelsens offscreen.js har ingen KODEFILER - aftrykket kan ikke tages som udvidelsen selv tager det');
  return [...m[1].matchAll(/['"]([^'"]+)['"]/g)].map((x) => x[1]);
}
