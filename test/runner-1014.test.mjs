import './kopier-1014.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { platform } from 'node:os';
const POSIX = platform() === 'win32' && 'the runner stops clients through POSIX process groups';
test('runner.py:118, :147 and :286 use real local pipes and synthetic responses', { skip: POSIX }, () => {
  const r = spawnSync('python3', ['-I', '-B', 'test/runner-1014.test.py'], {
    cwd: fileURLToPath(new URL('../', import.meta.url)), encoding: 'utf8', timeout: 60000,
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  console.log(r.stdout + r.stderr);
});
