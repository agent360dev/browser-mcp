// Both extension folders must be the same byte for byte: every 10.12 test runs the code in extension/, npm ships mcp-server/extension/.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
export const ROOT = fileURLToPath(new URL('../../', import.meta.url));
test('10.12: extension/ and mcp-server/extension/ are the same byte for byte', () => {
  const [a, b] = ['extension', 'mcp-server/extension'].map((d) => join(ROOT, d));
  const files = (d) => readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(d.length + 1)).sort();
  assert.deepEqual(files(b), files(a), 'the two folders do not hold the same files');
  for (const f of files(a)) assert.ok(readFileSync(join(a, f)).equals(readFileSync(join(b, f))), `${f} differs between the two folders`);
});
