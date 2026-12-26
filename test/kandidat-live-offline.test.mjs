import './hjaelp/ens-extension.mjs';
// The candidate CI driver uses /usr/bin/git, tar, bash and Ruby. Run its offline
// contract tests automatically on the POSIX jobs; do not silently pretend it is portable.
import { test } from 'node:test';

if (process.platform === 'win32') {
  test('kandidat-live offline (POSIX CI driver)', { skip: 'requires POSIX git/tar/bash and Ruby; runs on Linux and macOS' }, () => {});
} else {
  await import('../scripts/kandidat-live/offline.test.mjs');
}
