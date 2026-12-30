/**
 * Loaded with --import before the tests on Windows (.github/workflows/tests.yml). Windows holds a stopped program's folder for a moment, and then
 * the test's own clean-up fails with EBUSY although every check passed (measured on GitHub, 30 December 2026: 2 of 4 runs, two different files).
 * fs.rmSync does not retry a folder inside the one it is given. Here it does, for up to ten seconds, and only when a TEST removes something in
 * the temporary folder. Server and extension code is never given a second try, so a fault of theirs still shows.
 */
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { relative, isAbsolute } from 'node:path';

const OPTAGET = new Set(['EBUSY', 'EPERM', 'ENOTEMPTY']);
const vent = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const iMappen = (sti, mappe) => { const r = relative(mappe, String(sti)); return r !== '' && !r.startsWith('..') && !isAbsolute(r); };
// The caller is the first line of the stack outside this file.
const fraEnProeve = (stak) => /[\\/]test[\\/]/.test(String(stak).split('\n').slice(1).find((l) => !l.includes('ryd-paa-windows.mjs')) || '');

export const medGentag = (rm, { mappe = tmpdir(), gange = 40, ms = 250, pause = vent, stak = () => new Error().stack } = {}) => function rmSync(sti, valg) {
  for (let n = 0; ; n++) {
    try { return rm(sti, valg); } catch (e) {
      if (n >= gange || !OPTAGET.has(e?.code) || !iMappen(sti, mappe) || !fraEnProeve(stak())) throw e;
      pause(ms);
    }
  }
};

if (process.platform === 'win32') { fs.rmSync = medGentag(fs.rmSync); syncBuiltinESMExports(); }
