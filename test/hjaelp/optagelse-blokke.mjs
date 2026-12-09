/**
 * #133: skaerer optagelsens blokke ud af udvidelsens kilde ved deres egne markoerer og koerer dem i en VM. Kaster hellere end at
 * gaette en graense (samme laere som kildeblok.mjs): en blok, der mangler sin slutmarkoer, er en fejl, ikke en kortere blok.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const rod = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

export function blok(fil, navn) {
  const kilde = readFileSync(join(rod, fil), 'utf8');
  const start = `// ── #133 optagelse: ${navn} (start)`;
  const slut = `// ── #133 optagelse: ${navn} (slut)`;
  const a = kilde.indexOf(start);
  const b = kilde.indexOf(slut);
  if (a < 0 || b < 0 || b < a) throw new Error(`${fil}: blokken «${navn}» har ikke begge markoerer`);
  if (kilde.indexOf(start, a + 1) >= 0 || kilde.indexOf(slut, b + 1) >= 0) throw new Error(`${fil}: blokken «${navn}» staar der to gange`);
  return kilde.slice(a, b);
}

/** MP4-skriveren fra offscreen.js: { mp4Hoved, mp4Fragment, MP4_MEHD_STOERRELSE }. */
export function mp4Skriver() {
  const ctx = vm.createContext({ TextEncoder, Uint8Array, Math });
  vm.runInContext(blok('extension/offscreen.js', 'MP4-skriveren') + '\n;globalThis.__ud = { mp4Hoved, mp4Fragment, MP4_MEHD_STOERRELSE };', ctx);
  return ctx.__ud;
}

/** Ét stykke af udvidelsens kilde ved sine egne graenser: fra `start` (der skal staa der praecis én gang) til og med foerste `slut` efter den. */
export function stykke(fil, start, slut = '\n}\n') {
  const kilde = readFileSync(join(rod, fil), 'utf8');
  const a = kilde.indexOf(start);
  if (a < 0 || kilde.indexOf(start, a + 1) >= 0) throw new Error(`${fil}: «${start}» staar der ikke praecis én gang`);
  const b = kilde.indexOf(slut, a + start.length);
  if (b < 0) throw new Error(`${fil}: «${start}» har ingen slutning («${JSON.stringify(slut)}»)`);
  return kilde.slice(a, b + slut.length);
}

/**
 * Koderen fra offscreen.js (blokken «koderen») med det, den bruger fra resten af dokumentet: MP4-skriveren, sendJson og afsender-tjekket.
 * Ren kildetekst; proeven giver den forbindelserne (connections, genAf, erBevist), WebCodecs og chrome.runtime.
 */
export function koderKilde() {
  const fil = 'extension/offscreen.js';
  return [stykke(fil, 'const sendJson = ', '\n'), stykke(fil, 'function fraUdvidelsenSelv(sender) {'), stykke(fil, 'function fraBaggrunden(sender) {'),
    blok(fil, 'MP4-skriveren'), blok(fil, 'koderen')].join('\n');
}
