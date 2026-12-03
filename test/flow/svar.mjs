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
