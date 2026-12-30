import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
const root = fileURLToPath(new URL('../', import.meta.url));
function files(dir, prefix = '') {
  return readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).flatMap(e => {
    const name = prefix + e.name;
    assert.ok(e.isFile() || e.isDirectory(), `Unexpected file type: ${name}`);
    return e.isDirectory() ? [name + '/', ...files(join(dir, e.name), name + '/')] : [name];
  });
}
export function kraevSpejl() {
  const a = join(root, 'extension');
  const b = join(root, 'mcp-server/extension');
  const names = files(a);
  assert.deepEqual(files(b), names, 'Extension directories have different entries');
  for (const name of names.filter(n => !n.endsWith('/'))) {
    assert.ok(readFileSync(join(a, name)).equals(readFileSync(join(b, name))), `${name}: extension/ and mcp-server/extension/ are not byte-identical`);
  }
}
kraevSpejl();
