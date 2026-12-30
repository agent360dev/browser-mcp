// Run from the repository with scripts/flow-isoleret.mjs --koer test/klik-10-4.chrome.mjs.
// Local fixtures, real MCP replies and independently measured DOM state. No external hosts.
import assert from 'node:assert/strict';
import { assertMirrors } from './klik-10-4-spejl.mjs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { lavChromeSele, startMcpServer, kraevParret } from './flow/parring-chrome.mjs';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
assertMirrors();
assert.ok(process.env.FLOW_CDP_PORT && process.env.BROWSER_MCP_EXTENSION_ID, 'Use the isolated runner');
const select = lavChromeSele({ cdpPort: Number(process.env.FLOW_CDP_PORT), udvidelsesId: process.env.BROWSER_MCP_EXTENSION_ID,
  WebSocket: createRequire(join(root, 'mcp-server/index.js'))('ws') });
const worker = code => select.medTjenesten(s => s.evaluer(code, 40000));
const delay = ms => new Promise(r => setTimeout(r, ms));
const fixture = `<!doctype html><meta charset="utf-8"><title>10.4 click fixture</title>
<style>body{margin:0;min-height:600px}button,label{display:block;width:220px;height:50px;margin:20px}#shield{position:fixed;inset:0;margin:0;width:auto;height:auto;z-index:20;background:#ddd}</style>
<input id="check" type="checkbox"><label id="label" for="check">Choose item</label>
<button id="target">Choose Odense</button><output id="out">none</output>
<script>
window.chosenTarget=target; window.events=[]; window.count=0; window.foreign=0;
for(const type of ['pointerdown','mousedown','mouseup','click']) target.addEventListener(type,e=>events.push({type,trusted:e.isTrusted}));
const mode=new URL(location.href).searchParams.get('mode');
check.addEventListener('change',()=>{count++;out.textContent='checked '+check.checked});
if(mode==='cancel-label') label.onclick=e=>e.preventDefault();
if(mode==='list-remove'){const list=document.createElement('section');target.before(list);list.append(target);target.addEventListener('mousedown',()=>list.remove())}
if(mode==='nested-remove'){const wrapper=document.createElement('section');wrapper.style.cssText='padding:20px;height:200px;background:#eee';target.before(wrapper);wrapper.append(target)}
if(mode==='hover-remove') target.addEventListener('mouseover',()=>target.remove());
const event=mode==='pointer-remove'?'pointerdown':'mousedown';
target.addEventListener(event,()=>{
 if(['remove','pointer-remove','hide','visibility-hide','parent-remove','nested-remove','list-remove'].includes(mode)) {count++;out.textContent='Odense';
  if(mode==='hide') target.style.display='none'; else if(mode==='visibility-hide') target.style.visibility='hidden'; else if(mode==='parent-remove') {const p=document.createElement('div');target.before(p);p.append(target);p.remove()} else target.remove();}
 if(mode==='replace'){const n=document.createElement('button');n.id='new-target';n.textContent='Other action';n.onclick=()=>foreign++;target.replaceWith(n)}
 if(mode==='overlay'){const b=document.createElement('button');b.id='shield';b.onclick=()=>foreign++;document.body.append(b)}
 if(mode==='refresh'){const m=document.createElement('meta');m.httpEquiv='refresh';m.content='0;url=/after';document.head.append(m)}
});
target.onclick=()=>{if(mode==='normal'){count++;out.textContent='clicked '+count}};
</script>`;
const web = createServer((req,res)=>{res.writeHead(200,{'content-type':'text/html'});res.end(req.url.startsWith('/after')?'<title>after</title><p>New document</p>':fixture)});
await new Promise(r=>web.listen(22036,'127.0.0.1',r));
const base='http://127.0.0.1:22036';
const server=startMcpServer({index:join(root,'mcp-server/index.js'),cwd:root,env:process.env});
const call=async(name,args={})=>{const r=await server.kald('browser_'+name,args,35000); console.log('REPLY',name,JSON.stringify(args),JSON.stringify(r.data||r.tekst)); return r.data||{ok:false,error:r.tekst};};
let tab; const tabs=[]; let fails=0, passes=0;
const page=expression=>worker(`chrome.scripting.executeScript({target:{tabId:${tab}},world:'MAIN',func:()=>(${expression})}).then(r=>r[0].result)`);
async function open(mode='normal',active=true){
 const r=await call('navigate',{url:base+'/?mode='+mode,new_tab:true}); assert.ok(Number.isInteger(r.tab_id),JSON.stringify(r));tab=r.tab_id;tabs.push(tab);
 if(active) await call('switch_tab',{tab_id:tab});
 await page('document.readyState');
}
async function check(name,fn){try{assertMirrors();await fn();passes++;console.log('PASS',name)}catch(e){fails++;console.log('FAIL',name,e.stack)}}
try {
 void server.kald('browser_list_tabs',{},60000);
 const deadline=Date.now()+60000;while(!/extension connected/i.test(server.log)&&Date.now()<deadline)await delay(200);
 kraevParret('10.4',await server.kald('browser_list_tabs'));
 await worker('chrome.storage.local.set({bmcpOmrids:{paa:false,pause:0}})');
 console.log('Chrome',await (await fetch(`http://127.0.0.1:${process.env.FLOW_CDP_PORT}/json/version`)).json().then(r=>r.Browser));
 for(const mode of ['remove','hide','visibility-hide','parent-remove','pointer-remove','nested-remove','list-remove']) await check('1 press selects and disappears: '+mode,async()=>{
  await open(mode);const r=await call('click',{selector:'#target'});const state=await page('({count,out:out.textContent,events,connected:chosenTarget.isConnected,rects:chosenTarget.getClientRects().length,visibility:getComputedStyle(chosenTarget).visibility})');console.log('STATE',JSON.stringify(state));
  if(mode==='visibility-hide'){assert.equal(state.connected,true);assert.ok(state.rects>0);assert.equal(state.visibility,'hidden')}
  assert.equal(state.count,1);assert.equal(state.out,'Odense');assert.ok(state.events.some(e=>e.trusted));assert.equal(r.ok,true);assert.equal(r.landed,true);assert.notEqual(r.maybe_landed,true);assert.notEqual(r.fallbackFired,true);
 });
 await check('1 control: replacement after press is still uncertain',async()=>{await open('replace');const r=await call('click',{selector:'#target'});assert.equal(r.landed,null);assert.equal(r.maybe_landed,true)});
 await check('1 control: overlay after press is still uncertain',async()=>{
  await open('overlay');const r=await call('click',{selector:'#target'});assert.notEqual(r.landed,true);assert.equal(await page('foreign'),0);
 });
 await check('1 control: removal before press is not success',async()=>{await open('hover-remove');const r=await call('click',{selector:'#target'});assert.notEqual(r.landed,true);assert.equal(await page('count'),0)});
 await check('1 control: ordinary click happens once',async()=>{await open();const r=await call('click',{selector:'#target'});assert.equal(r.ok,true);assert.equal(await page('count'),1)});
 await check('2 self-refresh note agrees with the observed URL',async()=>{
  await open('refresh');const r=await call('click',{selector:'#target'});const url=await worker(`chrome.tabs.get(${tab}).then(t=>t.url)`);console.log('STATE URL',url);
  assert.equal(url,base+'/after');assert.notEqual(r.landed,true);assert.equal(r.maybe_landed,true);assert.doesNotMatch(r.note||'',/address had not changed|same address/i);assert.match(r.note||'',/address|document/i);
 });
 for(const selector of ['#label','label:text(Choose item)','text=Choose item']) await check('3 background label '+selector,async()=>{
  await open('normal');const front=await worker('chrome.tabs.create({url:"about:blank",active:true}).then(t=>t.id)');tabs.push(front);
  assert.equal(await page('document.visibilityState'),'hidden');const r=await call('click',{selector});const state=await page('({checked:check.checked,count,visibility:document.visibilityState})');console.log('STATE',JSON.stringify(state));
  assert.equal(state.checked,true);assert.equal(state.count,1);assert.equal(state.visibility,'hidden');assert.equal(r.ok,true);assert.equal(r.landed,true);assert.doesNotMatch(r.error||'',/CDP did not respond/);
 });
 await check('4 control: coordinate click inside the page happens once',async()=>{await open();const point=await page('(()=>{const r=target.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()');const r=await call('click_xy',point);assert.equal(r.ok,true);assert.equal(await page('count'),1)});
 for(const point of [{x:5000,y:5000},{x:-1,y:20},{x:20,y:-1}])await check('4 outside '+JSON.stringify(point),async()=>{
  await open();const r=await call('click_xy',point);assert.equal(r.ok,false);assert.equal(r.landed,false);assert.equal(await page('count'),0);assert.match(r.note||'',/outside|no element/i);assert.match(r.note||'',/CSS|viewport/i);
 });
 // Close the real tab at a deterministic boundary; no Chrome API/error is faked.
 // The wrapper calls the original function after the real tabs.remove has finished.
 for(const method of ['click','click_xy'])await check('5 tab closes before debugger attach: '+method,async()=>{
  await open();await worker(`globalThis.__originalClick104=debuggerClick;debuggerClick=async function(id,...args){debuggerClick=globalThis.__originalClick104;await chrome.tabs.remove(id);return debuggerClick(id,...args)}`);
  try {const r=await call(method,method==='click'?{selector:'#target'}:{x:50,y:120});assert.equal(r.ok,false);assert.equal(r.error,'tab-closed');assert.equal(r.landed,false);assert.equal(r.maybe_landed,false);assert.match(r.note||'',/closed/i);assert.doesNotMatch(JSON.stringify(r),/Debugger attach failed|restart Chrome/)}
  finally {await worker('debuggerClick=globalThis.__originalClick104;delete globalThis.__originalClick104')}
 });
 for(const method of ['click','click_xy'])await check('5 tab closes after press: '+method,async()=>{
  await open();const point=await page('(()=>{const r=target.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()');
  await worker(`globalThis.__originalSend104=dispatchTaalmodigt;dispatchTaalmodigt=async function(id,p){const r=await globalThis.__originalSend104(id,p);if(p.type==='mousePressed')await chrome.tabs.remove(id);return r}`);
  try {const r=await call(method,method==='click'?{selector:'#target'}:point);assert.equal(r.ok,false);assert.equal(r.error,'tab-closed');assert.equal(r.landed,null);assert.equal(r.maybe_landed,true);assert.match(r.note||'',/closed/i);assert.match(r.note||'',/before clicking again|not repeated/i);assert.doesNotMatch(JSON.stringify(r),/Debugger attach failed|restart Chrome/)}
  finally {await worker('dispatchTaalmodigt=globalThis.__originalSend104;delete globalThis.__originalSend104')}
 });
} catch(e){fails++;console.log('HARNESS ERROR',e.stack)}
finally {
 await worker(`Promise.all(${JSON.stringify(tabs)}.map(id=>chrome.tabs.remove(id).catch(()=>{})))`).catch(()=>{});
 await server.stop();web.closeAllConnections();await new Promise(r=>web.close(r));
}
console.log(`RESULT ${passes} passed, ${fails} failed`);process.exit(fails?1:0);
