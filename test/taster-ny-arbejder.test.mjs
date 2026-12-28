/**
 * Keys go only to a tab that gets them: a worker that has just started, late answers and two calls at once (1.39).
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

const TO_VEJE = [['fill', { selector: '#f', value: HEM }], ['press_key', { key: 'q' }]];
const afvist = (b, s) => { assert.deepEqual(b.fremmed, [], 'keys went to the visible tab'); assert.equal(s.error, FEJL, JSON.stringify(s)); };
const intetSendt = (b, s) => { afvist(b, s); assert.equal(s.sent, false, JSON.stringify(s)); assert.equal(s.maybe_landed, undefined, JSON.stringify(s)); };

// VIVALDI-3
for (const [metode, x] of TO_VEJE) {
  for (const [hvad, o] of [['', {}], [', in a browser that does not tell when', { skiftet: NaN }]]) {
    test(`${metode}: a new worker does not believe a tab that was left just now${hvad}`, async () => {
      const b = browser({ fokusI: 'maal', aktiv: true, ...o });
      b.forlad(150);
      intetSendt(b, await b.kald(metode, x));
    });
  }
  test(`${metode}: the user leaves the tab while its yes is on the way: nothing is sent`, async () => {
    const b = browser({ fokusI: 'maal', aktiv: true });
    b.vedFokus = () => { b.vedFokus = null; b.forlad(150); };
    intetSendt(b, await b.kald(metode, x));
  });
}
test('a new worker and a tab that says yes for 0.6 s after it was left: the page was shown just now, so the short wait is not enough', async () => {
  const b = browser({ fokusI: 'maal', aktiv: true });
  b.forlad(600);
  intetSendt(b, await b.kald('press_key', { key: 'q' }));
});
test('a time of the switch that cannot be right is not used: the tab in front was shown before the one that was left', async () => {
  const b = browser({ fokusI: 'maal', aktiv: true });
  b.forlad(150);
  const query = b.u.chrome.tabs.query;
  b.u.chrome.tabs.query = async (q) => (await query(q)).map((t) => (t.id === 2 ? { ...t, lastAccessed: t.lastAccessed - 60000 } : t));
  intetSendt(b, await b.kald('press_key', { key: 'q' }));
});

// Finding 1: a no from before the user came back to the tab says nothing about the tab after it.
test('a late no, and the user has been in the tab since: the next key does not go to the visible tab', async () => {
  const b = browser({ fokusI: 'maal', aktiv: true });
  assert.equal((await b.kald('fill', { selector: '#f', value: 'a' })).ok, true);
  b.forlad(0);
  b.vedFokus = (ja) => { if (!ja) { b.vedFokus = null; b.frem(); b.forlad(150); } };
  intetSendt(b, await b.kald('press_key', { key: 'q' }));
});
test('a late no in a call that ends without keys, and the user has been in the tab since: the next call sends nothing', async () => {
  const b = browser({ fokusI: 'maal', aktiv: true });
  assert.equal((await b.kald('fill', { selector: '#f', value: 'a' })).ok, true);
  b.forlad(0); b.feltVaek = true;
  b.vedFokus = (ja) => { if (!ja) { b.vedFokus = null; b.frem(); } };
  const s = await b.kald('set_combobox', { selector: '#f', values: ['Aarhus'], wait_ms: 100 });
  assert.equal(s.results[0].error, 'focus-moved', JSON.stringify(s));
  b.forlad(150);
  intetSendt(b, await b.kald('press_key', { key: 'q' }));
});

// Finding 4
for (const ja of [false, true]) {
  test(`ten tabs closed while a ${ja ? 'yes' : 'no'} is on the way leave nothing behind`, async () => {
    let rester = 0;
    for (let i = 0; i < 10; i++) {
      const b = browser({ fokusI: ja ? 'maal' : 'anden', aktiv: ja });
      b.vedFokus = () => { b.vedFokus = null; b.luk(); };
      await b.kald('press_key', { key: 'q' }).catch(() => {});
      assert.ok(b.lukket); assert.deepEqual([...b.maal, ...b.fremmed], []);
      for (const n of ['tastBevis', 'tastVerden', 'tastFremme', 'tastBagved', 'tastSpoerges', 'tastKoe', 'tastSendt', 'fokusEmuleret']) {
        rester += vm.runInContext(`typeof ${n} === 'undefined' ? 0 : ${n}.size`, b.u.ctx);
      }
    }
    assert.equal(rester, 0);
  });
}

// VIVALDI-2: the fill holds emulated focus, and waits for the browser's answer to its text. The document then always says yes.
for (const rute of ['synlig', 'egen']) {
  test(`fill and press_key at once, and the user switches tab: ${rute === 'egen' ? 'Chrome, both land in the tab, without a wait' : 'no key lands in the visible tab'}`, async () => {
    const b = browser({ rute, fokusI: 'maal', aktiv: true }); let tast, ms;
    b.vedTast = async (_b, p) => {
      if (p.text !== HEM) return;
      b.forlad(150);
      const t0 = Date.now(); tast = await b.kald('press_key', { key: 'q' }); ms = Date.now() - t0;
    };
    const s = await b.kald('fill', { selector: '#f', value: HEM });
    assert.deepEqual(b.fremmed, [], 'keys went to the visible tab');
    if (rute === 'egen') { assert.deepEqual(b.maal, [HEM, 'q', 'q']); assert.ok(ms < 300, `${ms} ms`); assert.equal(s.ok, true, JSON.stringify(s)); }
    else { assert.deepEqual(b.maal, [HEM]); assert.equal(tast.error, FEJL, JSON.stringify(tast)); assert.equal(tast.sent, false); }
    assert.equal(b.emuleret, false, 'the page is left with emulated focus');
  });
}
test('fill starts while press_key is asking: the emulated focus is not taken for a yes', async () => {
  const b = browser({ fokusI: 'anden', fokusMs: 30 });
  const [t, f] = await Promise.all([b.kald('press_key', { key: 'q' }), b.kald('fill', { selector: '#f', value: HEM })]);
  intetSendt(b, t); intetSendt(b, f); assert.equal(b.emuleret, false);
});

// Finding 3
test('set_combobox: the first value was skipped and the second refused: sent: false', async () => {
  const b = browser(); b.skjult = 1;
  const s = await b.kald('set_combobox', { selector: '#f', values: ['Aarhus', 'Odense'], wait_ms: 100 });
  assert.equal(s.results[0].error, 'input-not-visible', JSON.stringify(s)); intetSendt(b, s);
});
test('set_date: the typed way failed before it sent anything, and the calendar was refused: sent: false', async () => {
  const b = browser(); b.fokusFejl = true;
  intetSendt(b, await b.kald('set_date', { selector: '#f', date: '2020-03-01' }));
});
for (const [navn, metode, x] of [['fill', 'fill', { selector: '#f', value: HEM }], ['fill, text selector', 'fill', { selector: 'text=Navn', value: HEM }],
  ['set_combobox', 'set_combobox', { selector: '#f', values: ['Aarhus'], wait_ms: 100 }], ['set_date', 'set_date', { selector: '#f', date: '2026-12-26' }]]) {
  test(`${navn}: the user leaves between the first check and the first key: sent: false`, async () => {
    const b = browser({ fokusI: 'maal', aktiv: true }), send = b.u.ctx.tastVagt;
    b.u.ctx.tastVagt = async (...a) => { await send(...a); b.forlad(0); };
    intetSendt(b, await b.kald(metode, x));
  });
}

// Two calls in the same tab: what the other call sent is not this call's.
for (const [navn, metode, x] of [['fill', 'fill', { selector: '#f', value: HEM }], ['fill, text selector', 'fill', { selector: 'text=Navn', value: HEM }],
  ['set_combobox', 'set_combobox', { selector: '#f', values: ['Aarhus'], wait_ms: 100 }], ['set_date', 'set_date', { selector: '#f', date: '2026-12-26' }]]) {
  test(`${navn}: another call sends a key in the tab, and the user leaves before this one sends anything: sent: false`, async () => {
    const b = browser({ fokusI: 'maal', aktiv: true }), vagt = b.u.ctx.tastVagt;
    b.u.ctx.tastVagt = async (...a) => { await vagt(...a); b.u.ctx.tastVagt = vagt; await b.kald('press_key', { key: 'q' }); b.forlad(0); };
    intetSendt(b, await b.kald(metode, x)); assert.deepEqual(b.maal, ['q', 'q']);
  });
}
test('set_combobox: an empty field lost focus, and the next value is refused: nothing was emptied, so sent: false', async () => {
  const b = browser({ fokusI: 'maal', aktiv: true }), vagt = b.u.ctx.tastVagt; let nr = 0;
  b.feltVaek = true;
  b.u.ctx.tastVagt = (...a) => { if (++nr === 2) b.forlad(0); return vagt(...a); };
  const s = await b.kald('set_combobox', { selector: '#f', values: ['Aarhus', 'Odense'], wait_ms: 100 });
  assert.equal(s.results[0].error, 'focus-moved', JSON.stringify(s)); intetSendt(b, s);
});
for (const [navn, metode, x] of [['fill, text selector', 'fill', { selector: 'text=Navn', value: HEM }], ['set_combobox', 'set_combobox', { selector: '#f', values: ['Aarhus'], wait_ms: 100 }]]) {
  test(`${navn}: the field was emptied from inside the page before the user left: not sent: false`, async () => {
    const b = browser({ fokusI: 'maal', aktiv: true, felt: 'gammel' }); b.toemt = 'emptied';
    const s = await b.kald(metode, x);
    afvist(b, s); assert.equal(s.maybe_landed, true, JSON.stringify(s)); assert.equal(s.sent, undefined);
  });
}
test('fill is ready for emulated focus while press_key is asking: it is turned on only after the answer', async () => {
  const b = browser({ fokusI: 'maal', aktiv: true, fokusMs: 40 }), vagt = b.u.ctx.tastVagt; let tast;
  // A barrier, not a guess at the time: fill goes on to the emulated focus only when the question of press_key is on its way.
  b.u.ctx.tastVagt = async (...a) => {
    await vagt(...a); b.u.ctx.tastVagt = vagt;
    tast = b.kald('press_key', { key: 'q' });
    while (!b.spoerges) await new Promise((r) => setTimeout(r, 1));
  };
  assert.equal((await b.kald('fill', { selector: '#f', value: HEM })).ok, true);
  assert.notEqual((await tast).error, FEJL);
  assert.equal(b.taendtImens, 0, 'emulated focus was turned on while the tab was being asked'); assert.deepEqual(b.fremmed, []);
});
test('fill: the user leaves while the emulated focus is turned on again after the last check: nothing is sent', async () => {
  const b = browser({ fokusI: 'maal', aktiv: true }); let nr = 0;
  b.vedTaendt = () => { if (++nr === 1) b.frem(); else b.forlad(0); };
  intetSendt(b, await b.kald('fill', { selector: '#f', value: HEM })); assert.ok(nr >= 2);
});

// Finding 2: the first call after a restart, in a background tab that has had focus all along. Before the change: one answer and a few ms.
const SKIFT = [['the last switch is long ago', {}], ['the user switched between two other tabs just now', { skiftet: 0 }],
  ['the tab was opened in the background after the switch', { nyFane: true }], ['the browser does not tell when', { skiftet: NaN }]];
for (const fokusMs of [600, 3]) for (const [hvad, o] of SKIFT) {
  test(`Chrome: the first call of a new worker waits at most 300 ms more, with ${fokusMs} ms per answer: ${hvad}`, async (t) => {
    for (const [metode, x] of TO_VEJE) {
      const b = browser({ rute: 'egen', fokusMs, ...o }); b.egenFokus = true;
      let foerste = 0; b.vedTast = () => { foerste ||= Date.now(); };
      const t0 = Date.now(), s = await b.kald(metode, x);
      t.diagnostic(`${metode}, ${fokusMs} ms per answer: first key after ${foerste - t0} ms`);
      assert.notEqual(s.error, FEJL); assert.deepEqual(b.fremmed, []); assert.ok(b.maal.length > 0);
      assert.ok(foerste - t0 < fokusMs + 300, `${metode}: ${foerste - t0} ms`);
    }
  });
}
test('Chrome: neither the browser nor the page tells when: the key comes after at most a second', async () => {
  for (const skiftet of [0, NaN]) {
    const b = browser({ rute: 'egen', skiftet, sidenSiger: false }); b.egenFokus = true;
    const t0 = Date.now(), s = await b.kald('press_key', { key: 'q' });
    assert.deepEqual(b.maal, ['q', 'q'], JSON.stringify(s)); assert.ok(Date.now() - t0 < 1500);
  }
});
