/**
 * Keys go only to a tab that gets them (1.38).
 *
 * MEASURED in Vivaldi 8.3 on Linux, 26 December 2026: `browser_fill` in a background tab typed all 20 characters into the tab the user was looking
 * at, 20 of 20, and answered only "field-is-empty". With the cursor in the address bar the text landed there, also when the tab was in front.
 *
 * The browser below is a model of that: page focus and keys take the same way (that is what was measured in five browsers). `rute` says where:
 *   'egen'   Chrome, Edge, Brave, Opera: Input.* gives the tab focus, and the keys land there, in front or not
 *   'synlig' Vivaldi: focus and keys go to the part of the window that has focus; `fokusI` is that part ('maal' = our tab, 'anden', 'adressefelt')
 * Everything that is not the tab itself and gets a key or a text, is written down in `fremmed`. The rule is that it stays empty.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';
import { koerTrin } from '../mcp-server/batch.js';

const HEM = 'syntetisk-4711';
const FEJL = 'tab-gets-no-keys';

function browser({ rute = 'synlig', fokusI = 'anden', aktiv = false, felt = '', sideLyver = false, efterFelt = null } = {}) {
  const b = { rute, fokusI, aktiv, felt, fremmed: [], maal: [], raekke: [], egenFokus: false, emuleret: false, klik: 0, proever: 0, vedTast: null, sigerJaTil: 0 };
  b.forlad = (ms) => { b.fokusI = 'anden'; b.aktiv = false; b.egenFokus = false; b.sigerJaTil = Date.now() + ms; };   // Vivaldi: the tab still says yes for `ms`
  const fane = () => ({ id: 1, url: 'https://x.example', windowId: 1, active: b.aktiv });
  const harFokus = () => (b.rute === 'egen' ? b.egenFokus : b.fokusI === 'maal' || Date.now() < b.sigerJaTil);
  const u = indlaesUdvidelse({ svar: {
    'debugger.attach': undefined, 'debugger.detach': undefined, 'debugger.getTargets': [{ tabId: 1, attached: true }],
    'tabs.get': fane, 'tabs.query': () => [fane()], 'tabs.update': undefined, 'windows.update': undefined,
  } });
  // The model answers the question about keys itself, so it goes around the stub's own answer.
  const send = async (_m, metode, p = {}) => {
    b.raekke.push(metode === 'Input.dispatchKeyEvent' ? `${metode}:${p.type}` : metode);
    if (metode === 'Emulation.setFocusEmulationEnabled') { b.emuleret = p.enabled; return {}; }
    if (metode === 'Page.getFrameTree') return { frameTree: { frame: { id: 'F1' } } };
    if (metode === 'Page.createIsolatedWorld') { assert.equal(p.frameId, 'F1'); return { executionContextId: 77 }; }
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
      if (!stille && b.vedTast) b.vedTast(b);
      return {};
    }
    if (metode !== 'Runtime.evaluate') return {};
    const x = String(p.expression || '');
    if (/hasFocus/.test(x)) {
      await new Promise((r) => setTimeout(r, 3));   // the answer takes time: text sent before it would show
      if (sideLyver && p.contextId !== 77) return { result: { value: true } };
      return { result: { value: b.emuleret || harFokus() } };
    }
    const v = (value) => ({ result: { value } });
    if (x.includes('window.__bmcpVagt = v')) { b.klik++; return v({ armet: true }); }
    if (x.includes('getBoundingClientRect')) return v({ x: 10, y: 10, tag: 'INPUT', found: true });
    if (x.includes("setAttribute('data-bmcp-combo") || x.includes('return el.isConnected && el === document.activeElement') || x.startsWith('document.activeElement === document.querySelector')) return v(true);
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
    if (x.includes('return { v: v, ramme: ramme }')) return v({ v: efterFelt === null ? b.felt : efterFelt, ramme: null });
    if (x.includes('placeholder')) return v(JSON.stringify({ found: true, tag: 'INPUT', inputType: 'text', min: '', max: '', readOnly: !!b.kunKalender, disabled: false, placeholder: 'DD/MM/YYYY', ariaLabel: '', value: b.felt }));
    if (x.includes('el.value !== undefined')) return v(JSON.stringify({ value: b.felt }));
    if (x.includes('.react-datepicker__current-month')) return v(JSON.stringify({ text: 'January 2020' }));
    if (x.includes('.ant-picker-dropdown')) return v(true);
    if (x.includes("'value' in el") || x.includes('"value" in a') || x.includes("'value' in a")) return v(b.felt);
    return v(null);
  };
  Object.defineProperty(u.chrome.debugger, 'sendCommand', { value: send, configurable: true });
  u.ctx.chrome.scripting.executeScript = async ({ func }) => [{ result: func?.name === 'klikMaal' ? { x: 10, y: 10, tag: 'INPUT', found: true } : null }];
  u.hent('sessions').set(9876, { tabIds: new Set([1]), activeTabId: 1, groupId: 1, label: 't', color: 'blue' });
  b.u = u; b.kald = (metode, p) => u.hent('dispatch')(9876, metode, p);
  return b;
}

const VEJE = {
  'fill, empty field': (b) => b.kald('fill', { selector: '#f', value: HEM }),
  'fill, field with text': (b) => { b.felt = 'gammel'; return b.kald('fill', { selector: '#f', value: HEM }); },
  'fill, text selector': (b) => b.kald('fill', { selector: 'text=Navn', value: HEM }),
  'press_key, a character': (b) => b.kald('press_key', { key: 'q' }),
  'press_key, Enter': (b) => b.kald('press_key', { key: 'Enter' }),
  'press_key, a shortcut': (b) => b.kald('press_key', { key: 'a', ctrl: true }),
  'set_combobox': (b) => b.kald('set_combobox', { selector: '#f', values: ['Aarhus'], wait_ms: 100 }),
  'set_date, typed': (b) => b.kald('set_date', { selector: '#f', date: '2026-12-26' }),
  'set_date, calendar keys': (b) => { b.kunKalender = true; return b.kald('set_date', { selector: '#f', date: '2020-03-01' }); },
};

for (const [navn, vej] of Object.entries(VEJE)) {
  for (const [hvor, o] of [['a background tab', { fokusI: 'anden' }], ['a tab in front, cursor in the address bar', { fokusI: 'adressefelt', aktiv: true }]]) {
    test(`${navn} · ${hvor}: nothing is sent elsewhere, and the answer says so`, async () => {
      const b = browser(o), foer = navn.includes('with text') ? 'gammel' : '';
      const s = await vej(b);
      assert.deepEqual(b.fremmed, [], 'keys or text went to something other than the tab');
      assert.equal(s.ok, false, JSON.stringify(s));
      assert.equal(s.error, FEJL, JSON.stringify(s));
      assert.equal(s.sent, false, JSON.stringify(s));
      assert.equal(b.felt, foer, 'the field was changed by a refused call');
      assert.match(s.note, /browser_switch_tab and bring_to_front: true \(ask the user first\)/);
      assert.ok(s.note.length < 340, `the note is ${s.note.length} characters`);
      assert.doesNotMatch(JSON.stringify(s), new RegExp(HEM), 'the text itself is in the answer');
    });
  }
  test(`${navn} · Chrome, background tab without focus: works as before, one silent question`, async () => {
    const b = browser({ rute: 'egen' });
    const s = await vej(b);
    assert.notEqual(s.error, FEJL, JSON.stringify(s));
    assert.ok(b.maal.length > 0, 'nothing was sent to the tab');
    assert.deepEqual(b.fremmed, []);
    assert.equal(b.proever, 1, 'the silent event is sent once; after that the tab has focus');
  });
}

// The owner's rule, 26 December 2026: the advice for Chrome ("Chrome does not deliver keystrokes ... try again") must not come when the keys go elsewhere.
const GAMMELT_RAAD = /field-is-empty|not-delivered|does not deliver/;
for (const [navn, vej] of Object.entries(VEJE)) {
  test(`${navn} · the same call twice in a background tab: nothing is sent, and the same honest answer both times`, async () => {
    const b = browser(), svar = [];
    for (let i = 0; i < 2; i++) {
      svar.push(await vej(b));
      assert.deepEqual(b.fremmed, [], `call ${i + 1} sent keys or text to something other than the tab`);
      assert.equal(svar[i].error, FEJL, JSON.stringify(svar[i])); assert.equal(svar[i].sent, false);
      assert.match(svar[i].note, /Show the tab with browser_switch_tab .*, then try again/);
      assert.doesNotMatch(JSON.stringify(svar[i]), GAMMELT_RAAD);
    }
    assert.ok(!b.raekke.includes('Input.dispatchMouseEvent'), 'a refused call clicked in the page');
    assert.deepEqual(svar[1], svar[0]);
  });
}
for (const [navn, vej] of Object.entries(VEJE).filter(([n]) => !/set_date/.test(n))) {   // set_date reads the field and never gives that advice
  test(`${navn} · the cursor leaves for the address bar right after the check: not the advice for Chrome, and nothing is typed again`, async () => {
    const b = browser({ fokusI: 'maal', aktiv: true });
    const send = b.u.chrome.debugger.sendCommand; let vaek = false;
    Object.defineProperty(b.u.chrome.debugger, 'sendCommand', { value: (m, metode, p) => {
      if (!vaek && (metode === 'Input.insertText' || p?.type === 'keyDown')) { vaek = true; b.fokusI = 'adressefelt'; }
      return send(m, metode, p);
    } });
    b.u.ctx.armerTastBevis = async () => ({ id: 'k', rammer: 1 }); b.u.ctx.laesTastBevis = async () => ({ landed: false });
    const s = await vej(b);
    assert.equal(s.error, FEJL, JSON.stringify(s)); assert.equal(s.maybe_landed, true); assert.equal(s.sent, undefined);
    assert.doesNotMatch(JSON.stringify(s), GAMMELT_RAAD);
    assert.ok(b.fremmed.filter((t) => t === HEM).length <= 1, 'the whole text was sent twice');
    const foer = b.fremmed.length, igen = await vej(b);
    assert.equal(igen.error, FEJL); assert.equal(igen.sent, false); assert.equal(b.fremmed.length, foer, 'the next call sent more');
  });
}

test('browser_batch: the refused fill stops the batch, and no key is sent', async () => {
  const b = browser(), metode = { browser_fill: 'fill', browser_press_key: 'press_key' };
  const trin = [{ nr: 1, frist: 1, tool: 'browser_fill', args: { selector: '#f', value: HEM } }, { nr: 2, frist: 1, tool: 'browser_press_key', args: { key: 'q' } }];
  const r = await koerTrin(trin, { nu: Date.now, budget: 9000, aborteret: () => false, forbindelseFejl: () => null,
    udfoer: async (t) => { const s = await b.kald(metode[t.tool], t.args); return { content: [{ type: 'text', text: JSON.stringify(s) }] }; } });
  assert.deepEqual(b.fremmed, []);
  assert.equal(r.koert.length, 1, 'the batch went on after the refusal');
  assert.match(r.aarsag, /tab-gets-no-keys/);
  const r2 = await koerTrin(trin, { nu: Date.now, budget: 9000, aborteret: () => false, forbindelseFejl: () => null,
    udfoer: async (t) => ({ content: [{ type: 'text', text: JSON.stringify(await b.kald(metode[t.tool], t.args)) }] }) });
  assert.deepEqual(b.fremmed, [], 'the second batch sent keys');
  assert.equal(r2.aarsag, r.aarsag); assert.doesNotMatch(JSON.stringify([r.koert, r2.koert]), GAMMELT_RAAD);
});

test('the silent event carries no key and no text, and is a system key', async () => {
  const b = browser(); const p = [];
  const send = b.u.chrome.debugger.sendCommand;
  Object.defineProperty(b.u.chrome.debugger, 'sendCommand', { value: (m, metode, x) => { if (metode.startsWith('Input.')) p.push(JSON.parse(JSON.stringify(x))); return send(m, metode, x); } });
  await VEJE['press_key, a character'](b);
  assert.deepEqual(p, [{ type: 'char', isSystemKey: true }]);
});

test('a tab that has focus is not asked with an event', async () => {
  const b = browser({ fokusI: 'maal', aktiv: true });
  assert.equal((await VEJE['fill, empty field'](b)).ok, true);
  assert.equal(b.proever, 0); assert.equal(b.felt, HEM); assert.deepEqual(b.fremmed, []);
});

test('a page that replaces document.hasFocus does not get the keys sent elsewhere', async () => {
  const b = browser({ sideLyver: true });
  assert.equal((await VEJE['fill, empty field'](b)).error, FEJL);
  assert.deepEqual(b.fremmed, []);
});

test('a new document in the tab: the old world is not trusted, and a page world with the same number is not asked', async () => {
  const b = browser({ fokusI: 'maal', aktiv: true });
  assert.equal((await b.kald('fill', { selector: '#f', value: 'a' })).ok, true);
  // The tab navigated. Number 77 is now the page's own world, whose document.hasFocus always says true; only an expression without our mark gets that far.
  const send = b.u.chrome.debugger.sendCommand; let ny = 0; b.fokusI = 'anden'; b.aktiv = false; b.felt = '';
  Object.defineProperty(b.u.chrome.debugger, 'sendCommand', { value: async (m, metode, x) => {
    if (metode === 'Page.createIsolatedWorld') { ny++; return { executionContextId: 78 }; }
    if (metode === 'Runtime.evaluate' && x.contextId === 77) return { result: { value: /=== 1 \?/.test(x.expression) ? null : true } };
    return send(m, metode, metode === 'Runtime.evaluate' && x.contextId === 78 ? { ...x, contextId: 77 } : x);
  } });
  assert.equal((await b.kald('fill', { selector: '#f', value: HEM })).error, FEJL);
  assert.equal(ny, 1); assert.deepEqual(b.fremmed, []);
});

test('the user switches tab in the middle of a fill: the text is not sent, and the answer says what may have changed', async () => {
  const b = browser({ fokusI: 'maal', aktiv: true, felt: 'gammel' });
  b.vedTast = (x) => { if (x.maal.includes('Backspace')) { x.fokusI = 'anden'; x.aktiv = false; } };
  const s = await b.kald('fill', { selector: '#f', value: HEM });
  assert.ok(!b.fremmed.join('').includes(HEM), 'the text went to the other tab');
  assert.equal(s.error, FEJL, JSON.stringify(s));
  assert.equal(s.sent, undefined); assert.equal(s.maybe_landed, true);
});

test('the user switches tab while text is typed key by key: the rest is not sent', async () => {
  const b = browser({ fokusI: 'maal', aktiv: true });
  b.vedTast = (x) => { if (x.maal.filter((t) => t === 'c').length) { x.fokusI = 'anden'; x.aktiv = false; } };
  const s = await b.kald('fill', { selector: 'text=Navn', value: 'abcdefgh' });
  assert.deepEqual(b.fremmed.filter((t) => t !== 'c'), [], 'only the keyUp of the last key may follow');
  assert.equal(s.error, FEJL, JSON.stringify(s)); assert.equal(s.maybe_landed, true);
});

test('the answer is asked anew in every call: a tab that lost focus since is refused', async () => {
  const b = browser({ fokusI: 'maal', aktiv: true });
  assert.equal((await b.kald('fill', { selector: '#f', value: 'a' })).ok, true);
  b.fokusI = 'adressefelt'; b.felt = '';      // still in front: only the document can tell
  assert.equal((await b.kald('fill', { selector: '#f', value: HEM })).error, FEJL);
  assert.deepEqual(b.fremmed, []);
});

test('no answer about focus is not a yes: press_key sends nothing', async () => {
  const b = browser({ rute: 'egen' }); const send = b.u.chrome.debugger.sendCommand;
  Object.defineProperty(b.u.chrome.debugger, 'sendCommand', { value: (m, metode, x) => (metode === 'Runtime.evaluate' && /hasFocus/.test(x.expression) ? new Promise(() => {}) : send(m, metode, x)) });
  const s = await b.kald('press_key', { key: 'q' });
  assert.equal(s.ok, false); assert.equal(s.sent, false, JSON.stringify(s)); assert.deepEqual(b.maal, []);
});

// MEASURED 27/12 in Vivaldi: just after a switch the tab that was left still says it has focus, and the whole text landed in the visible tab.
for (const [navn, metode, x] of [['fill', 'fill', { selector: '#f', value: HEM }], ['press_key', 'press_key', { key: 'q' }]]) {
  test(`${navn}: the user has just left the tab, and it still says it has focus: nothing is sent`, async () => {
    const b = browser({ fokusI: 'maal', aktiv: true });
    assert.equal((await b.kald('fill', { selector: '#f', value: 'a' })).ok, true); b.felt = '';
    b.forlad(150);
    const s = await b.kald(metode, x);
    assert.deepEqual(b.fremmed, []); assert.equal(s.error, FEJL, JSON.stringify(s)); assert.equal(s.sent, false);
  });
}
test('a tab only the browser has told was in front is not believed either, just after it was left', async () => {
  const b = browser({ fokusI: 'maal', aktiv: true });
  for (const fn of b.u.lyttere.get('tabs.onActivated')) fn({ tabId: 1, windowId: 1 });
  b.forlad(150);
  const s = await b.kald('fill', { selector: '#f', value: HEM });
  assert.deepEqual(b.fremmed, []); assert.equal(s.sent, false, JSON.stringify(s));
});
test('the user leaves the tab while text is typed key by key, and it still says it has focus: the rest is not sent', async () => {
  const b = browser({ fokusI: 'maal', aktiv: true });
  b.vedTast = (y) => { if (y.aktiv && y.maal.includes('c')) y.forlad(150); };
  const s = await b.kald('fill', { selector: 'text=Navn', value: 'abcdefgh' });
  assert.deepEqual(b.fremmed.filter((t) => t !== 'c'), []); assert.equal(s.maybe_landed, true, JSON.stringify(s));
});
test('Chrome: a tab that was in front and then left still gets the text', async () => {
  const b = browser({ rute: 'egen', aktiv: true });
  assert.equal((await b.kald('fill', { selector: '#f', value: 'a' })).ok, true); b.felt = '';
  b.forlad(0);
  assert.equal((await b.kald('fill', { selector: '#f', value: HEM })).ok, true); assert.equal(b.felt, HEM);
});

// The two ways that write in several steps: a stop halfway is not sent: false, for an earlier step may have written (Codex, 27/12).
for (const kalender of [false, true]) {
  for (const midt of [false, true]) {
    test(`${kalender ? 'set_date, calendar keys' : 'set_combobox, two values'}: the keys stop ${midt ? 'halfway' : 'before the first one'}, and the answer says so`, async () => {
      const b = browser({ fokusI: midt ? 'maal' : 'anden', aktiv: midt });
      b.kunKalender = kalender;
      let skiftet = false;
      b.vedTast = () => { if (!skiftet && b.maal.length >= (kalender ? 2 : 1)) { skiftet = true; b.forlad(150); } };
      const s = kalender
        ? await b.kald('set_date', { selector: '#f', date: '2020-03-01' })
        : await b.kald('set_combobox', { selector: '#f', values: ['Aarhus', 'Odense'], wait_ms: 100 });
      assert.equal(s.error, 'tab-gets-no-keys');
      if (midt) { assert.ok(b.maal.length > 0); assert.equal(s.maybe_landed, true); assert.notEqual(s.sent, false); }
      else { assert.equal(b.maal.length, 0); assert.equal(s.sent, false); }
    });
  }
}

// MEASURED 27/12 in Chrome: with a page busy for 1.8 s the key landed before the check came (3 of 3), and was refused after (3 of 3).
test('Chrome: a page that is busy for 2 seconds still gets the key', async () => {
  const b = browser({ rute: 'egen', aktiv: true }); const send = b.u.chrome.debugger.sendCommand; let fri = 0;
  Object.defineProperty(b.u.chrome.debugger, 'sendCommand', { value: async (m, metode, x) => {
    if (metode === 'Page.getFrameTree' && !fri) fri = Date.now() + 2000;   // busy from the moment the tab is asked
    if (/^(Runtime|Page)\./.test(metode)) await new Promise((r) => setTimeout(r, Math.max(0, fri - Date.now())));
    return send(m, metode, x);
  } });
  const s = await b.kald('press_key', { key: 'q' });
  assert.deepEqual(b.maal, ['q', 'q'], JSON.stringify(s));   // keyDown and keyUp
});
