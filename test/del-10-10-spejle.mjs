import assert from 'node:assert/strict';
import { readdirSync, readFileSync, lstatSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// Compare the complete trees, including names and empty directories. Reject
// links so a missing or substituted copy cannot silently reuse the other tree.
export function assertExtensionMirrors() {
  const left = join(root, 'extension');
  const right = join(root, 'mcp-server/extension');
  function compare(relative = '') {
    const a = join(left, relative), b = join(right, relative);
    const sa = lstatSync(a), sb = lstatSync(b);
    assert(!sa.isSymbolicLink() && !sb.isSymbolicLink(), `Extension mirror symlink: ${relative}`);
    assert.equal(sa.isDirectory(), sb.isDirectory(), `Extension mirror type differs: ${relative}`);
    if (sa.isDirectory()) {
      const names = readdirSync(a).sort();
      assert.deepEqual(names, readdirSync(b).sort(), `Extension mirror entries differ: ${relative}`);
      for (const name of names) compare(relative ? `${relative}/${name}` : name);
    } else {
      assert(sa.isFile() && sb.isFile(), `Extension mirror is not a regular file: ${relative}`);
      assert(readFileSync(a).equals(readFileSync(b)), `Extension mirror bytes differ: ${relative}`);
    }
  }
  compare();
}

// Importing the guard also protects every neighbouring test run via --import.
assertExtensionMirrors();
