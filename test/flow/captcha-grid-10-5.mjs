// Run with: node scripts/flow-isoleret.mjs --koer test/flow/captcha-grid-10-5.mjs
// Only a local imitation; the production function runs inside the real extension.
import assert from 'node:assert/strict';
import { assertMirrors } from '../hjaelp/captcha-spejl-10-5.mjs';
assertMirrors();
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../mcp-server/index.js', import.meta.url));
const WebSocket = require('ws');
const CDP_PORT = process.env.FLOW_CDP_PORT; assert.ok(CDP_PORT, 'Run through scripts/flow-isoleret.mjs');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const sockets = [];
async function connect(url) {
  const ws = new WebSocket(url); sockets.push(ws);
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  let id = 0;
  const pending = new Map();
  ws.on('message', raw => {
    const r = JSON.parse(raw); const p = pending.get(r.id); if (!p) return;
    pending.delete(r.id); clearTimeout(p.timer);
    r.error ? p.reject(new Error(r.error.message)) : p.resolve(r.result);
  });
  return (method, params = {}) => new Promise((resolve, reject) => {
    const n = ++id;
    const timer = setTimeout(() => { pending.delete(n); reject(new Error(`${method}: timeout`)); }, 20000);
    pending.set(n, { resolve, reject, timer }); ws.send(JSON.stringify({ id: n, method, params }));
  });
}
const web = createServer((req, res) => {
  res.setHeader('content-type', 'text/html');
  if (req.url.startsWith('/recaptcha/')) {
    res.end(`<style>body{margin:0}#grid{position:absolute;left:14px;top:100px;width:300px;height:300px;display:grid;grid-template-columns:repeat(3,1fr)}button{border:1px solid black}</style>
      <div id="grid"></div><script>
      const cols=Number(new URL(location.href).searchParams.get('cols'))||3;
      grid.style.gridTemplateColumns='repeat('+cols+',1fr)';
      for(let i=0;i<cols*cols;i++){const b=document.createElement('button');b.textContent=i;b.onclick=e=>parent.postMessage({cell:i,trusted:e.isTrusted},'*');grid.append(b)}
      </script>`);
  } else {
    res.end(`<style>body{margin:0}iframe{position:absolute;border:0;width:328px;height:430px;left:20px;top:0}</style>
      <iframe src="/recaptcha/api2/bframe?cols=${new URL(req.url, 'http://local').searchParams.get('cols') || 3}"></iframe>
      <script>window.hits=[];addEventListener('message',e=>{if(e.source===document.querySelector('iframe').contentWindow)hits.push(e.data)})</script>`);
  }
});
await new Promise(resolve => web.listen(0, '127.0.0.1', resolve));
let failures = 0;
const tabs = [];
let sw;
try {
  const targets = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
  const worker = targets.find(t => t.type === 'service_worker' && t.url.startsWith(`chrome-extension://${process.env.BROWSER_MCP_EXTENSION_ID}/`));
  assert.ok(worker, 'Our extension worker exists'); sw = await connect(worker.webSocketDebuggerUrl);
  const evaluate = async code => {
    const r = await sw('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result.value;
  };
  const tab = await evaluate(`chrome.tabs.create({url:'http://127.0.0.1:${web.address().port}/',active:true})`); tabs.push(tab.id);
  const other = await evaluate(`chrome.tabs.create({url:'about:blank',active:false})`); tabs.push(other.id);
  const page = async code => evaluate(`chrome.scripting.executeScript({target:{tabId:${tab.id}},world:'MAIN',func:()=>(${code})}).then(r=>r[0].result)`);
  for (let i=0;i<50;i++) { if (await page(`document.querySelector('iframe')?.contentDocument?.querySelectorAll('button').length===9`)) break; await sleep(100); }
  async function check(name, { top='0', left='20', cells=[0,4,8], cols=3, hidden=false, hideAfterFirst=false, style='' }, expected) {
    assertMirrors();
    await evaluate(`chrome.tabs.update(${tab.id},{active:true})`);
    await page(`(()=>{const f=document.querySelector('iframe');f.src='/recaptcha/api2/bframe?cols=${cols}';f.style.cssText='';f.style.top=(${top})+'px';f.style.left=(${left})+'px';${style};window.hits=[];return true})()`);
    await sleep(200);
    if (hidden) await evaluate(`chrome.tabs.update(${other.id},{active:true})`);
    const before = await page(`({visibility:document.visibilityState,height:innerHeight,width:innerWidth,rect:document.querySelector('iframe').getBoundingClientRect().toJSON()})`);
    let stop = false;
    const hide = hideAfterFirst ? (async () => {
      for(let i=0;i<250 && !stop;i++) {
        if ((await page('window.hits.length')) > 0) { await evaluate(`chrome.tabs.update(${other.id},{active:true})`); return true; }
        await sleep(10);
      }
      return false;
    })() : Promise.resolve(false);
    const result = await evaluate(`clickCaptchaGridCells(${tab.id},${JSON.stringify(cells)},${cols})`);
    stop=true; const didHide = await hide;
    const hits = await page('window.hits');
    const after = await page('document.visibilityState');
    console.log(JSON.stringify({name,before,result,hits,after,didHide}));
    try {
      expected({result,hits,before,after,didHide});
      assert.ok(hits.every(h=>h.trusted), 'Clicks are real Chrome input');
      const reported=(result.cells||[]).map(c=>c.cell);
      if (!result.maybe_landed) assert.deepEqual(reported,hits.map(h=>h.cell),'Reported completed cells match the page');
      console.log(`PASS ${name}`);
    } catch (e) { failures++; console.log(`FAIL ${name}: ${e.message}`); }
  }
  const success = ({result,hits}) => { assert.equal(result.clicked,true); assert.ok(hits.length>0); };
  const refused = ({result,hits}) => { assert.equal(result.clicked,false); assert.deepEqual(hits,[]); };
  await check('visible 3x3',{},success);
  await check('visible 4x4',{cols:4,cells:[0,8,15]},success);
  await check('below viewport',{top:'innerHeight+30',cells:[0,4,8]},refused);
  await check('right of viewport',{left:'innerWidth+20',cells:[0]},refused);
  await check('above viewport',{top:'-500',cells:[0]},refused);
  await check('partly visible frame with visible cell',{top:'innerHeight-220',cells:[0]},success);
  await check('partly visible frame with hidden cell',{top:'innerHeight-220',cells:[8]},refused);
  await check('mixed visible and hidden cells',{top:'innerHeight-220',cells:[0,8,4]},({result,hits})=>{
    assert.equal(result.clicked,false); assert.deepEqual(hits.map(h=>h.cell),[0]);
    assert.deepEqual(result.cells.map(c=>c.cell),[0]); assert.equal(result.stopped_cell,8);
  });
  await check('CSS hidden frame',{cells:[0],style:"f.style.visibility='hidden'"},refused);
  await check('hidden tab',{cells:[0],hidden:true},({result,before})=>{assert.equal(before.visibility,'hidden');assert.equal(result.clicked,false)});
  await check('tab hidden after first click',{cells:[0,4,8],hideAfterFirst:true},({result,hits,after,didHide})=>{
    assert.equal(didHide,true);assert.equal(after,'hidden');assert.equal(result.clicked,false);
    assert.deepEqual(hits.map(h=>h.cell),[0]);assert.deepEqual((result.cells||[]).map(c=>c.cell),[0]);assert.equal(result.stopped_cell,4);
  });
  console.log(`CAPTCHA GRID: ${11-failures} passed, ${failures} failed`);
} finally {
  if(sw && tabs.length) await sw('Runtime.evaluate',{expression:`chrome.tabs.remove(${JSON.stringify(tabs)})`,awaitPromise:true}).catch(()=>{});
  for(const ws of sockets) ws.terminate();
  web.close();
  web.closeAllConnections();
}
process.exitCode = failures ? 1 : 0;
