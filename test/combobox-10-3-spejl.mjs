// Every delivered test checks the complete extension trees before executing.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, lstatSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
const root = fileURLToPath(new URL('../', import.meta.url));
function files(dir, prefix = '') {
  return readdirSync(dir).sort().flatMap(name => {
    const path = join(dir, name), rel = prefix + name;
    const stat = lstatSync(path);
    assert.ok(!stat.isSymbolicLink(), 'SPEJL: unexpected symlink ' + rel);
    return stat.isDirectory() ? files(path, rel + '/') : [rel];
  });
}
const left = join(root, 'extension'), right = join(root, 'mcp-server/extension');
const names = files(left);
assert.deepEqual(files(right), names, 'SPEJL: extension file sets differ');
for (const name of names) assert.ok(readFileSync(join(left,name)).equals(readFileSync(join(right,name))), 'SPEJL: bytes differ: ' + name);
console.log(`SPEJL: ${names.length} files byte-identical`);
