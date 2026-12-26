import './token-11-1-mirrors.mjs';
// Run only through scripts/flow-isoleret.mjs --koer test/token-11-1-chrome.mjs.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';
import { TOOLS } from '../mcp-server/tools.js';

assert.ok(process.env.FLOW_CDP_PORT && process.env.BROWSER_MCP_EXTENSION_ID, 'use the isolated Chrome launcher');
const page = createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><body><main>' + 'x'.repeat(40000) + '</main></body>'); });
page.listen(22158, '127.0.0.1');
await once(page, 'listening');
const child = spawn(process.execPath, [fileURLToPath(new URL('../mcp-server/index.js', import.meta.url))], {
  env: { ...process.env, BROWSER_MCP_TOKEN: '', BROWSER_MCP_CHECK_NPM: '0' },
  stdio: ['pipe', 'pipe', 'pipe'],
});
const closed = once(child, 'close');
let buffer = '', id = 0;
const pending = new Map();
child.stderr.on('data', () => {});
child.stdout.on('data', chunk => {
  buffer += chunk;
  let end;
  while ((end = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
    let message; try { message = JSON.parse(line); } catch { continue; }
    const entry = pending.get(message.id);
    if (entry) { clearTimeout(entry.timer); pending.delete(message.id); entry.resolve(message); }
  }
});
function rpc(method, params = {}) {
  return new Promise((resolve, reject) => {
    const requestId = ++id;
    const timer = setTimeout(() => { pending.delete(requestId); reject(new Error(`${method} timed out`)); }, 45000);
    pending.set(requestId, { resolve, reject, timer });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: requestId, method, params }) + '\n');
  });
}
try {
  const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'token-11-1-chrome', version: '1' } });
  assert.ok(!init.error, 'initialize failed');
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  const tabs = await rpc('tools/call', { name: 'browser_list_tabs', arguments: {} });
  assert.ok(!tabs.error && !tabs.result?.isError, `Chrome call failed: ${JSON.stringify(tabs)}`);
  const payloads = tabs.result.content.filter(c => c.type === 'text').map(c => {
    try { return JSON.parse(c.text); } catch { return null; }
  });
  assert.ok(payloads.some(p => Array.isArray(p) || Array.isArray(p?.tabs)), 'no tab list from the real extension');
  console.log('PASS: browser_list_tabs reached the paired extension in isolated headless Chrome');
  const response = await rpc('tools/list');
  assert.deepEqual(response.result?.tools, TOOLS, 'tools/list differs from the module');
  const chars = JSON.stringify(response.result.tools.map(tool => {
    const { title, ...annotations } = tool.annotations;
    return { ...tool, annotations };
  })).length;
  console.log(`51 tools; ${chars} counted characters; maximum 56000`);
  assert.equal(TOOLS.length, 51);
  assert.ok(chars <= 56000, `${chars} > 56000`);
  console.log('PASS: the shortened definitions fit the limit in the Chrome session');
  const nav = await rpc('tools/call', { name: 'browser_navigate', arguments: { url: 'http://127.0.0.1:22158/' } });
  assert.ok(!nav.error && !nav.result?.isError, JSON.stringify(nav));
  async function read(args) {
    const r = await rpc('tools/call', { name: 'browser_get_page_content', arguments: args });
    assert.ok(!r.error && !r.result?.isError, JSON.stringify(r));
    return r.result.content.filter(c => c.type === 'text').map(c => {
      try { return JSON.parse(c.text); } catch { return null; }
    }).find(p => typeof p?.content === 'string');
  }
  const clipped = await read({});
  assert.equal(clipped.content.length, 30000);
  assert.equal(clipped.truncated, true);
  assert.equal(clipped.total_chars, 40000);
  const scoped = await read({ selector: 'main', max_chars: 17 });
  assert.equal(scoped.content, 'x'.repeat(17));
  assert.equal(scoped.truncated, true);
  assert.equal(scoped.total_chars, 40000);
  console.log('PASS: actual Chrome returns 30000/40000 characters by default and 17/40000 with selector + max_chars; both disclose truncated:true');
} finally {
  for (const entry of pending.values()) clearTimeout(entry.timer);
  child.kill('SIGKILL');
  await closed;
  await new Promise(resolve => page.close(resolve));
}
