import { readdirSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { beforeEach } from 'node:test';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
function files(dir, prefix = '') {
  return readdirSync(dir, { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? files(join(dir, e.name), prefix + e.name + '/') : [prefix + e.name]).sort();
}
export function copiesEqual() {
  const a = join(root, 'extension'), b = join(root, 'mcp-server/extension');
  const names = files(a);
  assert.deepEqual(names, files(b), 'Extension copies must contain the same files');
  for (const name of names) assert.ok(readFileSync(join(a, name)).equals(readFileSync(join(b, name))),
    'Extension copies differ byte for byte: ' + name);
}
// Check even before startup, and again for every individual test.
copiesEqual();
beforeEach(copiesEqual);
