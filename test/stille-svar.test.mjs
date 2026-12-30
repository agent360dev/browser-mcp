/**
 * Otte vaerktoejer, der kunne svare «det lykkedes» uden at have gjort noget - og ingen enhedsproeve sagde fra.
 *
 * MAALT 21/11 (funktionsdaekning af alle 41 vaerktoejer): for hvert vaerktoej blev én stille mutant lavet - svaret ser
 * ud som succes, men kaldet til Chrome eller siden er vaek. 33 af 41 mutanter fik en enhedsproeve til at fejle. De otte
 * herunder gjorde ikke: ingen proeve saa efter, om vaerktoejet FAKTISK bad Chrome om det, det lover. Hver proeve her er
 * koert roed mod sin mutant og groen uden.
 *
 * Proeverne maaler kontrakten mellem udvidelsen og Chrome (hvad der sendes, og hvad svaret bygger paa) gennem selen.
 * Om siden saa reagerer, maaler flowet i en aegte Chrome (test/flow/run.mjs).
 */
import './spejl-107.mjs';
import vm from 'node:vm';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';

const FANE = { id: 1, url: 'https://x.example/', title: 'X', active: true, windowId: 9 };

function udvidelse(ekstra = {}) {
  const u = indlaesUdvidelse({ svar: {
    'debugger.attach': undefined, 'debugger.detach': undefined,
    'debugger.getTargets': [{ tabId: 1, attached: true }],
    'tabs.get': FANE, 'tabs.query': [FANE], 'debugger.sendCommand': {},
    ...ekstra,
  } });
  u.hent('sessions').set(9876, { tabIds: new Set([1]), activeTabId: 1, groupId: 1, label: 't', color: 'blue' });
  return u;
}
// 10.1: before the tool's own script the extension asks whether the page answers at all (sideSvarer). That is not the tool's script.
const spoerger = (o) => o.func?.name === 'sideSvarer';
const scripts = (u) => u.optager.til('scripting.executeScript').map((k) => k.args[0]).filter((o) => !spoerger(o));

test('get_local_storage svarer med det, siden har gemt', async () => {
  const u = udvidelse({ 'scripting.executeScript': (o) => [{ result: o.args?.[0] === 'flow' ? 'ja' : null }] });
  const svar = await u.hent('dispatch')(9876, 'get_local_storage', { key: 'flow' });
  assert.equal(svar.value, 'ja', `vaerdien fra siden kom ikke med: ${JSON.stringify(svar)}`);
  // JSON, fordi arrayet er skabt i selens VM (en anden Array-prototype end testens).
  assert.equal(JSON.stringify(scripts(u).map((o) => o.args)), JSON.stringify([['flow']]), 'siden blev ikke spurgt om netop den noegle');
});

test('set_local_storage beder siden om at gemme vaerdien - og koden goer det', async () => {
  const u = udvidelse({ 'scripting.executeScript': [{ result: { ok: true } }] });
  const svar = await u.hent('dispatch')(9876, 'set_local_storage', { key: 'flow', value: 'ja' });
  assert.equal(svar.ok, true);
  const s = scripts(u);
  assert.equal(s.length, 1, 'svaret sagde ok, men intet blev sendt til siden');
  const gemt = new Map();
  u.ctx.localStorage = { setItem: (k, v) => gemt.set(k, v) };
  s[0].func(...s[0].args);   // den kode, Chrome skulle koere i siden
  assert.equal(gemt.get('flow'), 'ja', 'koden, der blev sendt, gemmer ikke vaerdien');
});

// d-F4: a model of Chrome's Runtime domain - Runtime.enable replays the current document's messages, and only when the domain was off.
const ORIGIN = Date.UTC(2026, 0, 2, 3, 4, 5);
function konsol(haendelser, { paa = false, objekter = {} } = {}) {
  let slaaetTil = paa, u;
  u = udvidelse({ 'debugger.sendCommand': (_m, metode, p = {}) => {
    if (metode === 'Runtime.disable') slaaetTil = false;
    if (metode === 'Runtime.callFunctionOn') {
      if (!slaaetTil) throw new Error('Cannot find context with specified id');
      return { result: { value: vm.runInNewContext(`(${p.functionDeclaration})`).call(objekter[p.objectId]) } };
    }
    if (metode === 'Runtime.enable' && !slaaetTil) { slaaetTil = true; for (const [m, p] of haendelser) u.fyr('debugger.onEvent', { tabId: 1 }, m, p); }
    return metode === 'Runtime.evaluate' ? { result: { value: ORIGIN } } : {};
  } });
  return (params = {}) => u.hent('dispatch')(9876, 'console_logs', params);
}
const log = (type, ...args) => ['Runtime.consoleAPICalled', { type, timestamp: ORIGIN + 5, args }];
const streng = (value) => ({ type: 'string', value });

test('console_logs giver de linjer tilbage, siden har skrevet - ogsaa dem fra foer kaldet og i det foerste kald', async () => {
  for (const paa of [false, true]) {
    const r = await konsol([log('log', streng('flow-markoer-42')), log('warning', streng('pas paa'), { type: 'object', description: 'Object', objectId: 'o1' })],
    { paa, objekter: { o1: { a: 1 } } })();
    assert.equal(JSON.stringify((r.logs || []).map((l) => [l.type, l.text])), JSON.stringify([['log', 'flow-markoer-42'], ['warning', 'pas paa {"a":1}']]),
      `paa=${paa}: ${JSON.stringify(r)}`);
  }
});

// Measured with V8's own inspector (24/12): a replayed line carries no preview, only the object's id.
test('console_logs: et objekt i en genafspillet linje vises med sit indhold, ikke som «Object»', async () => {
  const cirkel = {}; cirkel.sig = cirkel;
  const r = await konsol([log('log', streng('svar'), { type: 'object', className: 'Object', description: 'Object', objectId: 'o1' },
    { type: 'object', subtype: 'array', className: 'Array', description: 'Array(2)', objectId: 'o2' },
    { type: 'object', className: 'Object', description: 'Object', objectId: 'o3' },
    { type: 'object', subtype: 'error', className: 'Error', description: 'Error: nej\n    at x', objectId: 'o4' })],
  { objekter: { o1: { status: 500, body: { code: 'E42' } }, o2: [1, 2], o3: cirkel, o4: new Error('nej') } })();
  assert.equal(r.logs[0].text, 'svar {"status":500,"body":{"code":"E42"}} [1,2] {"sig":"[Circular]"} Error: nej\n    at x', JSON.stringify(r));
});

// A line written while the call runs does carry a preview, and is not looked up.
test('console_logs: en linje med preview vises ud fra det', async () => {
  const r = await konsol([log('log', { type: 'object', description: 'Object', objectId: 'o1', preview: { properties: [{ name: 'a', value: '1' }] } })])();
  assert.equal(r.logs[0].text, '{a: 1}', JSON.stringify(r));
});

// Judge's own test for 10.7 (dom/bevis/preview-107.test.mjs), unchanged apart from the imports above.
test('F5 live Map preview retains its entry content', async () => {
  const tab = { id: 1, url: 'https://x.example/', active: true, windowId: 9 };
  let u, lookups = 0;
  u = indlaesUdvidelse({ svar: {
    'tabs.get': tab, 'tabs.query': [tab],
    'debugger.attach': undefined, 'debugger.detach': undefined,
    'debugger.getTargets': [{ tabId: 1, attached: true }],
    'debugger.sendCommand': (_target, method, params = {}) => {
      if (method === 'Runtime.evaluate') {
        u.fyr('debugger.onEvent', { tabId: 1 }, 'Runtime.consoleAPICalled', {
          type: 'log', timestamp: 1000, args: [{
            type: 'object', subtype: 'map', className: 'Map', description: 'Map(1)', objectId: 'live-map',
            preview: { type: 'object', subtype: 'map', description: 'Map(1)', overflow: false,
              properties: [{ name: 'size', type: 'number', value: '1' }],
              entries: [{ key: { type: 'string', description: 'alpha' }, value: { type: 'number', description: '17' } }] }
          }]
        });
        return { result: { value: 1000 } };
      }
      if (method === 'Runtime.callFunctionOn') {
        lookups++;
        return { result: { value: vm.runInNewContext(`(${params.functionDeclaration}).call(new Map([['alpha', 17]]))`) } };
      }
      return {};
    }
  } });
  u.hent('sessions').set(9876, { tabIds: new Set([1]), activeTabId: 1, groupId: 1, label: 'test', color: 'blue' });
  const result = await u.hent('dispatch')(9876, 'console_logs', {});
  console.log(JSON.stringify({ result, lookups }));
  assert.match(result.logs[0].text, /alpha/);
  assert.match(result.logs[0].text, /17/);
});

// The same loss for the two other kinds whose preview has no usable content.
test('F5 live Set and DOM previews retain their content', async () => {
  const kinds = {
    set: { preview: { subtype: 'set', properties: [{ name: 'size', type: 'number', value: '1' }] }, make: "new Set(['member'])", expected: /member/ },
    node: { preview: { subtype: 'node', properties: [{ name: 'id', type: 'string', value: 'rich' }] },
      make: `new (globalThis.Element = class { get outerHTML() { return '<div id="rich">Node content</div>'; } })()`, expected: /Node content/ },
  };
  for (const [subtype, kind] of Object.entries(kinds)) {
    let u;
    u = udvidelse({ 'debugger.sendCommand': (_target, method, params = {}) => {
      if (method === 'Runtime.evaluate') {
        u.fyr('debugger.onEvent', { tabId: 1 }, ...log('log', { type: 'object', subtype, description: subtype, objectId: 'live-' + subtype, preview: kind.preview }));
        return { result: { value: ORIGIN } };
      }
      if (method === 'Runtime.callFunctionOn') return { result: { value: vm.runInNewContext(`(${params.functionDeclaration}).call(${kind.make})`) } };
      return {};
    } });
    const result = await u.hent('dispatch')(9876, 'console_logs', {});
    assert.match(result.logs[0].text, kind.expected, subtype + ': ' + JSON.stringify(result));
  }
});

test('console_logs: ufangede fejl og afviste loefter kommer med som fejl', async () => {
  const r = await konsol([
    ['Runtime.exceptionThrown', { timestamp: ORIGIN + 1, exceptionDetails: { text: 'Uncaught', exception: { description: 'Error: uncaught boom\n    at x' } } }],
    ['Runtime.exceptionThrown', { timestamp: ORIGIN + 2, exceptionDetails: { text: 'Uncaught (in promise)', exception: { type: 'string', value: 'nej' } } }],
  ])();
  assert.equal(JSON.stringify((r.logs || []).map((l) => l.type)), '["error","error"]', JSON.stringify(r));
  assert.match(r.logs[0].text, /^Uncaught Error: uncaught boom/);
  assert.equal(r.logs[1].text, 'Uncaught (in promise) nej');
});

test('console_logs: et tomt svar siger, fra hvornaar der er samlet, og hvad der ikke er med', async () => {
  const r = await konsol([])();
  assert.equal(r.logs.length, 0);
  assert.equal(r.since, new Date(ORIGIN).toISOString(), JSON.stringify(r));
  assert.match(r.note, /earlier pages/i);
  assert.match(r.note, /network/i);
});

test('console_logs: count og laengden af en linje er begraenset', async () => {
  const r = await konsol([log('log', streng('a')), log('log', streng('b')), log('log', streng('x'.repeat(50000)))])({ count: 2 });
  assert.equal(r.logs.length, 2);
  assert.equal(r.logs[0].text, 'b');
  assert.ok(r.logs[1].text.length <= 2001, String(r.logs[1].text.length));
});

test('list_frames lister ogsaa sidens iframes, ikke kun hovedrammen', async () => {
  const u = udvidelse({ 'webNavigation.getAllFrames': [
    { frameId: 0, parentFrameId: -1, url: 'https://x.example/' },
    { frameId: 5, parentFrameId: 0, url: 'about:srcdoc' },
  ] });
  const svar = await u.hent('dispatch')(9876, 'list_frames', {});
  assert.equal(svar.frames.length, 2, `rammerne: ${JSON.stringify(svar.frames)}`);
  assert.ok(svar.frames.some((f) => f.frame_id === 5 && f.parent_frame_id === 0), 'iframen mangler i listen');
});

test('get_new_tab: en fane, sessionens side aabnede, findes OG bliver sessionens', async () => {
  const pop = { id: 7, openerTabId: 1, url: 'https://x.example/#popup', title: 'Popup', active: true, windowId: 9 };
  const u = udvidelse({ 'tabs.get': (id) => (id === 7 ? pop : FANE) });
  await u.fyr('tabs.onCreated', pop);
  const svar = await u.hent('dispatch')(9876, 'get_new_tab', {});
  assert.equal(svar.id, 7, `den nye fane blev ikke fundet: ${JSON.stringify(svar)}`);
  assert.ok(u.hent('sessions').get(9876).tabIds.has(7),
    'fanen blev meldt fundet, men ikke lagt i sessionen - browser_switch_tab afviser den bagefter');
});

test('scroll til et element beder siden om at rulle det frem', async () => {
  const u = udvidelse({ 'scripting.executeScript': [{ result: { found: true, x: 10, y: 10, tag: 'DIV' } }] });
  const svar = await u.hent('dispatch')(9876, 'scroll', { selector: '#bund' });
  assert.equal(svar.ok, true);
  const opslag = scripts(u).filter((o) => o.args?.[0] === '#bund');
  assert.ok(opslag.length >= 1, 'svaret sagde ok, men siden blev aldrig bedt om elementet');
  assert.equal(opslag[0].args[5], false, 'det foerste opslag beder ikke siden om at rulle (ingenRul skal vaere false)');
});

test('set_date paa et native datofelt saetter vaerdien i siden og laeser den tilbage', async () => {
  let vaerdi = '';
  const u = udvidelse({
    'debugger.sendCommand': (_m, metode, p) => {
      if (metode !== 'Runtime.evaluate') return {};
      const x = String(p?.expression || '');
      if (x.includes('inputType')) return { result: { value: JSON.stringify({ found: true, tag: 'INPUT', inputType: 'date', readOnly: false, disabled: false, placeholder: '', ariaLabel: '', value: vaerdi }) } };
      return { result: { value: JSON.stringify({ value: vaerdi }) } };
    },
    'scripting.executeScript': (o) => { if (o.args?.[1] === '2026-08-21') vaerdi = o.args[1]; return [{ result: { ok: true, value: vaerdi } }]; },
  });
  const svar = await u.hent('dispatch')(9876, 'set_date', { selector: '#datofelt', date: '2026-08-21' });
  assert.equal(svar.ok, true, JSON.stringify(svar));
  assert.ok(scripts(u).some((o) => o.args?.[0] === '#datofelt' && o.args?.[1] === '2026-08-21'),
    'svaret sagde ok, men datoen blev aldrig sendt til feltet');
  assert.equal(vaerdi, '2026-08-21');
});

test('dismiss_overlays koerer lukkeren i siden og melder det, den lukkede', async () => {
  let runde = 0;
  const u = udvidelse({ 'scripting.executeScript': (o) => spoerger(o) ? [{ result: true }] : [{ result: runde++ === 0
    ? { dismissed: [{ selector: '#banner button', text: 'x' }], skipped: [] } : { dismissed: [], skipped: [] } }] });
  const svar = await u.hent('dispatch')(9876, 'dismiss_overlays', {});
  assert.ok(scripts(u).length >= 1, 'svaret sagde ok, men lukkeren blev aldrig koert i siden');
  assert.equal(svar.count, 1, `banneret, siden lukkede, staar ikke i svaret: ${JSON.stringify(svar)}`);
});

test('press_key: a combination or an unknown name is refused with the way to do it; real key names go through', () => {
  const tastNavn = udvidelse({}).hent('tastNavn');
  for (const k of ['Control+A', 'ctrl+a', 'Shift+Tab', 'Page Down', 'Submit', '12']) assert.equal(tastNavn(k), null, k);
  for (const k of ['+', 'æ', '😀', '👍🏽', 'Enter', 'F5', 'MediaPlayPause', 'LaunchMail', 'Copy', 'Paste', 'ZoomIn', 'Dead']) assert.equal(tastNavn(k), k, k);
  assert.equal(tastNavn('pagedown'), 'PageDown');
});

// A4: «text=Choose» with a «Choose file» button on the page: the button was clicked.
function valgSide(selects) {
  const maerket = [];
  const lav = ({ options = [], valgt = 0, label = null, aria = null, bredde = 100, visibility = 'visible', lukket = false }) => {
    const x = { tagName: 'SELECT', options: options.map((text) => ({ text })), getBoundingClientRect: () => ({ width: bredde }), stil: { visibility }, checkVisibility: () => !lukket, getAttribute: (n) => (n === 'aria-label' ? aria : null),
      closest: (q) => (q === 'select' ? x : null), setAttribute: (_n, v) => maerket.push([x, v]) };
    x.selectedOptions = [x.options[valgt]];
    x.labels = label ? [{ childNodes: [{ textContent: label, contains: () => false }, { textContent: options.join(''), contains: (y) => y === x }] }] : [];
    return x;
  };
  const alle = selects.map(lav);
  const u = udvidelse({ 'debugger.sendCommand': (_m, metode, p = {}) => (metode === 'Runtime.evaluate' && String(p.expression).includes('data-bmcp-fil-sel')
    ? { result: { value: vm.runInNewContext(p.expression, { document: { querySelectorAll: (q) => (q === 'select' ? alle : []), querySelector: () => null, body: null, documentElement: null }, window: {}, getComputedStyle: (x) => x?.stil || {} }) } } : {}) });
  return { alle, maerket, vaelger: (s) => u.hent('selectVaelger')(1, s) };
}
test('select_option: text= finds the <select> by its label, its choice or an option before anything else on the page', async () => {
  for (const [tekst, nr] of [['Country', 1], ['country:', 1], ['Choose', 2], ['Oslo', 1], ['Size', 3]]) {
    const s = valgSide([{ options: ['Choose'], bredde: 0 }, { options: ['Norway', 'Oslo'], label: 'Country *' }, { options: ['Choose', 'A'] }, { options: ['S', 'M'], aria: 'Size' }]);
    const v = await s.vaelger('text=' + tekst);
    assert.equal(s.maerket.length, 1, tekst);
    assert.equal(s.maerket[0][0], s.alle[nr], `text=${tekst} marked another <select>`);
    assert.equal(v.css, `[data-bmcp-fil-sel="${s.maerket[0][1]}"]`);
  }
});

test('select_option: text= never picks a <select> that nobody can see - not by label, choice or option', async () => {
  // Real Chrome, 25/12: a visibility:hidden twin before the visible field took the choice, and the answer was ok:true.
  for (const skjult of [{ visibility: 'hidden' }, { visibility: 'collapse' }, { lukket: true }]) {
    for (const [tekst, felt] of [['Country', { options: ['Choose', 'Denmark'], label: 'Country' }], ['Choose', { options: ['Choose', 'Denmark'] }], ['Denmark', { options: ['Choose', 'Denmark'] }]]) {
      const s = valgSide([{ ...felt, ...skjult }, felt]);
      const v = await s.vaelger('text=' + tekst);
      assert.deepEqual(s.maerket.map(([x]) => s.alle.indexOf(x)), [1], `${JSON.stringify(skjult)} text=${tekst}`);
      assert.equal(v.css, `[data-bmcp-fil-sel="${s.maerket[0][1]}"]`);
      const kun = valgSide([{ ...felt, ...skjult }]);
      assert.deepEqual([(await kun.vaelger('text=' + tekst)).css, kun.maerket.length], [null, 0], `only a hidden one: ${JSON.stringify(skjult)} text=${tekst}`);
    }
  }
});

test('select_option without option marks nothing on the page', async () => {
  const kald = [];
  const u = udvidelse({ 'debugger.sendCommand': (_m, metode, p = {}) => { kald.push(String(p.expression)); return {}; } });
  const r = await u.hent('dispatch')(9876, 'select_option', { selector: 'text=Country' });
  assert.match(r.error, /Missing `option`/);
  assert.ok(!kald.some((x) => x.includes('data-bmcp-fil-sel')));
});
