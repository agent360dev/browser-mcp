import './combobox-10-3-spejl.mjs';
// Deterministic CDP deadline after each possible part of a double-click.
// Real Chrome covers background visibility; the fake Chrome controls the race.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';
for (const failAt of [0, 1, 2, 3, 4]) test(`F2 double_click timeout at mouse command ${failAt} is structured and never replayed`, async () => {
  const u = indlaesUdvidelse({ kilde: process.env.BMCP_TEST_SOURCE || 'extension/background.js' });
  const commands=[];let cleaned=0;
  u.ctx.getSessionTab=async()=>({id:1,url:'https://example.test/'});
  u.ctx.debuggerEval=async()=>false;
  u.ctx.resolveElement=async()=>({x:10,y:10,tag:'BUTTON'});
  u.ctx.debuggerAttach=async()=>{};
  u.ctx.omridsVis=async()=>{};
  u.ctx.armerMaalVagt=async()=>({armet:true});
  u.ctx.hovedRamme=async()=>({id:'main'});
  u.ctx.navNr=()=>0;
  u.ctx.navSiden=()=>[];
  u.ctx.laesMaalVagt=async()=>{cleaned++;return {naaet:{},sendt:commands.length};};
  const send=async(_tab,method,p)=>{
    if(method !== 'Input.dispatchMouseEvent')return {};
    commands.push(p);
    if(commands.length-1===failAt)throw Object.assign(new Error('CDP did not respond within 1500 ms: Input.dispatchMouseEvent'),{cdpFrist:true});
    return {};
  };
  u.ctx.cdpSend=send;
  u.ctx.dispatchTaalmodigt=(tab,p)=>send(tab,'Input.dispatchMouseEvent',p);
  const result=await u.hent('dispatchMetode')(22020,'double_click',{selector:'#target'});
  assert.equal(result.ok,false,JSON.stringify({result,commands}));
  assert.equal(result.error,'double-click-interrupted');
  assert.equal(result.maybe_landed,true,'timeout cannot prove that nothing happened');
  assert.notEqual(result.sent,false,'do not falsely promise that nothing was sent');
  assert.doesNotMatch(JSON.stringify(result),/CDP did not respond|Uncaught/);
  assert.equal(commands.length,failAt+1,'never retry any part of a click');
  assert.equal(cleaned,1,'remove the event guard even on timeout');
});
