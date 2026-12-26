#!/usr/bin/env node
// Real Chrome, real extension dispatch. CDP is used only for fixtures and inspection.
// node scripts/flow-isoleret.mjs --koer test/flow/fill-maal-10-2.mjs
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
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
// The probe page takes the port just above the isolated range that flow-isoleret.mjs was given.
const port = Number(process.env.BROWSER_MCP_MAX_PORT);
await new Promise((ok, no) => { web.once('error', no); web.listen(port+1, '127.0.0.1', ok); });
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
  await test('0 both extension folders are byte-identical', async () => {
    const root=fileURLToPath(new URL('../../',import.meta.url));
    const files=dir=>readdirSync(join(root,dir),{recursive:true}).map(String).filter(f=>statSync(join(root,dir,f)).isFile()).sort();
    assert.deepEqual(files('mcp-server/extension'),files('extension'));
    for(const f of files('extension')) assert.ok(readFileSync(join(root,'extension',f)).equals(readFileSync(join(root,'mcp-server/extension',f))),'the two folders differ: '+f);
  });
  for (const boxTag of ['div','section']) for (const selector of ['#wanted','text=Target']) {
    await test('1 J3 noneditable ancestor ' + boxTag + ' ' + selector, async () => {
      await fixture(`<${boxTag} id="box" role="${boxTag==='div'?'dialog':'group'}" tabindex="-1"><label for="wanted">Target</label><input id="wanted" value="KEEP"></${boxTag}>`, "wanted.onfocus=()=>box.focus();");
      const r=await fill(selector); const after=await page('({value:wanted.value,events})');
      console.log('  after',JSON.stringify(after)); rejects(r); assert.equal(after.value,'KEEP'); assert.deepEqual(after.events,[]);
    });
  }
  await test('2 repeated focus dialog must not advise an automatic fill loop', async () => {
    await fixture('<input id="wanted">', "window.focusCount=0; wanted.onfocus=()=>{console.log('fill-probe-focus',++focusCount,wanted.value);alert('focus every time')};",true);
    assert.equal(await page('document.hasFocus()'),false,'fixture must start unfocused');
    // Observe values at every focus, including when a native dialog holds all page reads.
    await sw(`globalThis.focusTrace=[];chrome.debugger.onEvent.addListener((s,m,p)=>{if(s.tabId===${tab} && m==='Runtime.consoleAPICalled' && p.args[0]?.value==='fill-probe-focus')focusTrace.push(p.args.map(a=>a.value));});cdpSend(${tab},'Runtime.enable')`);
    const start=Date.now(); const r=await fill('#wanted');
    assert.equal(r.error,'dialog-open'); assert.equal(r.sent,false); assert.equal(r.maybe_landed,undefined);
    assert.ok(Date.now()-start<3000,'focus dialog must answer promptly');
    assert.match(r.note,/Do not repeat fill automatically/,'must not send the agent into a fill/accept loop');
    assert.match(r.note,/if it opens again, ask the user/);
    assert.doesNotMatch(r.note,/Then fill the field again/);
    await call('handle_dialog',{action:'accept'}); await wait(300);
    const reopened=await sw(`Boolean(staaendeBoks(${tab}))`), trace=await sw('focusTrace');
    console.log('  after accept',JSON.stringify({reopened,trace}));
    assert.ok(trace.length>=1); assert.ok(trace.every(row=>row[2]===''),'text was sent after the refusal');
    if(!reopened) assert.equal(await page('wanted.value'),'');
    // No retry: some pages/Chrome focus sequences reopen the dialog on accept alone.
  });
  for (const style of ['visibility:hidden','position:absolute;left:-10000px','width:1px;height:1px;padding:0;border:0','width:0.5px;height:0.5px;padding:0;border:0']) {
    await test('4/7 replacement editor for hidden label control '+style,async()=>{
      await fixture(`<label for="hidden">Target</label><input id="hidden" style="${style}"><input id="editor" value="OLD">`,"document.querySelector('label').onclick=e=>{e.preventDefault();editor.focus()};");
      const size=await page('({width:hidden.getBoundingClientRect().width,height:hidden.getBoundingClientRect().height})');
      const r=await fill('text=Target'); const after=await page('({hidden:hidden.value,editor:editor.value})'); console.log('  size/after',JSON.stringify({size,after}));
      assert.equal(r.ok,true,JSON.stringify(r)); assert.equal(after.hidden,''); assert.equal(after.editor,'NEW');
    });
  }
  // A field that scrolling reaches is NOT hidden: the page must not get the text written into another field.
  const byClick="document.querySelector('label').onclick=e=>{e.preventDefault();other.focus()};", byFocus="wanted.onfocus=()=>other.focus();";
  const LABEL='<label for="wanted">Target</label><input id="other" value="OTHER">', FIELD='<input id="wanted" value="KEEP">', GAP='<div style="height:3000px"></div>';
  const BOX='width:300px;height:80px;overflow:auto;';
  for (const [where,body,script] of [
    ['3000px below, click moves',LABEL+GAP+FIELD,byClick],
    ['3000px below, focus moves',LABEL+GAP+FIELD,byFocus],
    ['3000px to the right',LABEL+'<div style="width:3500px;padding-left:3000px">'+FIELD+'</div>',byClick],
    ['above the screen',FIELD+GAP+LABEL,byClick+'scrollTo(0,99999);'],
    ['3000px to the left on a right-to-left page','<div style="width:3500px">'+LABEL+'<div style="padding-right:3000px">'+FIELD+'</div></div>',"document.documentElement.dir='rtl';"+byClick],
    ['below in a scroll box',LABEL+`<div id="box" style="${BOX}">`+GAP+FIELD+'</div>',byClick],
    ['above in a scroll box',LABEL+`<div id="box" style="${BOX}">`+FIELD+GAP+'</div>',byClick+'box.scrollTop=99999;'],
    ['left in a scroll box',LABEL+`<div id="box" style="${BOX}"><div style="width:3500px">`+FIELD+'</div></div>',byClick+'box.scrollLeft=99999;'],
    ['above in a reversed chat box',LABEL+`<div id="box" style="${BOX}display:flex;flex-direction:column-reverse"><div style="flex:none;height:3000px"></div><div style="flex:none">`+FIELD+'</div></div>',byClick],
    ['above in a nested scroll box',LABEL+`<div id="box" style="${BOX}"><div id="inner" style="${BOX}">`+FIELD+GAP+'</div>'+GAP+'</div>',byClick+'inner.scrollTop=99999;box.scrollTop=99999;'],
  ]) await test('4 reachable field '+where+' keeps the guard',async()=>{
    await fixture(body,script);
    const at=await page('(()=>{const r=wanted.getBoundingClientRect(),b=window.box&&box.getBoundingClientRect(),v=b||{left:0,top:0,right:innerWidth,bottom:innerHeight};return {r:[r.left,r.top],out:r.right<=v.left||r.bottom<=v.top||r.left>=v.right||r.top>=v.bottom}})()');
    assert.equal(at.out,true,'fixture: the field must start out of view '+JSON.stringify(at));
    const r=await fill('text=Target'); const after=await page('[wanted.value,other.value]'); console.log('  start/after',JSON.stringify({at,after}));
    rejects(r); assert.deepEqual(after,['KEEP','OTHER']);
  });
  const HIDDEN=(style)=>`<input id="hidden" style="${style}">`, EDITOR='<label for="hidden">Target</label><input id="editor" value="OLD">';
  const toEditor="document.querySelector('label').onclick=e=>{e.preventDefault();editor.focus()};";
  for (const [where,body,script] of [
    ['top:-9999px',EDITOR+HIDDEN('position:absolute;top:-9999px'),''],
    ['top:-9999px on a long page',EDITOR+HIDDEN('position:absolute;top:-9999px')+'<div style="height:20000px"></div>',''],
    ['left:-9999px in a scroll box',EDITOR+`<div style="${BOX}position:relative">`+HIDDEN('position:absolute;left:-9999px')+'</div>',''],
    ['top:-9999px in a scrolled box',EDITOR+`<div id="box" style="${BOX}position:relative">`+HIDDEN('position:absolute;top:-9999px')+GAP+'</div>','box.scrollTop=99999;'],
    ['left:9999px on a right-to-left page',EDITOR+HIDDEN('position:absolute;left:9999px'),"document.documentElement.dir='rtl';"],
    ['fixed below the screen',EDITOR+HIDDEN('position:fixed;top:9999px')+GAP,''],
  ]) await test('4 unreachable control '+where+' lets the editor take the text',async()=>{
    await fixture(body,toEditor+script);
    const r=await fill('text=Target'); const after=await page('[hidden.value,editor.value]'); console.log('  after',JSON.stringify(after));
    assert.equal(r.ok,true,JSON.stringify(r)); assert.deepEqual(after,['','NEW']);
  });
  await test('7 visible control just over one pixel must bind target',async()=>{
    await fixture('<label for="hidden">Target</label><input id="hidden" value="KEEP" style="width:1.1px;height:1.1px;padding:0;border:0"><input id="editor" value="OTHER">',"document.querySelector('label').onclick=e=>{e.preventDefault();editor.focus()};");
    const r=await fill('text=Target'); rejects(r); assert.deepEqual(await page('[hidden.value,editor.value]'),['KEEP','OTHER']);
  });
  await test('7 hidden control replaced by iframe editor',async()=>{
    await fixture('<label for="hidden">Target</label><input id="hidden" style="display:none"><iframe id="frame" srcdoc="<textarea id=editor>OLD</textarea>"></iframe>',"document.querySelector('label').onclick=e=>{e.preventDefault();frame.contentDocument.querySelector('textarea').focus()};");
    const r=await fill('text=Target'); const value=await page("frame.contentDocument.querySelector('textarea').value"); console.log('  frame value',value);
    assert.equal(r.ok,true,JSON.stringify(r)); assert.equal(value,'NEW');
  });
  await test('7 DOM rich iframe editor replaces old text',async()=>{
    await fixture('<label for="hidden">Target</label><input id="hidden" style="display:none"><iframe id="frame" srcdoc="<div id=editor contenteditable=true>OLD</div>"></iframe>',"document.querySelector('label').onclick=e=>{e.preventDefault();frame.contentDocument.querySelector('[contenteditable]').focus()};");
    const r=await fill('text=Target'); const value=await page("frame.contentDocument.querySelector('[contenteditable]').textContent"); console.log('  frame value',value);
    assert.equal(r.ok,true,JSON.stringify(r)); assert.equal(value,'NEW');
  });
  for(const kind of ['iframe','custom','closed-custom']) await test('5 old focused '+kind+' must not receive keys',async()=>{
    const target=kind==='iframe' ? '<iframe id="frame" srcdoc="<input id=old value=KEEP>"></iframe>' : '<x-editor id="frame"></x-editor>';
    await fixture('<label>Target</label>'+target,kind!=='iframe'?`window.oldRoot=frame.attachShadow({mode:'${kind==='custom'?'open':'closed'}'});oldRoot.innerHTML='<input id=old value=KEEP>'`:'');
    const access=kind==='iframe'?"frame.contentDocument.querySelector('input')":"oldRoot.querySelector('input')";
    await page(`${access}.focus(); document.querySelector('label').onmousedown=e=>e.preventDefault();`);
    const r=await fill('text=Target'); const value=await page(`${access}.value`); console.log('  old value',value);
    assert.equal(r.ok,false,JSON.stringify(r)); assert.equal(value,'KEEP');
  });
  for(const tag of ['input','textarea']) for(const delegates of [false,true]) await test('6 web component host selector '+tag+' delegatesFocus='+delegates,async()=>{
    await fixture('<x-editor id="host" tabindex="0"></x-editor>',`host.attachShadow({mode:'open',delegatesFocus:${delegates}}).innerHTML=${JSON.stringify(tag==='input'?'<div><input id=inner value=OLD></div>':'<div><textarea id=inner>OLD</textarea></div>')}; if(!${delegates})host.onfocus=()=>host.shadowRoot.querySelector('#inner').focus();`);
    const r=await fill('#host'); const value=await page("host.shadowRoot.querySelector('#inner').value"); console.log('  inner value',value);
    assert.equal(r.ok,true,JSON.stringify(r)); assert.equal(value,'NEW'); assert.equal(r.value,'NEW');
  });
  await test('8 editable ancestor remains allowed',async()=>{
    await fixture('<div id="editor" contenteditable="true"><p id="wanted">OLD</p></div>');
    await page('editor.focus()'); const r=await fill('#wanted'); assert.equal(r.ok,true,JSON.stringify(r)); assert.equal(await page('editor.innerText'),'NEW');
  });
  await test('8 editable ancestor remains allowed with text selector',async()=>{
    await fixture('<div id="editor" contenteditable="true"><p id="wanted">Target</p></div>');
    const r=await fill('text=Target'); assert.equal(r.ok,true,JSON.stringify(r)); assert.equal(await page('editor.innerText'),'NEW');
  });
  await test('8 dialog during rich editor focus reports and resumes safely',async()=>{
    await fixture('<div id="editor" contenteditable="true">OLD</div><input id="other" value="KEEP">',"editor.onfocus=()=>{alert('rich focus');other.focus()};");
    const start=Date.now(); const r=await fill('#editor'); assert.equal(r.error,'dialog-open',JSON.stringify(r)); assert.ok(Date.now()-start<3000,'rich dialog must answer promptly');
    await call('handle_dialog',{action:'accept'}); await wait(250);
    assert.deepEqual(await page('[editor.innerText,other.value]'),['OLD','KEEP']);
  });
  for (const phase of ['focus','delete','insert']) await test('7/8 rich editor '+phase+' dialog sends no later edit after accept',async()=>{
    await fixture('<div id="editor" contenteditable="true">OLD</div>',phase==='focus'?"editor.onfocus=()=>{editor.onfocus=null;alert('rich focus')}":`editor.oninput=e=>{if(e.inputType==='${phase==='delete'?'deleteContentBackward':'insertText'}'){editor.oninput=null;alert('rich ${phase}')}}`);
    const start=Date.now(); const r=await fill('#editor'); assert.equal(r.error,'dialog-open',JSON.stringify(r)); assert.ok(Date.now()-start<3000,'rich dialog must answer promptly');
    // sent tells the agent whether the field may have changed: not at focus, yes from the emptying on.
    assert.equal(r.sent,phase!=='focus',JSON.stringify(r)); assert.equal(r.maybe_landed,phase==='focus'?undefined:true);
    await call('handle_dialog',{action:'accept'}); await wait(300);
    const text=await page('editor.textContent'); console.log('  rich after accept',JSON.stringify(text));
    assert.equal(text,{focus:'OLD',delete:'',insert:'NEW'}[phase]);
  });
  for(const boundary of ['after clearing','during arming']) await test('3 dialog '+boundary+' does not wait for key evidence or send later keys',async()=>{
    await fixture('<label for="wanted">Target</label><input id="wanted" value="OLD">');
    // Force the reported boundary with a REAL alert. The second case defeats a pre-check-only fix.
    if(boundary==='after clearing') {
      await sw(`globalThis.savedRyd=rydFokusFelt; rydFokusFelt=async id=>{const r=await savedRyd(id); evalAttached(id,"alert('after clearing')").catch(()=>{}); while(!staaendeBoks(id))await new Promise(r=>setTimeout(r,5)); return r;}`);
    } else {
      await sw(`globalThis.savedInjection=indsproejt; indsproejt=async(...args)=>{const [o]=args;if(o.func.toString().includes('window.__bmcpTast') && o.args.length===2){evalAttached(o.target.tabId,"alert('during arming')").catch(()=>{});while(!staaendeBoks(o.target.tabId))await new Promise(r=>setTimeout(r,5));}return savedInjection(...args);}`);
    }
    let r, elapsed, failure;
    try {const start=Date.now();r=await fill('text=Target');elapsed=Date.now()-start;}
    catch(e){failure=e;}
    finally {await sw(boundary==='after clearing'?'rydFokusFelt=savedRyd':'indsproejt=savedInjection');}
    if(await sw(`Boolean(staaendeBoks(${tab}))`)) await call('handle_dialog',{action:'accept'});
    // A timed-out call may still be alive: observe after closing, not just while Chrome is paused.
    await wait(1000);
    const after=await page('({value:wanted.value,events})'); console.log('  after accept',JSON.stringify(after),'elapsed='+elapsed);
    if(failure) throw failure;
    assert.equal(r.error,'dialog-open',JSON.stringify(r));
    assert.equal(after.value,''); assert.equal(after.events.filter(e=>['N','E','W'].includes(e.key)).length,0);
    assert.ok(elapsed<3000,'dialog response took '+elapsed+' ms');
  });
  await test('8 typing-interrupted reports possible changes after a transport deadline',async()=>{
    await fixture('<label for="wanted">Target</label><input id="wanted" value="OLD">');
    // Fault injection at the transport boundary; clearing and dispatch are real Chrome paths.
    await sw(`globalThis.savedType=debuggerType;debuggerType=async()=>{throw cdpFristFejl('test transport deadline')}`);
    let r;try{r=await fill('text=Target');}finally{await sw('debuggerType=savedType');}
    assert.equal(r.error,'typing-interrupted',JSON.stringify(r)); assert.equal(r.maybe_landed,true);
    assert.equal(await page('wanted.value'),''); assert.match(r.note,/read it before/);
  });
  await test('7 no key follows a dialog during clearing even after accept',async()=>{
    await fixture('<label for="wanted">Target</label><input id="wanted" value="OLD">',"wanted.oninput=()=>{if(wanted.value==='')alert('clear')};");
    const r=await fill('text=Target'); assert.equal(r.error,'dialog-open',JSON.stringify(r));
    await call('handle_dialog',{action:'accept'}); await wait(300);
    const after=await page('({value:wanted.value,events})'); console.log('  after accept',JSON.stringify(after));
    assert.equal(after.value,''); assert.equal(after.events.filter(e=>['N','E','W'].includes(e.key)).length,0);
  });
} finally {
  for(const id of owned) await sw(`chrome.windows.remove(${id}).catch(()=>{})`).catch(()=>{});
  ws.close(); web.closeAllConnections(); web.close();
}
console.log(`FILL-10.2: ${passed} PASS, ${failed} FAIL`);
process.exitCode=failed?1:0;
