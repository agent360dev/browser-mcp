// Imported by every 10.7 test and preloaded for all neighbour tests.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
const root = fileURLToPath(new URL('../', import.meta.url));
function files(dir, prefix = '') {
  return readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).flatMap(entry => {
    const name = prefix + entry.name;
    if (entry.isDirectory()) return files(join(dir, entry.name), name + '/');
    assert.ok(entry.isFile(), 'MIRROR: expected a regular file: ' + name);
    return [name];
  });
}
const left = join(root, 'extension');
const right = join(root, 'mcp-server/extension');
const names = files(left);
assert.deepEqual(files(right), names, 'MIRROR: extension directories must contain the same files');
for (const name of names) {
  assert.ok(readFileSync(join(left, name)).equals(readFileSync(join(right, name))),
    'MIRROR: extension/ and mcp-server/extension/ differ byte for byte: ' + name);
}
console.log('PASS MIRROR: all ' + names.length + ' extension files are byte-identical');
