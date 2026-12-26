import assert from 'node:assert/strict';
import { readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
// Compare every path and byte, not only background.js. Never repair while testing.
export function assertMirrors() {
  function compare(a, b, relative = '') {
    const entries = dir => readdirSync(dir, { withFileTypes: true })
      .map(e => [e.name, e.isDirectory() ? 'directory' : e.isSymbolicLink() ? 'link' : 'file'])
      .sort(([a], [b]) => a.localeCompare(b));
    const left = entries(a), right = entries(b);
    assert.deepEqual(left, right, `Extension paths differ: ${relative}`);
    for (const [name, type] of left) {
      const pa = join(a, name), pb = join(b, name), rel = join(relative, name);
      if (type === 'directory') compare(pa, pb, rel);
      else if (type === 'link') assert.equal(readlinkSync(pa), readlinkSync(pb), `Extension links differ: ${rel}`);
      else assert.ok(readFileSync(pa).equals(readFileSync(pb)), `Extension bytes differ: ${rel}`);
    }
  }
  compare(join(root, 'extension'), join(root, 'mcp-server/extension'));
}
