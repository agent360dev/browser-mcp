// Preload for every test process, including neighbours. Fail before any partial-copy result can pass.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
const root = new URL('../', import.meta.url);
function entries(dir, prefix = '') {
  return readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const path = prefix + e.name;
    assert.ok(!e.isSymbolicLink(), `extension symlink: ${path}`);
    return e.isDirectory() ? entries(new URL(e.name + '/', dir), path + '/') : [path];
  }).sort();
}
const a = new URL('extension/', root), b = new URL('mcp-server/extension/', root);
const files = entries(a);
assert.deepEqual(entries(b), files, 'extension file lists differ');
// Buffer.equals, not deepEqual: a diff of two 700 KB files takes minutes, so an unequal copy would hang instead of failing.
for (const file of files) assert.ok(readFileSync(new URL(file, a)).equals(readFileSync(new URL(file, b))), `extension copies differ: ${file}`);
import { register } from 'node:module';
register('./token-11-1-ports-loader.mjs', import.meta.url);
