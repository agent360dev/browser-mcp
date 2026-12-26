import assert from 'node:assert/strict';
import { readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// Every case measures the complete trees, including extra or missing files.
export function assertMirrors() {
  const left = join(root, 'extension');
  const right = join(root, 'mcp-server/extension');
  function compare(a, b, relative = '') {
    const entries = dir => readdirSync(dir, { withFileTypes: true }).sort((x, y) => x.name.localeCompare(y.name));
    const aa = entries(a), bb = entries(b);
    assert.deepEqual(aa.map(e => e.name), bb.map(e => e.name), `Mirror file list differs: ${relative}`);
    for (let i = 0; i < aa.length; i++) {
      const x = aa[i], y = bb[i], name = relative ? `${relative}/${x.name}` : x.name;
      assert.equal(x.isDirectory(), y.isDirectory(), `Mirror type differs: ${name}`);
      assert.equal(x.isSymbolicLink(), y.isSymbolicLink(), `Mirror type differs: ${name}`);
      if (x.isDirectory()) compare(join(a, x.name), join(b, x.name), name);
      else if (x.isSymbolicLink()) assert.equal(readlinkSync(join(a, x.name)), readlinkSync(join(b, x.name)), `Mirror link differs: ${name}`);
      else assert.ok(readFileSync(join(a, x.name)).equals(readFileSync(join(b, x.name))), `Mirror bytes differ: ${name}`);
    }
  }
  compare(left, right);
}
