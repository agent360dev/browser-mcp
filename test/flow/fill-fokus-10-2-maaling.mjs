#!/usr/bin/env node
// Measurement only: PASS means the instrumentation completed, not that the page is usable.
// Shows focus/blur and native dialog events without retrying fill between dialog answers.
// node scripts/flow-isoleret.mjs --koer test/flow/fill-fokus-10-2-maaling.mjs
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../mcp-server/index.js', import.meta.url));
const WebSocket = require('ws');
if (!process.env.FLOW_CDP_PORT || !process.env.BROWSER_MCP_EXTENSION_ID) throw Error('Use flow-isoleret.mjs');
const wait = ms => new Promise(r => setTimeout(r, ms));
const targets = await (await fetch(`http://127.0.0.1:${process.env.FLOW_CDP_PORT}/json/list`)).json();
const worker = targets.find(t => t.type === 'service_worker' && t.url.includes(process.env.BROWSER_MCP_EXTENSION_ID));
assert.ok(worker, 'isolated extension worker');
const ws = new WebSocket(worker.webSocketDebuggerUrl);
await new Promise((ok, no) => { ws.once('open', ok); ws.once('error', no); });
let sequence = 0;
const pending = new Map();
ws.on('message', raw => { const m = JSON.parse(raw); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
async function sw(expression) {
  const id = ++sequence;
  const answer = new Promise((ok, no) => {
    const timer = setTimeout(() => { pending.delete(id); no(Error('probe timeout: ' + expression.slice(0, 100))); }, 35000);
    pending.set(id, m => { clearTimeout(timer); m.error ? no(Error(m.error.message)) : ok(m.result); });
  });
  ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
  const r = await answer;
  if (r.exceptionDetails) throw Error(JSON.stringify(r.exceptionDetails));
  return r.result?.value;
}
let html = '';
const web = createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(html); });
const port = Number(process.env.BROWSER_MCP_MAX_PORT);
await new Promise(r => web.listen(port+1, '127.0.0.1', r));
const base = `http://127.0.0.1:${port+1}/`;

let tab, coverWindow;
const owned = new Set();
const page = expression => sw(`evalAttached(${tab}, ${JSON.stringify(expression)})`);
const call = (method, params = {}) => sw(`dispatch(${port}, ${JSON.stringify(method)}, ${JSON.stringify(params)})`);
async function fixture(body, script = '', unfocused = false) {
  if (tab) await sw(`chrome.tabs.remove(${tab}).catch(()=>{})`);
  html = `<!doctype html><meta charset="utf-8"><title>fill 10.2</title><style>body{padding:20px}input,label,iframe,[contenteditable]{margin:8px}label{display:inline-block}iframe{width:350px;height:120px}</style>${body}<script>window.events=[]; document.addEventListener('keydown',e=>events.push({key:e.key,id:e.target.id}),true); ${script}</script>`;
  const w = await sw(`chrome.windows.create({url:${JSON.stringify(base + '?case=' + sequence)},focused:true})`);
  owned.add(w.id); tab = w.tabs[0].id;
  await sw(`sessions.set(${port},{tabIds:new Set([${tab}]),activeTabId:${tab},groupId:null,label:'10.2',color:'blue'})`);
  for (let i=0;i<80;i++) { if (await sw(`chrome.tabs.get(${tab}).then(t=>t.status==='complete')`)) break; await wait(50); }
  await page('document.readyState');
  if (unfocused) await sw(`chrome.tabs.create({windowId:${w.id},url:'about:blank',active:true})`);
  else await sw(`chrome.windows.update(${w.id},{focused:true})`);
  await wait(100);
}
let passed=0, failed=0;
async function test(name, fn) {
  if (process.env.FILL_CASE && !new RegExp(process.env.FILL_CASE).test(name)) return;
  try { await fn(); passed++; console.log('PASS ' + name); }
  catch(e) { failed++; console.log('FAIL ' + name + '\n' + e.stack); }
  // Release any actual dialog, then allow pending work to finish before the next fixture.
  if (tab && await sw(`Boolean(staaendeBoks(${tab}))`)) { await call('handle_dialog',{action:'accept'}); await wait(120); }
}
const fill = async selector => { const start = Date.now(); const r = await call('fill',{selector,value:'NEW'}); console.log('  fill', JSON.stringify(r), 'ms='+(Date.now()-start)); return r; };
const rejects = r => { assert.equal(r.ok,false,JSON.stringify(r)); assert.equal(r.error,'focus-moved',JSON.stringify(r)); };
try {
  coverWindow = (await sw(`chrome.windows.create({url:'about:blank',focused:true})`)).id; owned.add(coverWindow);
  for(const unfocused of [false,true]) await test('focus diagnostic '+unfocused, async()=>{
    await fixture('<input id="wanted">', "window.focusCount=0; wanted.onfocus=()=>{console.log('FOCUS',++focusCount,document.hasFocus(),document.visibilityState);alert('focus every time')}; wanted.onblur=()=>console.log('BLUR',focusCount);",unfocused);
    await sw(`globalThis.trace=[];chrome.debugger.onEvent.addListener((s,m,p)=>{if(s.tabId===${tab} && ['Runtime.consoleAPICalled','Page.javascriptDialogOpening','Page.javascriptDialogClosed'].includes(m))trace.push({m,p});});cdpSend(${tab},'Runtime.enable')`);
    console.log('before',await page('({focus:document.hasFocus(),visibility:document.visibilityState})'));
    console.log('fill',await fill('#wanted'));
    console.log('switch',await call('switch_tab',{tab_id:tab}));
    console.log('tab',await sw(`chrome.tabs.get(${tab})`));
    for(let i=0;i<5;i++) {
      console.log('TRACE',JSON.stringify(await sw('trace.splice(0)')));
      if(await sw(`Boolean(staaendeBoks(${tab}))`)) {
        console.log('dialogstate',JSON.stringify(await sw(`staaendeBoks(${tab})`)));
        console.log('ACCEPT',await call('handle_dialog',{action:'accept'}));
        await wait(300);
      } else {
        console.log('READ',await page('({focus:document.hasFocus(),count:focusCount,value:wanted.value})'));
        console.log('nextfill',await fill('#wanted'));break;
      }
    }
  });
} finally {
  for(const id of owned) await sw(`chrome.windows.remove(${id}).catch(()=>{})`).catch(()=>{});
  ws.close(); web.closeAllConnections(); web.close();
}
console.log(`FILL-10.2: ${passed} PASS, ${failed} FAIL`);
process.exitCode=failed?1:0;
