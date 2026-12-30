/**
 * Every source file of the server: all .js under mcp-server/ except node_modules/ and extension/ (extension/ is the browser's own code; the one file of it that the
 * server imports, extension/parring-protokol.js, may not use `process` or `import` at all and is byte for byte the same as the extension's copy: parring-protokol.test.mjs
 * and sessionsnoegle.test.mjs hold that). F13 (test/parring-server.test.mjs) reads these files for a contact that would skip the pairing; it used to hold a list written by hand, and
 * a file that came later (noeglering.js, fane-loft.js) was not in it (fuld-review 1.37, A4 and B3). A file found here cannot fall out of the guard again.
 * Returns paths relative to mcp-server/, sorted, with forward slashes.
 */
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const SERVER_MAPPE = fileURLToPath(new URL('../../mcp-server/', import.meta.url));

export function serverFiler() {
  const ud = [];
  const gaa = (sti) => {
    for (const n of readdirSync(join(SERVER_MAPPE, sti))) {
      const rel = sti ? `${sti}/${n}` : n;
      if (n === 'node_modules' || (rel === 'extension')) continue;
      const st = statSync(join(SERVER_MAPPE, rel));
      if (st.isDirectory()) gaa(rel);
      else if (n.endsWith('.js')) ud.push(rel);
    }
  };
  gaa('');
  return ud.sort();
}
