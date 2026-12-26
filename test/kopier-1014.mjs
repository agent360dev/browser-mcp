import { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, lstatSync } from 'node:fs';
const root = new URL('../', import.meta.url);
export function assertCopies() {
  const files = dir => readdirSync(dir).sort().flatMap(name => {
    const path = new URL(name, dir);
    const stat = lstatSync(path);
    assert.ok(!stat.isSymbolicLink(), `unexpected symlink: ${path}`);
    return stat.isDirectory() ? files(new URL(name + '/', dir)).map(p => name + '/' + p) : [name];
  });
  const left = new URL('extension/', root);
  const right = new URL('mcp-server/extension/', root);
  const names = files(left);
  assert.deepEqual(names, files(right), 'extension file lists differ');
  for (const name of names) assert.ok(readFileSync(new URL(name, left)).equals(readFileSync(new URL(name, right))), `extension copies differ: ${name}`);
}
assertCopies();
beforeEach(assertCopies);
