/**
 * fill on a field that cannot take text says so - and types nothing.
 *
 * MEASURED 2026-10-04 (Ant Design TreeSelect, multiple, no showSearch): the search input is
 * readonly. fill typed into it, saw nothing land and answered field-is-empty with "the tab is
 * probably in the background ... call browser_switch_tab". The tab was in front; after
 * switch_tab the same call gave the same answer. The agent was sent after the wrong cause.
 * The text-selector branch also carried Danish in the same note ("er i baggrunden, hvor"),
 * which the oe/ae/aa guard in intet-dansk-i-svar cannot see.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';

// The harness runs extension/ only: a fix in one copy must not pass here.
test('both copies of background.js are byte-identical', () => {
  const laes = (sti) => readFileSync(new URL('../' + sti, import.meta.url));
  assert.ok(laes('extension/background.js').equals(laes('mcp-server/extension/background.js')), 'extension/ and mcp-server/extension/ differ');
});

const fane = { id: 1, url: 'https://x.example', windowId: 1, active: true };

function side({ readOnly = false, disabled = false, value = '', landerTrodsReadonly = false, disabledVedFokus = false } = {}) {
  const s = { value, input: [] };
  const svar = (v) => ({ result: { value: v } });
  const u = indlaesUdvidelse({ svar: {
    'debugger.attach': undefined, 'debugger.detach': undefined,
    'debugger.getTargets': [{ tabId: 1, attached: true }],
    'tabs.get': fane, 'tabs.query': [fane],
    'scripting.executeScript': () => [{ result: { x: 10, y: 10, tag: 'INPUT', found: true } }],
    'debugger.sendCommand': (_m, metode, p = {}) => {
      if (metode === 'DOM.getDocument') return { root: { nodeId: 1 } };
      if (metode === 'DOM.querySelector') return { nodeId: 2 };
      if (metode === 'Runtime.evaluate') {
        if (String(p?.expression || '').includes('window.__bmcpVagt = v')) return { result: { value: { armet: true } } };
        const x = p.expression || '';
        if (x.includes('getBoundingClientRect')) return svar({ x: 10, y: 10, tag: 'INPUT', found: true });
        if (x.includes('isContentEditable')) return svar(false);
        // R50: rydningen med setteren KOERES mod et felt - stubben afgoer ikke selv, om et readonly-felt ryddes.
        if (x.includes("setter.call(el, '')")) {
          class Input {}
          Object.defineProperty(Input.prototype, 'value', { set(v) { s.value = v; }, get() { return s.value; } });
          const felt = Object.create(Input.prototype, { readOnly: { value: readOnly }, disabled: { value: disabled }, tagName: { value: 'INPUT' } });
          felt.matches = (q) => q === ':disabled' && disabledVedFokus;
          felt.dispatchEvent = () => true;
          return svar(vm.runInNewContext(x, { document: { activeElement: felt }, HTMLInputElement: Input, HTMLTextAreaElement: Input, Event: class {} }));
        }
        if (x.includes('readOnly')) return svar(disabled ? 'disabled' : readOnly ? 'readonly' : null);
        if (x.includes('_valueTracker')) return svar({ v: s.value, ramme: null });
        if (x.includes('activeElement')) return svar(s.value);
        return svar(null);
      }
      if (metode === 'Input.insertText' || metode === 'Input.dispatchKeyEvent') {
        s.input.push(metode);
        const lander = ((!readOnly && !disabled) || landerTrodsReadonly) && !disabledVedFokus;
        if (metode === 'Input.insertText' && lander) s.value += p.text;
        if (metode === 'Input.dispatchKeyEvent' && p.text && p.type !== 'keyUp' && lander) s.value += p.text;
      }
      return {};
    },
  } });
  u.hent('sessions').set(9876, { tabIds: new Set([1]), activeTabId: 1, groupId: 1, label: 't', color: 'blue' });
  return { u, s };
}

// R50 (Opus, MAALT i Chrome): «types nothing» laaste netop regressionen fast - Ant Design 5's soegefelter og
// anti-autofill-felter er readonly, indtil de faar fokus, og blev afvist foer der blev skrevet. Nu: ingen Backspace,
// vaerdien bevaret, og field-is-readonly naar teksten ikke landede.
test('fill on a readonly field answers field-is-readonly, sends no Backspace and keeps the value', async () => {
  const { u, s } = side({ readOnly: true });
  const svar = await u.hent('dispatch')(9876, 'fill', { selector: '#search', value: 'Child' });
  assert.equal(svar.ok, false);
  assert.equal(svar.error, 'field-is-readonly', `wrong cause given: ${JSON.stringify(svar)}`);
  assert.doesNotMatch(String(svar.note), /switch_tab|background/, 'a readonly field is not a background tab');
  assert.ok(!s.input.includes('Input.dispatchKeyEvent'), `Backspace or keys were sent into a readonly field: ${s.input.join(',')}`);
  assert.equal(s.value, '');
  const fast = side({ readOnly: true, value: 'fixed' });
  const svar2 = await fast.u.hent('dispatch')(9876, 'fill', { selector: '#fixed', value: 'new' });
  assert.equal(svar2.error, 'field-is-readonly', JSON.stringify(svar2));
  assert.equal(fast.s.value, 'fixed', '875b160 deleted the value of a readonly field');
});

test('a field that is readonly until it gets focus (Ant Design 5, anti-autofill) still takes the text', async () => {
  const { u, s } = side({ readOnly: true, landerTrodsReadonly: true });
  const svar = await u.hent('dispatch')(9876, 'fill', { selector: '#search', value: 'your' });
  assert.equal(svar.ok, true, `a field that took the text was refused as read-only: ${JSON.stringify(svar)}`);
  assert.equal(s.value, 'your');
});

test('fill on a disabled field answers field-is-disabled', async () => {
  const { u } = side({ disabled: true });
  const svar = await u.hent('dispatch')(9876, 'fill', { selector: '#f', value: 'x' });
  assert.equal(svar.error, 'field-is-disabled', JSON.stringify(svar));
});

test('fill on a normal field is unchanged', async () => {
  const { u, s } = side();
  const svar = await u.hent('dispatch')(9876, 'fill', { selector: '#f', value: 'abc' });
  assert.equal(svar.ok, true, JSON.stringify(svar));
  assert.equal(s.value, 'abc');
});

test('the text-selector branch also names a readonly field, in English', async () => {
  const { u, s } = side({ readOnly: true });
  const svar = await u.hent('dispatch')(9876, 'fill', { selector: 'text=Search', value: 'x' });
  assert.equal(svar.error, 'field-is-readonly', JSON.stringify(svar));
  assert.equal(s.value, '', 'the readonly field changed');
});

test('the text-selector empty-field note is English', async () => {
  const { u } = side();
  // Keys are acknowledged but nothing lands (background tab): the generic empty-field note.
  u.chrome.debugger.sendCommand = async (_m, metode, p = {}) => {
    if (metode === 'Runtime.evaluate') {
      if (String(p?.expression || '').includes('window.__bmcpVagt = v')) return { result: { value: { armet: true } } };
      const x = p.expression || '';
      if (x.includes('getBoundingClientRect')) return { result: { value: { x: 10, y: 10, tag: 'INPUT', found: true } } };
      if (x.includes('readOnly')) return { result: { value: null } };
      if (x.includes('activeElement')) return { result: { value: '' } };
      return { result: { value: null } };
    }
    return {};
  };
  const svar = await u.hent('dispatch')(9876, 'fill', { selector: 'text=Search', value: 'x' });
  assert.equal(svar.error, 'field-is-empty', JSON.stringify(svar));
  assert.doesNotMatch(svar.note, /\ber i\b|baggrunden|hvor/, `Danish in the note: ${svar.note}`);
});

// R50 (Astra): stubben afgjorde svaret ud fra om udtrykket INDEHOLDT «readOnly», saa `if (false && el.readOnly)`
// overlevede. Her koeres det rigtige udtryk mod et felt.
test('the field probe is run, not read: readonly, disabled, fieldset-disabled and the focused element', () => {
  const u = indlaesUdvidelse();
  const koer = (maal, fokus, selector) => vm.runInNewContext(u.hent('fieldBlockedExpression')(selector),
    { document: { querySelector: () => maal, activeElement: fokus } });
  assert.equal(koer({ value: '', readOnly: true }, { value: '', disabled: true }, '#f'), 'readonly');
  assert.equal(koer({ value: '', readOnly: true }, { value: '', disabled: true }, null), 'disabled', 'without a selector it checks the focused element');
  assert.equal(koer({ value: '', readOnly: true, disabled: true }, null, '#f'), 'disabled');
  assert.equal(koer({ value: '', matches: (q) => q === ':disabled' }, null, '#f'), 'disabled', 'a field inside <fieldset disabled> is disabled (R50, Opus)');
  assert.equal(koer({ value: '' }, null, '#f'), null);
  assert.equal(koer(null, null, '#f'), null);
});

test('only the two exact blocked values stop the fill', async () => {
  const u = indlaesUdvidelse();
  for (const x of [null, undefined, false, true, '', 'normal', { blocked: true }]) {
    u.ctx.debuggerEval = async () => x;
    assert.equal(await u.hent('fieldBlocked')(1, '#f'), null, `${JSON.stringify(x)} counted as blocked`);
  }
  for (const x of ['readonly', 'disabled']) {
    u.ctx.debuggerEval = async () => x;
    assert.equal(await u.hent('fieldBlocked')(1, '#f'), x);
    assert.equal(u.hent('fieldBlockedAnswer')(x, 'debugger').error, 'field-is-' + x);
  }
});

// R50 (Astra, MAALT): faldt debuggeren ud foer proben, skrev reservevejen med setteren i et readonly-felt og
// svarede ok:true. Reservevejens rigtige funktion koeres mod et felt.
test('the fallback does not write into a readonly or disabled field', async () => {
  for (const [felt, fejl] of [[{ readOnly: true, disabled: false }, 'field-is-readonly'], [{ readOnly: false, disabled: true }, 'field-is-disabled']]) {
    const tab = { id: 1, url: 'https://example.test', windowId: 1 };
    const el = { value: 'OLD', tagName: 'INPUT', ...felt, scrollIntoView() {}, focus() {}, dispatchEvent() {} };
    class Input {}
    Object.defineProperty(Input.prototype, 'value', { set(v) { this.v = v; } });
    const sidens = vm.createContext({ document: { querySelector: () => el }, HTMLInputElement: Input, HTMLTextAreaElement: Input, Event: class {} });
    const u = indlaesUdvidelse({ svar: { 'tabs.get': tab, 'tabs.query': [tab] } });
    u.hent('sessions').set(9876, { tabIds: new Set([1]), activeTabId: 1, groupId: 7, label: 't', color: 'blue' });
    u.ctx.debuggerEval = async () => { throw new Error('Debugger attach failed'); };
    u.ctx.safeExecuteScript = async (_t, fn, args) => { sidens.args = args; return { result: vm.runInContext('(' + fn.toString() + ')(...args)', sidens) }; };
    const svar = await u.hent('dispatch')(9876, 'fill', { selector: '#f', value: 'NEW' });
    assert.equal(svar.error, fejl, JSON.stringify(svar));
    assert.equal(el.value, 'OLD', 'the fallback wrote into the field');
  }
});

test('the text-selector branch also lets a field that is readonly until focus take the text', async () => {
  const { u, s } = side({ readOnly: true, landerTrodsReadonly: true });
  const svar = await u.hent('dispatch')(9876, 'fill', { selector: 'text=Search', value: 'your' });
  assert.equal(svar.ok, true, `the text branch refused a field that took the text: ${JSON.stringify(svar)}`);
  assert.equal(s.value, 'your');
});

// R51 (Astra): setter-rydningen tjekkede el.disabled, men ikke :disabled - et felt i en fieldset, der bliver
// deaktiveret ved fokus, fik sin vaerdi slettet.
test('the setter clear does not empty a field that is disabled through its fieldset', async () => {
  const { u, s } = side({ value: 'OLD', disabledVedFokus: true });
  await u.hent('dispatch')(9876, 'fill', { selector: '#f', value: 'NEW' });
  assert.equal(s.value, 'OLD', 'the setter cleared a field disabled through its fieldset');
});

// A page whose expressions are RUN against one focusable element (1.37 walkthrough, a-2/a-3/a-5).
function levendeSide({ tag = 'input', type = 'text', value = '', fokus = true, iSkygge = false } = {}) {
  const s = { value, tastet: 0, allt: false };
  class Input { get value() { return s.value; } set value(v) { s.value = String(v); } }
  const felt = ['input', 'textarea', 'button'].includes(tag) ? new Input() : {};
  Object.assign(felt, { localName: tag, tagName: tag.toUpperCase(), type, matches: () => false, dispatchEvent: () => true,
    contains: (x) => x === felt, closest: () => null, getAttribute: () => null });
  const body = { localName: 'body', tagName: 'BODY', contains: () => true, closest: () => null };
  const vaert = { localName: 'x-felt', tagName: 'X-FELT', shadowRoot: { activeElement: felt }, contains: (x) => x === vaert, closest: () => null };
  const aktivt = !fokus ? body : iSkygge ? vaert : felt;
  const document = { activeElement: aktivt, body, querySelector: () => felt, elementFromPoint: () => (iSkygge ? vaert : felt) };
  const kan = () => fokus && (tag === 'textarea' || (tag === 'input' && !['button', 'checkbox'].includes(type)));
  const skriv = (t) => {
    s.tastet++;
    if (!kan() || (type === 'number' && /[^0-9.]/.test(t))) return;
    s.value = s.allt ? t : s.value + t;
    s.allt = false;
  };
  const u = indlaesUdvidelse({ svar: {
    'debugger.attach': undefined, 'debugger.detach': undefined,
    'debugger.getTargets': [{ tabId: 1, attached: true }],
    'tabs.get': fane, 'tabs.query': [fane],
    'scripting.executeScript': () => [{ result: { x: 10, y: 10, tag: tag.toUpperCase(), found: true } }],
    'debugger.sendCommand': (_m, metode, p = {}) => {
      if (metode === 'DOM.getDocument') return { root: { nodeId: 1 } };
      if (metode === 'DOM.querySelector') return { nodeId: 2 };
      if (metode === 'Runtime.evaluate') {
        const x = String(p.expression || '');
        if (x.includes('window.__bmcpVagt = v')) return { result: { value: { armet: true } } };
        if (x.includes('getBoundingClientRect')) return { result: { value: { x: 10, y: 10, tag: tag.toUpperCase(), found: true } } };
        if (x.includes('activeElement') || x.includes('_valueTracker')) {
          return { result: { value: vm.runInNewContext(x, { document, window: {}, HTMLInputElement: Input, HTMLTextAreaElement: Input, Event: class {} }) } };
        }
        return { result: { value: null } };
      }
      if (metode === 'Input.insertText') skriv(p.text);
      if (metode === 'Input.dispatchKeyEvent' && p.type !== 'keyUp') {
        if (p.commands?.includes('selectAll')) s.allt = true;
        else if (p.key === 'Backspace') { if (s.allt) s.value = ''; else s.value = s.value.slice(0, -1); s.allt = false; }
        else if (p.text) skriv(p.text);
      }
      return {};
    },
  } });
  u.hent('sessions').set(9876, { tabIds: new Set([1]), activeTabId: 1, groupId: 1, label: 't', color: 'blue' });
  return { u, s, fyld: (selector, v) => u.hent('dispatch')(9876, 'fill', { selector, value: v }) };
}

test('fill with a text selector replaces what the field held, as the CSS selector does', async () => {
  for (const iSkygge of [false, true]) {
    const { s, fyld } = levendeSide({ value: 'ab', iSkygge });
    const svar = await fyld('text=Navn', 'CD');
    assert.equal(s.value, 'CD', `the old text stayed (shadow: ${iSkygge}): ${JSON.stringify(svar)}`);
    assert.equal(svar.ok, true);
    assert.equal(svar.value, 'CD', JSON.stringify(svar));
  }
});

test('fill on something that takes no text answers ok:false and types nothing', async () => {
  for (const [selector, opts] of [
    ['text=Knap', { tag: 'button' }], ['text=Deck', { tag: 'div', fokus: false }], ['#knap', { tag: 'button' }],
    ['#boks', { tag: 'input', type: 'checkbox' }], ['text=Valg', { tag: 'select' }],
  ]) {
    const { s, fyld } = levendeSide(opts);
    const svar = await fyld(selector, 'hej');
    assert.equal(svar.ok, false, `${selector}: ${JSON.stringify(svar)}`);
    assert.equal(svar.error, 'not-a-text-field', `${selector}: ${JSON.stringify(svar)}`);
    assert.equal(s.tastet, 0, `${selector}: text was sent`);
  }
});

test('fill types into an element that took focus itself (a spreadsheet cell) and says it is unproven', async () => {
  const { s, fyld } = levendeSide({ tag: 'div', fokus: true });
  const svar = await fyld('text=Celle', 'hej');
  assert.ok(s.tastet > 0, 'nothing was typed');
  assert.equal(svar.ok, true, JSON.stringify(svar));
  assert.equal(svar.unknown, true, 'the answer must not claim that the text landed');
});

test('fill refuses text for a number field before touching it', async () => {
  for (const selector of ['#antal', 'text=Antal']) {
    const { s, fyld } = levendeSide({ type: 'number', value: '7' });
    const svar = await fyld(selector, 'tolv');
    assert.equal(svar.error, 'not-a-number', `${selector}: ${JSON.stringify(svar)}`);
    assert.equal(s.value, '7', 'the old number is kept');
    assert.equal(s.tastet, 0);
  }
  const { s, fyld } = levendeSide({ type: 'number', value: '7' });
  assert.equal((await fyld('#antal', '12.5')).ok, true);
  assert.equal(s.value, '12.5');
});

test('clearing a field with an empty value is a success', async () => {
  for (const selector of ['#f', 'text=Navn']) {
    const { s, fyld } = levendeSide({ value: 'gammel' });
    const svar = await fyld(selector, '');
    assert.equal(s.value, '');
    assert.equal(svar.ok, true, `${selector}: ${JSON.stringify(svar)}`);
  }
});

// Two fields and one shared window (24/12, F4/A5): `flytVed` says when the page moves focus from the clicked field (a) to the other one (b).
function toFelter({ flytVed = null, a = 'gammel', b = 'ANDEN', klikFokus = 'a', startFokus = 'b', redigerbar = false, etiket = false, skjult = false, selector = 'text=Navn' } = {}) {
  const s = { a, b, allt: false, venter: false, emulering: [] };
  class Input {}
  const lav = (navn) => {
    const f = Object.create(Input.prototype, { value: { get: () => s[navn], set: (v) => { s[navn] = String(v); } } });
    return Object.assign(f, { navn, localName: 'input', tagName: 'INPUT', type: 'text', isConnected: true, matches: () => false, contains: (x) => x === f, closest: () => null,
      getClientRects: () => (skjult && navn === 'a' ? [] : [{ width: 120, height: 20, left: 0, top: 0, right: 120, bottom: 20 }]),
      getAttribute: () => null, dispatchEvent: () => { if (flytVed === 'haendelse') document.activeElement = felter.b; return true; } });
  };
  const felter = { a: lav('a'), b: lav('b') };
  if (redigerbar) felter.a = { navn: 'a', localName: 'div', tagName: 'DIV', isConnected: true, isContentEditable: true, contentEditable: 'true', nodeType: 1, get childNodes() { return [{ nodeType: 3, data: s.a, parentNode: felter.a }]; },
    contains: (x) => x === felter.a, closest: () => null, getClientRects: () => [{ width: 300, height: 90, left: 0, top: 0, right: 300, bottom: 90 }] };
  const body = { localName: 'body', tagName: 'BODY' };
  if (/^(div|ul|iframe|button|my-dialog)$/.test(klikFokus)) { s[klikFokus] = ''; felter[klikFokus] = { navn: klikFokus, localName: klikFokus, tagName: klikFokus.toUpperCase(), isConnected: true, contains: (x) => x === felter[klikFokus], closest: () => null }; }
  const label = { localName: 'label', tagName: 'LABEL', isConnected: true, control: felter.a, contains: (x) => x === label, closest: (q) => (q === 'label' ? label : null) };
  // 'sentfokus': a window without focus (measured in Chrome 25/12). The page hears of the focus with the first key, or when focus is emulated.
  const fokuser = () => { document.activeElement = felter[flytVed === 'fokus' ? 'b' : 'a']; s.venter = flytVed === 'sentfokus'; };
  felter.a.focus = fokuser;
  const document = { activeElement: startFokus ? felter[startFokus] : body, body, elementFromPoint: () => (etiket ? label : felter.a), querySelector: () => felter.a, execCommand: (k, _u, t) => {
    const n = document.activeElement.navn;
    if (k === 'delete') s[n] = '';
    if (k === 'delete' && flytVed === 'tomboks') aabnBoks('E-mail is required');
    if (k === 'insertText') s[n] += t;
    return true;
  } };
  for (const felt of Object.values(felter)) felt.ownerDocument = document;
  const window = {};
  const aabnBoks = (message) => { s.boks = true; u.fyr('debugger.onEvent', { tabId: 1 }, 'Page.javascriptDialogOpening', { type: 'alert', message }); };
  const skriv = (t) => {
    if (flytVed === 'skriv') document.activeElement = felter.b;
    const n = document.activeElement.navn;
    s[n] = s.allt ? t : s[n] + t;
    s.allt = false;
    if (flytVed === 'tegn') document.activeElement = felter.b;
  };
  const u = indlaesUdvidelse({ svar: {
    'debugger.attach': undefined, 'debugger.detach': undefined, 'debugger.getTargets': [{ tabId: 1, attached: true }],
    'tabs.get': fane, 'tabs.query': [fane],
    'debugger.sendCommand': (_m, metode, p = {}) => {
      if (metode === 'Emulation.setFocusEmulationEnabled') s.emulering.push(p.enabled);
      if (metode === 'Emulation.setFocusEmulationEnabled' && flytVed === 'dialog') return new Promise(() => {});
      if (metode.startsWith('Input.')) s.input = (s.input || 0) + 1;
      if (s.venter && (metode.startsWith('Input.') || (metode === 'Emulation.setFocusEmulationEnabled' && p.enabled))) { s.venter = false; document.activeElement = felter.b; }
      if (metode === 'Input.dispatchMouseEvent' && p.type === 'mousePressed') document.activeElement = felter[klikFokus];
      if (metode === 'DOM.getDocument') return { root: { nodeId: 1 } };
      if (metode === 'DOM.querySelector') return { nodeId: 2 };
      if (metode === 'DOM.focus') fokuser();
      // 'fokusboks': the focus handler calls alert(). Chrome says so with an event and answers nothing until the dialog is closed.
      if (flytVed === 'fokusboks' && metode === (selector.startsWith('text=') ? 'Input.dispatchMouseEvent' : 'DOM.focus') && (p.type ?? 'mousePressed') === 'mousePressed') {
        s.boks = true;
        u.fyr('debugger.onEvent', { tabId: 1 }, 'Page.javascriptDialogOpening', { type: 'alert', message: 'Log in first' });
      }
      if (s.boks && metode !== 'Page.enable') return new Promise(() => {});
      if (metode === 'Input.insertText') skriv(p.text);
      if (metode === 'Input.dispatchKeyEvent' && p.type !== 'keyUp') {
        if (p.commands?.includes('selectAll')) s.allt = true;
        else if (p.key === 'Backspace' && flytVed === 'haendelse') s.allt = false;   // a field the framework keeps full: only the setter empties it
        else if (p.key === 'Backspace') {
          const n = document.activeElement.navn;
          s[n] = s.allt ? '' : s[n].slice(0, -1);
          s.allt = false;
          if (flytVed === 'tom') document.activeElement = felter.b;
          if (flytVed === 'tomboks') {   // the page answers an empty field with an alert
            aabnBoks('E-mail is required');
            return new Promise(() => {});
          }
        } else if (p.text) skriv(p.text);
      }
      if (metode !== 'Runtime.evaluate') return {};
      const x = String(p.expression || '');
      if (x.includes('window.__bmcpVagt = v')) return { result: { value: { armet: true } } };
      if (x.includes('getBoundingClientRect')) return { result: { value: { x: 10, y: 10, tag: 'INPUT', found: true } } };
      if (!x.includes('activeElement') && !x.includes('document.querySelector(')) return { result: { value: null } };
      const value = vm.runInNewContext(x, { document, window, innerWidth: 1024, innerHeight: 768, HTMLInputElement: Input, HTMLTextAreaElement: Input, Event: class {}, getComputedStyle: () => ({ display: 'block' }) });
      return s.boks ? new Promise(() => {}) : { result: { value } };   // a script that opened a dialog waits for it
    },
  } });
  u.hent('sessions').set(9876, { tabIds: new Set([1]), activeTabId: 1, groupId: 1, label: 't', color: 'blue' });
  return { s, fyld: (v) => u.hent('dispatch')(9876, 'fill', { selector, value: v }) };
}

test('fill with a text selector: the other field is neither emptied nor written to when the page moves focus while the field is emptied', async () => {
  const { s, fyld } = toFelter({ flytVed: 'tom' });
  const svar = await fyld('CD');
  assert.equal(s.b, 'ANDEN', `the other field changed: ${JSON.stringify(svar)}`);
  assert.equal(svar.ok, false, JSON.stringify(svar));
  assert.equal(svar.error, 'focus-moved', JSON.stringify(svar));
  assert.match(svar.note, /nothing was typed/);
});

test('fill with a text selector: text that went on into the next field is said, not called landed', async () => {
  const { s, fyld } = toFelter({ flytVed: 'tegn', a: '', b: '' });
  const svar = await fyld('123');
  assert.deepEqual([s.a, s.b], ['1', '23'], 'the model does not hit the case');
  assert.equal(svar.focus_moved, true, JSON.stringify(svar));
  assert.equal(svar.differs, true, JSON.stringify(svar));
  assert.equal(svar.value, '1', 'the answer must be about the field that was asked for');
});

test('fill with a text selector: a click that leaves the focus in another field touches nothing', async () => {
  const { s, fyld } = toFelter({ klikFokus: 'b' });
  const svar = await fyld('CD');
  assert.deepEqual([s.a, s.b], ['gammel', 'ANDEN'], JSON.stringify(svar));
  assert.equal(svar.ok, false, JSON.stringify(svar));
  assert.equal(svar.error, 'not-a-text-field', JSON.stringify(svar));
});

test('fill with a text selector: an ordinary field and an editable element are emptied first', async () => {
  const alm = toFelter();
  assert.equal((await alm.fyld('CD')).ok, true);
  assert.deepEqual([alm.s.a, alm.s.b], ['CD', 'ANDEN']);
  const red = toFelter({ redigerbar: true });
  await red.fyld('CD');
  assert.deepEqual([red.s.a, red.s.b], ['CD', 'ANDEN']);
});

// 25/12: with a CSS selector the field got focus and the keys went to whatever had it a moment later. A page that holds focus (an open dialog)
// had its own field emptied and overwritten, and the answer blamed a background tab.
test('fill with a CSS selector: a page that keeps focus in another field has that field left alone, and the answer says so', async () => {
  for (const redigerbar of [false, true]) {
    const { s, fyld } = toFelter({ selector: '#navn', flytVed: 'fokus', redigerbar });
    const svar = await fyld('CD');
    assert.deepEqual([s.a, s.b], ['gammel', 'ANDEN'], `a field changed (editable: ${redigerbar}): ${JSON.stringify(svar)}`);
    assert.equal(svar.ok, false, JSON.stringify(svar));
    assert.equal(svar.error, 'focus-moved', JSON.stringify(svar));
    assert.match(svar.note, /nothing was emptied or typed/);
    assert.doesNotMatch(svar.note, /background/);
  }
});

test('fill with a CSS selector: in a window without focus the page moves on before anything is touched, not in the middle of it', async () => {
  const { s, fyld } = toFelter({ selector: '#navn', flytVed: 'sentfokus' });
  const svar = await fyld('CD');
  assert.deepEqual([s.a, s.b], ['gammel', 'ANDEN'], `a field changed: ${JSON.stringify(svar)}`);
  assert.equal(svar.error, 'focus-moved', JSON.stringify(svar));
  assert.match(svar.note, /nothing was emptied or typed/);
  assert.deepEqual(s.emulering, [true, false], 'the page must not go on believing that it has focus');
  const alm = toFelter({ selector: '#navn' });
  assert.equal((await alm.fyld('CD')).ok, true);
  assert.deepEqual([alm.s.a, alm.s.b, ...alm.s.emulering], ['CD', 'ANDEN', true, false]);
});

test('fill with a CSS selector: a page that opens a dialog when the field gets focus holds the call for a key\'s time limit, and no key is sent', async () => {
  const { s, fyld } = toFelter({ selector: '#navn', flytVed: 'dialog' });
  const t = Date.now();
  await fyld('CD').catch(() => null);
  assert.ok(Date.now() - t < 6000, `it took ${Date.now() - t} ms`);
  assert.equal(s.input || 0, 0, 'keys were sent into a page that did not answer');
  assert.equal(s.b, 'ANDEN');
});

test('fill with a CSS selector: the other field is left alone when the page moves focus while the field is emptied', async () => {
  for (const flytVed of ['tom', 'haendelse']) {
    const { s, fyld } = toFelter({ selector: '#navn', flytVed });
    const svar = await fyld('CD');
    assert.equal(s.b, 'ANDEN', `the other field changed (${flytVed}): ${JSON.stringify(svar)}`);
    assert.equal(svar.error, 'focus-moved', JSON.stringify(svar));
    assert.match(svar.note, /nothing was typed/);
  }
});

test('fill with a CSS selector: text that went to another field is not typed there a second time', async () => {
  const { s, fyld } = toFelter({ selector: '#navn', flytVed: 'skriv', a: '', b: 'ANDEN' });
  const svar = await fyld('CD');
  assert.equal(s.b, 'ANDENCD', `the other field was emptied or written to again: ${JSON.stringify(svar)}`);
  assert.equal(svar.ok, false, JSON.stringify(svar));
  assert.equal(svar.error, 'focus-moved', JSON.stringify(svar));
  assert.match(svar.note, /may have gone/);
});

test('fill with a CSS selector: a field that keeps focus is filled as before', async () => {
  for (const redigerbar of [false, true]) {
    const { s, fyld } = toFelter({ selector: '#navn', redigerbar });
    const svar = await fyld('CD');
    assert.equal(s.b, 'ANDEN', JSON.stringify(svar));
    assert.equal(s.a, 'CD', JSON.stringify(svar));
    assert.equal(svar.ok, true, JSON.stringify(svar));
  }
});

// MEASURED in Chrome 25/12: the click on a label gave its field focus, the page sent the focus on to another field, and the text landed there with ok:true.
test('fill with a text selector: when the page sends the focus on from the clicked field to another one, that one is left alone', async () => {
  const { s, fyld } = toFelter({ klikFokus: 'b', startFokus: null });
  const svar = await fyld('CD');
  assert.deepEqual([s.a, s.b], ['gammel', 'ANDEN'], `a field changed: ${JSON.stringify(svar)}`);
  assert.equal(svar.ok, false, JSON.stringify(svar));
  assert.equal(svar.error, 'focus-moved', JSON.stringify(svar));
  assert.match(svar.note, /nothing was emptied or typed/);
});

// The measured case was a click on the field's label: the point is the label, and the field is what the label belongs to.
test('fill with a text selector: a click on a label is a click for its field, also when the page sends the focus on', async () => {
  const { s, fyld } = toFelter({ klikFokus: 'b', startFokus: null, etiket: true });
  const svar = await fyld('CD');
  assert.deepEqual([s.a, s.b, svar.error], ['gammel', 'ANDEN', 'focus-moved'], JSON.stringify(svar));
  const rolig = toFelter({ klikFokus: 'a', startFokus: null, etiket: true });
  const ok = await rolig.fyld('CD');
  assert.deepEqual([rolig.s.a, rolig.s.b, ok.ok], ['CD', 'ANDEN', true], JSON.stringify(ok));
});

test('fill: a dialog that opens when the field is emptied is reported, with the warning that the text may be gone', { timeout: 30000 }, async () => {
  for (const selector of ['text=Navn', '#navn']) {
    const { fyld } = toFelter({ selector, flytVed: 'tomboks', startFokus: null });
    const svar = await fyld('CD').catch((e) => ({ error: 'threw: ' + e.message }));
    assert.deepEqual([svar.ok, svar.error, svar.maybe_landed, svar.message], [false, 'dialog-open', true, 'E-mail is required'], `${selector}: ${JSON.stringify(svar)}`);
    assert.match(svar.note, /read the field before you fill it again/, selector);
  }
});

// The judge, second look: an editable box is emptied by a script, and the alert held that script (30 s without an answer). Now it is said at once.
test('fill: a dialog that opens when an editable box is emptied is answered at once, and no key follows', async () => {
  for (const selector of ['text=Navn', '#navn']) {
    const { s, fyld } = toFelter({ selector, flytVed: 'tomboks', startFokus: null, redigerbar: true });
    const t = Date.now();
    const svar = await Promise.race([fyld('CD').catch((e) => ({ error: 'threw: ' + e.message })), new Promise((r) => setTimeout(() => r({ error: 'no answer within 5 s' }), 5000))]);
    assert.deepEqual([svar.ok, svar.error, svar.maybe_landed, svar.message], [false, 'dialog-open', true, 'E-mail is required'], `${selector}: ${JSON.stringify(svar)}`);
    assert.ok(Date.now() - t < 3000, `${selector}: ${Date.now() - t} ms`);
    const foer = s.input || 0;
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(s.input || 0, foer, `${selector}: keys were sent after the answer`);
  }
});

// A label whose own field is hidden, because an editor stands in its place: the page gives the editor the focus, and that is what was asked for.
test('fill with a text selector: a label for a hidden field fills the editor that the page gives the focus', async () => {
  const { s, fyld } = toFelter({ klikFokus: 'b', startFokus: null, etiket: true, skjult: true });
  const svar = await fyld('CD');
  assert.deepEqual([s.a, s.b, svar.ok], ['gammel', 'CD', true], JSON.stringify(svar));
});

// 25/12 (the judge): what gets the focus instead need not be a field. A dialog, a frame or a list got every key, and the answer was ok:true.
test('fill with a text selector: when the page sends the focus on to something that is not a field, no key is sent there', async () => {
  for (const klikFokus of ['div', 'ul', 'iframe', 'my-dialog', 'button']) {
    const { s, fyld } = toFelter({ klikFokus, startFokus: null });
    const svar = await fyld('CD');
    assert.deepEqual([s.a, s.b, s[klikFokus]], ['gammel', 'ANDEN', ''], `${klikFokus}: ${JSON.stringify(svar)}`);
    assert.deepEqual([svar.ok, svar.error], [false, 'focus-moved'], `${klikFokus}: ${JSON.stringify(svar)}`);
  }
});

// MEASURED in Chrome 25/12: an alert() in the field's focus handler held browser_fill for 25-30 s, until the server gave up.
test('fill: a dialog that opens when the field gets focus is answered at once, and nothing is typed', async () => {
  for (const selector of ['#navn', 'text=Navn']) {
    const { s, fyld } = toFelter({ selector, flytVed: 'fokusboks', startFokus: null });
    const t = Date.now();
    const svar = await Promise.race([fyld('CD'), new Promise((r) => setTimeout(() => r({ error: 'no answer within 5 s' }), 5000))]);
    assert.equal(svar.error, 'dialog-open', `${selector}: ${JSON.stringify(svar)}`);
    assert.deepEqual([svar.ok, svar.sent, svar.dialog_type, svar.message], [false, false, 'alert', 'Log in first'], selector);
    assert.match(svar.note, /no text was typed.*browser_handle_dialog/s, selector);
    assert.ok(Date.now() - t < 3000, `${selector}: ${Date.now() - t} ms`);
    assert.deepEqual([s.a, s.b], ['gammel', 'ANDEN'], selector);
  }
});
