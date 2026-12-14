/**
 * #188 (del 2a): et tomt hjem til en AEGTE server, som en proeve starter. Serveren laeser og skriver ~/.browser-mcp/pairing. Arver den
 * proevens (altsaa brugerens) HOME, afhaenger proeven af, om DENNE maskine har fuldfoert en parring: efter den foerste afvises en gammel
 * (falsk) udvidelse, og alle proever, der forbinder som en gammel, bliver roede. Med et tomt hjem er proeven den samme paa hver maskine.
 */
import { mkdtempSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';

const mapper = [];
after(() => { for (const d of mapper) if (/\/bmcp-tomt-hjem-[A-Za-z0-9]+$/.test(d)) { try { rmSync(d, { recursive: true, force: true }); } catch {} } });

/** Miljoeet til spawn: `env: { ...process.env, ...tomtHjem(), ... }`. */
export function tomtHjem() {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), 'bmcp-tomt-hjem-')));
  mapper.push(d);
  // 9.3: a test server never starts Chrome, whatever the shell has set.
  return { HOME: d, USERPROFILE: d, BROWSER_MCP_START_CHROME: '', BROWSER_MCP_CHROME_PROFILE_DIR: '' };
}
