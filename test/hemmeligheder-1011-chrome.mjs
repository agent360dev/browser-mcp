/** Run via scripts/flow-isoleret.mjs --koer test/hemmeligheder-1011-chrome.mjs.
 * Real MCP wire, real popup, real Chrome page events. CDP types a synthetic
 * value into the popup and presses Fill; no internal lock state is injected.
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { CdpSession } from './flow/parring-chrome.mjs';
const require = createRequire(new URL('../mcp-server/index.js', import.meta.url));
const WebSocket = require('ws');
const fil = (sti) => readFileSync(new URL('../' + sti, import.meta.url));
assert.ok(fil('extension/background.js').equals(fil('mcp-server/extension/background.js')), 'extension/ and mcp-server/extension/ must be the same, byte for byte');
const marker = 'synthetic-marker-1011';
const sitePort = Number(process.env.BMCP_1011_PORT || 22100) + 5;
const base = `http://127.0.0.1:${sitePort}`;

const serve = (req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end(`<!doctype html><title>10.11 fixture</title><label>Password <input id="pw" type="password"></label>
<button id="open">Open child</button><a id="link" href="/plain" target="_blank">Plain link</a><script>
pw.addEventListener('input', () => { localStorage.setItem('test-secret', pw.value); document.cookie = 'testsecret=' + pw.value + ';path=/'; });
openButton = document.querySelector('#open');
openButton.onclick = () => window.open('/child?secret=' + encodeURIComponent(pw.value), '_blank');
</script>`);
};
const server = createServer(serve);
await new Promise((ok, fail) => { server.once('error', fail); server.listen(sitePort, '127.0.0.1', ok); });
const all = async () => (await fetch(`http://127.0.0.1:${process.env.FLOW_CDP_PORT}/json/list`)).json();
const swTarget = (await all()).find(x => x.type === 'service_worker' && x.url === `chrome-extension://${process.env.BROWSER_MCP_EXTENSION_ID}/background.js`);
assert.ok(swTarget, 'own extension service worker');
let sw = await CdpSession.aabn(WebSocket, swTarget.webSocketDebuggerUrl);
let page = null, popup = null;
const mcp = spawn(process.execPath, [fileURLToPath(new URL('../mcp-server/index.js', import.meta.url))], { env: process.env, stdio: ['pipe', 'pipe', 'pipe'] });
let buffer = '', seq = 0, serverLog = '';
const pending = new Map();
mcp.stderr.on('data', b => { serverLog += b; });
mcp.stdout.on('data', b => {
  buffer += b;
  for (;;) {
    const i = buffer.indexOf('\n'); if (i < 0) break;
    const line = buffer.slice(0, i); buffer = buffer.slice(i + 1);
    let r; try { r = JSON.parse(line); } catch { continue; }
    const p = pending.get(r.id); if (!p) continue;
    pending.delete(r.id); clearTimeout(p.timer); p.resolve(r);
  }
});
function rpc(method, params) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('MCP timeout: ' + method)); }, 35000);
    pending.set(id, { resolve, reject, timer });
    mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
}
let source;
const opened_ids = [];
let failures = 0, checks = 0;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(fn) { for (let n = 0; n < 100; n++) { const x = await fn(); if (x) return x; await pause(100); } throw new Error('fixture did not become ready'); }
function check(name, fn) { checks++; try { fn(); console.log('PASS ' + name); } catch (e) { failures++; console.log('FAIL ' + name + ': ' + e.message); } }
const dispatch = async (name, args = {}) => {
  const r = await rpc('tools/call', { name: 'browser_' + name, arguments: args });
  assert.ok(!r.error, JSON.stringify(r.error));
  const text = (r.result?.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n');
  try { return JSON.parse(text); } catch { throw new Error('Non-JSON tool result: ' + text.slice(0, 300)); }
};
async function click(cdp, selector) {
  const rect = await cdp.evaluer(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
  await cdp.send('Input.dispatchMouseEvent', { type:'mousePressed', button:'left', clickCount:1, ...rect });
  await cdp.send('Input.dispatchMouseEvent', { type:'mouseReleased', button:'left', clickCount:1, ...rect });
}
try {
  console.log('STEP initialize');
  await rpc('initialize', { protocolVersion:'2024-11-05', capabilities:{}, clientInfo:{name:'part-10.11',version:'1'} });
  mcp.stdin.write(JSON.stringify({jsonrpc:'2.0', method:'notifications/initialized'}) + '\n');
  console.log('STEP first tool');
  const paired = await dispatch('list_tabs');
  assert.ok(paired.error !== 'pairing-needed', JSON.stringify(paired));
  const reads = async (id) => { assert.equal((await dispatch('switch_tab', { tab_id: id })).id, id); return dispatch('get_page_content'); };
  const adoptAndRead = async (id) => { const r = await dispatch('get_new_tab', { tab_id: id }); assert.equal(r.id, id, JSON.stringify(r)); return reads(id); };
  const newTab = async (part) => {
    const id = await until(() => sw.evaluer(`chrome.tabs.query({}).then(t => t.find(x => x.url?.includes(${JSON.stringify(part)}) && x.status === 'complete' && !${JSON.stringify(opened_ids)}.includes(x.id))?.id || null)`));
    opened_ids.push(id);
    return id;
  };
  const target = async (part) => CdpSession.aabn(WebSocket, (await until(async () => (await all()).find(x => x.type === 'page' && x.url.includes(part)))).webSocketDebuggerUrl);
  const complete = (id, part) => until(() => sw.evaluer(`chrome.tabs.get(${id}).then(t => t.status === 'complete' && t.url.includes(${JSON.stringify(part)}))`));
  const stored = () => sw.evaluer(`chrome.storage.local.get('bmcpHemmeligTilstand').then(r => JSON.stringify(r.bmcpHemmeligTilstand?.laas || {}))`);
  console.log('STEP navigate');
  const openSource = async (path) => {
    const opened = await dispatch('navigate', { url: base + path, new_tab:true });
    assert.ok(!opened.error && Number.isInteger(opened.tab_id), JSON.stringify(opened));
    opened_ids.push(opened.tab_id);
    assert.equal((await dispatch('switch_tab', {tab_id:opened.tab_id,bring_to_front:true})).id, opened.tab_id);
    await complete(opened.tab_id, path);
    page?.luk();
    page = await target(path);
    return opened.tab_id;
  };
  await openSource('/clean');
  // No secret has been used. The worker is stopped; the click on a plain link is what starts it, with the stored state unread.
  let falseLocks = 0;
  for (let n = 0; n < 3; n++) {
    const mark = await sw.evaluer('globalThis.__started1011 = 1');
    assert.equal(mark, 1);
    const browserWs = (await (await fetch(`http://127.0.0.1:${process.env.FLOW_CDP_PORT}/json/version`)).json()).webSocketDebuggerUrl;
    const browser = await CdpSession.aabn(WebSocket, browserWs);
    const id = (await browser.send('Target.getTargets')).targetInfos.find(t => t.type === 'service_worker' && t.url.includes(process.env.BROWSER_MCP_EXTENSION_ID)).targetId;
    sw.luk();
    await browser.send('Target.closeTarget', { targetId: id });
    await click(page, '#link');
    const t = await until(async () => (await all()).find(x => x.type === 'service_worker' && x.url === `chrome-extension://${process.env.BROWSER_MCP_EXTENSION_ID}/background.js`));
    sw = await CdpSession.aabn(WebSocket, t.webSocketDebuggerUrl);
    assert.equal(await sw.evaluer('typeof globalThis.__started1011'), 'undefined', 'the worker must be a new one');
    browser.luk();
    await newTab('/plain');
    await pause(500);
    if (await stored() !== '{}') falseLocks++;
  }
  check('no secret used, a new tab starts the worker: nothing is locked (3 clicks)', () => assert.equal(falseLocks, 0));
  await until(async () => (await dispatch('list_tabs')).tabs);
  source = await openSource('/source');   // a new page, opened after the last restart of the worker
  console.log('STEP secret card');
  const filling = dispatch('fill_secret', {selector:'#pw', reason:'Synthetic local test'});
  filling.catch(() => {});
  await sw.evaluer('chrome.action.openPopup().then(() => true)');
  const popupTarget = await until(async () => (await all()).find(x => x.type === 'page' && x.url === `chrome-extension://${process.env.BROWSER_MCP_EXTENSION_ID}/popup.html`));
  popup = await CdpSession.aabn(WebSocket, popupTarget.webSocketDebuggerUrl);
  await until(() => popup.evaluer("!!document.querySelector('#secretValue') && !document.querySelector('#secretCard').hidden && !document.querySelector('#secretFill').disabled"));
  await click(popup, '#secretValue');
  await popup.send('Input.insertText', {text:marker});
  await click(popup, '#secretFill');
  const fill = await filling;
  assert.equal(fill.ok, true, JSON.stringify(fill));
  assert.ok(!JSON.stringify(fill).includes(marker));
  await popup.evaluer('window.close()').catch(() => {});
  popup.luk(); popup = null;
  assert.equal(await page.evaluer("localStorage.getItem('test-secret')"), marker, 'fixture actually copied the filled value');
  await click(page, '#open');
  const child = await newTab('/child?');
  const adopted = await dispatch('get_new_tab', {tab_id:child});
  assert.equal(adopted.id, child, JSON.stringify(adopted));
  check('get_new_tab hides the address of the tab the page opened', () => assert.ok(!JSON.stringify(adopted).includes(marker), JSON.stringify(adopted)));
  const tabs = await dispatch('list_tabs');
  assert.ok(tabs.tabs.some(t => t.id === child), 'child must actually be present in list_tabs');
  check('list_tabs hides it too', () => assert.ok(!JSON.stringify(tabs).includes(marker), JSON.stringify(tabs)));
  const first = await reads(child);
  check('the new tab is locked for reading', () => assert.equal(first.error, 'tab-locked-for-secret'));
  assert.equal((await dispatch('navigate', {url:base + '/child-next'})).ok, true);
  await complete(child, '/child-next');
  const second = await reads(child);
  check('its next document is readable', () => assert.notEqual(second.error, 'tab-locked-for-secret', JSON.stringify(second)));
  // window.open('') and the address afterwards
  await page.send('Runtime.evaluate', { userGesture: true, expression: `(() => { const w = window.open('', '_blank'); setTimeout(() => { w.location = '/late?secret=${marker}'; }, 500); return 1; })()` });
  const late = await newTab('/late?');
  const lateRead = await adoptAndRead(late);
  check('a tab that gets its address late is locked', () => assert.equal(lateRead.error, 'tab-locked-for-secret'));
  // The page opens a tab and leaves in the same moment.
  await page.send('Runtime.evaluate', { userGesture: true, expression: `(() => { window.open('/quick?secret=${marker}', '_blank'); location.href = '/after'; return 1; })()` });
  const quick = await newTab('/quick?');
  await complete(source, '/after');
  const quickRead = await adoptAndRead(quick);
  check('a tab opened while the page leaves is locked', () => assert.equal(quickRead.error, 'tab-locked-for-secret'));
  // After the login: the site is not locked.
  const after = await reads(source);
  const script = await dispatch('execute_script', { code: '1' });
  check('the page after the login is readable, and scripts run', () => { assert.notEqual(after.error, 'tab-locked-for-secret'); assert.notEqual(script.error, 'tab-locked-for-secret', JSON.stringify(script)); });
  await click(page, '#link');
  const plain = await newTab('/plain');
  const plainRead = await adoptAndRead(plain);
  check('a tab opened after the login is readable', () => assert.notEqual(plainRead.error, 'tab-locked-for-secret', JSON.stringify(plainRead)));
  console.log(`RESULT: ${checks - failures}/${checks} passed, ${failures} failed`);
} catch (e) {
  console.error('INSTRUMENT ERROR:', e.stack);
  console.error('SERVER:', serverLog.slice(-2500));
  throw e;
} finally {
  page?.luk(); popup?.luk();
  await sw.evaluer(`Promise.all(${JSON.stringify(opened_ids)}.map(id => chrome.tabs.remove(id).catch(() => {}))).then(() => 1)`).catch(() => {});
  sw.luk();
  for (const p of pending.values()) clearTimeout(p.timer);
  mcp.kill('SIGTERM');
  const killTimer = setTimeout(() => mcp.kill('SIGKILL'), 2000);
  await new Promise(resolve => { if (mcp.exitCode !== null || mcp.signalCode !== null) resolve(); else mcp.once('exit', resolve); });
  clearTimeout(killTimer);
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
}
process.exitCode = failures ? 1 : 0;
