import './kopier-1014.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectionEvidence, isolatedEnvironment, runClient, stopClient } from './hjaelp/klienter-uden-model.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const workflowPath = process.env.BROWSER_MCP_CLIENTS_WORKFLOW ?? join(root, '.github/workflows/klienter.yml');
// JSON is a YAML 1.2 subset accepted by Actions and actionlint. Keeping this
// workflow in that subset lets the regression test parse it without extra npm dependencies.
const workflow = () => JSON.parse(readFileSync(workflowPath, 'utf8'));
// Supported headless clients, including the conditional Cursor entry.
const clients = {
  claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini CLI', qwen: 'Qwen',
  copilot: 'Copilot CLI', cline: 'Cline CLI', opencode: 'OpenCode', goose: 'Goose', cursor: 'Cursor-CLI',
};

test('workflow: one uden-model matrix job for every supported headless program', () => {
  const job = workflow().jobs['uden-model'];
  assert.ok(job, 'Missing uden-model job');
  assert.equal(job.name, 'uden-model / ${{ matrix.client.name }}');
  assert.deepEqual(Object.keys(job.strategy.matrix), ['client']);
  assert.deepEqual(Object.fromEntries(job.strategy.matrix.client.map(({ id, name }) => [id, name])), clients);
  assert.equal(job.strategy.matrix.client.length, Object.keys(clients).length, 'Duplicate client job');
  assert.equal(job.strategy['fail-fast'], false, 'Every client must run even when another fails');
  assert.equal(job['continue-on-error'], undefined);
  assert.equal(job['runs-on'], 'ubuntu-latest');
});

test('workflow: only a manual e1_only dispatch selects the fresh-HOME job', () => {
  const data = workflow();
  assert.deepEqual(data.on.push, { branches: ['main'] });
  assert.deepEqual(data.on.pull_request, {});
  const input = data.on.workflow_dispatch.inputs.e1_only;
  assert.equal(input.type, 'boolean');
  assert.equal(input.default, false);
  assert.equal(data.jobs['uden-model'].if,
    "${{ !(github.event_name == 'workflow_dispatch' && inputs.e1_only == true) }}");
  assert.equal(data.jobs['e1-gemini-fresh-home'].if,
    "${{ github.event_name == 'workflow_dispatch' && inputs.e1_only == true }}");
});

test('workflow: no secrets or provider credentials, and every action uses a full commit SHA', () => {
  const data = workflow();
  assert.doesNotMatch(JSON.stringify(data), /secrets\s*[.\[]/i);
  assert.deepEqual(data.permissions, { contents: 'read' });
  for (const job of Object.values(data.jobs)) {
    for (const step of job.steps) {
      if (step.uses) assert.match(step.uses, /^[\w-]+\/[\w-]+@[0-9a-f]{40}$/);
      assert.equal(step['continue-on-error'], undefined);
    }
  }
  assert.equal(data.jobs['uden-model'].steps[0].with['persist-credentials'], false);
});

test('workflow: each client runs the checked-out server and a failing connection gate', () => {
  const job = workflow().jobs['uden-model'];
  assert.equal(job.env.CLIENT_ID, '${{ matrix.client.id }}');
  const install = job.steps.find((step) => step['working-directory'] === 'mcp-server');
  assert.equal(install.run, 'npm ci --no-audit --no-fund');
  const gate = job.steps.find((step) => step.name?.startsWith('Fail unless Browser MCP'));
  assert.equal(gate.run, 'node test/hjaelp/klienter-uden-model.mjs "$CLIENT_ID" "$CLIENT_EXECUTABLE"');
  assert.equal(gate.if, undefined);
  assert.equal(gate['continue-on-error'], undefined);
  assert.ok(job['timeout-minutes'] > 0 && job['timeout-minutes'] <= 15);
});

test('the client environment excludes inherited credentials and user configuration', () => {
  const env = isolatedEnvironment('/isolated-client', {
    PATH: '/bin', HOME: '/real-user', CODEX_HOME: '/real-codex',
    OPENAI_API_KEY: 'must-not-pass', ANTHROPIC_API_KEY: 'must-not-pass',
    GEMINI_API_KEY: 'must-not-pass', GOOGLE_API_KEY: 'must-not-pass',
    GITHUB_TOKEN: 'must-not-pass', COPILOT_GITHUB_TOKEN: 'must-not-pass',
    CLINE_API_KEY: 'must-not-pass', QWEN_API_KEY: 'must-not-pass',
    AWS_ACCESS_KEY_ID: 'must-not-pass', NODE_OPTIONS: 'must-not-pass',
  });
  assert.equal(env.PATH, '/bin');
  assert.equal(env.HOME, '/isolated-client');
  assert.equal(env.CODEX_HOME, join('/isolated-client', '.codex'));
  assert.equal(env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC, '1');
  assert.doesNotMatch(JSON.stringify(env), /must-not-pass|real-user|real-codex/);
});

function fixture(t) {
  const base = join(root, '.sv-client-tests');
  mkdirSync(base, { recursive: true });
  const directory = mkdtempSync(join(base, 'case-'));
  t.after(() => rmSync(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }));
  const executable = join(directory, 'client.mjs');
  writeFileSync(executable, `
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
const mode = process.argv[2];
const cline = mode.startsWith('cline');
if (mode === 'hang') setInterval(() => {}, 1000);
else if (mode === 'spoof') console.log('browser-mcp Connected');
else if (mode.startsWith('rpc')) {
  createInterface({ input: process.stdin }).on('line', line => {
    const request = JSON.parse(line);
    if (request.id === undefined) return;
    if (mode === 'rpc-invalid') { console.log('invalid JSON'); return; }
    const result = request.method === 'initialize' ? {} : request.method === 'session/new'
      ? { sessionId: 'not-a-connection' }
      : { data: [{ name: 'browser-mcp', tools: { browser_about: {} } }] };
    console.log(JSON.stringify({ jsonrpc: '2.0', id: request.id,
      ...(mode === 'rpc-auth' && request.method !== 'initialize'
        ? { error: { code: -32000, message: 'Authentication required' } } : { result }) }));
  });
} else {
  const settings = cline ? '.cline/data/settings/cline_mcp_settings.json' : '.qwen/settings.json';
  const config = JSON.parse(readFileSync(join(process.env.HOME, settings), 'utf8'));
  const server = config.mcpServers['browser-mcp'];
  const child = spawn(server.command, server.args, { stdio: ['pipe', 'pipe', 'pipe'] });
  child.stderr.resume();
  let valid = false;
  const send = message => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\\n');
  createInterface({ input: child.stdout }).on('line', line => {
    const message = JSON.parse(line);
    if (message.id === 1 && message.result) {
      send({ method: 'notifications/initialized' });
      send({ id: 2, method: mode === 'tool-call' ? 'tools/call' : 'tools/list',
        params: mode === 'tool-call' ? { name: 'browser_navigate', arguments: { url: 'https://example.com' } } : {} });
    }
    if (message.id === 2) { valid = Boolean(message.result?.tools); child.stdin.end(); }
  });
  child.stdin.on('error', () => {});
  child.on('close', () => {
    if (cline) {
      console.log(JSON.stringify({ type: 'run_result', finishReason: mode === 'cline-answered' ? 'completed' : 'error',
        text: mode === 'cline-answered' ? 'OK' : 'Cannot connect to API: ConnectionRefused' }));
      process.exit(mode === 'cline-answered' ? 0 : 1);
    }
    console.log(mode === 'stderr' ? '' : 'browser-mcp Connected');
    if (mode === 'stderr') console.error('browser-mcp Connected');
    process.exit(mode === 'nonzero' || (!valid && mode !== 'tool-call') ? 3 : 0);
  });
  send({ id: 1, method: 'initialize', params: {
    protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'fixture-client', version: '1' } } });
}
`);
  return { id: 'qwen', executable: process.execPath, prefix: [executable, 'connect'], base: directory, timeout: 120_000 };
}

test('a real Browser MCP handshake passes without a model, pairing or browser tool call', async (t) => {
  const result = await runClient(fixture(t));
  assert.equal(result.server.name, 'agent360-browser');
  assert.equal(result.client.name, 'fixture-client');
});

test('a server list printed to stderr counts, as Gemini CLI prints it', async (t) => {
  const options = fixture(t);
  options.prefix[1] = 'stderr';
  assert.equal((await runClient(options)).server.name, 'agent360-browser');
});

test('Cline passes only when its task connects and the model endpoint refuses it', async (t) => {
  const options = fixture(t);
  options.id = 'cline';
  options.prefix[1] = 'cline';
  assert.equal((await runClient(options)).server.name, 'agent360-browser');
  options.prefix[1] = 'cline-answered';
  await assert.rejects(runClient(options), /did not end on the refused model request/);
});

test('printing Connected and exit 0 without starting the server fails', async (t) => {
  const options = fixture(t);
  options.prefix[1] = 'spoof';
  await assert.rejects(runClient(options), /did not report connected: no MCP handshake/);
});

test('browser tool calls are blocked and fail the connection gate', async (t) => {
  const options = fixture(t);
  options.prefix[1] = 'tool-call';
  await assert.rejects(runClient(options), /browser tool call was attempted/);
});

test('a client error fails even after a successful MCP handshake', async (t) => {
  const options = fixture(t);
  options.prefix[1] = 'nonzero';
  await assert.rejects(runClient(options), /exited with 3/);
});

test('Codex tool status and ACP session creation alone are not connection proof', async (t) => {
  for (const id of ['codex', 'copilot']) {
    const options = fixture(t);
    options.id = id;
    options.prefix[1] = 'rpc-spoof';
    options.timeout = 2000;
    await assert.rejects(runClient(options), /did not report connected: no MCP handshake|no connection within/);
  }
});

test('an ACP authentication requirement fails without supplying a credential', async (t) => {
  const options = fixture(t);
  options.id = 'copilot';
  options.prefix[1] = 'rpc-auth';
  await assert.rejects(runClient(options), /Authentication required/);
});

test('a hung client reaches its deadline and is terminated', async (t) => {
  const options = fixture(t);
  options.prefix[1] = 'hang';
  options.timeout = 200;
  await assert.rejects(runClient(options), /no connection within 200 ms/);
});

test('invalid RPC output fails and terminates the client', async (t) => {
  const options = fixture(t);
  options.id = 'codex';
  options.prefix[1] = 'rpc-invalid';
  await assert.rejects(runClient(options), /invalid JSON-RPC response/);
});

test('a missing client executable fails without waiting for the deadline', async (t) => {
  const options = fixture(t);
  options.executable = join(options.base, 'not-installed');
  options.id = 'codex';
  await assert.rejects(runClient(options), /ENOENT/);
});

test('an unacknowledged initialize response cannot count as connected', (t) => {
  const options = fixture(t);
  const evidence = join(options.base, 'partial.jsonl');
  writeFileSync(evidence, JSON.stringify({ server: { name: 'agent360-browser', version: '1' } }));
  assert.throws(() => connectionEvidence(evidence), /initialization was not acknowledged/);
});

test('stopping a client that has just ended does not fail the check, and a real refusal does', { skip: process.platform === 'win32' }, async () => {
  const ended = spawn(process.execPath, ['-e', ''], { detached: true, stdio: 'ignore' });
  // Synchronous on purpose: Node cannot reap the child meanwhile, so it is ended and unreaped (Z) when the signal is sent.
  const state = () => execFileSync('/bin/ps', ['-o', 'stat=', '-p', String(ended.pid)], { encoding: 'utf8' });
  for (const end = Date.now() + 20_000; !state().includes('Z');) assert.ok(Date.now() < end, 'the child never ended');
  const sent = [];
  await stopClient(ended, { kill: (pid, name) => { sent.push(name); process.kill(pid, name); } });
  assert.equal(sent.filter((name) => name !== 0).length, 1, 'no stop signal is sent once the client has been reaped');
  const refuse = (pid, name) => { sent.push(name); throw Object.assign(new Error('refused'), { code: 'EPERM' }); };
  await assert.rejects(stopClient({ pid: 1 }, { kill: refuse, seconds: 0.2 }), { code: 'EPERM' });
  sent.length = 0;
  await assert.rejects(stopClient({ pid: 1, exitCode: 0 }, { kill: refuse, seconds: 0.2 }), { code: 'EPERM' }, 'something in the group we may not stop is not hidden');
  assert.equal(sent.filter((name) => name !== 0).length, 1);
});

// Opt in only with explicit executable paths. These diagnostics create isolated
// state in this checkout and never submit a model turn or call a browser tool.
for (const id of ['claude', 'codex']) {
  const executable = process.env[`BROWSER_MCP_TEST_${id.toUpperCase()}`];
  if (executable) test(`installed ${id} connects without credentials or a model`, async (t) => {
    const options = fixture(t);
    await runClient({ id, executable, base: options.base });
  });
}
