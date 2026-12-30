/**
 * Keys go only to a tab that gets them: a worker that has just started, late answers and two calls at once (1.38).
 *
 * MEASURED in Vivaldi, 27 December 2026: with a switch of tab right after the extension was restarted, the text landed in the visible tab 5 of 20 times.
 * The browser is the model from taster-rette-fane.test.mjs. Here an answer about focus can also be late: it is true when the page was asked, and the
 * user may have switched or closed the tab when it arrives (`vedFokus`).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';

const HEM = 'syntetisk-4711';
const FEJL = 'tab-gets-no-keys';

function browser({ rute = 'synlig', fokusI = 'anden', aktiv = false, felt = '', fokusMs = 3, skiftet = 3600000, nyFane = false, sidenSiger = true } = {}) {
  const b = { rute, fokusI, aktiv, felt, fremmed: [], maal: [], raekke: [], egenFokus: false, emuleret: false, klik: 0, proever: 0, vedTast: null, vedFokus: null, sigerJaTil: 0, lukket: false, skjult: 0, feltVaek: false, fokusFejl: false, spoerges: 0, taendtImens: 0, vedTaendt: null, toemt: null, skjultSiden: aktiv ? null : Date.now() - 3600000,
    synligSiden: Date.now() - skiftet };   // when the user switched to the tab in front; null = a browser that does not say
  b.forlad = (ms) => { b.fokusI = 'anden'; b.aktiv = false; b.egenFokus = false; b.synligSiden = b.synligSiden && Date.now(); b.skjultSiden = Date.now(); b.sigerJaTil = Date.now() + ms; };   // Vivaldi: the tab still says yes for `ms`
  b.frem = () => { b.fokusI = 'maal'; b.aktiv = true; b.skjultSiden = null; b.sigerJaTil = 0; for (const fn of u.lyttere.get('tabs.onActivated')) fn({ tabId: 1, windowId: 1 }); };
  b.luk = () => { b.lukket = true; for (const fn of u.lyttere.get('tabs.onRemoved')) fn(1, {}); };
  const fane = () => {
    if (b.lukket) throw new Error('No tab with id: 1.');
    return { id: 1, url: 'https://x.example', windowId: 1, active: b.aktiv, ...(b.synligSiden ? { lastAccessed: nyFane ? Date.now() - 2000 : b.synligSiden - 5000 } : {}) };
  };
  // MEASURED in Chrome 159: lastAccessed of the tab in front is the moment of the switch, and keys sent to a tab behind it change neither.
  const synlig = () => ({ id: 2, url: 'https://y.example', windowId: 1, active: !b.aktiv, ...(b.synligSiden ? { lastAccessed: b.synligSiden } : {}) });
  const harFokus = () => (b.rute === 'egen' ? b.egenFokus : b.fokusI === 'maal' || Date.now() < b.sigerJaTil);
  const u = indlaesUdvidelse({ svar: {
    'debugger.attach': undefined, 'debugger.detach': undefined, 'debugger.getTargets': [{ tabId: 1, attached: true }],
    'tabs.get': fane, 'tabs.query': (q) => [fane(), synlig()].filter((t) => q?.active === undefined || t.active === q.active), 'tabs.update': undefined, 'windows.update': undefined,
  } });
  // The model answers the question about keys itself, so it goes around the stub's own answer.
  const send = async (_m, metode, p = {}) => {
    if (b.lukket) throw new Error('No tab with given id 1.');
    b.raekke.push(metode === 'Input.dispatchKeyEvent' ? `${metode}:${p.type}` : metode);
    if (metode === 'Emulation.setFocusEmulationEnabled') { b.emuleret = p.enabled; if (p.enabled) { if (b.spoerges) b.taendtImens++; b.vedTaendt?.(b); } return {}; }
    if (metode === 'Page.getFrameTree') return { frameTree: { frame: { id: 'F1' } } };
    if (metode === 'Page.createIsolatedWorld') { assert.equal(p.frameId, 'F1'); return { executionContextId: 77 }; }
    if (metode === 'DOM.focus' && b.fokusFejl) throw new Error('Element is not focusable');
    if (metode === 'DOM.getDocument') return { root: { nodeId: 1 } };
    if (metode === 'DOM.querySelector') return { nodeId: 2 };
    if (metode === 'Input.insertText' || metode === 'Input.dispatchKeyEvent') {
      const stille = p.type === 'char' && p.isSystemKey === true && !p.text && !p.key;
      if (stille) b.proever++;
      if (b.rute === 'egen') b.egenFokus = true;
      const her = b.rute === 'egen' || b.fokusI === 'maal';
      if (!stille) {
        (her ? b.maal : b.fremmed).push(p.text || p.key || '?');
        if (her && p.text && metode === 'Input.insertText') b.felt += p.text;
        if (her && p.key === 'Backspace' && p.type === 'keyDown') b.felt = '';
      }
      if (!stille && b.vedTast) await b.vedTast(b, p);
      return {};
    }
    if (metode !== 'Runtime.evaluate') return {};
    const x = String(p.expression || '');
    if (/hasFocus/.test(x)) {
      const value = b.emuleret || harFokus();   // true when the page was asked; the answer comes later
      b.spoerges++; await new Promise((r) => setTimeout(r, fokusMs)); b.spoerges--;
      if (b.vedFokus) await b.vedFokus(value);
      return { result: { value } };
    }
    const v = (value) => ({ result: { value } });
    if (x.includes('visibility-state')) { const siden = b.skjultSiden && Date.now() - b.skjultSiden; await new Promise((r) => setTimeout(r, fokusMs)); return v(sidenSiger ? siden : null); }
    if (b.toemt && (x.includes('bmcpRyd') || x.includes('el.isConnected && el === document.activeElement'))) { const t = b.toemt; b.toemt = null; b.felt = ''; b.forlad(0); return v(t); }
    if (x.includes('window.__bmcpVagt = v')) { b.klik++; return v({ armet: true }); }
    if (x.includes('getBoundingClientRect')) return v({ x: 10, y: 10, tag: 'INPUT', found: true });
    if (x.includes('el.isConnected && el === document.activeElement') && b.feltVaek) return v(false);
    if (x.includes("setAttribute('data-bmcp-combo") || x.includes('el.isConnected && el === document.activeElement') || x.startsWith('document.activeElement === document.querySelector')) return v(true);
    if (x === 'document.visibilityState === "visible"') return v(b.aktiv);
    if (x.includes('bmcpFokusPaaMaal')) return v({ paaMaal: true, tag: 'INPUT', id: null });
    if (x.includes('bmcpFeltFoer')) return v(true);
    if (x.includes('bmcpFeltDiff')) return v([]);
    if (x.includes("setter.call(el, '')") && !x.includes('bmcp')) { b.felt = ''; return v(true); }   // fill empties the field from inside the page
    if (x.includes('bmcpRyd')) return v(b.felt ? 'filled' : null);
    if (x.includes('bmcpFokusAndetsteds')) return v(false);
    if (x.includes('return !flyttet')) return v(true);
    if (x.includes('return flyttet')) return v(false);
    if (x.includes('isContentEditable') && !x.includes('value')) return v(false);
    if (x.includes('return { v: v, ramme: ramme }')) return v({ v: b.felt, ramme: null });
    if (x.includes('placeholder')) return v(JSON.stringify({ found: true, tag: 'INPUT', inputType: 'text', min: '', max: '', readOnly: !!b.kunKalender, disabled: false, placeholder: 'DD/MM/YYYY', ariaLabel: '', value: b.felt }));
    if (x.includes('el.value !== undefined')) return v(JSON.stringify({ value: b.felt }));
    if (x.includes('.react-datepicker__current-month')) return v(JSON.stringify({ text: 'January 2020' }));
    if (x.includes('.ant-picker-dropdown')) return v(true);
    if (x.includes("'value' in el") || x.includes('"value" in a') || x.includes("'value' in a")) return v(b.felt);
    return v(null);
  };
  Object.defineProperty(u.chrome.debugger, 'sendCommand', { value: send, configurable: true });
  u.ctx.chrome.scripting.executeScript = async ({ func }) => [{ result: func?.name === 'klikMaal' ? { x: 10, y: 10, tag: 'INPUT', found: true, hidden: b.skjult-- > 0 } : null }];
  u.hent('sessions').set(9876, { tabIds: new Set([1]), activeTabId: 1, groupId: 1, label: 't', color: 'blue' });
  b.u = u; b.kald = (metode, p) => u.hent('dispatch')(9876, metode, p);
  return b;
}

// Extra wait, a switch while focus is restored, and a date field that is gone. The browser is the model from taster-ny-arbejder.test.mjs.
// Not met, on purpose: a page hidden 50 ms ago cannot be told from the tab that was just left in Vivaldi, which still says yes while the keys land in
// the new one. Answering within 300 ms means believing that old yes (tried: a key then reaches the visible tab, see "says yes for 0.6 s" in
// taster-ny-arbejder.test.mjs), so the whole wait stays.
const todo = 'measured 946 ms (fill) and 915 ms (press_key): the whole wait is kept, a shorter one lets keys reach the visible tab';
for (const [metode, p] of [['fill', {selector:'#f', value:HEM}], ['press_key', {key:'q'}]]) {
  test(`Chrome fresh worker, target hidden 50 ms ago, ${metode}: extra wait stays below 300 ms`, { todo }, async (t) => {
    const b = browser({rute:'egen', skiftet:50});
    b.egenFokus = true;
    b.skjultSiden = Date.now() - 50;
    let first = 0;
    b.vedTast = () => { first ||= Date.now(); };
    const start = Date.now();
    const s = await b.kald(metode, p);
    t.diagnostic(JSON.stringify({ms:first-start, answer:s, target:b.maal, other:b.fremmed}));
    assert.deepEqual(b.fremmed, []);
    assert.ok(first-start < 303, `${first-start} ms; 3 ms focus answer + 300 ms allowance`);
  });
}

test('activation during focus restoration invalidates the answer, even when active is true again', async (t) => {
  const b = browser({fokusI:'maal', aktiv:true});
  let release, started;
  const hold = new Promise(r => { release = r; });
  const waiting = new Promise(r => { started = r; });
  b.vedTast = async (_b, p) => { if(p.text === HEM) { started(); await hold; } };
  let enables = 0;
  b.vedTaendt = () => {
    if (++enables !== 2) return;
    b.forlad(0);
    b.frem();
    b.fokusI = 'adressefelt';
  };
  const fill = b.kald('fill', {selector:'#f', value:HEM});
  await waiting;
  let answer;
  try { answer = await b.kald('press_key', {key:'q'}); }
  finally { release(); await fill; }
  t.diagnostic(JSON.stringify({enables, answer, other:b.fremmed}));
  assert.deepEqual(b.fremmed, [], 'the query result from before activation must not be cached again');
});


test('emulation waits when a second guard is already asking (explicit barrier)', async () => {
  const b = browser({fokusI:'maal', aktiv:true, fokusMs:40});
  const guard = b.u.ctx.tastVagt;
  let press;
  b.u.ctx.tastVagt = async (...args) => {
    await guard(...args);
    b.u.ctx.tastVagt = guard;
    press = b.kald('press_key', {key:'q'});
    while (!b.spoerges) await new Promise(r => setTimeout(r, 1));
  };
  const result = await b.kald('fill', {selector:'#f', value:HEM});
  await press;
  assert.equal(result.ok, true);
  assert.equal(b.taendtImens, 0, 'focus emulation enabled before the other query returned');
});

test('native date field disappears before setter, picker refused: nothing sent means sent:false', async(t) => {
  const b=browser();
  const send=b.u.chrome.debugger.sendCommand;
  Object.defineProperty(b.u.chrome.debugger,'sendCommand',{configurable:true,value:(m,method,p)=>{
    if(method==='Runtime.evaluate' && p.expression.includes('placeholder')) {
      return {result:{value:JSON.stringify({found:true,tag:'INPUT',inputType:'date',min:'',max:'',readOnly:false,disabled:false,placeholder:'',ariaLabel:'',value:''})}};
    }
    return send(m,method,p);
  }});
  const execute=b.u.chrome.scripting.executeScript;
  let missed=0;
  b.u.chrome.scripting.executeScript=async args=>{
    if(args.func?.toString().includes('setter.call(el, val)')) {
      missed++;
      return [{result:{ok:false,error:'not-found'}}];
    }
    return execute(args);
  };
  const answer=await b.kald('set_date',{selector:'#f',date:'2026-12-27'});
  t.diagnostic(JSON.stringify({missed,answer,keys:[...b.maal,...b.fremmed]}));
  assert.equal(missed,1);
  assert.deepEqual([...b.maal,...b.fremmed],[]);
  assert.equal(answer.error,FEJL);
  assert.equal(answer.sent,false);
  assert.equal(answer.maybe_landed,undefined);
});

// The native setter can clear a field (a date without a time in datetime-local), so only a confirmed not-found counts as nothing written.
for (const [kind, result] of [['cleared the field', {ok:true}], ['gave no result', undefined], ['failed otherwise', {ok:false,error:'a handler failed'}], ['found no field', {ok:false,error:'not-found'}]]) {
  test(`native date setter ${kind}, typing refused: the answer says whether anything may have been written`, async () => {
    const b=browser({felt:'2026-12-01T10:30'});
    const send=b.u.chrome.debugger.sendCommand;
    Object.defineProperty(b.u.chrome.debugger,'sendCommand',{configurable:true,value:(m,method,p)=>{
      if(method==='Runtime.evaluate' && p.expression.includes('placeholder')) {
        return {result:{value:JSON.stringify({found:true,tag:'INPUT',inputType:'datetime-local',min:'',max:'',readOnly:false,disabled:false,placeholder:'',ariaLabel:'DD/MM/YYYY',value:b.felt})}};
      }
      return send(m,method,p);
    }});
    const execute=b.u.chrome.scripting.executeScript;
    b.u.chrome.scripting.executeScript=async args=>{
      if(args.func?.toString().includes('setter.call(el, val)')) {
        if(result?.ok) b.felt='';
        return [{result}];
      }
      return execute(args);
    };
    const answer=await b.kald('set_date',{selector:'#f',date:'2026-12-27'});
    assert.deepEqual([...b.maal,...b.fremmed],[]);
    assert.equal(answer.error,FEJL);
    assert.equal(answer.method,'masked');
    const nothing=result?.error==='not-found';
    assert.equal(answer.sent,nothing?false:undefined);
    assert.equal(answer.maybe_landed,nothing?undefined:true);
  });
}

test('the user leaves and comes back while the tab in front is being asked: the old yes is not used', async () => {
  const b = browser({fokusI:'maal', aktiv:true});
  b.vedFokus = () => { b.vedFokus = null; b.forlad(0); b.frem(); b.fokusI = 'adressefelt'; };
  const answer = await b.kald('press_key', {key:'q'});
  assert.deepEqual(b.fremmed, []);
  assert.equal(answer.error, FEJL);
  assert.equal(answer.sent, false);
});

// Vivaldi: the tab that was just left still says yes for a moment, while the keys already land in the visible one.
test('the user looks into the tab and leaves again while it is being asked from behind: its old yes is not used', async () => {
  const b = browser();
  b.vedFokus = () => { b.vedFokus = null; b.frem(); b.forlad(600); };
  const answer = await b.kald('press_key', {key:'q'});
  assert.equal(b.vedFokus, null, 'the premise: the tab was asked');
  assert.deepEqual(b.fremmed, []);
  assert.equal(answer.error, FEJL, JSON.stringify(answer));
  assert.equal(answer.sent, false);
});

for (const allowed of [true, false]) test(`three keys in a row, ${allowed ? 'sent' : 'refused'}: nothing is left waiting afterwards`, async () => {
  const b = browser(allowed ? {fokusI:'maal', aktiv:true} : {});
  for (let n = 0; n < 3; n++) {
    const answer = await b.kald('press_key', {key:'q'});
    if (allowed) assert.equal(answer.ok, true, JSON.stringify(answer)); else assert.equal(answer.sent, false, JSON.stringify(answer));
    assert.equal(vm.runInContext('tastSpoerges.size', b.u.ctx), 0);
  }
});

test('the user leaves and comes back with focus in the page again: the key is still typed there', async () => {
  const b = browser({fokusI:'maal', aktiv:true});
  b.vedFokus = () => { b.vedFokus = null; b.forlad(0); b.frem(); b.fokusI = 'maal'; };
  const answer = await b.kald('press_key', {key:'q'});
  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.deepEqual(b.fremmed, []);
  assert.ok(b.maal.includes('q'));
});

for (const [kind, result, nothing] of [['cleared the field', {ok:true}, false], ['gave no result', undefined, false], ['found no field', {ok:false,error:'not-found'}, true]]) {
  test(`native date setter ${kind}, date picker refused: the answer says whether anything may have been written`, async () => {
    const b = browser({felt:'2026-12-01T10:30'});
    const send = b.u.chrome.debugger.sendCommand;
    Object.defineProperty(b.u.chrome.debugger, 'sendCommand', {configurable:true, value:(m,method,p) =>
      (method === 'Runtime.evaluate' && p.expression.includes('placeholder')
        ? {result:{value:JSON.stringify({found:true,tag:'INPUT',inputType:'datetime-local',min:'',max:'',readOnly:false,disabled:false,placeholder:'',ariaLabel:'',value:b.felt})}}
        : send(m,method,p))});
    const execute = b.u.chrome.scripting.executeScript;
    b.u.chrome.scripting.executeScript = async (args) => {
      if (!args.func?.toString().includes('setter.call(el, val)')) return execute(args);
      if (result?.ok) b.felt = '';
      return [{result}];
    };
    const answer = await b.kald('set_date', {selector:'#f', date:'2026-12-27'});
    assert.equal(answer.method, 'picker', JSON.stringify(answer));
    assert.equal(answer.sent, nothing ? false : undefined);
    assert.equal(answer.maybe_landed, nothing ? undefined : true);
  });
}

// MEASURED 28/12 in Chrome 159: an alert() in the field's focus handler held the silent key back for its whole 1.5 s, the clean-up waited in line behind it, and
// the answer came after 3.1 s instead of 1.6.
for (const [method, params] of [['fill', {selector:'#f', value:HEM}], ['press_key', {key:'q'}]]) {
  test(`the page opens a dialog when the tab gets focus, ${method}: nothing waits for the silent key`, async (t) => {
    const b = browser({rute:'egen'}), send = b.u.chrome.debugger.sendCommand;
    let opened = 0, released = 0;
    Object.defineProperty(b.u.chrome.debugger, 'sendCommand', { configurable: true, value: (m, name, p = {}) => {
      if (opened) { if (name === 'Emulation.setFocusEmulationEnabled') released ||= Date.now(); return new Promise(() => {}); }
      if (name !== 'Input.dispatchKeyEvent') return send(m, name, p);
      opened = Date.now();
      b.u.fyr('debugger.onEvent', {tabId:1}, 'Page.javascriptDialogOpening', {type:'alert', message:'focus'});
      return new Promise(() => {});
    } });
    const answer = await b.kald(method, params), ms = (method === 'fill' ? released : Date.now()) - opened;
    t.diagnostic(JSON.stringify({ms, answer}));
    assert.match(answer.error, method === 'fill' ? /^dialog-open$/ : /has an open dialog/, JSON.stringify(answer));
    assert.equal(answer.sent, false);
    assert.ok(opened > 0 && ms >= 0 && ms < 700, `${ms} ms after the dialog opened`);
  });
}
