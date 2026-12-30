import './combobox-10-3-spejl.mjs';
/**
 * `set_combobox` maa ikke bruge 8,5 sekunder paa at sige nej til en almindelig <select>.
 *
 * MAALT 9/9-2026: den klikkede feltet, forsoegte at tomme det med en input-vaerdisaetter,
 * skrev tekst ind, og pollede 30 gange efter en listbox der aldrig kan opstaa paa en
 * <select> - for saa at svare "no-options-rendered". Kapaciteten fandtes hele tiden i
 * browser_select_option, som klarer samme felt paa 9 ms.
 *
 * Det dyre er ikke sekunderne. Det er at svaret ikke fortalte agenten hvad den skulle
 * goere i stedet, saa den proever noget andet tilfaeldigt.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';

test('en almindelig <select> afvises straks, med navnet paa det rigtige vaerktoej', async () => {
  const u = indlaesUdvidelse({ svar: {
    'debugger.attach': undefined,
    'debugger.getTargets': [{ tabId: 1, attached: true }],
    // Sidens svar paa "er det en SELECT?" er ja.
    'debugger.sendCommand': (_maal, metode) =>
      metode === 'Runtime.evaluate' ? { result: { value: true } } : {},
  } });
  const t0 = Date.now();
  const r = await u.hent('setCombobox')(1, '#s', ['Alfa']);
  const brugt = Date.now() - t0;
  assert.equal(r.ok, false, 'set_combobox kan ikke betjene en native select');
  assert.equal(r.error, 'native-select', 'fejlen skal kunne skelnes fra alle andre');
  assert.match(r.hint, /browser_select_option/, 'svaret skal navngive det vaerktoej der VIRKER');
  assert.ok(brugt < 1000, `maa ikke koste ventetid, brugte ${brugt} ms`);
});

test('et rigtigt div-dropdown gaar stadig den lange vej', async () => {
  const u = indlaesUdvidelse({ svar: {
    'debugger.attach': undefined,
    'debugger.getTargets': [{ tabId: 1, attached: true }],
    'debugger.sendCommand': (_maal, metode) =>
      metode === 'Runtime.evaluate' ? { result: { value: false } } : {},
    'scripting.executeScript': [{ result: null }],
  } });
  const r = await u.hent('setCombobox')(1, '#custom', ['Alfa'], { wait_ms: 100 });
  assert.notEqual(r.error, 'native-select', 'en div-dropdown maa ikke afvises som select');
});

// A div dropdown that RUNS the page code (1.37 walkthrough, b-F3): options choose on mousedown, a script click does nothing,
// and the filtered list is drawn `forsinket` polls after the text is typed.
function liste({ synlig = false, vaelgerPaaMousedown = true, lukkerKun = false, tomEfterValg = false, forsinket = 0, byer = ['Copenhagen', 'Oslo'] } = {}) {
  const s = { value: '', valgt: null, aaben: false, laest: 0, mus: 0, data: {} };
  const felt = { tagName: 'INPUT', get value() { return s.value; }, set value(v) { s.value = v; }, dispatchEvent: () => true, getAttribute: () => null, querySelectorAll: () => [],
    isConnected: true, setAttribute: () => {}, removeAttribute: () => {}, contains: x => x === felt,
    focus: () => { document.activeElement = felt; }, click: () => { s.aaben = true; } };
  const lav = (tekst) => {
    const o = { textContent: tekst, offsetHeight: 20, classList: { contains: () => false }, getAttribute: () => null,
      setAttribute: () => { s.maerket = o; }, removeAttribute: () => { if (s.maerket === o) s.maerket = null; },
      closest: (q) => (q.includes('[role="option"]') ? o : null), click: () => {},
      dispatchEvent: (e) => { if (e.type === 'mousedown' && lukkerKun) s.aaben = false;
        else if (e.type === 'mousedown' && vaelgerPaaMousedown) { s.value = tomEfterValg ? 'x' : tekst; s.valgt = tekst; s.aaben = false; } return true; } };
    return o;
  };
  const alle = byer.map(lav);
  // The list the page shows: the old, unfiltered one without the new city until it has been re-drawn.
  const nu = () => (s.laest++ < forsinket ? [lav('Aarhus')] : alle.filter((o) => o.textContent.toLowerCase().startsWith(s.value.toLowerCase())));
  const boks = { offsetHeight: 100, querySelectorAll: (q) => (q.includes('role="option"') ? nu() : []) };
  const body = {};
  felt.parentElement = { parentElement: body, querySelectorAll: () => [felt] };
  const document = { body, activeElement: felt, createDocumentFragment: () => ({ querySelector: () => null }), getElementById: () => null, visibilityState: synlig ? 'visible' : 'hidden',
    querySelector: (q) => (q === '[data-bmcp-opt]' ? s.maerket || null : felt),
    querySelectorAll: (q) => (q === '[data-bmcp-opt]' ? (s.maerket ? [s.maerket] : []) : s.aaben ? [boks] : []) };
  class Haendelse { constructor(type) { this.type = type; } }
  const miljoe = { document, MouseEvent: Haendelse, PointerEvent: Haendelse, Event: Haendelse,
    HTMLInputElement: class {}, HTMLTextAreaElement: class {} };
  const u = indlaesUdvidelse({ svar: {
    'debugger.attach': undefined, 'debugger.detach': undefined,
    'debugger.getTargets': [{ tabId: 1, attached: true }],
    'scripting.executeScript': (i) => [{ result: vm.runInNewContext(`(${i.func})(...${JSON.stringify(i.args || [])})`, miljoe) }],
    'debugger.sendCommand': (_m, metode, p = {}) => {
      if (metode === 'Input.insertText') { s.value += p.text; s.aaben = true; s.laest = 0; return {}; }
      if (metode !== 'Runtime.evaluate') return {};
      return { result: { value: vm.runInNewContext(p.expression, miljoe) } };
    },
  } });
  u.ctx.resolveElement = async (_t, sel) => ({ found: true, x: sel === '[data-bmcp-opt]' ? 50 : 10, y: 10 });
  u.ctx.debuggerClick = async (_t, x) => {
    if (x === 50) { s.mus++; s.maerket.dispatchEvent({ type: 'mousedown' }); }
    return { landed: true };
  };
  return { u, s, vaelg: (v, opts) => u.hent('setCombobox')(1, '#city', [v], { wait_ms: 1500, ...opts }) };
}

test('an option that is chosen on mousedown is chosen, in a hidden and in a visible tab', async () => {
  for (const synlig of [false, true]) {
    const { s, vaelg } = liste({ synlig });
    const r = await vaelg('Copenhagen');
    assert.equal(s.valgt, 'Copenhagen', `synlig ${synlig}: nothing was chosen: ${JSON.stringify(r)}`);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.results[0].selected, 'Copenhagen');
    assert.notEqual(r.results[0].verified, false, JSON.stringify(r));
    assert.equal(s.mus, synlig ? 1 : 0, 'a visible tab gets a real mouse click');
  }
});

test('an option click the page ignores is not reported as selected', async () => {
  const { vaelg } = liste({ vaelgerPaaMousedown: false });
  const r = await vaelg('Copenhagen');
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.equal(r.results[0].error, 'not-selected');
  assert.equal(r.results[0].field_text, 'Cope', 'the answer says what was left in the field');
});

test('a list that closes without choosing is not reported as selected, though the search text is the start of the option', async () => {
  const { s, vaelg } = liste({ lukkerKun: true });
  const r = await vaelg('Copenhagen');
  assert.equal(s.valgt, null);
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.equal(r.results[0].error, 'not-selected', JSON.stringify(r));
  assert.equal(r.results[0].field_text, 'Cope');
});

test('a choice that is not proven says so at the top of the answer, where a batch looks', async () => {
  const { s, vaelg } = liste({ tomEfterValg: true });
  const r = await vaelg('Copenhagen');
  assert.equal(s.valgt, 'Copenhagen');
  assert.deepEqual([r.ok, r.unverified, r.results[0].verified], [true, true, false], JSON.stringify(r));
  assert.match(r.note, /not proven/);
});

test('a stale list is waited out before no-match is reported', async () => {
  const { s, vaelg } = liste({ forsinket: 4 });
  const r = await vaelg('Copenhagen');
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(s.valgt, 'Copenhagen');
});

test('a value that is not in the list is no-match, with the text left in the field', async () => {
  const { vaelg } = liste();
  const r = await vaelg('Copenhagen K', { wait_ms: 300 });
  assert.equal(r.results[0].error, 'no-match-found', JSON.stringify(r));
  assert.equal(r.results[0].field_text, 'Cope');
});
