import './hjaelp/ens-extension.mjs';
// D2-S1: execute the workflow's actual approval function and jq filter offline.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const yaml = readFileSync(new URL('../.github/workflows/tal.yml', import.meta.url), 'utf8');
const block = yaml.match(/^          godkendt=" "\n          godkend_egne\(\) \{\n[\s\S]*?^          \}/m)?.[0];
assert.ok(block, 'approval function must exist in tal.yml');
const script = block.replace(/^          /gm, '') + '\ngodkend_egne\ngodkend_egne\n';
const skip = process.platform === 'win32' && 'tal.yml runs bash and jq on Linux';
const repo = 'fixture/repo', sha = 'a'.repeat(40), branch = 'stats/fixture';
const waiting = { head_sha: sha, event: 'pull_request', status: 'completed', conclusion: 'action_required',
  head_branch: branch, head_repository: { full_name: repo }, name: 'tests', run_attempt: 1, pull_requests: [{ number: 7, base: { ref: 'main' } }] };   // 10.14: PR number, base and attempt
const runs = [
  { ...waiting, id: 101 },
  { ...waiting, id: 102, status: 'action_required', conclusion: null },
  { ...waiting, id: 201, event: 'pull_request_target' },
  { ...waiting, id: 202, conclusion: 'success' },
  { ...waiting, id: 203, head_repository: null },
  { ...waiting, id: 204, head_repository: { full_name: 'fork/repo' } },
  { ...waiting, id: 205, head_sha: 'b'.repeat(40) },
  { ...waiting, id: 206, head_branch: 'stats/another' },
  { ...waiting, id: 207, event: 'workflow_dispatch' },
  { ...waiting, id: 208, conclusion: null, status: 'in_progress' },
  { ...waiting, id: 209, pull_requests: [{ number: 8, base: { ref: 'main' } }] },
  { ...waiting, id: 210, pull_requests: [{ number: 7, base: { ref: 'other' } }] },
];
// gh transport is replaced, but --jq is interpreted by real jq, never prefiltered data.
const gh = String.raw`
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const args = process.argv.slice(2);
const dir = process.env.FIXTURE;
if (args[0] === 'api' && args[1].startsWith('repos/fixture/repo/actions/runs?')) {
  if (process.env.LIST_FAIL === '1') process.exit(1);
  const query = args[args.indexOf('--jq') + 1];
  if (!args.includes('--jq')) throw Error('missing real filter');
  const r = spawnSync('jq', ['-r', query], { input: fs.readFileSync(dir + '/runs.json'), encoding: 'utf8' });
  if (r.error) throw r.error;
  process.stdout.write(r.stdout); process.stderr.write(r.stderr); process.exit(r.status);
}
// 10.14: after a refused approval the workflow reads that one run again; here it still waits, so the refusal stands.
const one = /^repos\/fixture\/repo\/actions\/runs\/(\d+)$/.exec(args[1] || '');
if (args[0] === 'api' && one && args.includes('--jq')) {
  const run = JSON.parse(fs.readFileSync(dir + '/runs.json', 'utf8')).workflow_runs.find(r => r.id === Number(one[1]));
  const r = spawnSync('jq', ['-r', args[args.indexOf('--jq') + 1]], { input: JSON.stringify(run), encoding: 'utf8' });
  process.stdout.write(r.stdout); process.stderr.write(r.stderr); process.exit(r.status);
}
const match = /^repos\/fixture\/repo\/actions\/runs\/(\d+)\/approve$/.exec(args[3] || '');
if (args[0] !== 'api' || args[1] !== '-X' || args[2] !== 'POST' || !match) throw Error('unexpected gh call: ' + args.join(' '));
fs.appendFileSync(dir + '/approved.txt', match[1] + '\n');
if (process.env.APPROVE_FAIL === '1') process.exit(1);
`;
// JSON is not shell quoting. Quote the executable and fixture paths for POSIX sh.
const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
function run(env = {}) {
  const root = mkdtempSync(join(tmpdir(), 'tal-approval-'));
  try {
    mkdirSync(join(root, 'bin'));
    writeFileSync(join(root, 'runs.json'), JSON.stringify({ workflow_runs: runs }));
    writeFileSync(join(root, 'approved.txt'), '');
    writeFileSync(join(root, 'gh.cjs'), gh);
    writeFileSync(join(root, 'bin/gh'), `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(join(root, 'gh.cjs'))} "$@"\n`, { mode: 0o755 });
    const result = spawnSync('bash', ['-e', '-c', script], { encoding: 'utf8', timeout: 30000,
      env: { ...process.env, PATH: join(root, 'bin') + ':' + process.env.PATH,
        FIXTURE: root, REPO: repo, sha, gren: branch, pr: '7', ...env },
    });
    assert.ifError(result.error);
    const approved = readFileSync(join(root, 'approved.txt'), 'utf8').trim().split('\n').filter(Boolean).map(Number);
    return { ...result, approved };
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test('tal approval: only matching waiting runs, once each, including status and conclusion forms', { skip }, () => {
  const result = run();
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(result.stderr, '', 'the transport and jq must succeed');
  assert.deepEqual(result.approved, [101, 102], 'only waiting runs from this PR and repository may be approved');
});
test('tal approval: failed listing approves nothing', { skip }, () => {
  const result = run({ LIST_FAIL: '1' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(result.approved, []);
});
test('tal approval: refused approval fails instead of continuing', { skip }, () => {
  const result = run({ APPROVE_FAIL: '1' });
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.deepEqual(result.approved, [101]);
  assert.match(result.stdout, /::error::godkendelsen/);
});
