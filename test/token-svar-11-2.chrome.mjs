// Run through scripts/flow-isoleret.mjs --koer test/token-svar-11-2.chrome.mjs <capture.json>.
// Only loopback pages in the isolated Chrome profile. The harness handles pairing.
import './token-svar-11-2-kopier.mjs';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

assert.ok(process.env.FLOW_CDP_PORT && process.env.BROWSER_MCP_EXTENSION_ID, 'Use the isolated Chrome harness');
const destination = process.argv[2];
assert.ok(destination, 'Supply a capture file');
const records = [];
const web = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><meta charset="utf-8"><title>Token sample ${req.url}</title>
    <h1>Local sample ${req.url}</h1><p>Spaces  stay. Dansk æøå. Unicode 🧪.</p>
    <pre>first line\n  second line</pre><a href="/next">Next page</a>`);
});
await new Promise((resolve, reject) => {
  web.once('error', reject);
  web.listen(22166, '127.0.0.1', resolve);
});
const server = spawn(process.execPath, [fileURLToPath(new URL('../mcp-server/index.js', import.meta.url))], {
  env: process.env, stdio: ['pipe', 'pipe', 'pipe'],
});
let buffer = '', log = '', serial = 0;
const waiting = new Map();
server.stderr.on('data', chunk => { log += chunk; });
server.stdout.on('data', chunk => {
  buffer += chunk;
  for (let end; (end = buffer.indexOf('\n')) >= 0;) {
    const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
    let message; try { message = JSON.parse(line); } catch { continue; }
    const pending = waiting.get(message.id);
    if (pending) { waiting.delete(message.id); clearTimeout(pending.timer); pending.resolve(message); }
  }
});
function rpc(method, params) {
  return new Promise((resolve, reject) => {
    const id = ++serial;
    const timer = setTimeout(() => { waiting.delete(id); reject(new Error(`${method}: timeout\n${log}`)); }, 45000);
    waiting.set(id, { resolve, reject, timer });
    server.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
}
async function call(name, args = {}, expectedError = false) {
  const response = await rpc('tools/call', { name, arguments: args });
  assert.ok(!response.error, JSON.stringify(response.error));
  assert.equal(Boolean(response.result.isError), expectedError, `${name}: ${JSON.stringify(response.result)}`);
  assert.ok(response.result.content.length, `${name}: empty reply`);
  records.push({ name, args, result: response.result });
  return response.result;
}
try {
  await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'token-11-2', version: '0' } });
  server.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  await call('browser_list_tabs');
  for (let i = 0; i < 4; i++) {
    await call('browser_navigate', { url: `http://127.0.0.1:22166/page-${i}`, new_tab: true });
    await call('browser_list_tabs');
  }
  await call('browser_navigate', { url: 'http://127.0.0.1:22166/reused' });
  await call('browser_get_page_content');
  await call('browser_snapshot');
  await call('browser_console_logs');
  await call('browser_batch', { steps: [{ tool: 'browser_list_tabs' }, { tool: 'browser_get_page_content' }] });
  await call('browser_navigate', { url: 'http://127.0.0.1:22166/unused', partition: 'not-a-lane' }, true);
  await call('browser_unknown_11_2', {}, true);
  writeFileSync(destination, JSON.stringify({ source: 'Real isolated Chrome; local pages; not the historical 2,050 answers', records }, null, 2) + '\n');
  let before = 0, after = 0, unpacked = 0;
  const groups = {};
  for (const { name, result } of records) {
    const group = groups[name] ||= { before: 0, after: 0 };
    for (const part of result.content) {
      if (part.type !== 'text') continue;
      let pretty = part.text;
      try {
        const parsed = JSON.parse(part.text);
        if (parsed && typeof parsed === 'object') {
          pretty = JSON.stringify(parsed, null, 2);
          if (part.text !== JSON.stringify(parsed)) unpacked++;
        }
      } catch { /* Plain text stays unchanged. */ }
      before += pretty.length; after += part.text.length;
      group.before += pretty.length; group.after += part.text.length;
    }
  }
  console.log(JSON.stringify({ answers: records.length, before, after, reduction: (before - after) / before, unpacked, groups }, null, 2));
  assert.equal(unpacked, 0, 'JSON answers still contain indentation');
  // This checks formatting only. The combined 18% check belongs to part 12.1a.
} finally {
  for (const pending of waiting.values()) clearTimeout(pending.timer);
  const stopped = server.exitCode !== null || server.signalCode ? Promise.resolve() : once(server, 'exit');
  server.kill('SIGTERM');
  const killTimer = setTimeout(() => server.kill('SIGKILL'), 3000);
  await stopped; clearTimeout(killTimer);
  await new Promise(resolve => { web.close(resolve); web.closeAllConnections(); });
  console.log('Cleanup complete: test server and local HTTP server stopped.');
}
