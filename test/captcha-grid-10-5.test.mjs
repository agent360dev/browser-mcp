import test, { beforeEach } from 'node:test';
import { assertMirrors } from './hjaelp/captcha-spejl-10-5.mjs';
beforeEach(assertMirrors);
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';

for (const source of ['extension/background.js', 'mcp-server/extension/background.js']) {
// Execute production page expressions, not canned responses matched to their source.
function harness({ x=20, y=0, width=328, height=430, viewportWidth=800, viewportHeight=600,
  visibility='visible', covered=false, failure=null, dialog=null, afterRelease=null, afterMove=null, random=0.5 }={}) {
  const u=indlaesUdvidelse({kilde:source}); const events=[]; const hits=[]; let detached=0; let releases=0; let moves=0; const counts={};
  const rect={x,y,width,height,left:x,top:y,right:x+width,bottom:y+height};
  const frame={getBoundingClientRect:()=>({...rect})};
  const document={ visibilityState:visibility, querySelector:()=>frame,
    elementFromPoint:(px,py)=> !covered && px>=0 && py>=0 && px<viewportWidth && py<viewportHeight &&
      px>=rect.left && px<rect.right && py>=rect.top && py<rect.bottom ? frame : null };
  const page={document,innerWidth:viewportWidth,innerHeight:viewportHeight,JSON,Math,Number};
  const send=async (_id,method,p)=>{
    if(method==='Runtime.evaluate') return {result:{value:vm.runInNewContext(p.expression,page)}};
    assert.equal(method,'Input.dispatchMouseEvent'); events.push({...p});
    counts[p.type]=(counts[p.type]||0)+1;
    const fail=failure?.type===p.type && counts[p.type]===(failure.at||1);
    if(p.type==='mouseMoved') afterMove?.({document,rect,moves:++moves,cover:()=>{covered=true}});
    if(fail && failure.when==='before') throw new Error('CDP timeout before acknowledgement');
    if(p.type==='mouseReleased') {
      releases++;
      if(document.visibilityState==='visible' && document.elementFromPoint(p.x,p.y)===frame) {
        const size=(rect.width-28)/3;
        const row=Math.floor((p.y-rect.y-100)/size),col=Math.floor((p.x-rect.x-14)/size);
        if(row>=0 && row<3 && col>=0 && col<3) hits.push(row*3+col);
      }
      afterRelease?.({document,rect,releases});
    }
    if(fail && failure.when==='after') throw new Error('CDP timeout after dispatch');
    if(dialog===p.type) return {__dialogBlokerede:true};
    return {};
  };
  u.ctx.debuggerAttach=async()=>{}; u.ctx.debuggerDetach=async()=>{detached++};
  u.ctx.cdpSend=send; u.ctx.dispatchTaalmodigt=(_id,p)=>send(_id,'Input.dispatchMouseEvent',p);
  u.ctx.setTimeout=callback=>{callback();return 0};
  vm.runInContext(`Math.random=()=>${random}`,u.ctx);
  return {events,hits,document,rect,detached:()=>detached,
    run:async(cells=[0],grid=3)=>JSON.parse(JSON.stringify(await u.hent('clickCaptchaGridCells')(1,cells,grid)))};
}

test(source + ': ' + 'visible cells retain order, coordinates and real dispatch sequence',async()=>{
  const h=harness();const r=await h.run([0,4,8]);
  assert.equal(r.clicked,true);assert.deepEqual(r.cells.map(c=>c.cell),[0,4,8]);
  assert.deepEqual(h.hits,[0,4,8]);assert.equal(h.events.length,9);assert.ok(h.detached());
});
for(const [name,opts] of Object.entries({below:{y:700},above:{y:-600},right:{x:900},left:{x:-600},
  covered:{covered:true},hidden:{visibility:'hidden'},'zero size':{width:0,height:0}})) {
  test(`${source}: reject ${name} without sending input`,async()=>{
    const h=harness(opts);const r=await h.run();
    assert.equal(r.clicked,false);assert.equal(h.events.length,0);assert.deepEqual(h.hits,[]);assert.ok(h.detached());
  });
}
test(source + ': ' + 'a partly visible frame still permits its visible cell',async()=>{
  const h=harness({y:380});const r=await h.run([0]);assert.equal(r.clicked,true);assert.deepEqual(h.hits,[0]);
});
test(source + ': ' + 'a mixed request reports completed cells and stops at the offscreen cell',async()=>{
  const h=harness({y:380});const r=await h.run([0,8]);
  assert.equal(r.clicked,false);assert.deepEqual(r.cells.map(c=>c.cell),[0]);assert.deepEqual(h.hits,[0]);
  assert.equal(h.events.filter(e=>e.type==='mousePressed').length,1);
});
test(source + ': ' + 'a tab hidden after a click preserves that completed click',async()=>{
  const h=harness({afterRelease:({document})=>{document.visibilityState='hidden'}});const r=await h.run([0,4]);
  assert.equal(r.clicked,false);assert.deepEqual(r.cells.map(c=>c.cell),[0]);assert.deepEqual(h.hits,[0]);
  assert.equal(h.events.length,3,'no mouse event for the second cell');
});
for(const type of ['mousePressed','mouseReleased']) {
  test(`${source}: a ${type} timeout is uncertain and is never retried`,async()=>{
    const h=harness({failure:{type,when:'after'}});const r=await h.run([0,4]);
    assert.equal(r.clicked,false);assert.equal(r.maybe_landed,true);assert.equal(r.uncertain_cell,0);
    assert.deepEqual(r.cells,[]);assert.equal(h.events.filter(e=>e.type===type).length,1);assert.ok(h.detached());
    if(type==='mouseReleased') assert.deepEqual(h.hits,[0],'the page already received the click');
  });
  test(`${source}: a dialog during ${type} must not report success`,async()=>{
    const h=harness({dialog:type});const r=await h.run();
    assert.equal(r.clicked,false);assert.equal(r.maybe_landed,true);assert.deepEqual(r.cells,[]);
  });
}
test(source + ': ' + 'mouse movement failure cannot claim a click',async()=>{
  const h=harness({failure:{type:'mouseMoved',when:'before'}});const r=await h.run();
  assert.equal(r.clicked,false);assert.notEqual(r.maybe_landed,true);assert.deepEqual(r.cells,[]);
});
test(source + ': ' + 'a frame moved after the first click cannot receive stale coordinates',async()=>{
  const h=harness({afterRelease:({rect})=>{rect.y+=30;rect.top+=30;rect.bottom+=30}});const r=await h.run([0,4]);
  assert.equal(r.clicked,false);assert.deepEqual(r.cells.map(c=>c.cell),[0]);assert.equal(h.events.length,3);
});
test(`${source}: frame resized after first click`,async()=>{
  const h=harness({afterRelease:({rect,releases})=>{if(releases===1){rect.width=428;rect.right=rect.x+428;rect.height=530;rect.bottom=rect.y+530}}});
  const r=await h.run([0,8]);
  assert.equal(r.clicked,false);assert.deepEqual(r.cells.map(c=>c.cell),[0]);assert.deepEqual(h.hits,[0]);
});
for(const random of [0,0.99999]) {
  test(`${source}: validate the actual jittered point (random=${random})`,async()=>{
    const h=harness({viewportHeight:150,random});const r=await h.run();
    if(random===0) {assert.equal(r.clicked,true);assert.deepEqual(h.hits,[0]);}
    else {assert.equal(r.clicked,false);assert.equal(h.events.length,0);}
  });
}
test(source + ': ' + 'invalid input still produces no side effects',async()=>{
  for(const [cells,grid] of [[[2,12],3],[[2.9],3],[[-1],3],[[16],undefined],[[0],5]]) {
    const h=harness();const r=await h.run(cells,grid);assert.equal(r.clicked,false);assert.equal(h.events.length,0);
  }
});

for (const [name, change] of [
  ['tab hidden', ({document}) => { document.visibilityState='hidden'; }],
  ['frame moved', ({rect}) => { rect.x+=60;rect.left+=60;rect.right+=60; }],
  ['overlay added', ({cover}) => cover()],
]) {
  for (const at of [1,2]) test(`${source}: ${name} after mouseMoved at cell ${at} stops before mousePressed`, async()=>{
    const h=harness({afterMove:state=>{if(state.moves===at) change(state)}});
    const r=await h.run([0,4,8]);
    assert.equal(r.clicked,false);
    assert.deepEqual(r.cells.map(c=>c.cell),at===1?[]:[0]);
    assert.deepEqual(h.hits,at===1?[]:[0]);
    assert.equal(r.stopped_cell,at===1?0:4);
    assert.notEqual(r.maybe_landed,true,'no press was sent for the stopped cell');
    assert.equal(h.events.filter(e=>e.type==='mouseMoved').length,at);
    assert.equal(h.events.filter(e=>e.type==='mousePressed').length,at-1);
    assert.equal(h.events.filter(e=>e.type==='mouseReleased').length,at-1);
    assert.ok(h.detached());
  });
}
test(`${source}: second of three cells offscreen reports the first and exact stop`,async()=>{
  const h=harness({viewportHeight:200}); const r=await h.run([0,4,8]);
  assert.equal(r.clicked,false); assert.deepEqual(r.cells.map(c=>c.cell),[0]);
  assert.equal(r.stopped_cell,4); assert.deepEqual(h.hits,[0]);
  assert.equal(h.events.length,3); assert.notEqual(r.maybe_landed,true);
});
for(const type of ['mousePressed','mouseReleased']) {
  test(`${source}: second of three cells times out at ${type}, preserving the first`,async()=>{
    const h=harness({failure:{type,when:'after',at:2}}); const r=await h.run([0,4,8]);
    assert.equal(r.clicked,false); assert.deepEqual(r.cells.map(c=>c.cell),[0]);
    assert.equal(r.stopped_cell,4); assert.equal(r.uncertain_cell,4); assert.equal(r.maybe_landed,true);
    assert.deepEqual(h.hits,type==='mouseReleased'?[0,4]:[0]);
    assert.equal(h.events.filter(e=>e.type===type).length,2,'no retry or third cell');
    assert.ok(h.detached());
  });
}
}
