// Check every file in both shipped extension trees before each test.
import assert from 'node:assert/strict';
import { beforeEach } from 'node:test';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
export function assertCopies() {
  function compare(left, right, relative = '') {
    const a = readdirSync(left, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    const b = readdirSync(right, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    assert.deepEqual(a.map(e => e.name), b.map(e => e.name), `Extension file lists differ: ${relative}`);
    for (let i = 0; i < a.length; i++) {
      const path = relative + a[i].name;
      assert.equal(a[i].isDirectory(), b[i].isDirectory(), `Extension entry types differ: ${path}`);
      if (a[i].isDirectory()) compare(join(left, a[i].name), join(right, b[i].name), path + '/');
      else {
        assert.ok(a[i].isFile() && b[i].isFile(), `Expected regular extension files: ${path}`);
        assert.ok(readFileSync(join(left, a[i].name)).equals(readFileSync(join(right, b[i].name))),
          `Extension copies differ byte for byte: ${path}`);
      }
    }
  }
  compare(join(root, 'extension'), join(root, 'mcp-server/extension'));
}

// Also fail before starting Chrome or any neighboring suite's child processes.
assertCopies();
beforeEach(assertCopies);
