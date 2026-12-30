/**
 * Loaded with --import before the tests on Windows (.github/workflows/tests.yml). Windows holds a stopped program's folder for a moment, and then
 * the test's own clean-up fails with EBUSY although every check passed (measured on GitHub, 30 December 2026: 2 of 4 runs, two different files).
 * fs.rmSync does not retry a folder inside the one it is given. Here it does, for up to ten seconds, and only when a TEST removes a folder it
 * made itself with mkdtempSync. Such a folder has a random name, so no other program can have put something new there in the meantime. A shared
 * path, such as the port lock in ledigt-spaend.mjs, is never tried again: another test may have taken it. Neither is server or extension code.
 */
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { relative, isAbsolute, resolve } from 'node:path';

const OPTAGET = new Set(['EBUSY', 'EPERM', 'ENOTEMPTY']);
const PROEVER = new URL('../', import.meta.url).href;
const vent = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const underEgen = (sti, egne) => egne.some((m) => { const r = relative(m, resolve(String(sti))); return !r.startsWith('..') && !isAbsolute(r); });
// The caller is the first line of the stack outside this file.
const fraEnProeve = (stak) => (String(stak).split('\n').slice(1).find((l) => !l.includes('ryd-paa-windows.mjs')) || '').includes(PROEVER);

/** Puts the two functions in place on `mod`. The options are only for the test of this file. */
export function slaaTil(mod, { platform = process.platform, gange = 40, ms = 250, pause = vent, fuldt = fs.realpathSync.native, stak = () => new Error().stack } = {}) {
  if (platform !== 'win32') return false;
  const { mkdtempSync, rmSync } = mod, egne = [];
  mod.mkdtempSync = (...a) => {
    const m = mkdtempSync(...a);
    egne.push(resolve(String(m)));
    try { egne.push(fuldt(String(m))); } catch { /* only the name it was given */ }   // C:\Users\RUNNER~1\… and C:\Users\runneradmin\…
    return m;
  };
  mod.rmSync = (sti, valg) => {
    for (let n = 0; ; n++) {
      try { return rmSync(sti, valg); } catch (e) {
        if (n >= gange || !OPTAGET.has(e?.code) || !underEgen(sti, egne) || !fraEnProeve(stak())) throw e;
        pause(ms);
      }
    }
  };
  return true;
}

if (slaaTil(fs)) syncBuiltinESMExports();
