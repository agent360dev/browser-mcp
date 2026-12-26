import './loading-page-106.mirror.mjs';
// Run from the repository root with scripts/flow-isoleret.mjs --koer.
// No external sites. Every fixture and CDP port belongs to part 10.6.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpSession, startMcpServer, kraevParret } from './flow/parring-chrome.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const require = createRequire(join(root, 'mcp-server/index.js'));
const WebSocket = require('ws');
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
assert.ok(process.env.BROWSER_MCP_EXTENSION_ID, 'use the isolated Chrome runner');
assert.ok(Number(process.env.FLOW_CDP_PORT) >= 25060 && Number(process.env.FLOW_CDP_PORT) <= 25069);
const base = 'http://127.0.0.1:25065';
const held = new Set();
const cut = new Set();
const tailSent = new Set();
const timers = new Set();
function later(fn, ms) { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); }
const html = `<!doctype html><meta charset="utf-8"><title>Loading fixture</title>
<body><p id="visible">Available before load</p>
<button id="act" onclick="window.clicks++;document.getElementById('count').textContent=String(window.clicks)">Count once</button>
<p id="count">0</p><script>window.clicks=0</script>`;
const web = createServer((req, res) => {
  if (req.url.startsWith('/slow-')) {
    res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' });
    res.write(html + '\n' + ' '.repeat(4096));
    later(() => { tailSent.add(req.url); res.end('<p id="tail">The final text arrived</p><button id="late" onclick="window.clicks++">Late button</button></body>'); }, 1000);
    return;
  }
  if (req.url === '/cut-len' || req.url === '/cut-chunk') {
    const body = html + '\n' + ' '.repeat(4096);
    res.writeHead(200, { 'content-type': 'text/html', ...(req.url === '/cut-len' ? { 'content-length': Buffer.byteLength(body) + 10000 } : {}) });
    const socket = res.socket;
    res.write(body);
    socket.on('close', () => cut.add(req.url));
    later(() => socket.end(), 100); // FIN without the promised bytes or final chunk.
    return;
  }
  res.writeHead(200, { 'content-type': req.url === '/never.js' ? 'text/javascript' : 'text/html', 'cache-control': 'no-store' });
  if (req.url === '/never.js') {
    res.flushHeaders();
  } else if (req.url === '/open-html') {
    res.write(html + '\n' + ' '.repeat(4096));
  } else {
    res.end(html + (req.url === '/blocked-script' ? '<script src="/never.js"></script>' : '') + '</body>');
    return;
  }
  held.add(res);
  res.on('close', () => held.delete(res));
});
await new Promise((resolve, reject) => { web.once('error', reject); web.listen(25065, '127.0.0.1', resolve); });
const server = startMcpServer({ index: join(root, 'mcp-server/index.js'), cwd: root, env: process.env });
const connections = [];
let failures = 0, checks = 0, exitCode = 0;
async function check(name, action) {
  checks++;
  try { await action(); console.log(`PASS ${name}`); }
  catch (error) { failures++; console.log(`FAIL ${name}: ${error.message}`); }
}
async function tool(name, args = {}) {
  const started = performance.now();
  const result = await server.kald(name, args, 40000);
  const ms = Math.round(performance.now() - started);
  console.log(`TOOL ${name} ${ms} ms ${result.tekst.slice(0, 400).replace(/\s+/g, ' ')}`);
  return { ...result, ms };
}
function success(result) {
  assert.equal(result.isError, false, result.tekst);
  assert.notEqual(result.data?.ok, false, result.tekst);
  assert.ok(result.ms < 5000, `response took ${result.ms} ms (limit 5000)`);
}
try {
  const firstCall = tool('browser_list_tabs');
  const deadline = Date.now() + 40000;
  while (!/extension connected/i.test(server.log) && Date.now() < deadline) await delay(100);
  assert.match(server.log, /extension connected/i);
  kraevParret('loading-page-106', await firstCall);
  const nav = await tool('browser_navigate', { url: base + '/ordinary' });
  assert.ok(nav.data?.tab_id, nav.tekst);
  const tabId = nav.data.tab_id;
  await tool('browser_switch_tab', { tab_id: tabId });
  const targets = await (await fetch(`http://127.0.0.1:${process.env.FLOW_CDP_PORT}/json/list`)).json();
  const pageTarget = targets.find((t) => t.type === 'page' && t.url === base + '/ordinary');
  const workerTarget = targets.find((t) => t.type === 'service_worker' && t.url.startsWith(`chrome-extension://${process.env.BROWSER_MCP_EXTENSION_ID}/`));
  assert.ok(pageTarget && workerTarget);
  const page = await CdpSession.aabn(WebSocket, pageTarget.webSocketDebuggerUrl);
  const worker = await CdpSession.aabn(WebSocket, workerTarget.webSocketDebuggerUrl);
  connections.push(page, worker);
  console.log('CHROME ' + JSON.stringify(await (await fetch(`http://127.0.0.1:${process.env.FLOW_CDP_PORT}/json/version`)).json()));

  // Start reading before the server sends the tail, separately for both formats.
  for (const format of ['text', 'html']) {
    const shape = '/slow-' + format;
    await page.send('Page.navigate', { url: base + shape });
    const until = Date.now() + 5000;
    while (!(await page.evaluer(`location.pathname === '${shape}' && !!document.getElementById('act')`)) && Date.now() < until) await delay(10);
    await check(`slow ${format}: the complete text is returned`, async () => {
      assert.equal(tailSent.has(shape), false, 'read must start before the delayed tail');
      const r = await tool('browser_get_page_content', { format }); success(r);
      assert.match(r.data?.content || '', /Available before load/);
      assert.match(r.data?.content || '', /The final text arrived/);
      assert.match(r.data?.content || '', /Late button/);
    });
  }
  await page.send('Page.navigate', { url: base + '/ordinary' });
  await delay(100);

  // Independently prove the wire-level truncation: curl must report exit 18.
  for (const shape of ['/cut-len', '/cut-chunk']) {
    await check(`${shape}: physically truncated HTTP response`, async () => {
      try {
        await promisify(execFile)('curl', ['--noproxy', '*', '-sS', '--max-time', '3', base + shape]);
        assert.fail('curl accepted a complete response');
      } catch (error) {
        console.log(`WIRE ${shape}: curl exit ${error.code}; ${String(error.stderr).trim()}`);
        assert.equal(error.code, 18);
        assert.match(error.stdout, /Available before load/);
      }
    });
  }

  // The navigation tool has its own waiting policy. Navigate the existing owned
  // tab via CDP so this test measures reading/clicking, not navigation deadlines.
  for (const shape of ['ordinary', 'open-html', 'blocked-script', 'cut-len', 'cut-chunk']) {
    if (shape.startsWith('cut-')) cut.delete('/' + shape);
    if (shape !== 'ordinary') await page.send('Page.navigate', { url: `${base}/${shape}` });
    const deadline = Date.now() + 5000;
    while (!(await page.evaluer(`location.pathname === '/${shape}' && !!document.getElementById('act')`)) && Date.now() < deadline) await delay(50);
    if (shape.startsWith('cut-')) {
      const until = Date.now() + 3000;
      while (!cut.has('/' + shape) && Date.now() < until) await delay(20);
      await delay(200);
      assert.ok(cut.has('/' + shape), 'the server socket must be closed');
    }
    const state = await page.evaluer('({ready:document.readyState,text:document.body.innerText,clicks:window.clicks})');
    console.log(`FIXTURE ${shape} ${JSON.stringify(state)} held=${held.size}`);
    assert.match(state.text, /Available before load/);
    if (shape !== 'ordinary') { assert.equal(state.ready, 'loading'); if (!shape.startsWith('cut-')) assert.ok(held.size > 0); }

    await check(`${shape}: execute_script control`, async () => {
      const r = await tool('browser_execute_script', { script: 'document.getElementById("visible").textContent' });
      success(r); assert.match(r.tekst, /Available before load/);
    });
    await check(`${shape}: screenshot control`, async () => {
      const r = await tool('browser_screenshot'); success(r); assert.match(r.tekst, /<image>/);
    });

    if (shape === 'open-html') {
      // Measure the proposed cause using Chrome itself, without replacing any
      // production function. The default promise stays pending until navigation.
      const timing = await worker.evaluer(`(async () => {
        const probe = async (immediate) => {
          const started = performance.now(); let timer;
          try {
            const result = await Promise.race([
              chrome.scripting.executeScript({target:{tabId:${tabId}},world:'MAIN',func:()=>document.getElementById('visible').textContent,...(immediate?{injectImmediately:true}:{})}).then(x=>({value:x[0].result})),
              new Promise(resolve=>{timer=setTimeout(()=>resolve({waiting:true}),1000)})
            ]);
            return {...result,ms:Math.round(performance.now()-started)};
          } finally {clearTimeout(timer)}
        };
        return {default:await probe(false), immediate:await probe(true)};
      })()`);
      console.log('CAUSE ' + JSON.stringify(timing));
      await check('Chrome default waits; injectImmediately reads available DOM', async () => {
        assert.equal(timing.default.waiting, true);
        assert.equal(timing.immediate.value, 'Available before load');
        assert.ok(timing.immediate.ms < 1000);
      });
    }

    await check(`${shape}: get_page_content text`, async () => {
      const r = await tool('browser_get_page_content'); success(r);
      assert.match(r.data?.content || '', /Available before load/);
      assert.match(r.data.content, /Count once/);
    });
    await check(`${shape}: get_page_content selected HTML`, async () => {
      const r = await tool('browser_get_page_content', { format: 'html', selector: '#visible' }); success(r);
      assert.equal(r.data?.content, '<p id="visible">Available before load</p>');
    });
    await check(`${shape}: click CSS executes once`, async () => {
      const r = await tool('browser_click', { selector: '#act' }); success(r);
      assert.equal(r.data?.landed, true);
      assert.equal(await page.evaluer('window.clicks'), 1);
    });
    await check(`${shape}: click text executes once more`, async () => {
      const before = await page.evaluer('window.clicks');
      const r = await tool('browser_click', { selector: 'text=Count once' }); success(r);
      assert.equal(r.data?.landed, true);
      assert.equal(await page.evaluer('window.clicks'), before + 1);
    });
    await check(`${shape}: document was not stopped or replaced to obtain the answer`, async () => {
      assert.equal(await page.evaluer('location.pathname'), '/' + shape);
      if (shape !== 'ordinary') {
        assert.equal(await page.evaluer('document.readyState'), 'loading');
        if (shape.startsWith('cut-')) assert.ok(cut.has('/' + shape), 'the socket stayed closed');
        else assert.ok(held.size > 0, 'the connection must still be held open');
      }
    });
  }
  console.log(`LOADING-106: ${checks - failures} PASS, ${failures} FAIL`);
  exitCode = failures ? 1 : 0;
} catch (error) {
  console.error('PROBE ERROR: ' + error.stack);
  console.error(server.log.slice(-2000));
  exitCode = error.ikkeParret ? 8 : 3;
} finally {
  for (const session of connections) session.luk();
  await server.stop();
  for (const timer of timers) clearTimeout(timer);
  web.closeAllConnections();
  await new Promise((resolve) => web.close(resolve));
}
process.exit(exitCode);
