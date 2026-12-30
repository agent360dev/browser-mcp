import { copyExtensionCheck } from './hjaelp/ens-extension.mjs';
// A regression of the tests themselves: each missing guard must be killed by the suite.
// Mutation happens only in a temporary copy. No GitHub operation is possible.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const yaml = readFileSync(new URL('../.github/workflows/tal.yml', import.meta.url), 'utf8');
const mutants = [
  ['R1 pull_request_target', ' and .event == \\"pull_request\\"'],
  ['R2 own successful run', ' and (.conclusion == \\"action_required\\" or .status == \\"action_required\\")'],
  ['R7 fork with null head_repository', ' and .head_repository.full_name == \\"$REPO\\"'],
];
for (const [name, guard] of mutants) {
  test(`D2-S1 test quality: ${name} is rejected`, { skip: process.platform === 'win32' && 'tal.yml executes bash and jq on Linux' }, () => {
    assert.ok(yaml.includes(guard), `mutation guard not found: ${guard}`);
    const root = mkdtempSync(join(tmpdir(), 'tal-test-mutation-'));
    try {
      mkdirSync(join(root, 'test'));
      mkdirSync(join(root, '.github/workflows'), { recursive: true });
      writeFileSync(join(root, '.github/workflows/tal.yml'), yaml.replace(guard, ''));
      const files = ['tal-mac-genstart.test.mjs', 'tal-godkendelse.test.mjs'].filter(file => existsSync(new URL(file, import.meta.url)));
      for (const file of files) copyFileSync(new URL(file, import.meta.url), join(root, 'test', file));
      copyExtensionCheck(root);
      mkdirSync(join(root, 'test/hjaelp'), { recursive: true });
      copyFileSync(new URL('./hjaelp/samme-dag.mjs', import.meta.url), join(root, 'test/hjaelp/samme-dag.mjs'));   // the restart test imports it
      copyFileSync(new URL('./kopier-1014.mjs', import.meta.url), join(root, 'test/kopier-1014.mjs'));   // 10.14's tests import it
      const env = { ...process.env };
      delete env.NODE_TEST_CONTEXT;
      const result = spawnSync(process.execPath, ['--test', '--test-name-pattern=tal: alle seks groenne|tal approval:', ...files.map(file => join(root, 'test', file))], {
        encoding: 'utf8', timeout: 30000, env,
      });
      assert.ifError(result.error);
      assert.equal(result.status, 1, `mutant survived:\n${result.stdout}${result.stderr}`);
      assert.match(result.stdout, /only waiting runs from this PR and repository may be approved/);
      // The other file must have run too. One that cannot load is also red, and its check would be missing without anyone seeing it.
      if (files.includes('tal-mac-genstart.test.mjs')) assert.match(result.stdout, /^\s*(?:ok \d+ - |✔ )tal: alle seks groenne/m, `the restart check did not run:\n${result.stdout}${result.stderr}`);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
}
