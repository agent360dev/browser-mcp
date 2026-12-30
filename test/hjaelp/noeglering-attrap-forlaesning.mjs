/**
 * Row 9.5: a preload for the REAL server (node --import), so that the server's keychain runner is the stand-in of noeglering-attrap.mjs, in that process
 * and nowhere else. It calls saetKoerer of the same module instance the server imports (same file, same process). The keychain and the record of what the
 * program was told live in two files OUTSIDE the server's home folder (SV_ATTRAP_STATE, SV_ATTRAP_LOG), so that the test can read them, and so that a scan
 * of the home folder for the value means something. Used only by test/gem-i-noeglering.test.mjs.
 */
import { readFileSync, writeFileSync, appendFileSync, existsSync } from 'node:fs';
import { saetKoerer } from '../../mcp-server/noeglering.js';
import { lavAttrap } from './noeglering-attrap.mjs';

const tilstand = process.env.SV_ATTRAP_STATE;
const logfil = process.env.SV_ATTRAP_LOG;
if (!tilstand || !logfil) throw new Error('the attrap preload needs SV_ATTRAP_STATE and SV_ATTRAP_LOG');
const items = new Map(existsSync(tilstand) ? JSON.parse(readFileSync(tilstand, 'utf8')) : []);
const a = lavAttrap({
  items,
  skrivIkke: process.env.SV_ATTRAP_SKRIV_IKKE === '1',
  onLinje: (t) => appendFileSync(logfil, JSON.stringify({ t }) + '\n'),
  onAendring: (m) => writeFileSync(tilstand, JSON.stringify([...m])),
});
// The file is the keychain: a test may change it between two commands (an item that turns up after a card was shown), so it is read before every command.
const laesFraFil = () => {
  if (!existsSync(tilstand)) return;
  const ny = JSON.parse(readFileSync(tilstand, 'utf8'));
  items.clear();
  for (const [k, v] of ny) items.set(k, v);
};
saetKoerer(async (stdin) => { laesFraFil(); return a.koerer(stdin); }, process.env.SV_ATTRAP_PLATFORM || 'darwin');
