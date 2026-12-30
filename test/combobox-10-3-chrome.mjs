import './combobox-10-3-spejl.mjs';
// Run from kode/: node scripts/flow-isoleret.mjs --koer test/combobox-10-3-chrome.mjs
// Real MCP calls, real Chrome, page state independent of the tool's answer.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { lavChromeSele, startMcpServer, kraevParret } from './flow/parring-chrome.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
assert.ok(process.env.FLOW_CDP_PORT && process.env.BROWSER_MCP_EXTENSION_ID, 'use flow-isoleret');
const sele = lavChromeSele({ cdpPort: Number(process.env.FLOW_CDP_PORT), udvidelsesId: process.env.BROWSER_MCP_EXTENSION_ID,
  WebSocket: createRequire(root + 'mcp-server/index.js')('ws') });
const html = `<!doctype html><meta charset="utf-8"><title>10.3 fixture</title>
<style>input,button{margin:12px;padding:8px} [role=option]{padding:10px} [hidden]{display:none!important}</style>
<div id="widget"><label for="city">Destination</label><input id="city" role="combobox" aria-controls="popup"><input id="other" value="KEEP">
</div><div id="popup" hidden><input id="search" hidden><div id="options" role="listbox"></div></div>
<label for="native">Native city</label><select id="native"><option>Oslo</option><option>Ribe</option></select>
<button id="double">Double target</button><div id="chips"></div>
<script>
window.shown=0;document.addEventListener('visibilitychange',()=>{if(!document.hidden)window.shown++;});window.cfg={};window.chosen=null;window.doubles=0;window.events=[];
const city=document.querySelector('#city'), other=document.querySelector('#other'), popup=document.querySelector('#popup'), search=document.querySelector('#search'), options=document.querySelector('#options');
function draw(e){
  if(cfg.moveOnClear && e.target.value==='') other.focus();
  if(cfg.none){options.replaceChildren();return;}
  options.replaceChildren();
  for(const name of (cfg.names||['Copenhagen','Oslo'])){
    const o=document.createElement('div');o.role='option';o.textContent=name;
    o.onmousedown=()=>{events.push('option');popup.hidden=true;if(cfg.closeOnly)return;
      window.chosen=name;
      if(cfg.chip){const c=document.createElement('span');c.dataset.chip='1';c.textContent=name;city.parentElement.insertBefore(c, city);city.value='';}
      else (cfg.ownSearch?search:city).value=name;
    };options.append(o);
  }
}
city.onclick=()=>{events.push('open');popup.hidden=false;search.hidden=!cfg.ownSearch;
  if(cfg.ownSearch)search.focus();if(cfg.moveOnClick)other.focus();};
city.oninput=draw;search.oninput=draw;
document.querySelector('#double').ondblclick=()=>{window.doubles++;};
window.reset=(c)=>{cfg=c;chosen=null;doubles=0;events=[];city.value=c.initial||'';other.value='KEEP';popup.hidden=true;search.hidden=true;search.value='';options.replaceChildren();document.querySelectorAll('[data-chip]').forEach(x=>x.remove());city.blur();};
</script>`;
const web=createServer((q,s)=>{s.writeHead(200,{'content-type':'text/html'});s.end(html);});
await new Promise(r=>web.listen(22025,'127.0.0.1',r));
const srv=startMcpServer({index:root+'mcp-server/index.js',cwd:root,env:process.env});
const call=async(name,args={})=>kraevParret('10.3',await srv.kald(name,args,45000));
const sw=expr=>sele.medTjenesten(s=>s.evaluer(expr,45000));
let tab, cover, fails=0, total=0;
const page=expr=>sw(`debuggerEval(${tab},${JSON.stringify(expr)})`);
const state=()=>page(`({value:city.value,other:other.value,search:search.value,chosen,events,doubles,visibility:document.visibilityState,marks:document.querySelectorAll('[data-bmcp-combo],[data-bmcp-combo-field],[data-bmcp-opt]').length})`);
async function setup(cfg={},hidden=false){
  await sw(`chrome.tabs.update(${tab},{active:true})`);
  await page(`reset(${JSON.stringify(cfg)})`);
  if(hidden)await sw(`chrome.tabs.update(${cover},{active:true})`);
  assert.equal(await page('document.visibilityState'),hidden?'hidden':'visible','fixture visibility');
  await page('window.shown=0');
}
const combo=(selector,value,extra={})=>call('browser_set_combobox',{selector,value,wait_ms:300,...extra});
async function check(name,fn){total++;try{await fn();console.log('PASS '+name);}catch(e){fails++;console.log('FAIL '+name+' :: '+e.message);}}
function selected(r,s,value){assert.equal(r.isError,false,JSON.stringify(r));assert.equal(r.data?.ok,true,JSON.stringify(r));assert.equal(s.chosen,value,JSON.stringify(s));}
try{
  const nav=await call('browser_navigate',{url:'http://127.0.0.1:22025/',new_tab:true});
  tab=nav.data?.tab_id;assert.ok(Number.isInteger(tab),JSON.stringify(nav));
  cover=await sw(`chrome.tabs.create({url:'about:blank',active:false}).then(t=>t.id)`);
  await call('browser_switch_tab',{tab_id:tab});
  // Force the label fallback: tag=label bypasses the initial visible-select scan.
  // The label stays visible while its associated select is hidden.
  for(const style of ['visibility:hidden', 'visibility:collapse', 'display:none', '', 'opacity:0'])await check('selectVaelger !ses(s) label fallback '+(style||'visible'),async()=>{
    await setup();
    await page(`document.querySelector('#native').style.cssText=${JSON.stringify(style)}`);
    const r=await sw(`selectVaelger(${tab},'label:text(Native city)')`);
    const marks=await page(`document.querySelectorAll('#native[data-bmcp-fil-sel]').length`);
    console.log(JSON.stringify({style,r,marks}));
    try {
      if(style && style!=='opacity:0') { assert.equal(r.css,null);assert.equal(marks,0,'hidden select must never be marked'); }
      else { assert.ok(r.css);assert.equal(marks,1,'visible select must be usable'); }
    } finally { await sw(`fjernFilMaerke(${tab},${JSON.stringify(r)})`); }
    assert.equal(await page(`document.querySelector('#native').value`),'Oslo');
  });
  for(const selector of ['text=Destination','label:text(Destination)'])await check('F1 '+selector,async()=>{
    await setup();const r=await combo(selector,'Copenhagen'),s=await state();console.log(JSON.stringify({r,s}));selected(r,s,'Copenhagen');assert.equal(s.other,'KEEP');assert.equal(s.marks,0);
  });
  for(const hidden of [false,true])await check('F2 combobox '+(hidden?'hidden':'visible'),async()=>{
    await setup({},hidden);const r=await combo('#city','Copenhagen'),s=await state();console.log(JSON.stringify({r,s}));selected(r,s,'Copenhagen');assert.equal(s.visibility,hidden?'hidden':'visible');assert.equal(await page('window.shown'),0,'tab must never come to front');assert.equal(s.events.filter(x=>x==='open').length,1);assert.equal(s.events.filter(x=>x==='option').length,1);
  });
  await check('F2 double_click hidden gives structured answer',async()=>{
    await setup({},true);const r=await call('browser_double_click',{selector:'#double'}),s=await state();console.log(JSON.stringify({r,s}));
    assert.ok(r.data,'structured response');assert.doesNotMatch(JSON.stringify(r),/CDP did not respond|Uncaught/);
    if(r.data.ok){assert.equal(s.doubles,1);assert.equal(r.data.double_clicked,true);}else{assert.equal(s.doubles,0);assert.equal(r.data.sent,false);assert.ok(r.data.note);}
    assert.equal(s.visibility,'hidden');assert.equal(await page('window.shown'),0,'tab must never come to front');
  });
  for(const cfg of [{moveOnClick:true},{moveOnClick:true,initial:'OLD'},{moveOnClear:true,initial:'OLD'}])await check('F3 focus move '+JSON.stringify(cfg),async()=>{
    await setup(cfg);const r=await combo('#city','Copenhagen'),s=await state();console.log(JSON.stringify({r,s}));
    assert.equal(s.other,'KEEP','unrelated field must not change');assert.equal(r.data?.ok,false);assert.equal(r.data.results[0].error,'focus-moved');
    if(cfg.moveOnClick)assert.equal(s.value,cfg.initial||'','do not clear before checking focus');
  });
  await check('F3 legitimate search field in controlled popup',async()=>{
    await setup({ownSearch:true});const r=await combo('#city','Copenhagen'),s=await state();console.log(JSON.stringify({r,s}));selected(r,s,'Copenhagen');assert.equal(s.search,'Copenhagen');assert.equal(s.other,'KEEP');
  });
  for(const value of ['Ribe','NotInList'])await check('F4 no options reports field_text '+value,async()=>{
    await setup({none:true});const r=await combo('#city',value),s=await state();console.log(JSON.stringify({r,s}));
    assert.equal(r.data?.ok,false);assert.equal(r.data.results[0].error,'no-options-rendered');assert.equal(r.data.results[0].field_text,s.value);assert.equal(s.value,value.slice(0,4));
  });
  await check('F1 text selector no options is still structured',async()=>{
    await setup({none:true});const r=await combo('text=Destination','Ribe'),s=await state();console.log(JSON.stringify({r,s}));
    assert.equal(r.isError,false);assert.equal(r.data?.results[0].error,'no-options-rendered');assert.equal(r.data.results[0].field_text,'Ribe');assert.equal(s.marks,0);
  });
  await check('F1 invalid CSS gives invalid-selector',async()=>{
    await setup();const r=await combo('input[','Copenhagen'),s=await state();console.log(JSON.stringify({r,s}));
    assert.equal(r.isError,false);assert.equal(r.data?.error,'invalid-selector');assert.deepEqual(s.events,[]);assert.equal(s.value,'');
  });
  for(const hidden of [false,true])await check('F3 multi with owned search '+hidden,async()=>{
    await setup({ownSearch:true,names:['Copenhagen','Aarhus']},hidden);const r=await combo('#city',undefined,{values:['Copenhagen','Aarhus'],multi:true}),s=await state();console.log(JSON.stringify({r,s}));
    // Include both requested options. Setup uses names explicitly below.
    assert.equal(r.data?.ok,true);assert.equal(r.data.results.length,2);assert.equal(s.chosen,'Aarhus');assert.equal(s.other,'KEEP');assert.equal(s.marks,0);
  });
  await check('F5 short real selection without extra proof is unverified',async()=>{
    await setup({names:['Oslo']});const r=await combo('#city','Oslo'),s=await state();console.log(JSON.stringify({r,s}));
    assert.equal(s.chosen,'Oslo');assert.equal(r.data?.unverified,true);assert.equal(r.data.results[0].verified,false);
  });
  await check('F5 short selection with new chip is proven',async()=>{
    await setup({names:['Oslo'],chip:true});const r=await combo('#city','Oslo'),s=await state();console.log(JSON.stringify({r,s}));
    selected(r,s,'Oslo');assert.notEqual(r.data?.unverified,true);assert.notEqual(r.data.results[0].verified,false);
  });
  for(const value of ['A','Oslo','Male'])await check('F5 closing is not proof '+value,async()=>{
    await setup({names:[value],closeOnly:true});const r=await combo('#city',value),s=await state();console.log(JSON.stringify({r,s}));
    assert.equal(s.chosen,null);assert.equal(s.value,value);assert.ok(r.data?.ok===false || (r.data?.unverified===true && r.data.results[0].verified===false),'must not claim a proven choice: '+JSON.stringify(r));
  });
  await check('double_click visible still delivers exactly once',async()=>{
    await setup();const r=await call('browser_double_click',{selector:'#double'}),s=await state();console.log(JSON.stringify({r,s}));assert.equal(r.data?.ok,true);assert.equal(r.data.double_clicked,true);assert.equal(s.doubles,1);
  });
}finally{
  if(cover)await sw(`chrome.tabs.remove(${cover})`).catch(()=>{});
  await srv.stop();await new Promise(r=>web.close(r));
}
console.log(`10.3 CHROME: ${total-fails}/${total} passed`);
process.exit(fails?1:0);
