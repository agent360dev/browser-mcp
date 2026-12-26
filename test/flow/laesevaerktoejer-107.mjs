#!/usr/bin/env node
// Copy to test/flow/laesevaerktoejer-107.mjs. Run through scripts/flow-isoleret.mjs.
import '../spejl-107.mjs';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { lavChromeSele, startMcpServer } from './parring-chrome.mjs';
const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
assert.ok(process.env.FLOW_CDP_PORT && process.env.BROWSER_MCP_EXTENSION_ID, 'Run in isolated Chrome');
const side = `<!doctype html><meta charset="utf-8"><title>Readers 10.7</title>
<style>input,[contenteditable]{display:block;width:220px;min-height:28px;margin:6px}#list{height:130px;overflow:auto;width:300px}.row{height:40px}iframe{height:70px;width:200px}</style>
<input id="s" aria-label="Light field" value="light untouched"><div id="host"></div><div id="nested"></div><div id="uniqueHost"></div>
<div id="rich" contenteditable="true" aria-label="Rich note"><b>old</b> text</div>
<span id="labelOne">Labelled</span> <span id="labelTwo">note</span><div id="labelled" contenteditable="plaintext-only" aria-labelledby="labelOne labelTwo">old label</div>
<div id="list"></div><iframe id="one" srcdoc="<p>First frame</p>"></iframe><iframe id="two" srcdoc="<p>Second frame</p>"></iframe>
<script>
host.attachShadow({mode:'open'}).innerHTML='<label>Shadow field<input id="s" value="old shadow"></label>';
nested.attachShadow({mode:'open'}).innerHTML='<section id="inside"></section>';
nested.shadowRoot.querySelector('section').attachShadow({mode:'open'}).innerHTML='<input id="s" aria-label="Nested field" value="old nested">';
uniqueHost.attachShadow({mode:'open'}).innerHTML='<input id="unique" aria-label="Unique field" value="old unique">';
list.innerHTML=Array.from({length:18},(_,i)=>'<div class="row">Row '+i+'</div>').join('');
</script>`;
const web = createServer((q,s)=>{s.writeHead(200,{'content-type':'text/html; charset=utf-8'});s.end(side);});
await new Promise(r=>web.listen(22065,'127.0.0.1',r));
const work = mkdtempSync(join(tmpdir(),'readers-107-'));
const srv = startMcpServer({index:join(root,'mcp-server/index.js'),cwd:work,env:process.env});
const sele = lavChromeSele({cdpPort:Number(process.env.FLOW_CDP_PORT),udvidelsesId:process.env.BROWSER_MCP_EXTENSION_ID,WebSocket:createRequire(join(root,'mcp-server/index.js'))('ws')});
let tab;
let failed=0, passed=0;
const wait = ms=>new Promise(r=>setTimeout(r,ms));
async function call(name,args={}) {
  const r=await srv.kald('browser_'+name,args);
  console.log('CALL',name,JSON.stringify(args),r.tekst);
  return r.data ?? {error:r.tekst};
}
function good(r) { assert.ok(r && r.ok!==false && !r.error,JSON.stringify(r)); }
async function page(expression) {
  return sele.medTjenesten(s=>s.evaluer(`chrome.debugger.sendCommand({tabId:${tab}},'Runtime.evaluate',{expression:${JSON.stringify(expression)},returnByValue:true,awaitPromise:true}).then(r=>{if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value})`));
}
async function check(name,fn) {
  try {await fn();passed++;console.log('PASS',name);}
  catch(e) {failed++;console.log('FAIL',name,e.stack);}
}
try {
  const expected = readFileSync(join(process.env.BMCP_UDVIDELSE_MAPPE, 'background.js'), 'utf8');
  assert.equal(expected, readFileSync(join(root, 'extension/background.js'), 'utf8'), 'Isolated background differs from the measured source');
  for (const name of ['snapshotSide', 'klikMaal', 'dispatchMetode', 'konsolLinje']) {
    const actual = await sele.medTjenesten(s => s.evaluer(name + '.toString()'));
    assert.ok(expected.includes(actual), 'Wrong extension loaded: ' + name);
  }
  console.log('CALIBRATION: running functions match the isolated extension copy');
  const nav=await call('navigate',{url:'http://127.0.0.1:22065/',new_tab:true});good(nav);tab=nav.tab_id;assert.ok(Number.isInteger(tab));
  good(await call('switch_tab',{tab_id:tab}));
  await sele.medTjenesten(s=>s.evaluer(`debuggerAttach(${tab}).then(()=>true)`));
  await check('F1 snapshot selectors fill the intended shadow fields, including duplicate ids',async()=>{
    const snap=await call('snapshot');good(snap);
    for(const [name,value,expression] of [
      ['Unique field','unique replaced',`uniqueHost.shadowRoot.querySelector('input').value`],
      ['Shadow field','shadow replaced',`host.shadowRoot.querySelector('input').value`],
      ['Nested field','nested replaced',`nested.shadowRoot.querySelector('section').shadowRoot.querySelector('input').value`]]) {
      await check('F1 '+name,async()=>{
        const e=snap.elements.find(e=>e.name===name);assert.ok(e?.selector,JSON.stringify(e));
        good(await call('fill',{selector:e.selector,value}));
        assert.equal(await page(expression),value);
        assert.equal(await page(`document.querySelector('#s').value`),'light untouched');
      });
    }
  });
  await check('F1 scoped snapshot keeps a usable selector for a unique shadow field',async()=>{
    const snap=await call('snapshot',{selector:'#uniqueHost'});good(snap);
    const field=snap.elements.find(e=>e.name==='Unique field');assert.ok(field?.selector,JSON.stringify(field));
    good(await call('fill',{selector:field.selector,value:'scoped replacement'}));
    assert.equal(await page(`uniqueHost.shadowRoot.querySelector('input').value`),'scoped replacement');
    assert.equal(await page(`document.querySelector('#s').value`),'light untouched');
  });
  for(const [name,id] of [['Rich note','rich'],['Labelled note','labelled']]) await check('F2 text selector '+name,async()=>{
    good(await call('fill',{selector:'text='+name,value:'replacement '+id}));
    assert.equal(await page(`document.getElementById('${id}').innerText`),'replacement '+id);
  });
  let survivorIndex;
  await check('F3 removed frame index never executes in its successor',async()=>{
    const before=await call('list_frames');assert.equal(before.frames.length,3);
    const old=before.frames.find(f=>f.frame_id!==0);assert.ok(old);survivorIndex=before.frames.at(-1).index;
    const original=await call('select_frame',{frame_index:old.index,code:'document.body.innerText'});good(original);
    await page(`document.getElementById('one').remove();true`);await wait(150);
    const r=await call('select_frame',{frame_index:old.index,code:'(() => { window.wrongFrame=true; return document.body.innerText; })()'});
    assert.equal(await page(`document.getElementById('two').contentWindow.wrongFrame===true`),false,'Code ran in the other frame');
    assert.equal(r.sent,false,JSON.stringify(r));assert.equal(r.error,'frame-list-stale',JSON.stringify(r));assert.match(r.note,/browser_list_frames/);
  });
  await check('F3 unchanged survivor keeps its listed index after an earlier frame disappears',async()=>{
    const r=await call('select_frame',{frame_index:survivorIndex,code:'(() => { window.survived=73; return document.body.innerText; })()'});good(r);
    assert.equal(await page(`document.getElementById('two').contentWindow.survived`),73);
  });
  await check('F3 refreshed list and unchanged frame remain usable',async()=>{
    const fresh=await call('list_frames');const f=fresh.frames.find(f=>f.frame_id!==0);assert.ok(f);
    const r=await call('select_frame',{frame_index:f.index,code:'(() => { window.correctFrame=42; return document.body.innerText; })()'});good(r);
    assert.equal(await page(`document.getElementById('two').contentWindow.correctFrame`),42);
  });
  await check('F3 same frame and URL with a new document invalidates the old index',async()=>{
    const before=await call('list_frames');const f=before.frames.find(f=>f.frame_id!==0);
    await page(`new Promise(resolve=>{two.onload=()=>resolve(true);two.srcdoc='<p>Replacement document</p>';})`);
    const r=await call('select_frame',{frame_index:f.index,code:'(window.wrongDocument=true)'});
    assert.equal(await page('two.contentWindow.wrongDocument===true'),false);
    assert.equal(r.sent,false,JSON.stringify(r));assert.equal(r.error,'frame-list-stale',JSON.stringify(r));assert.match(r.note,/browser_list_frames/);
    await page(`two.contentWindow.readHits=0;Object.defineProperty(two.contentDocument.body,'innerText',{get(){two.contentWindow.readHits++;return 'NEW DOCUMENT MUST NOT BE READ';},configurable:true});true`);
    const read=await call('select_frame',{frame_index:f.index});
    assert.equal(await page('two.contentWindow.readHits'),0,'Stale index read the new document');
    assert.equal(read.sent,false,JSON.stringify(read));assert.equal(read.error,'frame-list-stale');assert.match(read.note,/browser_list_frames/);
    assert.ok(!JSON.stringify(read).includes('NEW DOCUMENT MUST NOT BE READ'));
    const fresh=await call('list_frames');const now=fresh.frames.find(candidate=>candidate.frame_id===f.frame_id);assert.ok(now);
    good(await call('select_frame',{frame_index:now.index,code:'(window.rightDocument=true)'}));
    assert.equal(await page('two.contentWindow.rightDocument'),true);
  });
  for(const start of [0,160]) await check('F4 inner list restores start '+start,async()=>{
    await page(`list.scrollIntoView();list.scrollTop=${start};true`);
    const r=await call('extract_list',{selector:'.row',container:'#list',wait_ms:100,stable_rounds:2});good(r);
    assert.equal(r.count,18);assert.equal(r.reached_end,true);
    assert.equal(await page('list.scrollTop'),start);
  });
  await check('F4 whole-page scroll restores zero and a nonzero start',async()=>{
    await page(`document.body.innerHTML='<main>'+Array.from({length:22},(_,i)=>'<p class="windowRow" style="height:45px">Page row '+i+'</p>').join('')+'</main>';true`);
    for(const start of [0,100]) {
      await page(`window.scrollTo(0,${start});true`);
      const r=await call('extract_list',{selector:'.windowRow',wait_ms:100,stable_rounds:2});good(r);
      assert.equal(r.count,22);assert.equal(r.reached_end,true);assert.equal(await page('window.scrollY'),start);
    }
  });
  await check('F4 truncated extraction restores its initial position',async()=>{
    await page('window.scrollTo(0,0);true');
    const r=await call('extract_list',{selector:'.windowRow',max_rows:3,wait_ms:100});good(r);
    assert.equal(r.count,3);assert.equal(r.truncated,true);assert.equal(await page('window.scrollY'),0);
  });
  await page(`document.body.innerHTML='<div id="rich" aria-label="Rich note">Node content</div>';true`);
  await page(`console.clear();const circular={answer:42};circular.self=circular;console.log('MAP_MARK',new Map([['alpha',17],['beta',{answer:42}]]));console.log('SET_MARK',new Set([7,'member']));console.log('CYCLE_MARK',circular);console.log('NODE_MARK',document.getElementById('rich'));console.log('PLAIN_MARK',{status:500},[1,2]);window.getterHits=0;console.log('GETTER_MARK',{safe:23,get surprise(){window.getterHits++;return 456;}});const sparse=[];sparse[99999]='tail';console.log('SPARSE_MARK',sparse);true`);
  const logs=await call('console_logs',{count:30});
  for(const [mark,parts] of [['MAP_MARK',['alpha','17','beta','42']],['SET_MARK',['7','member']],['CYCLE_MARK',['answer','42','Circular']],['NODE_MARK',['div','rich','Rich note']],['PLAIN_MARK',['status','500','1','2']],['GETTER_MARK',['safe','23','Getter']]]) await check('F5 '+mark,async()=>{
    const text=logs.logs?.find(l=>l.text.includes(mark))?.text;assert.ok(text,JSON.stringify(logs));
    for(const part of parts)assert.ok(text.includes(part),`${mark}: missing ${part} in ${text}`);
    assert.ok(text.length<=2001,'Console output is bounded');
  });
  await check('F5 getters are not invoked and sparse arrays are bounded',async()=>{
    assert.equal(await page('window.getterHits'),0);
    const sparse=logs.logs?.find(l=>l.text.includes('SPARSE_MARK'))?.text;
    assert.ok(sparse && sparse.length<=2001,JSON.stringify(sparse));assert.ok(sparse.includes('…'),sparse);
  });
  await check('F1 ambiguous shadow names do not produce a misleading selector',async()=>{
    await page(`document.body.innerHTML='<section id="scope"><div id="a"></div></section><div id="b"></div>';for(const id of ['a','b'])document.getElementById(id).attachShadow({mode:'open'}).innerHTML='<input aria-label="Twin field">';true`);
    for (const selector of ['#a','#scope']) {
      const r=await call('snapshot',{selector});good(r);
      const f=r.elements.find(e=>e.name==='Twin field');assert.ok(f);assert.equal(f.selector,null,JSON.stringify(f));
    }
  });
} catch(e) {failed++;console.log('HARNESS ERROR',e.stack,srv.log);}
finally {
  if(tab)await call('close_tab',{tab_id:tab}).catch(()=>{});
  await srv.stop();await new Promise(r=>web.close(r));rmSync(work,{recursive:true,force:true});
}
console.log(`RESULT: ${passed} passed, ${failed} failed`);
process.exit(failed?1:0);
