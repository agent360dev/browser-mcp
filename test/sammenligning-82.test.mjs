/**
 * Part 8.2: every statement on the six comparison pages is bound to its evidence in test/browsermcp-82-coverage.json.
 *
 * 127 blocks carry a source (URL or file:line), a verbatim quote and the day it was read; the rest carry a row of the
 * 22 December 2026 measurement (test/sider-82/maaling-2212.json) or a one-line reason why they state nothing about another
 * product. A block is keyed by its exact text, so a new or changed block is red until its source has been read.
 * After a deliberate change: read the source, then update the block's entry (key, text, sources) in the same commit.
 * The test reads local files only. Point BROWSER_MCP_REPO_ROOT at another source tree to see it fail there.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withoutDateExempt, values, COVERAGE } from './sider-82/belaeg-82.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(process.env.BROWSER_MCP_REPO_ROOT || dirname(here));
const coverage = JSON.parse(readFileSync(COVERAGE, 'utf8'));
const bound = coverage.blocks.filter((b) => b.bucket);

test('the six comparison pages: every block has its evidence, numbers and dates agree, no dead local link', () => {
  const run = spawnSync(process.execPath, [join(here, 'sider-82/proev-sider-82.mjs'), root], { encoding: 'utf8', maxBuffer: 32 << 20 });
  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
  assert.match(run.stdout, /6 sammenligningssider; \d+ paastandsblokke/);
});

test('each of the 127 blocks names a source, a verbatim quote and the day it was read', () => {
  assert.equal(bound.length, 128, '127 blocks and the one added line under Sources');
  for (const b of bound) {
    assert.ok(b.sources.length, b.key);
    for (const s of b.sources) {
      assert.match(s.source, /^https:\/\/\S+( \(README\.md\))?$|^[\w./-]+:\d+$/, b.key);
      assert.ok(s.quote.trim().length >= 3, b.key);
      assert.match(s.read, /^2026-12-\d\d$/, b.key);
    }
  }
});

test('the date rule exempts exactly the licence name Apache-2.0 and the address 127.0.0.1', () => {
  const left = (text) => values(withoutDateExempt(text));
  for (const text of ['Apache-2.0', '(Apache-2.0)', 'License: Apache-2.0.', '127.0.0.1', 'on 127.0.0.1, so']) assert.deepEqual(left(text), [], text);
  for (const [text, number] of [
    ['browsermcp.io 2.5.0 is Apache-2.0', '2.5.0'], ['version 2.0', '2.0'], ['Apache-2.0.1', '2.0.1'], ['Apache 2.0', '2.0'],
    ['127.0.0.10', '127.0.0.10'], ['127.0.0.1:9876', '9876'], ['0.0.0.0', '0.0.0.0'], ['MIT-2.0', '2.0'], ['100 users on 127.0.0.1', '100'],
  ]) assert.ok(left(text).some((v) => v.includes(number)), `${text}: ${number} must still need a date`);
});
