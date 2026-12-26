import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { deadlines } from './hjaelp/frister.mjs';

const root = new URL(process.env.STABLE_TEST_ROOT || '../', import.meta.url);

// Execute the actual fixture code against an in-memory stdio/WebSocket peer.
// This also checks partial JSON lines without binding ports or launching Chrome.
async function fixture(kind) {
  const source = readFileSync(new URL(`test/${kind}.test.mjs`, root), 'utf8');
  const screenshot = kind === 'skaermbillede-sti';
  const start = source.indexOf(screenshot ? 'const boern =' : 'const SRV =');
  const end = source.indexOf(screenshot ? '// Positiv kontrol' : "test('serveren:", start);
  const code = source.slice(start, end).replaceAll('import.meta.url', 'sourceUrl');
  const children = [], hooks = [];
  let nextPort = 30000;
  function respond(child, message) {
    // Two chunks, with all complete previous lines retained by the peer.
    const line = JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n';
    queueMicrotask(() => {
      child.stdout.emit('data', line.slice(0, 7));
      child.stdout.emit('data', line.slice(7));
    });
  }
  function spawn(_executable, _args, options) {
    const child = new EventEmitter();
    Object.assign(child, { stdout: new EventEmitter(), stderr: new EventEmitter(),
      stdin: new EventEmitter(), exitCode: null, signalCode: null, options });
    children.push(child);
    child.kill = () => {
      child.exitCode = 0;
      queueMicrotask(() => { child.emit('exit', 0); child.emit('close', 0); });
    };
    child.stdin.write = (line) => {
      const message = JSON.parse(line);
      if (message.method === 'initialize') respond(child, { id: message.id, result: {} });
      if (message.method === 'tools/call') {
        child.callId = message.id;
        const dispatch = () => child.socket.emit('message', JSON.stringify({ id: message.id,
          method: screenshot ? 'screenshot' : 'navigate' }));
        if (child.socket) dispatch(); else child.dispatch = dispatch;
      }
      return true;
    };
    return child;
  }
  class WebSocket extends EventEmitter {
    constructor(url) {
      super();
      const port = Number(new URL(url).port);
      this.child = children.findLast((child) => child.exitCode === null
        && Number(child.options.env.BROWSER_MCP_BASE_PORT) === port);
      queueMicrotask(() => {
        if (!this.child) { this.emit('error', new Error('No fake listener')); this.emit('close'); return; }
        this.child.socket = this;
        this.emit('open');
        this.child.dispatch?.();
      });
    }
    send(line) {
      const message = JSON.parse(line);
      if (message.type === 'hello') return;
      respond(this.child, { id: this.child.callId,
        result: { content: [{ type: 'text', text: JSON.stringify(message.result) }] } });
    }
    terminate() { this.emit('close'); }
  }
  const context = vm.createContext({ spawn, WebSocket, NY: 'https://new.example/', createRequire: () => () => ({ WebSocket }),
    fileURLToPath: () => 'fake-server', sourceUrl: new URL(`test/${kind}.test.mjs`, root), URL,
    ledigtSpaend: async () => { const port = nextPort; nextPort += 5; return port; },
    after: (hook) => hooks.push(hook), deadlines, tomtHjem: () => ({}), process,
    setTimeout, clearTimeout, queueMicrotask, SRV: 'fake-server', BASE: 30000, MAX: 30004,
    servers: new Map(), arbejd: 'work', udenfor: 'outside', PNG: 'fake-png',
    realpathSync: { native: (path) => path }, rmSync: () => {},
  });
  const call = await vm.runInContext(`(async () => { ${code}\nreturn ${screenshot ? 'skaermbillede' : 'kald'}; })()`, context);
  return { call, children, close: async () => { for (const hook of hooks) await hook(); } };
}

test('dialog calls reuse one server and route split stdio responses with distinct request IDs', async () => {
  const peer = await fixture('dialog-1303');
  try {
    for (const error of ['beforeunload-blocked', 'session-changed', 'page-changed']) {
      const response = await peer.call('browser_navigate', { ok: false, error });
      assert.equal(JSON.parse(response.content[0].text).error, error);
    }
    assert.equal(peer.children.length, 1, 'dialog cases should share their server');
  } finally { await peer.close(); }
});

test('screenshot calls reuse one server per working directory and route split stdio responses', async () => {
  const peer = await fixture('skaermbillede-sti');
  try {
    for (const cwd of ['work', 'work', 'root', 'root', 'work']) {
      const response = JSON.parse(await peer.call('image.png', cwd));
      assert.equal(JSON.parse(response.result.content[0].text).image, 'data:image/png;base64,fake-png');
    }
    assert.equal(peer.children.length, 2, 'only a changed working directory needs another server');
  } finally { await peer.close(); }
});
