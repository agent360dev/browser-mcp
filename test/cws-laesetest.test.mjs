import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const workflowPath = resolve(process.env.CWS_WORKFLOW || join(root, '.github/workflows/cws-laesetest.yml'));
// Ruby's standard YAML parser avoids adding a test dependency to the repository.
const posix = { skip: process.platform === 'win32' && 'The workflow and its shell checks run on POSIX.' };

function workflow() {
  const source = readFileSync(workflowPath, 'utf8');
  const parsed = spawnSync('ruby', ['-rjson', '-ryaml', '-e',
    'puts JSON.generate(YAML.safe_load(STDIN.read))'], { input: source, encoding: 'utf8' });
  assert.equal(parsed.status, 0, parsed.stderr);
  return { source, data: JSON.parse(parsed.stdout) };
}

function step() {
  const { data } = workflow();
  return Object.values(data.jobs)[0].steps.find((entry) => entry.run);
}

test('only manual dispatch can run the single protected read job', posix, () => {
  const { data } = workflow();
  // YAML 1.1 parsers interpret the unquoted GitHub key "on" as true.
  assert.deepEqual(Object.keys(data.on || data.true), ['workflow_dispatch']);
  assert.deepEqual(data.permissions, {});
  assert.equal(data.concurrency, undefined, 'The release lock must stay independent.');
  assert.equal(Object.keys(data.jobs).length, 1);
  const job = Object.values(data.jobs)[0];
  assert.equal(job.environment, 'udgivelse');
  assert.equal(job['runs-on'], 'ubuntu-latest');
  assert.equal(job.needs, undefined);
  assert.equal(job.uses, undefined);
  assert.equal(job.steps.length, 1);
  for (const entry of job.steps) {
    if (entry.uses) assert.match(entry.uses, /@[a-f0-9]{40}$/);
  }
  for (const name of ['CWS_CLIENT_ID', 'CWS_CLIENT_SECRET', 'CWS_REFRESH_TOKEN', 'CWS_PUBLISHER_ID', 'CWS_EXTENSION_ID']) {
    assert.equal(job.steps[0].env[name], '${{ secrets.' + name + ' }}');
  }
});

test('the only store request is v2 fetchStatus, with no upload or publish call', posix, () => {
  const { source } = workflow();
  const script = step().run;
  assert.equal((script.match(/:fetchStatus"/g) || []).length, 1);
  assert.match(script, /https:\/\/chromewebstore\.googleapis\.com\/v2\/publishers\/\$\{CWS_PUBLISHER_ID\}\/items\/\$\{CWS_EXTENSION_ID\}:fetchStatus/);
  assert.doesNotMatch(source, /:(?:upload|publish)\b|\/upload\/|npm\s+publish|publish-cws\.sh|runbrowsermcpupdate\.sh/i);
  assert.doesNotMatch(script, /set\s+-[^\n]*x|curl[^\n]*(?:--verbose|--trace)/);
});

const fakeCurl = `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const url = args.find((arg) => arg.startsWith('https://'));
const tokenRequest = url === 'https://oauth2.googleapis.com/token';
const method = args[args.indexOf('--request') + 1];
fs.appendFileSync(process.env.MOCK_REQUESTS, JSON.stringify({ url, method }) + '\\n');
if (process.env.MOCK_NETWORK_FAILURE === (tokenRequest ? 'oauth' : 'status')) process.exit(7);
if (tokenRequest) {
  for (const field of ['client_id=' + process.env.CWS_CLIENT_ID, 'client_secret=' + process.env.CWS_CLIENT_SECRET,
    'refresh_token=' + process.env.CWS_REFRESH_TOKEN, 'grant_type=refresh_token']) {
    if (!args.includes(field)) process.exit(9);
  }
} else if (!args.includes('Authorization: Bearer fake-access-token')) process.exit(10);
const status = tokenRequest ? process.env.MOCK_OAUTH_STATUS : process.env.MOCK_STATUS;
if (args.includes('--fail') && Number(status) >= 400) process.exit(22);
const body = tokenRequest ? process.env.MOCK_OAUTH_BODY : process.env.MOCK_BODY;
if (args.includes('--output')) fs.writeFileSync(args[args.indexOf('--output') + 1], body);
else process.stdout.write(body);
if (args.includes('--write-out')) process.stdout.write(status);
`;

function run(overrides = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'cws-read-test-'));
  try {
    const requests = join(directory, 'requests.jsonl');
    writeFileSync(join(directory, 'curl'), fakeCurl, { mode: 0o755 });
    const result = spawnSync('bash', ['-e', '-o', 'pipefail', '-c', step().run], {
      encoding: 'utf8', timeout: 10000,
      env: {
        PATH: directory + ':' + process.env.PATH,
        TMPDIR: directory,
        CWS_CLIENT_ID: 'fake-client-id', CWS_CLIENT_SECRET: 'fake-client-secret',
        CWS_REFRESH_TOKEN: 'fake-refresh-token', CWS_PUBLISHER_ID: 'fake-publisher', CWS_EXTENSION_ID: 'fake-item',
        MOCK_REQUESTS: requests, MOCK_OAUTH_STATUS: '200', MOCK_STATUS: '200',
        MOCK_OAUTH_BODY: JSON.stringify({ access_token: 'fake-access-token' }),
        MOCK_BODY: JSON.stringify({ submittedItemRevisionStatus: { distributionChannels: [{ crxVersion: '1.35.0' }] } }),
        ...overrides,
      },
    });
    const output = result.stdout + result.stderr;
    for (const value of ['fake-client-id', 'fake-client-secret', 'fake-refresh-token', 'fake-access-token', 'private-response-marker']) {
      assert.ok(!output.includes(value), 'Credentials and raw responses must never be logged.');
    }
    return { ...result, requests: readFileSync(requests, 'utf8').trim().split('\n').map(JSON.parse) };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test('successful status reads log exactly the version from either revision', posix, () => {
  for (const revision of ['submittedItemRevisionStatus', 'publishedItemRevisionStatus']) {
    const result = run({ MOCK_BODY: JSON.stringify({ [revision]: { distributionChannels: [{ crxVersion: '1.35.0' }] } }) });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, 'fetchStatus 200 1.35.0\n');
    assert.deepEqual(result.requests, [
      { url: 'https://oauth2.googleapis.com/token', method: 'POST' },
      { url: 'https://chromewebstore.googleapis.com/v2/publishers/fake-publisher/items/fake-item:fetchStatus', method: 'GET' },
    ]);
  }
});

test('expired credentials, failed HTTP reads and invalid responses never log success or secrets', posix, () => {
  const cases = [
    { MOCK_OAUTH_STATUS: '401', MOCK_OAUTH_BODY: '{"error":"private-response-marker"}' },
    { MOCK_OAUTH_BODY: '{"error":"private-response-marker"}' },
    { MOCK_OAUTH_BODY: 'private-response-marker' },
    { MOCK_NETWORK_FAILURE: 'oauth' },
    { MOCK_NETWORK_FAILURE: 'status' },
    { MOCK_STATUS: '403', MOCK_BODY: 'private-response-marker' },
    { MOCK_STATUS: '201' },
    { MOCK_BODY: 'private-response-marker' },
    { MOCK_BODY: '{}' },
    { MOCK_BODY: '{"submittedItemRevisionStatus":{"distributionChannels":[{"crxVersion":"private-response-marker"}]}}' },
  ];
  for (const scenario of cases) {
    const result = run(scenario);
    assert.notEqual(result.status, 0, 'Invalid credentials or responses must fail.');
    assert.doesNotMatch(result.stdout, /^fetchStatus 200 /m);
    if (Object.keys(scenario).some((key) => key.startsWith('MOCK_OAUTH')) || scenario.MOCK_NETWORK_FAILURE === 'oauth') {
      assert.equal(result.requests.length, 1, 'OAuth failure must stop before the store request.');
    }
  }
});
