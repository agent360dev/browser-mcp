/**
 * Et frit portspaend til en proeve der starter den AEGTE server.
 *
 * ⛔ MAALT 21/9 af to uafhaengige gennemgange: tre proevefiler bandt faste spaend, og det
 * kostede paa to maader.
 *
 *  1. `parring.test.mjs` bandt 9876/9877 - Gustavs EGET spaend. Hver `npm test` tog pladser
 *     i den pulje hans 5-12 chats deler, og hans koerende Chrome-udvidelse forbandt til
 *     proevens server og blev afvist igen og igen.
 *  2. `upload-graenser` (19965-19969) og `skaermbillede-sti` (19990-19994) bandt FASTE
 *     spaend. To samtidige suiter - to chats - ramte derfor hinanden: den ene koersels
 *     falske udvidelse besvarede den andens server, og resultaterne blev blandet. En proeve
 *     kunne blive roed ELLER falsk groen af en fremmed koersel.
 *
 * Et ledigt spaend pr. koersel fjerner begge. Spaendet starter over 27000, saa det aldrig
 * overlapper 9876-9895 eller port-ved-brug.test.mjs' eget omraade (19000-26200).
 *
 * 10/12 (Node 20, udgivelsens kandidat): et TILFAELDIGT spaend, tjekket og sluppet igen, blev
 * valgt af to processer paa en gang. Begge saa 24884 ledig. Den ene bandt den, den anden fik
 * EADDRINUSE i parring-udvidelse-aegte.test.mjs. Valget er nu en taeller under en fil-laas:
 * to processer faar aldrig samme spaend, og et optaget spaend springes over.
 */
import { createServer } from 'node:net';
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const START = 27000;
const SLUT = 64000;
const LAAS = join(tmpdir(), 'bmcp-ledigt-spaend-laas');
const TAEILER = join(tmpdir(), 'bmcp-ledigt-spaend-naeste');

function ledigPort(port) {
  return new Promise((ok) => {
    const s = createServer();
    s.once('error', () => ok(false));
    s.once('listening', () => s.close(() => ok(true)));
    s.listen(port, '127.0.0.1');
  });
}

function laesNaeste() {
  try {
    const n = Number(readFileSync(TAEILER, 'utf8'));
    if (Number.isInteger(n) && n >= START && n < SLUT) return n;
  } catch { /* foerste koersel, eller en taeller en anden proces sletter */ }
  return START;
}

async function medLaas(fn) {
  const t0 = Date.now();
  for (;;) {
    try {
      mkdirSync(LAAS);
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      // En proces, der doede med laasen, maa ikke laase de andre ude. 15 s er laengere end et opslag.
      try {
        if (Date.now() - statSync(LAAS).mtimeMs > 15000) { rmSync(LAAS, { recursive: true, force: true }); continue; }
      } catch { /* laasen forsvandt mellem tjek og sletning */ }
      if (Date.now() - t0 > 30000) throw new Error('portlaasen blev ikke fri');
      await new Promise((r) => setTimeout(r, 10));
    }
  }
  try { return await fn(); }
  finally { try { rmSync(LAAS, { recursive: true, force: true }); } catch { /* allerede vaek */ } }
}

/** Giver et basis-portnummer hvor base..base+bredde-1 alle er ledige, og som ingen anden proces faar. */
export async function ledigtSpaend(bredde = 5, forsoeg = 80) {
  return medLaas(async () => {
    let naeste = laesNaeste();
    for (let i = 0; i < forsoeg; i++) {
      if (naeste + bredde - 1 >= SLUT) naeste = START;
      const base = naeste;
      naeste = base + bredde;
      const porte = Array.from({ length: bredde }, (_, n) => base + n);
      if ((await Promise.all(porte.map(ledigPort))).every(Boolean)) {
        writeFileSync(TAEILER, String(naeste));
        return base;
      }
    }
    writeFileSync(TAEILER, String(naeste));
    throw new Error(`fandt intet frit portspaend paa ${forsoeg} forsoeg`);
  });
}
