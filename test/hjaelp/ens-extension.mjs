// Every 10.13 test checks both shipped trees, including nested and binary files.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, cpSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach } from 'node:test';

const root = fileURLToPath(new URL('../../', import.meta.url));
function files(dir, prefix = '') {
  return readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).flatMap(entry => {
    const name = prefix + entry.name;
    if (entry.isDirectory()) return [name + '/', ...files(join(dir, entry.name), name + '/')];
    assert.ok(entry.isFile(), `extension entry must be a regular file: ${name}`);
    return [name];
  });
}
export function assertExtensionCopies() {
  const left = join(root, 'extension'), right = join(root, 'mcp-server/extension');
  const names = files(left);
  assert.deepEqual(files(right), names, 'extension copies must contain the same paths');
  for (const name of names.filter(name => !name.endsWith('/'))) {
    assert.ok(readFileSync(join(left, name)).equals(readFileSync(join(right, name))), `extension copies differ: ${name}`);
  }
}
// Tiny test trees must retain the same invariant, not silently skip it.
export function copyExtensionCheck(target) {
  mkdirSync(join(target, 'test/hjaelp'), { recursive: true });
  for (const name of ['test/hjaelp/ens-extension.mjs', 'extension', 'mcp-server/extension']) {
    cpSync(join(root, name), join(target, name), { recursive: true });
  }
}
assertExtensionCopies();
beforeEach(assertExtensionCopies);
