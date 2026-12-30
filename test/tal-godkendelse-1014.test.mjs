import './kopier-1014.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { platform, tmpdir } from 'node:os';
import { join } from 'node:path';
const POSIX = platform() === 'win32' && 'the workflow step runs on Linux; its gh stub is a shell script';
const yaml = readFileSync(new URL('../.github/workflows/tal.yml', import.meta.url), 'utf8');
const sha = '0123456789abcdef0123456789abcdef01234567';
const repo = 'agent360dev/browser-mcp';
const own = { id: 100, name: 'tests', head_sha: sha, event: 'pull_request', head_branch: 'tal/probe', head_repository: { full_name: repo }, status: 'action_required', conclusion: 'action_required', run_attempt: 1, pull_requests: [{ number: 999, base: { ref: 'main', repo: { name: 'browser-mcp', url: 'https://api.github.com/repos/' + repo } } }] };
const gh = `
const fs = require('node:fs');
const cp = require('node:child_process');
const path = process.env.FIXTURE;
const state = JSON.parse(fs.readFileSync(path, 'utf8'));
const a = process.argv.slice(2);
state.calls.push(a);
let payload;
if (a.includes('POST')) {
  state.approved.push(Number(a.find(x => x.endsWith('/approve')).split('/').at(-2)));
  fs.writeFileSync(path, JSON.stringify(state));
  process.exit(state.postFails ? 1 : 0);
}
if (a.some(x => x.includes('actions/runs?'))) {
  payload = { workflow_runs: state.runs.map(r => ({ ...r, run_attempt: state.sameAttempt ? 1 : state.poll + 1 })) };
  state.poll++;
} else if (a.some(x => /actions\\/runs\\/\\d+$/.test(x))) payload = state.after;
else { console.error('unexpected call', a); process.exit(91); }
fs.writeFileSync(path, JSON.stringify(state));
const q = a.indexOf('--jq');
if (q < 0) console.log(JSON.stringify(payload));
else {
  const r = cp.spawnSync('jq', ['-r', a[q+1]], { input: JSON.stringify(payload), encoding: 'utf8' });
  process.stdout.write(r.stdout); process.stderr.write(r.stderr); process.exit(r.status);
}
`;
function run(runs, { twice = false, postFails = false, after = null, sameAttempt = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'tal-approval-'));
  try {
    const bin = join(dir, 'bin'); mkdirSync(bin);
    const fixture = join(dir, 'state.json');
    writeFileSync(fixture, JSON.stringify({ runs, poll: 0, calls: [], approved: [], postFails, after, sameAttempt }));
    writeFileSync(join(dir, 'gh.cjs'), gh);
    writeFileSync(join(bin, 'gh'), `#!/bin/sh\nexec '${process.execPath}' '${join(dir, 'gh.cjs')}' "$@"\n`);
    chmodSync(join(bin, 'gh'), 0o755);
    const match = /          (?:godkendt=" "\n          )?godkend_egne\(\) \{[\s\S]*?\n          \}/.exec(yaml);
    assert.ok(match, 'approval function must exist');
    const source = match[0].replace(/^          /gm, '');
    const r = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', `${source}\ngodkend_egne\n${twice ? 'godkend_egne' : ''}`], {
      encoding: 'utf8', timeout: 60000,
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, FIXTURE: fixture, REPO: repo, sha, gren: 'tal/probe', pr: '999' },
    });
    return { status: r.status, out: r.stdout + r.stderr, ...JSON.parse(readFileSync(fixture, 'utf8')) };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test('F2/S3: a rerun of the same workflow can require approval again', { skip: POSIX }, () => {
  const r = run([own], { twice: true });
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(r.approved, [100, 100]);
});

test('F2/S5: approval is bound to the exact PR, base branch and repository', { skip: POSIX }, () => {
  const alien = (id, changes) => ({ ...own, id, ...changes });
  const r = run([
    own,
    alien(101, { pull_requests: [{ number: 998, base: own.pull_requests[0].base }] }),
    alien(102, { pull_requests: [{ number: 999, base: { ref: 'release', repo: { full_name: repo } } }] }),
    alien(103, { pull_requests: [] }),
    alien(104, { head_repository: null }),
    alien(105, { event: 'pull_request_target' }),
    alien(106, { head_sha: 'other' }),
    alien(107, { head_branch: 'tal/other' }),
    alien(108, { head_repository: { full_name: 'fork/repo' } }),
    alien(109, { conclusion: 'success', status: 'completed' }),
  ]);
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(r.approved, [100]);
});

test('F2/S4: a failed approval POST is harmless only when a fresh read confirms approval', { skip: POSIX }, () => {
  for (const status of ['queued', 'in_progress', 'completed']) {
    const r = run([own], { postFails: true, after: { ...own, status, conclusion: status === 'completed' ? 'success' : null } });
    assert.equal(r.status, 0, status + ': ' + r.out);
    assert.equal(r.calls.filter(a => a.some(x => /actions\/runs\/100$/.test(x))).length, 1);
  }
});

test('F2/S4: real denial, missing data and a different run still fail closed', { skip: POSIX }, () => {
  for (const after of [own, null, {}, { ...own, id: 101, status: 'queued', conclusion: null }, { ...own, status: 'queued', conclusion: 'action_required' }]) {
    const r = run([own], { postFails: true, after });
    assert.equal(r.status, 1, r.out);
  }
});



test('F2/S3: a stale list does not cause duplicate approvals of the same attempt', { skip: POSIX }, () => {
  const r = run([own], { twice: true, sameAttempt: true });
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(r.approved, [100]);
});

for (const [label, changes] of Object.entries({
  'empty PR list': { pull_requests: [] },
  'missing PR list': { pull_requests: null },
  'other PR': { pull_requests: [{ number: 998, base: { ref: 'main' } }] },
  'other base': { pull_requests: [{ number: 999, base: { ref: 'release' } }] },
  'missing base': { pull_requests: [{ number: 999 }] },
  'PR and base in different entries': { pull_requests: [{ number: 999, base: { ref: 'release' } }, { number: 998, base: { ref: 'main' } }] },
  'other SHA': { head_sha: 'other' },
  'other branch': { head_branch: 'tal/other' },
  'other repo': { head_repository: { full_name: 'fork/browser-mcp' } },
  'missing repo': { head_repository: null },
  'other event': { event: 'pull_request_target' },
  'other attempt': { run_attempt: 2 },
})) {
  test(`F2/S4-S5: failed POST cannot be rescued by ${label}`, { skip: POSIX }, () => {
    const r = run([own], { postFails: true, after: { ...own, status: 'queued', conclusion: null, ...changes } });
    assert.equal(r.status, 1, r.out);
    assert.deepEqual(r.approved, [100]);
    assert.equal(r.calls.filter(a => a.some(x => /actions\/runs\/100$/.test(x))).length, 1);
  });
}
