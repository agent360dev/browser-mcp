import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// Both entry points check every byte, including files unrelated to background.js.
export function sameExtensions() {
  const root = dirname(dirname(fileURLToPath(import.meta.url)));
  function files(dir, prefix = '') {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? files(join(dir, entry.name), prefix + entry.name + '/') : [prefix + entry.name]).sort();
  }
  const left = join(root, 'extension'), right = join(root, 'mcp-server/extension');
  const names = files(left);
  assert.deepEqual(names, files(right), 'extension file lists differ');
  for (const name of names) assert.ok(readFileSync(join(left, name)).equals(readFileSync(join(right, name))), `extension copies differ: ${name}`);
}
sameExtensions();
