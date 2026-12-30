import { copyExtensionCheck } from './hjaelp/ens-extension.mjs';
// Use the real npm test command in a tiny tree. A missing offline suite must not look green.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, delimiter } from 'node:path';
import { spawnSync } from 'node:child_process';

const pkg = JSON.parse(readFileSync(new URL('../mcp-server/package.json', import.meta.url), 'utf8'));
test('npm test discovers kandidat-live offline tests and propagates their failure', {
  skip: process.platform === 'win32' && 'the offline candidate driver uses POSIX tools; its wrapper reports this on Windows',
}, () => {
  const root = mkdtempSync(join(tmpdir(), 'test-discovery-'));
  try {
    for (const dir of ['test', 'mcp-server', 'scripts/kandidat-live']) mkdirSync(join(root, dir), { recursive: true });
    writeFileSync(join(root, 'test/control.test.mjs'), "import test from 'node:test'; test('ordinary tests run', () => {});\n");
    writeFileSync(join(root, 'scripts/kandidat-live/offline.test.mjs'),
      "import test from 'node:test'; import assert from 'node:assert/strict'; test('offline sentinel', () => assert.fail('OFFLINE_SENTINEL_REACHED'));\n");
    const wrapper = new URL('./kandidat-live-offline.test.mjs', import.meta.url);
    if (existsSync(wrapper)) copyFileSync(wrapper, join(root, 'test/kandidat-live-offline.test.mjs'));
    copyExtensionCheck(root);
    writeFileSync(join(root, 'mcp-server/package.json'), JSON.stringify({ scripts: { test: pkg.scripts.test } }));
    const env = { ...process.env, npm_config_offline: 'true', npm_config_update_notifier: 'false', PATH: dirname(process.execPath) + delimiter + process.env.PATH };
    delete env.NODE_TEST_CONTEXT;
    const result = spawnSync('npm', ['test', '--silent'], {
      cwd: join(root, 'mcp-server'), encoding: 'utf8', timeout: 30000,
      env,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 1, `offline failure was hidden:\n${result.stdout}${result.stderr}`);
    assert.match(result.stdout, /OFFLINE_SENTINEL_REACHED/);
    assert.match(result.stdout, /ordinary tests run/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
