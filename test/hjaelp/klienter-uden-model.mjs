import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const self = fileURLToPath(import.meta.url);
const repository = resolve(dirname(self), '../..');

// Only these variables reach clients. In particular, inherited provider tokens,
// user login stores, NODE_OPTIONS and repository MCP configuration are excluded.
export function isolatedEnvironment(state, source = process.env) {
  return {
    PATH: source.PATH,
    ...(source.SystemRoot ? { SystemRoot: source.SystemRoot } : {}),
    HOME: state, USERPROFILE: state,
    XDG_CONFIG_HOME: join(state, 'config'), XDG_DATA_HOME: join(state, 'data'),
    XDG_STATE_HOME: join(state, 'state'), XDG_CACHE_HOME: join(state, 'cache'),
    TMPDIR: state, TMP: state, TEMP: state,
    CI: 'true', NO_COLOR: '1', TERM: 'dumb', DO_NOT_TRACK: '1',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    CLAUDE_CONFIG_DIR: join(state, '.claude'),
    CODEX_HOME: join(state, '.codex'),
    GEMINI_CLI_HOME: state, QWEN_CODE_HOME: state,
    COPILOT_HOME: join(state, '.copilot'),
    CLINE_DIR: join(state, '.cline'),
  };
}

const json = (path, value) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
};

export function connectionEvidence(path) {
  assert.ok(existsSync(path), 'Browser MCP did not report connected: no MCP handshake');
  const events = readFileSync(path, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  assert.ok(!events.some((event) => event.blocked), 'A browser tool call was attempted');
  const connected = events.find((event) => event.connected === true);
  assert.ok(connected, 'Browser MCP did not report connected: initialization was not acknowledged');
  assert.equal(connected.server.name, 'agent360-browser');
  assert.ok(connected.server.version);
  assert.ok(connected.client.name);
  return connected;
}

// Observe the real server's stdio exchange; never manufacture a handshake.
// No tool is executed, so these checks cannot open or pair with Chrome.
export function observeServer(entry, evidence, state) {
  const server = spawn(process.execPath, [entry], {
    cwd: state, env: isolatedEnvironment(state), stdio: ['pipe', 'pipe', 'inherit'],
  });
  let initializeId, client, serverInfo, acknowledged = false, recorded = false;
  const record = () => {
    if (!recorded && serverInfo && acknowledged) {
      recorded = true;
      appendFileSync(evidence, `${JSON.stringify({ connected: true, client, server: serverInfo })}\n`);
    }
  };
  const input = createInterface({ input: process.stdin });
  input.on('line', (line) => {
    const message = JSON.parse(line);
    if (message.method === 'initialize') {
      initializeId = message.id;
      client = message.params?.clientInfo;
    }
    if (message.method === 'notifications/initialized' && serverInfo) acknowledged = true;
    if (message.method === 'tools/call') {
      appendFileSync(evidence, `${JSON.stringify({ blocked: 'tools/call' })}\n`);
      process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: message.id,
        error: { code: -32601, message: 'Tool calls are excluded from the no-model check' } })}\n`);
      return;
    }
    server.stdin.write(`${line}\n`);
    record();
  });
  input.on('close', () => server.stdin.end());
  server.stdout.pipe(process.stdout);
  createInterface({ input: server.stdout }).on('line', (line) => {
    const message = JSON.parse(line);
    if (initializeId !== undefined && message.id === initializeId && !message.error &&
        message.result?.serverInfo?.name === 'agent360-browser') {
      serverInfo = message.result.serverInfo;
      record();
    }
  });
  server.stdin.on('error', () => {});
  server.on('error', (error) => { console.error(error.message); process.exitCode = 1; input.close(); });
  server.on('close', (code) => { process.exitCode = code ?? 1; input.close(); process.stdin.destroy(); });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.kill(signal));
  return server;
}

export function configureClient(id, state, entry, evidence) {
  const args = [self, '--server', entry, evidence, state];
  const stdio = { command: process.execPath, args };
  const config = { mcpServers: { 'browser-mcp': stdio } };
  switch (id) {
    case 'claude':
      json(join(state, '.claude', '.claude.json'), config);
      return { args: ['mcp', 'list'], status: /\bbrowser-mcp\b[^\n]*\bConnected\b/i };
    case 'codex': {
      const path = join(state, '.codex', 'config.toml');
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, `[mcp_servers.browser-mcp]\ncommand = ${JSON.stringify(stdio.command)}\nargs = ${JSON.stringify(args)}\nstartup_timeout_sec = 30\n`);
      return { args: ['app-server'], rpc: 'codex' };
    }
    case 'gemini':
    case 'qwen':
      json(join(state, `.${id}`, 'settings.json'), {
        ...config, security: { folderTrust: { enabled: false } },
        telemetry: { enabled: false },
      });
      return { args: ['mcp', 'list'], status: /\bbrowser-mcp\b[^\n]*\bConnected\b/i };
    case 'copilot':
      json(join(state, '.copilot', 'mcp-config.json'), {
        mcpServers: { 'browser-mcp': { ...stdio, type: 'local', tools: ['*'] } },
      });
      // Documented bring-your-own-provider mode: no GitHub login, no network. The
      // endpoint is a closed local port and no prompt is ever sent to it.
      return { args: ['--acp'], rpc: 'acp', stdio, env: {
        COPILOT_OFFLINE: 'true', COPILOT_PROVIDER_BASE_URL: 'http://127.0.0.1:9/v1', COPILOT_MODEL: 'no-model',
      } };
    case 'cline':
      json(join(state, '.cline', 'data', 'settings', 'cline_mcp_settings.json'), config);
      // Cline CLI has no command that connects to MCP servers: they start with a task, and
      // ACP needs a login before that. Run one headless task against a closed local port.
      // The request is refused, so no model is reached; the key is a literal placeholder.
      json(join(state, '.cline', 'data', 'settings', 'providers.json'), {
        version: 1, lastUsedProvider: 'openai-compatible', modes: {},
        providers: { 'openai-compatible': {
          settings: { provider: 'openai-compatible', apiKey: 'placeholder-not-a-key', model: 'no-model',
            baseUrl: 'http://127.0.0.1:9/v1' },
          updatedAt: new Date().toISOString(), tokenSource: 'manual',
        } },
      });
      return { args: ['--json', '--retries', '1', '-t', '60', '-P', 'openai-compatible', '-m', 'no-model', '-c', state, 'Reply with OK'],
        refused: /"type":"run_result","finishReason":"error"[^\n]*Cannot connect to API/,
        env: { CLINE_TRUST_WORKSPACE: '1', CLINE_SESSION_BACKEND_MODE: 'local', CLINE_NO_AUTO_UPDATE: '1',
          CLINE_TELEMETRY_DISABLED: '1' } };
    case 'opencode':
      json(join(state, 'opencode.json'), {
        mcp: { servers: { 'browser-mcp': { type: 'local', command: [stdio.command, ...args], protocol: 'legacy' } } },
      });
      return { args: ['mcp', 'list'], status: /\bbrowser-mcp\b[^\n]*\bconnected\b/i };
    case 'goose': {
      const script = join(state, 'probe.json');
      json(script, { steps: [{ action: 'listTools' }] });
      return { args: ['mcp-probe', [stdio.command, ...args].map((arg) => `'${arg.replaceAll("'", "'\\''")}'`).join(' '), '--script', script],
        status: /browser_about/ };
    }
    case 'cursor':
      json(join(state, '.cursor', 'mcp.json'), config);
      return { args: ['mcp', 'list-tools', 'browser-mcp'], status: /browser_about/ };
    default: throw new Error(`Unknown client: ${id}`);
  }
}

// macOS answers EPERM, not ESRCH, when every process in the group has ended but is not reaped yet. Once Node has reaped the client its
// number may be reused, so we only ask whether the group is gone (signal 0 stops nothing). A refusal that stays is real and is thrown.
export async function stopClient(child, { seconds = 10, kill = (pid, name) => process.kill(pid, name) } = {}) {
  if (!child.pid) return;
  if (process.platform === 'win32') { child.kill('SIGKILL'); return; }
  let name = 'SIGKILL';
  for (const end = Date.now() + seconds * 1000; ;) {
    try { kill(-child.pid, name); return; }
    catch (error) {
      if (error.code === 'ESRCH') return;
      if (error.code !== 'EPERM' || Date.now() >= end) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
    await new Promise(setImmediate);   // one full turn, so Node has reaped what has ended, also on a busy machine
    if (child.exitCode != null || child.signalCode) name = 0;
  }
}

export async function runClient({ id, executable, prefix = [], entry = join(repository, 'mcp-server/index.js'),
  base = join(repository, '.sv-client-runs'), timeout = 60_000 }) {
  mkdirSync(base, { recursive: true });
  const state = mkdtempSync(join(base, `${id}-`));
  const evidence = join(state, 'connection.jsonl');
  const plan = configureClient(id, state, entry, evidence);
  const child = spawn(executable, [...prefix, ...plan.args], {
    cwd: state, env: { ...isolatedEnvironment(state), ...plan.env }, stdio: ['pipe', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
  });
  let output = '', stderr = '', nextId = 0;
  const pending = new Map();
  child.stdout.on('data', (data) => { output += data; });
  child.stderr.on('data', (data) => { stderr += data; });
  child.stdin.on('error', () => {});
  const send = (method, params) => {
    const requestId = nextId++;
    return new Promise((resolve, reject) => {
      pending.set(requestId, { resolve, reject });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: requestId, method, params })}\n`);
    });
  };
  const rejectPending = (error) => {
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  };
  if (plan.rpc) createInterface({ input: child.stdout }).on('line', (line) => {
    let message;
    try { message = JSON.parse(line); }
    catch { rejectPending(new Error(`${id}: invalid JSON-RPC response`)); return; }
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.error) request.reject(new Error(JSON.stringify(message.error)));
    else request.resolve(message.result);
  });
  const closed = new Promise((resolve, reject) => {
    child.on('error', (error) => { rejectPending(error); reject(error); });
    child.on('close', (code, signal) => {
      const error = new Error(`${id} exited with ${code ?? signal}: ${stderr}`);
      rejectPending(error);
      if (code === 0) resolve(); else reject(error);
    });
  });
  // Attach now: a client that exits during an RPC must not leave an unhandled rejection.
  closed.catch(() => {});
  let timer, finished = false;
  try {
    const work = async () => {
      if (plan.rpc === 'codex') {
        await send('initialize', { clientInfo: { name: 'browser_mcp_no_model', version: '1.0.0' } });
        child.stdin.write(`${JSON.stringify({ method: 'initialized', params: {} })}\n`);
        const status = await send('mcpServerStatus/list', { limit: 100 });
        assert.ok(status.data?.some((server) => server.name === 'browser-mcp' &&
          Object.keys(server.tools ?? {}).some((name) => name.includes('browser_about'))),
        'Codex did not discover Browser MCP tools');
      } else if (plan.rpc === 'acp') {
        await send('initialize', { protocolVersion: 1, clientCapabilities: {} });
        await send('session/new', { cwd: state, mcpServers: [{ name: 'browser-mcp', ...plan.stdio, env: [] }] });
        // A session id or successful authentication is not MCP connection evidence.
        // Clients that defer MCP until the first model turn fail here.
        // Some clients discover asynchronously after returning the session id.
        while (!finished && !existsSync(evidence)) await new Promise((resolve) => setTimeout(resolve, 25));
      } else if (plan.refused) {
        child.stdin.end();
        // The task must end because its model endpoint refused it. Any other ending,
        // including a successful one, means this check no longer runs without a model.
        await closed.catch(() => {});
        assert.match(output, plan.refused, `${id} did not end on the refused model request: ${output}\n${stderr}`);
      } else {
        child.stdin.end();
        await closed;
        // Some clients (Gemini CLI) print their server list to stderr.
        assert.match(`${output}\n${stderr}`.replace(/\u001b\[[0-9;]*m/g, ''), plan.status,
          `${id} did not report Browser MCP connected: ${output}\n${stderr}`);
      }
      const connection = connectionEvidence(evidence);
      console.log(`${id}: Browser MCP connected (${connection.server.name} ${connection.server.version}); ${plan.refused ? 'no model reached' : 'no model turn'}`);
      return connection;
    };
    return await Promise.race([work(), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${id}: no connection within ${timeout} ms\n${stderr}`)), timeout);
    })]);
  } finally { finished = true; clearTimeout(timer); await stopClient(child); }
}

if (process.argv[1] && resolve(process.argv[1]) === self) {
  if (process.argv[2] === '--server') observeServer(...process.argv.slice(3));
  else runClient({ id: process.argv[2], executable: process.argv[3] }).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
