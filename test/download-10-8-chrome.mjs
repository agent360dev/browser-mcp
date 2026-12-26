#!/usr/bin/env node
// Del 10.8: real Chrome, local HTTP only. Run through scripts/flow-isoleret.mjs.
import { kraevSpejl } from './spejl-10-8.mjs';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, readdirSync, existsSync, realpathSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { kraevParret } from './flow/parring-chrome.mjs';
const ROD = dirname(dirname(fileURLToPath(import.meta.url)));
if (!process.env.FLOW_CDP_PORT || !process.env.BROWSER_MCP_EXTENSION_ID) throw new Error('Use flow-isoleret.mjs');
const WebSocket = createRequire(join(ROD, 'mcp-server/package.json'))('ws');
const vent = ms => new Promise(r => setTimeout(r, ms));
async function cdp(wsUrl, method, params = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    const timer = setTimeout(() => { ws.close(); reject(new Error(method + ' timeout')); }, 45000);
    ws.on('open', () => ws.send(JSON.stringify({id: 1, method, params})));
    ws.on('message', raw => { const m = JSON.parse(raw); if (m.id !== 1) return;
      clearTimeout(timer); ws.close(); m.error ? reject(new Error(m.error.message)) : resolve(m.result); });
    ws.on('error', e => { clearTimeout(timer); reject(e); });
  });
}
const targets = () => fetch('http://127.0.0.1:' + process.env.FLOW_CDP_PORT + '/json/list').then(r => r.json());
const worker = (await targets()).find(t => t.type === 'service_worker' && t.url.includes(process.env.BROWSER_MCP_EXTENSION_ID));
async function sw(expression) { const r = await cdp(worker.webSocketDebuggerUrl, 'Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails)); return r.result?.value; }
const trace = `globalThis.dlProbeEvents=[]; chrome.debugger.onEvent.addListener((s,m,p)=>{ if(m==='Page.downloadWillBegin'||m==='Fetch.requestPaused'||m==='Network.loadingFailed') dlProbeEvents.push({s,m,p}); }); true`;
await sw(trace);
const HEL = Buffer.from('correct file contents\n');
const PACKED = gzipSync(Buffer.alloc(101 * 1024 * 1024, 65));
const SLOW = new Map();
const timers = new Set();
const later = (fn, ms) => { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); };
const file = (res, body = HEL, extra = {}, status = 200) => {res.writeHead(status, {'content-type':'application/octet-stream','content-disposition':'attachment; filename="probe.bin"','content-length':body.length,...extra}); res.end(body);};
const html = `<!doctype html><title>10.8</title><style>button,a {display:inline-block;margin:4px;padding:4px}</style>
<iframe name="sink" style="display:none"></iframe><div id="ads"></div>
<a download="old.txt" id="change" href="data:text/plain,OLD" onclick="event.preventDefault();this.href='data:text/plain,NEW';window.clicked='change'">change</a>
<a download="old.txt" id="cancel" href="data:text/plain,OLD" onclick="event.preventDefault();window.clicked='cancel'">cancel</a>
<a download="old.txt" id="delay" href="data:text/plain,OLD" onclick="event.preventDefault();setTimeout(()=>{save('NEW','new.txt')},2300);window.clicked='delay'">delay</a>
<a download="gone.txt" id="revoked" onclick="event.preventDefault();URL.revokeObjectURL(this.href);window.clicked='revoked'">revoked</a>
<button id="blob" onclick="save('BACKGROUND','blob.txt');window.clicked='blob'">blob</button>
<a id="frame" href="/file" target="sink" onclick="window.slow='pending';fetch('/slow?x='+Date.now()).then(r=>r.text()).then(t=>window.slow=t).catch(e=>window.slow='FAILED:'+e.name)">frame</a>
<a download="empty.bin" id="redirect-selector-204" href="/redirect204" target="sink" onclick="event.preventDefault();document.querySelector('iframe').src=this.href">selector 204</a>
<a download="empty.bin" id="redirect-selector-205" href="/redirect205" target="sink" onclick="event.preventDefault();document.querySelector('iframe').src=this.href">selector 205</a>
<button id="ad" onclick="const f=document.createElement('iframe');f.src='/404';ads.append(f);setTimeout(()=>location.href='/file',350)">ad</button>
<script>window.clicked='none';function save(text,name){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([text]));a.download=name;document.body.append(a);a.click();a.remove();}revoked.href=URL.createObjectURL(new Blob(['GONE']));URL.revokeObjectURL(revoked.href);</script>`;
const web = createServer((req,res)=>{
 const path=req.url.split('?')[0];
 if(path==='/file') return file(res);
 if(path==='/gzip') return file(res,PACKED,{'content-encoding':'gzip'});
 if(path==='/204') {res.writeHead(204);return res.end();}
 if(path==='/205') {res.writeHead(205);return res.end();}
 if(path==='/redirect204') {res.writeHead(302,{location:'/204'});return res.end();}
 if(path==='/redirect205') {res.writeHead(302,{location:'/205'});return res.end();}
 if(path==='/404') {res.writeHead(404);return res.end('missing');}
 if(path==='/206-half') return file(res,HEL.subarray(0,3),{'content-range': 'bytes 0-2/'+HEL.length},206);
 if(path==='/206-bare') return file(res,HEL.subarray(0,3),{},206);
 if(path==='/206-full') return file(res,HEL,{'content-range':'bytes 0-'+(HEL.length-1)+'/'+HEL.length},206);
 if(path==='/slow') {SLOW.set(req.url,'open');res.writeHead(200,{'content-type':'text/plain'});res.write('still ');res.on('close',()=>SLOW.set(req.url,res.writableFinished?'complete':'aborted'));later(()=>res.end('loaded'),3000);return;}
 res.writeHead(200,{'content-type':'text/html'});res.end(html);
});
await new Promise(r=>web.listen(22077,'127.0.0.1',r));
const BASE='http://127.0.0.1:22077';
const mappe = realpathSync(mkdtempSync(join(tmpdir(), 'bmcp-rammer-')));
let log = '', buf = '', n = 0;
const venter = new Map();
const srv = spawn(process.execPath, [join(ROD, 'mcp-server', 'index.js')], { cwd: mappe, stdio: ['pipe', 'pipe', 'pipe'], env: process.env });
srv.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
  let m; try { m = JSON.parse(l); } catch { continue; } if (m.id != null && venter.has(m.id)) { venter.get(m.id)(m); venter.delete(m.id); } } });
srv.stderr.on('data', (d) => { log += String(d); });
const rpc = (method, params, ms = 120000) => new Promise((ok, fejl) => { const id = ++n; venter.set(id, ok);
  setTimeout(() => { if (venter.delete(id)) fejl(new Error(`${method}: timeout`)); }, ms).unref();
  srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
async function kald(navn, args = {}) {
  const r = await rpc('tools/call', { name: navn, arguments: args });
  const tekst = r.result?.content?.map((c) => c.text ?? '').join('\n') ?? '';
  let data = null; try { data = JSON.parse(tekst); } catch { /* a text answer */ }
  return { fejl: Boolean(r.result?.isError || data?.ok === false), tekst, data };
}
const domme = [];
const dom = (navn, ok, detalje) => { kraevSpejl(); domme.push(ok); console.log(`  ${ok ? '✓' : '✗'} ${navn} | ${detalje}`); };
const kort = (r) => String(r.tekst).replace(/\s+/g, ' ').slice(0, 260);
const parts = () => readdirSync(mappe).filter((f) => f.endsWith('.part'));
let kode = 0;
try {
 await rpc('initialize',{protocolVersion:'2024-11-05',capabilities:{},clientInfo:{name:'download-10-8',version:'0'}});
 srv.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');
 rpc('tools/call',{name:'browser_list_tabs',arguments:{}}).catch(()=>{});
 for(let i=0;i<80&&!/extension connected/i.test(log);i++) await vent(500);
 if(!/extension connected/i.test(log)) throw new Error('No extension');
 kraevParret('download-10-8',await kald('browser_list_tabs'));
 console.log('Chrome '+JSON.stringify(await fetch('http://127.0.0.1:'+process.env.FLOW_CDP_PORT+'/json/version').then(r=>r.json())));
 let tabId;
 async function reset() { const r=await kald('browser_navigate',{url:BASE+'/?reset='+Date.now()}); if(r.fejl) throw new Error('Reset failed: '+r.tekst); tabId=r.data?.tab_id??r.data?.tabId??tabId; if(!tabId) throw new Error('Missing tab id '+r.tekst); await kald('browser_switch_tab',{tab_id:tabId}); await vent(150); await sw('dlProbeEvents.length=0'); }
 const state=()=>sw(`debuggerEval(${tabId},'JSON.stringify({clicked:window.clicked,slow:window.slow,visibility:document.visibilityState})')`);
 const empty=f=>!existsSync(join(mappe,f))&&parts().length===0;
 const content=f=>existsSync(join(mappe,f))?readFileSync(join(mappe,f)).toString():null;
 async function dl(name,args,predicate){const f=name+'.bin';const t=Date.now();const r=await kald('browser_download',{path:f,timeout_ms:6000,...args}); const elapsed=Date.now()-t;
 const page=JSON.parse(await state()); const events=await sw('dlProbeEvents');
 console.log('MEASURE '+name+' '+JSON.stringify({elapsed,result:r.data??r.tekst,file:content(f),state:page,events}));
 if(['change','cancel','delay'].includes(name)) dom(name+' click reached the handler',page.clicked===name,JSON.stringify(page));
 if(name==='blob-background') dom('background remains hidden',page.visibility==='hidden',JSON.stringify(page));
 dom(name,predicate(r,f,elapsed),kort(r));return r;}
 for(const name of ['change','cancel','delay','revoked']) {await reset();await dl(name,{selector:'#'+name},(r,f)=>name==='revoked'?r.fejl&&!/Chrome saved/.test(r.tekst)&&empty(f):name==='delay'?!r.fejl&&content(f)==='NEW':r.data?.error==='no-download'&&empty(f));}
 await reset();
 const backgroundTab=await sw(`(async()=>chrome.tabs.create({url:'about:blank',active:true,windowId:(await chrome.tabs.get(${tabId})).windowId}))()`);
 await vent(200);
 await dl('blob-background',{selector:'#blob'},(r,f)=>!r.fejl&&content(f)==='BACKGROUND');
 await sw(`chrome.tabs.remove(${backgroundTab.id})`);
 await reset();await dl('blob-visible',{selector:'#blob'},(r,f)=>!r.fejl&&content(f)==='BACKGROUND');
 for(const path of ['/204','/file']) {await reset(); const t=Date.now();const r=await kald('browser_navigate',{url:BASE+path});dom('navigate '+path,r.fejl&&r.data?.error==='navigation-unconfirmed',JSON.stringify({ms:Date.now()-t,result:r.data??r.tekst}));}
 await reset();await dl('gzip',{url:BASE+'/gzip',timeout_ms:60000},(r,f)=>r.data?.error==='download-too-large'&&!/length was not given/.test(r.tekst)&&empty(f));
 console.log('GZIP wire Content-Length='+PACKED.length+' decoded='+101*1024*1024);
 await reset();await dl('frame',{selector:'#frame'},(r,f)=>!r.fejl&&content(f)===HEL.toString());await vent(3300);
 const slow=await state();dom('D6 unrelated request completes',JSON.parse(slow).slow==='still loaded',slow+' server='+JSON.stringify([...SLOW]));
 for(const path of ['/206-half','/206-bare','/206-full']) {await reset();await dl(path.slice(1),{url:BASE+path},(r,f)=>path==='/206-full'?!r.fejl&&content(f)===HEL.toString():r.data?.error==='download-incomplete'&&empty(f));}
 await reset();await dl('ad',{selector:'#ad'},(r,f)=>!r.fejl&&content(f)===HEL.toString());
 for (let run=1;run<=2;run++) {
  for (const status of [204,205]) {
   for (const mode of ['url','selector']) {
    await reset();
    await dl(`redirect-${mode}-${status}-${run}`,mode==='url'?{url:BASE+'/redirect'+status}:{selector:'#redirect-selector-'+status},(r,f,ms)=>r.data?.error==='no-download'&&r.data?.status===status&&r.tekst.includes(`The server answered ${status} without a file.`)&&empty(f)&&ms<3000);
   }
  }
 }
 // Inspect Chrome's own download history, separately from files saved by this tool.
 const dt=await sw(`chrome.tabs.create({url:'chrome://downloads/',active:false})`);await vent(700);
 const target=(await targets()).find(t=>t.url==='chrome://downloads/');
 if(target) console.log('CHROME_DOWNLOAD_HISTORY '+JSON.stringify(await cdp(target.webSocketDebuggerUrl,'Runtime.evaluate',{expression:"JSON.stringify([...document.querySelector('downloads-manager').shadowRoot.querySelectorAll('downloads-item')].map(e=>({file:e.data?.fileName,state:e.data?.state,url:e.data?.url})))",returnByValue:true})));
 await sw(`chrome.tabs.remove(${dt.id})`);
 kode=domme.every(Boolean)?0:1;
 console.log('RESULT '+domme.filter(Boolean).length+' PASS '+domme.filter(x=>!x).length+' FAIL');
} catch(e) {console.error(e.stack);console.error(log.slice(-2000));kode=3;}
finally {srv.kill('SIGTERM');for(const t of timers) clearTimeout(t);web.closeAllConnections();web.close();setTimeout(()=>{srv.kill('SIGKILL');process.exit(kode)},900);}
