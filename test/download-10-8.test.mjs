import { test, beforeEach } from 'node:test';
import { kraevSpejl } from './spejl-10-8.mjs';
beforeEach(kraevSpejl);
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';
const ren = x => JSON.parse(JSON.stringify(x));
const vent = ms => new Promise(r => setTimeout(r, ms));
async function venteTil(fn, ms = 5000, label = 'condition') { const end=Date.now()+ms;while(!await fn()){if(Date.now()>end)throw new Error(label);await vent(5);}}
const PORT = 9301;
const ID = 'dl-0123456789ab';
const TAB_ID = 5;
const MB = 1048576;

/** A fake Chrome with one tab. `paused` says what the page does when it is navigated or clicked: the responses Chrome pauses, in order. */
function sele({ url = 'https://x.dk/side', paused = [], stykker = [], sendSvar = null, ekstra = {}, tomAttr = true, klik = 'pauset', hovedRamme = null } = {}) {
  const cdp = [];
  const beskeder = [];
  const faner = new Map([[TAB_ID, { id: TAB_ID, url, title: 'Siden', windowId: 1, active: true }]]);
  let koblet = true;
  let u = null;
  const log = () => cdp.map((c) => c.metode);
  // Chrome pauses the responses one at a time: the next one comes when the extension has answered the one before.
  const afspil = async () => {
    for (let i = 0; i < paused.length; i++) {
      const r = paused[i];
      const rid = r.requestId || `req-${i + 1}`;
      await u.fyr('debugger.onEvent', { tabId: TAB_ID }, 'Fetch.requestPaused', {
        requestId: rid, resourceType: 'Document', request: { url: r.url || 'https://x.dk/fil.bin', method: 'GET' }, ...(r.frameId ? { frameId: r.frameId } : {}),
        ...(r.redirectedRequestId ? { redirectedRequestId: r.redirectedRequestId } : {}),
        responseStatusCode: r.status ?? 200, responseHeaders: r.headers || [],
        ...(r.responseErrorReason ? { responseErrorReason: r.responseErrorReason } : {}) });
      await venteTil(() => cdp.some((c) => c.p?.requestId === rid && /^Fetch\.(continue|take|fail)/.test(c.metode)), 3000, `svar paa pauset svar ${rid}`);
      if (r.efter) await r.efter();
    }
  };
  const svarCdp = (maal, metode, p) => {
    cdp.push({ t: Date.now(), metode, p: ren(p || {}), tabId: maal?.tabId });
    if (ekstra.cdp) { const x = ekstra.cdp(metode, p, maal); if (x !== undefined) return x; }
    if (metode === 'Page.navigate') { afspil().catch(() => {}); return ekstra.navigate ? ekstra.navigate(p) : { frameId: 'f1' }; }
    if (metode === 'Page.getFrameTree') return hovedRamme ? { frameTree: { frame: { id: hovedRamme, url } } } : {};
    if (metode === 'Fetch.takeResponseBodyAsStream') return { stream: 'stream-1' };
    if (metode === 'IO.read') {
      const s = stykker.shift();
      if (typeof s === 'function') return s(p);
      return s || { data: '', base64Encoded: true, eof: true };
    }
    return {};
  };
  u = indlaesUdvidelse({ svar: {
    'debugger.attach': () => { koblet = true; },
    'debugger.detach': () => { koblet = false; },
    'debugger.getTargets': () => [...faner.keys()].map((tabId) => ({ tabId, attached: koblet })),
    'tabs.get': (id) => { const t = faner.get(id); if (!t) throw new Error(`No tab with id: ${id}.`); return t; },
    'tabs.group': 77,
    'debugger.sendCommand': svarCdp,
    'runtime.sendMessage': (m) => { beskeder.push(ren(m)); if (m?.type === 'bmcp_dl_chunk') return sendSvar ? sendSvar(m) : { ok: true }; return undefined; },
  } });
  const live = (udtryk) => vm.runInContext(udtryk, u.ctx);
  u.hent('sessions').set(PORT, { tabIds: new Set([TAB_ID]), activeTabId: TAB_ID, groupId: 11, label: 'Claude 1', color: 'blue', gen: 'g-1', faneGen: new Map() });
  // The element lookup and the click are the click tool's own business (measured elsewhere); here a click is what `klik` says it causes.
  u.ctx.dlAttr = async () => {
    if (typeof tomAttr === 'function') return tomAttr();
    if (typeof tomAttr === 'string') return { navn: tomAttr, href: paused[0]?.url || 'https://x.dk/fil.bin' };
    return tomAttr === true ? null : tomAttr;
  };
  u.ctx.dlKlik = async () => {
    if (typeof klik === 'function') return klik(u, () => afspil().catch(() => {}));
    if (klik === 'pauset') { afspil().catch(() => {}); return { ok: true, landed: true }; }
    return { ok: true, landed: true };
  };
  const s = {
    u, cdp, beskeder, faner, live, log,
    kald: (p = {}) => u.hent('dispatch')(PORT, 'download', { id: ID, timeout_ms: 1000, ...p }).then(ren),
    url: (p = {}) => s.kald({ url: 'https://x.dk/fil.bin', ...p }),
    sel: (p = {}) => s.kald({ selector: 'text=Download', ...p }),
    af: (metode) => cdp.filter((c) => c.metode === metode),
    chunks: () => beskeder.filter((m) => m?.type === 'bmcp_dl_chunk'),
    aktiv: () => live('download !== null'),
  };
  return s;
}

const ATTACH = [{ name: 'Content-Disposition', value: 'attachment; filename="rapport.pdf"' }, { name: 'Content-Type', value: 'application/pdf' }];
const b64 = (t) => Buffer.from(t).toString('base64');


test('10.8 F1: a revoked blob never claims a completed Chrome download, even after an announcement', async () => {
 for (const fraLink of [true,false]) {
  const h=sele({ekstra:{cdp:(method)=>method==='Runtime.evaluate'?{result:{value:{ok:false}}}:undefined}});
  await assert.rejects(h.u.hent('dlBlob')({tabId:TAB_ID,fraLink},'blob:https://x.dk/gone',{}), e=>{
   assert.equal(e.dlKode,'blob-revoked');assert.doesNotMatch(e.message,/Chrome saved|Chrome saves/);assert.match(e.message,/not.*checked|not.*verified|may have/i);return true;
  });
 }
});
test('10.8 F9: no observed download cannot turn an old data/blob link into a saved file', async () => {
 for(const href of ['data:text/plain,OLD','blob:https://x.dk/old']) {
  const h=sele({klik:'intet',tomAttr:{navn:'old.txt',href},ekstra:{cdp:(method,p)=>{
   if(method==='Runtime.evaluate'&&p.expression.includes('fetch('))return {result:{value:{ok:true,size:3,type:'text/plain'}}};
   if(method==='Runtime.evaluate'&&p.expression.includes('readAsDataURL'))return {result:{value:b64('OLD')}};
  }}});
  h.live('DL').linkFristMs=15;
  const r=await h.sel({timeout_ms:1000});assert.equal(r.ok,false,JSON.stringify(r));assert.equal(r.error,'no-download');assert.equal(h.chunks().length,0);
 }
});
test('10.8 F9: a delayed announcement must select the actual file, not the pre-click href', async () => {
 const h=sele({tomAttr:{navn:'old.txt',href:'data:text/plain,OLD'},klik:u=>{
  setTimeout(()=>u.fyr('debugger.onEvent',{tabId:TAB_ID},'Page.downloadWillBegin',{url:'data:text/plain,NEW',suggestedFilename:'new.txt'}),80);
  return {ok:true,landed:true};
 }});
 h.live('DL').linkFristMs=15;
 const r=await h.sel();assert.equal(r.ok,true,JSON.stringify(r));assert.equal(r.filename,'new.txt');assert.equal(Buffer.concat(h.chunks().map(c=>Buffer.from(c.data||'','base64'))).toString(),'NEW');
});
test('10.8 R3-S3: exceeding decoded cap must not claim Content-Length was absent', async () => {
 for(const encoding of ['gzip','br','identity']) {
  const h=sele({paused:[{headers:[...ATTACH,{name:'Content-Length',value:'3'},{name:'Content-Encoding',value:encoding}]}],stykker:[{data:b64('123456'),base64Encoded:true,eof:true}]});
  h.live('DL').loft=5;
  const r=await h.url();assert.equal(r.error,'download-too-large');assert.doesNotMatch(r.note,/length was not given/);assert.equal(h.chunks().length,0);
 }
});
test('10.8 D6: cleanup of a taken child-frame response never stops the whole page', async () => {
 for(const frameId of ['child-a','child-b']) {
  const h=sele({hovedRamme:'top',paused:[{frameId,headers:ATTACH}],stykker:[{data:b64('ABC'),base64Encoded:true,eof:true}]});
  const r=await h.sel();assert.equal(r.ok,true);assert.equal(h.af('Page.stopLoading').length,0);
  assert.ok(h.af('Fetch.failRequest').some(c=>c.p.requestId==='req-1'),'the taken child request must be ended');
  assert.equal(h.af('Fetch.disable').length,1);
 }
 const h=sele({hovedRamme:'top',paused:[{frameId:'top',headers:ATTACH}],stykker:[{data:b64('ABC'),base64Encoded:true,eof:true}]});
 assert.equal((await h.url()).ok,true);assert.equal(h.af('Page.stopLoading').length,1,'main navigation still needs cleanup');
});
test('10.8 D11: followed redirects ending in 204/205 answer on the response', async () => {
 for(const status of [204,205]) {
  const h=sele({hovedRamme:'top',paused:[{frameId:'top',status:302,requestId:'first',headers:[]},{frameId:'top',status,redirectedRequestId:'first',headers:[]}]});
  const r=await h.url({timeout_ms:1800});assert.equal(r.error,'no-download');assert.equal(r.status,status);assert.equal(r.note,`The server answered ${status} without a file. This tool saved nothing.`);assert.equal(h.chunks().length,0);
 }
 // An unrelated frame has no bearing on the subsequent file.
 const h=sele({hovedRamme:'top',paused:[{frameId:'ad',status:204},{frameId:'top',headers:ATTACH}],stykker:[{data:b64('ABC'),base64Encoded:true,eof:true}]});
 assert.equal((await h.sel()).ok,true);
});

// A different final URL proves redirect tracking, rather than a repeated href match.
for (const status of [204, 205]) {
  for (const frameId of ['top', 'download-child']) {
    for (const redirect of [false, true]) {
      test(`10.8 D11 selector: ${frameId}, ${redirect ? '302 -> 307 -> ' : ''}${status} ends on the response`, async () => {
        const href = 'https://x.dk/export';
        const paused = redirect ? [
          { frameId, url: href, status: 302, requestId: 'hop1' },
          { frameId, url: 'https://x.dk/second', status: 307, requestId: 'hop2', redirectedRequestId: 'hop1' },
          { frameId, url: 'https://x.dk/empty', status, requestId: 'last', redirectedRequestId: 'hop2' },
        ] : [{ frameId, url: href, status, requestId: 'last' }];
        const h = sele({ hovedRamme: 'top', tomAttr: { navn: 'report.bin', href }, paused });
        const r = await h.sel();
        assert.equal(r.ok, false);
        assert.equal(r.error, 'no-download');
        assert.equal(r.status, status);
        // The overall timeout has a different note. This checks the cause, not machine speed.
        assert.equal(r.note, `The server answered ${status} without a file. This tool saved nothing.`);
        assert.equal(h.chunks().length, 0);
        assert.ok(h.af('Fetch.continueResponse').some(c => c.p.requestId === 'last'));
        assert.equal(h.af('Fetch.disable').length, 1);
      });
    }
  }
  test(`10.8 D11: unrelated ${status} must not hide a later real file`, async () => {
    const h = sele({ hovedRamme: 'top', tomAttr: { navn: 'report.bin', href: 'https://x.dk/export' },
      paused: [{ frameId: 'ad', url: 'https://ads.example/empty', status },
        { frameId: 'download-child', url: 'https://x.dk/export', headers: ATTACH }],
      stykker: [{ data: b64('ACTUAL'), base64Encoded: true, eof: true }] });
    assert.equal((await h.sel()).ok, true);
    assert.equal(Buffer.concat(h.chunks().map(c => Buffer.from(c.data || '', 'base64'))).toString(), 'ACTUAL');
  });
}

for (const status of [204, 205]) {
  test(`10.8 D11 url: unrelated ${status} in another frame must not end the download`, async () => {
    const h = sele({ hovedRamme: 'top', paused: [{ frameId: 'ad', url: 'https://ads.example/empty', status }, { frameId: 'top', headers: ATTACH }],
      stykker: [{ data: b64('ACTUAL'), base64Encoded: true, eof: true }] });
    const r = await h.url();
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(Buffer.concat(h.chunks().map(c => Buffer.from(c.data || '', 'base64'))).toString(), 'ACTUAL');
  });
}
