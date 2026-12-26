import { copyExtensionCheck } from './hjaelp/ens-extension.mjs';
// Evidence only: no change is proposed for already-fixed 014-S1/S2 or the port lock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { medLaas } from './hjaelp/ledigt-spaend.mjs';

const env = { ...process.env };
delete env.NODE_TEST_CONTEXT;
const pages = ['claude-code', 'cursor', 'vscode', 'zcode'];
const html = Object.fromEntries(pages.map(page => [page, readFileSync(new URL(`../docs/docs/install-${page}/index.html`, import.meta.url), 'utf8')]));
function probe(page, mutation) {
  const root = mkdtempSync(join(tmpdir(), 'docs-fixed-'));
  try {
    for (const dir of ['test', 'scripts', 'docs/assets', ...pages.map(p => `docs/docs/install-${p}`)]) mkdirSync(join(root, dir), { recursive: true });
    for (const file of ['test/docs-lister.test.mjs', 'scripts/generate-docs.py', 'docs/assets/docs.css']) {
      copyFileSync(new URL('../' + file, import.meta.url), join(root, file));
    }
    copyExtensionCheck(root);
    copyFileSync(new URL('./kopier-1014.mjs', import.meta.url), join(root, 'test/kopier-1014.mjs'));   // 10.14's tests import it
    for (const p of pages) writeFileSync(join(root, `docs/docs/install-${p}/index.html`), p === page ? mutation(html[p]) : html[p]);
    const result = spawnSync(process.execPath, ['--test', '--test-reporter=tap', '--test-name-pattern=Unpacked install|praecis eet|intet trin hedder', join(root, 'test/docs-lister.test.mjs')], {
      encoding: 'utf8', env, timeout: 30000,
    });
    assert.ifError(result.error);
    return result;
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test('014-S1/S2: unmodified generated pages pass the existing tests', () => {
  const result = probe(null, x => x);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /# pass 12\b/);
});
for (const page of pages) {
  for (const os of ['Mac', 'Windows', 'Linux']) {
    test(`014-S1: existing test rejects an extra ${os} on ${page}`, () => {
      const result = probe(page, text => text + `<ul><li>${os}: duplicate</li></ul>`);
      assert.equal(result.status, 1, result.stdout + result.stderr);
      assert.match(result.stdout, new RegExp(`not ok \\d+ - install-${page}: praecis eet`));
    });
  }
  for (const dash of ['-', '–']) {
    test(`014-S2: existing test rejects Step 9 ${dash} Load the extension on ${page}`, () => {
      const result = probe(page, text => text + `<h3>Step 9 ${dash} Load the extension</h3>`);
      assert.equal(result.status, 1, result.stdout + result.stderr);
      assert.match(result.stdout, new RegExp(`not ok \\d+ - install-${page}: intet trin hedder`));
    });
  }
}

test('Windows lock: all transient codes retry, POSIX permission failures are immediate', async () => {
  for (const platform of ['win32', 'linux', 'darwin']) {
    for (const code of ['EEXIST', 'EPERM', 'EACCES', 'EBUSY']) {
      let attempts = 0, work = 0, released = 0;
      const options = { platform, opret: () => { if (++attempts <= 2) throw Object.assign(new Error(code), { code }); }, slip: () => released++ };
      const call = medLaas(() => { work++; return 'done'; }, options);
      if (platform === 'win32' || code === 'EEXIST') {
        assert.equal(await call, 'done');
        assert.deepEqual([attempts, work, released], [3, 1, 1]);
      } else {
        await assert.rejects(call, { code });
        assert.deepEqual([attempts, work, released], [1, 0, 0]);
      }
    }
  }
});
