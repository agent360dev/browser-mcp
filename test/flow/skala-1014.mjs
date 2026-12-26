import '../kopier-1014.mjs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../mcp-server/index.js', import.meta.url));
const WebSocket = require('ws');
const port = process.env.FLOW_CDP_PORT;
assert.ok(port, 'isolated flow harness is required');
const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page = pages.find(p => p.type === 'page' && p.url === 'about:blank');
assert.ok(page, 'isolated blank page');
const dpr = await new Promise((resolve, reject) => {
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  const timer = setTimeout(() => { ws.close(); reject(new Error('CDP timeout')); }, 5000);
  ws.on('open', () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: 'window.devicePixelRatio', returnByValue: true } })));
  ws.on('error', reject);
  ws.on('message', data => {
    const reply = JSON.parse(data);
    if (reply.id !== 1) return;
    clearTimeout(timer); ws.close();
    if (reply.error) reject(new Error(reply.error.message));
    else resolve(reply.result.result.value);
  });
});
console.log(`CHROME_DEVICE_PIXEL_RATIO=${dpr}`);
assert.ok(dpr >= 1 && dpr <= 4, `scale must be within 1..4; Chrome received ${dpr}`);
