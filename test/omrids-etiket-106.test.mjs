/**
 * #106 (1.36), designets trin-log: «The popup already lists the last 30 actions (time, tool, session). We would add the target's
 * visible label, for example a button's text, cut to a few words. Typed values are never shown, and nothing is shown for a password
 * field.» Etiketten skrives kun, naar kontakten «Show what the agent touches» er slaaet til.
 *
 * Maalingen (omridsMaal) koerer her paa en lille falsk side, saadan som chrome.scripting koerer den: som tekst, i sin egen verden.
 * Broproeverne lader udvidelsens rigtige omridsMaal koere paa den falske side, saa det, der ender i loggen, er det, koden finder.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { indlaesUdvidelse, medVagt, OFFSCREEN_AFSENDER, ROD } from './hjaelp/udvidelses-sele.mjs';

const ren = (x) => JSON.parse(JSON.stringify(x));

// ── En lille falsk side: elementer, tekstnoder, closest/querySelector for de vaelgere, maalingen bruger, og en TreeWalker ──────
class Tekst { constructor(v, far) { this.nodeType = 3; this.nodeValue = v; this.parentElement = far; } }
class El {
  constructor(tag, attrs = {}, boern = []) {
    this.tagName = tag.toUpperCase(); this.attrs = attrs; this.childNodes = []; this.parentElement = null;
    for (const b of boern) {
      if (typeof b === 'string') this.childNodes.push(new Tekst(b, this));
      else { b.parentElement = this; this.childNodes.push(b); }
    }
    this.type = attrs.type || (this.tagName === 'INPUT' ? 'text' : undefined);
    this.value = attrs.value ?? '';
    this.labels = []; this.control = null; this.boks = { x: 1, y: 2, w: 30, h: 10 };
  }
  getAttribute(n) { return Object.hasOwn(this.attrs, n) ? String(this.attrs[n]) : null; }
  get isContentEditable() {
    for (let e = this; e; e = e.parentElement) {
      const v = e.getAttribute('contenteditable');
      if (v === 'true' || v === '') return true;
      if (v === 'false') return false;
    }
    return false;
  }
  matches(vaelger) { return vaelger.split(',').some((del) => matchEn(this, del.trim())); }
  closest(vaelger) { for (let e = this; e; e = e.parentElement) if (e.matches(vaelger)) return e; return null; }
  querySelector(vaelger) { for (const e of elementer(this)) if (e !== this && e.matches(vaelger)) return e; return null; }
  getBoundingClientRect() { return { left: this.boks.x, top: this.boks.y, width: this.boks.w, height: this.boks.h }; }
}
function matchEn(e, del) {
  const m = /^([a-z]*)(?:\[([a-z-]+)(?:="([^"]*)")?\])?$/i.exec(del);
  if (!m) throw new Error('den falske side kender ikke vaelgeren ' + del);
  const [, tag, attr, vaerdi] = m;
  if (tag && e.tagName !== tag.toUpperCase()) return false;
  if (attr) { const v = e.getAttribute(attr); if (v === null || (vaerdi !== undefined && v !== vaerdi)) return false; }
  return true;
}
function* elementer(rod) { yield rod; for (const b of rod.childNodes) if (b instanceof El) yield* elementer(b); }
function* tekster(rod) { for (const b of rod.childNodes) { if (b instanceof Tekst) yield b; else yield* tekster(b); } }
const h = (tag, attrs, ...boern) => new El(tag, attrs || {}, boern);
const bind = (label, felt) => { label.control = felt; felt.labels = [label]; return label; };

// En side med de givne elementer. #id findes med querySelector; punktet giver det element, side.ved(...) peger paa.
function side(...indhold) {
  const krop = h('body', null, ...indhold);
  let vedPunkt = null;
  const document = {
    querySelector: (css) => { const id = /^#([\w-]+)$/.exec(css); return id ? [...elementer(krop)].find((e) => e.attrs.id === id[1]) || null : null; },
    elementFromPoint: () => vedPunkt,
    createTreeWalker: (rod) => { const it = tekster(rod); return { nextNode: () => { const n = it.next(); return n.done ? null : n.value; } }; },
  };
  const ctx = vm.createContext({ document, NodeFilter: { SHOW_TEXT: 4 } });
  return { ved: (e) => { vedPunkt = e; }, ctx, find: (id) => document.querySelector('#' + id) };
}
// Koerer funktionen saadan, som chrome.scripting goer: som tekst, i sidens egen (her: den falske sides) verden.
const koer = (s, func, args) => ren(vm.runInContext('(' + String(func) + ')', s.ctx)(...args));

const maalKilde = () => indlaesUdvidelse({ svar: {} }).hent('omridsMaal');
const etiketFor = (s, css, punkt = null) => (koer(s, maalKilde(), [css, punkt]) || {}).etiket;

test('etiket: en knaps synlige tekst, med mellemrum samlet, og hoejst seks ord og 40 tegn', () => {
  const s = side(
    h('button', { id: 'a' }, '  Place  \n order ', h('b', null, 'now')),
    h('button', { id: 'b' }, 'one two three four five six seven'),
    h('a', { id: 'c', href: '/x' }, 'x'.repeat(60)),
    h('div', { id: 'd', role: 'button' }, 'Save ', h('span', { 'aria-hidden': 'true' }, 'ikon-tekst')),
  );
  assert.equal(etiketFor(s, '#a'), 'Place order now');
  assert.equal(etiketFor(s, '#b'), 'one two three four five six…');
  assert.equal(etiketFor(s, '#c'), 'x'.repeat(40) + '…');
  assert.equal(etiketFor(s, '#d'), 'Save');
});

test('etiket: ved et punkt er det knappen, klikket rammer - ogsaa naar punktet ligger paa et barn af den', () => {
  const barn = h('span', null, 'Checkout');
  const s = side(h('button', { id: 'k', 'aria-label': 'Go to checkout' }, barn));
  s.ved(barn);
  assert.equal(etiketFor(s, null, { x: 5, y: 5 }), 'Go to checkout', 'aria-label foerst, og knappen findes fra barnet');
  s.ved(null);
  assert.equal(koer(s, maalKilde(), [null, { x: 5, y: 5 }]), null, 'intet element ved punktet: ingen maaling');
});

test('etiket: et felt faar sit label eller sin pladsholder - aldrig det, der staar skrevet i det', () => {
  const email = h('input', { id: 'email', type: 'email', value: 'hemmelig@example.com' });
  const tekstfelt = h('textarea', { id: 'besked' }, 'hemmelig besked');
  const land = h('select', { id: 'land' }, h('option', { selected: '' }, 'Hemmeligland'));
  const s = side(
    bind(h('label', null, 'Email ', email), email),
    h('input', { id: 'soeg', placeholder: 'Search the shop', value: 'hemmelig soegning' }),
    h('input', { id: 'bar', value: 'hemmelig-1' }),
    bind(h('label', null, 'Message'), tekstfelt), tekstfelt,
    h('textarea', { id: 'tom' }, 'hemmelig-2'),
    bind(h('label', null, 'Country'), land), land,
    h('div', { id: 'redig', contenteditable: 'true' }, 'hemmelig-3'),
    h('div', { id: 'redigbillede', contenteditable: 'true' }, h('img', { alt: 'hemmelig-5' })),   // et billede, brugeren har sat ind
    h('div', { id: 'blandet', role: 'button' }, 'Send ', h('textarea', null, 'hemmelig-4')),
    h('input', { id: 'send', type: 'submit', value: 'Sign in' }),
  );
  assert.equal(etiketFor(s, '#email'), 'Email');
  assert.equal(etiketFor(s, '#soeg'), 'Search the shop');
  assert.equal(etiketFor(s, '#bar'), null, 'et felt uden label og pladsholder har intet navn - vaerdien er ikke et navn');
  assert.equal(etiketFor(s, '#besked'), 'Message');
  assert.equal(etiketFor(s, '#tom'), null, 'et tekstfelts tekst blev brugt som navn');
  assert.equal(etiketFor(s, '#land'), 'Country');
  assert.equal(etiketFor(s, '#redig'), null, 'en redigerbar flades tekst blev brugt som navn');
  assert.equal(etiketFor(s, '#redigbillede'), null, 'et billede i en redigerbar flade gav navn (det er brugerens indhold)');
  assert.equal(etiketFor(s, '#blandet'), 'Send');
  assert.equal(etiketFor(s, '#send'), 'Sign in', 'en indsend-knaps tekst er knappens navn');
  for (const id of ['email', 'soeg', 'bar', 'besked', 'tom', 'land', 'redig', 'redigbillede', 'blandet', 'send']) {
    assert.doesNotMatch(JSON.stringify(koer(s, maalKilde(), ['#' + id, null])), /hemmelig/i, `#${id}: noget skrevet kom med i maalingen`);
  }
});

test('etiket: a list built of other elements never gives what is chosen in it, and a piece of body text gives nothing', () => {
  const s = side(
    h('div', { id: 'cb', role: 'combobox' }, 'hemmelig-6'),
    h('div', { id: 'cbnavn', role: 'combobox', 'aria-label': 'Country' }, 'hemmelig-7'),
    h('div', { id: 'cbbillede', role: 'combobox' }, h('img', { alt: 'hemmelig-8' })),
    h('p', { id: 'afsnit' }, 'one two three four five six seven'),
    h('div', { id: 'kort' }, 'Price list'),
  );
  assert.equal(etiketFor(s, '#cb'), null, 'the chosen point became the name');
  assert.equal(etiketFor(s, '#cbnavn'), 'Country');
  assert.equal(etiketFor(s, '#cbbillede'), null, 'a picture of the chosen point became the name');
  assert.equal(etiketFor(s, '#afsnit'), null, 'a cut-off piece of body text became the name');
  assert.equal(etiketFor(s, '#kort'), 'Price list');
});

test('etiket: intet for et kodeordsfelt - heller ikke dets label eller aria-label', () => {
  const kode = h('input', { id: 'kode', type: 'password', 'aria-label': 'Password', placeholder: 'Your password', value: 'hemmelig-5' });
  const kodeLabel = bind(h('label', { id: 'kodeLabel' }, 'Password'), kode);
  const s = side(kodeLabel, kode);
  assert.equal(etiketFor(s, '#kode'), null);
  assert.equal(etiketFor(s, '#kodeLabel'), null);
  s.ved(kode);
  assert.equal(etiketFor(s, null, { x: 1, y: 1 }), null);
  assert.deepEqual(koer(s, maalKilde(), ['#kode', null]).rekt, { x: 1, y: 2, w: 30, h: 10 }, 'omridset skal stadig have boksen');
});

// ── Gennem broen: den rigtige udvidelse, den rigtige maaling paa den falske side, og det, der ender i loggen ──────────────
const FANE = { id: 1, url: 'https://x.example/', windowId: 1, active: true };
const REKT = { x: 10.4, y: 20.6, w: 80, h: 30 };
const FUNDET = { found: true, x: 50, y: 35, tag: 'BUTTON', text: 'OK', rekt: REKT };

function sele({ omrids = { paa: true, pause: 0 }, side: s = null, lager = {}, scripting = null } = {}) {
  const spor = [];
  const tilstand = { sessions: {}, bmcpOmrids: omrids, ...lager };
  const u = indlaesUdvidelse({ svar: {
    'storage.local.get': (arg) => ({ ...(arg && typeof arg === 'object' && !Array.isArray(arg) ? arg : {}), ...ren(tilstand) }),
    'storage.local.set': (o) => { Object.assign(tilstand, ren(o)); },
    'tabs.get': (id) => ({ ...FANE, id }), 'tabs.query': [FANE],
    'debugger.attach': undefined, 'debugger.detach': undefined,
    'debugger.getTargets': [{ tabId: 1, attached: true }],
    'debugger.sendCommand': medVagt((_m, metode, p) => {
      spor.push({ m: metode, p });
      if (metode === 'Runtime.evaluate') {
        const e = String(p?.expression || '');
        if (e.includes('function klikMaal')) return { result: { value: FUNDET } };
        if (e.includes("tagName === 'SELECT'")) return { result: { value: false } };   // et select med egen liste
        // v2 (highlightNode): omridsets css-opslag giver en reference, som Chrome fremhaever. Uden den tegnes intet, og intet navn skrives.
        if (e.includes('function omridsCss')) return { result: { type: 'object', subtype: 'node', objectId: 'obj-css' } };
        if (e.includes('isContentEditable')) return { result: { value: false } };   // fill: feltet er ikke en redigerbar flade
        return { result: { value: { landed: true } } };
      }
      if (metode === 'DOM.getDocument') return { root: { nodeId: 1 } };
      if (metode === 'DOM.querySelector') return { nodeId: 2 };
      // v2: rekt-vejen - rulningen (ikke rullet), saa peger Chrome paa en node i punktet, den faar en reference, og funktionen paa den
      // giver elementet.
      if (metode === 'Page.getLayoutMetrics') return { cssLayoutViewport: { pageX: 0, pageY: 0, clientWidth: 800, clientHeight: 600 } };
      if (metode === 'DOM.getNodeForLocation') return { backendNodeId: 7 };
      if (metode === 'DOM.resolveNode') return { object: { type: 'object', objectId: 'obj-1' } };
      if (metode === 'Runtime.callFunctionOn' && String(p?.functionDeclaration).includes('function omridsUdenfor')) return { result: { type: 'boolean', value: false } };
      if (metode === 'Runtime.callFunctionOn' && String(p?.functionDeclaration).includes('getBoundingClientRect')) return { result: { type: 'object', objectId: 'obj-2' } };
      return {};
    }),
    'scripting.executeScript': (o) => {
      const navn = String(o.func && o.func.name || 'kode');
      spor.push({ m: 'scripting:' + navn, p: o });
      const egen = scripting ? scripting(navn, o) : undefined;   // `scripting && ...` gav null uden scripting, og null blev svaret (som i omrids-106)
      if (egen !== undefined) return egen;
      if (navn === 'klikMaal') return [{ result: FUNDET }];
      if (navn === 'omridsMaal') return [{ result: s ? koer(s, o.func, o.args) : null }];
      return [{ result: null }];
    },
  } });
  u.hent('sessions').set(9876, { label: 'Claude 1', color: 'blue', tabIds: new Set([1]), activeTabId: 1, groupId: 1, windowId: 1 });
  u.hent('debuggerAttached').add(1);
  vm.runInContext('Object.assign(OMRIDS, { tegnMs: 200, skjulMs: 200, cdpMs: 500 })', u.ctx);
  const bro = async (method, params) => {
    const svar = await new Promise((r) => u.fyr('runtime.onMessage', { type: 'mcp_command', port: 9876, pid: 1, gen: 'g1', method, params }, OFFSCREEN_AFSENDER, r));
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));   // logEtiket skriver efter svaret
    return svar;
  };
  return { u, spor, bro, tilstand };
}

test('trin-log: med kontakten slaaet til faar kaldets post maalets navn, maalt i det klikpunkt, vaerktoejet fandt', { timeout: 15000 }, async () => {
  const knap = h('button', null, 'Place order');
  const s = side(knap); s.ved(knap);
  const t = sele({ side: s });
  const svar = await t.bro('click', { selector: '#knap' });
  assert.equal(svar.ok, true, JSON.stringify(svar));
  const [post] = t.tilstand.actionLog;
  assert.equal(post.method, 'click');
  assert.equal(post.label, 'Place order');
  const maaling = t.spor.find((x) => x.m === 'scripting:omridsMaal');
  assert.equal(maaling.p.world, 'ISOLATED');
  // Klikpunktet (klikMaal's x/y), samme punkt som fremhaevningen spoerger i (review 10/12, KAN-4) - ikke boksens midte.
  assert.deepEqual(ren(maaling.p.args), [null, { x: FUNDET.x, y: FUNDET.y }]);
});

test('trin-log: fill skriver feltets label i loggen - aldrig vaerdien - og intet for et kodeordsfelt', { timeout: 15000 }, async () => {
  const email = h('input', { id: 'email', type: 'email', value: 'hemmelig-6@example.com' });
  const kode = h('input', { id: 'kode', type: 'password', 'aria-label': 'Password', value: 'hemmelig-7' });
  const s = side(bind(h('label', null, 'Email'), email), email, bind(h('label', null, 'Password'), kode), kode);
  const t = sele({ side: s });
  await t.bro('fill', { selector: '#email', value: 'hemmelig-6@example.com' });
  await t.bro('fill', { selector: '#kode', value: 'hemmelig-7' });
  const [kodePost, emailPost] = t.tilstand.actionLog;
  assert.equal(emailPost.method, 'fill');
  assert.equal(emailPost.label, 'Email');
  assert.equal(kodePost.method, 'fill');
  assert.equal('label' in kodePost, false, 'kodeordsfeltet fik et navn i loggen');
  assert.doesNotMatch(JSON.stringify(t.tilstand.actionLog), /hemmelig|Password/, 'noget skrevet, eller kodeordsfeltets navn, ligger i loggen');
});

test('trin-log: slaaet fra (standarden) eller «Stop all agents» - ingen maaling og intet navn i loggen', { timeout: 15000 }, async () => {
  const knap = h('button', null, 'Place order');
  for (const [hvad, opts] of [['kontakten fra', { omrids: null }], ['kontakten {paa:false}', { omrids: { paa: false } }],
    ['Stop all agents', { lager: { bmcpPauset: { siden: 1 } } }]]) {
    const s = side(knap); s.ved(knap);
    const t = sele({ side: s, ...opts });
    await t.bro('click', { selector: '#knap' });
    assert.equal(t.spor.filter((x) => x.m === 'scripting:omridsMaal').length, 0, `${hvad}: siden blev maalt`);
    assert.ok(t.tilstand.actionLog.length >= 1, `${hvad}: kaldet blev ikke logget`);
    assert.ok(t.tilstand.actionLog.every((p) => !('label' in p)), `${hvad}: et navn kom i loggen`);
  }
});

test('trin-log: et select med egen liste faar udloeserens navn - ét navn pr. kald, og valget maales ikke igen', { timeout: 15000 }, async () => {
  let n = 0;
  const t = sele({ scripting: (navn) => (navn === 'omridsMaal' ? [{ result: { rekt: REKT, etiket: ++n === 1 ? 'Country' : 'Danmark' } }] : undefined) });
  await t.bro('select_option', { selector: '#land', option: 'Danmark', wait: 1 });
  assert.equal(t.tilstand.actionLog[0].label, 'Country');
  assert.equal(t.spor.filter((x) => x.m === 'Overlay.highlightNode').length, 2, 'valget blev aldrig naaet');
  assert.equal(n, 1, 'valget blev maalt for et navn, selv om kaldet allerede havde et');
});

test('trin-log: en maaling, der aldrig svarer, holder ikke handlingen hen, og intet navn skrives', { timeout: 15000 }, async () => {
  const t = sele({ scripting: (navn) => (navn === 'omridsMaal' ? new Promise(() => {}) : undefined) });
  const start = Date.now();
  const svar = await t.bro('click', { selector: '#knap' });
  assert.equal(svar.ok, true);
  assert.ok(Date.now() - start < 2000, `maalingen holdt klikket hen i ${Date.now() - start} ms`);
  assert.ok(!('label' in t.tilstand.actionLog[0]));
});

test('trin-log: navnet havner i sit eget kalds post - ogsaa naar to kald logges i samme millisekund, og aldrig i en ryddet log', async () => {
  const t = sele();
  const [a, b] = await Promise.all([t.u.hent('logAction')(9876, 'click'), t.u.hent('logAction')(9876, 'hover')]);
  assert.notEqual(a, b, 'to poster fik samme tid');
  await t.u.hent('logEtiket')({ etiket: 'Hover me', logTid: Promise.resolve(b) });
  await t.u.hent('logEtiket')({ etiket: 'Click me', logTid: Promise.resolve(a) });
  const log = t.tilstand.actionLog;
  assert.equal(log.find((p) => p.method === 'hover').label, 'Hover me');
  assert.equal(log.find((p) => p.method === 'click').label, 'Click me');
  assert.equal(log.length, 2);
  t.tilstand.actionLog = [];   // brugeren trykkede «Clear log», mens kaldet koerte
  await t.u.hent('logEtiket')({ etiket: 'Late', logTid: Promise.resolve(a) });
  assert.deepEqual(t.tilstand.actionLog, [], 'et navn genskabte en ryddet post');
});

// ── Popuppen viser navnet som tekst ──────────────────────────────────────────────────────────────────────────────────
function popup(lager) {
  const el = new Map();
  const node = (id) => { if (!el.has(id)) el.set(id, { id, value: '', checked: false, textContent: '', innerHTML: '', className: '', hidden: false, classList: { toggle() {} }, lyt: {}, addEventListener(t, fn) { this.lyt[t] = fn; } }); return el.get(id); };
  const ctx = { document: { getElementById: node },
    chrome: { runtime: { lastError: null, sendMessage: async () => ({ ok: true }) },
      storage: { local: { get: (d, cb) => cb && cb({ ...d, ...ren(lager) }), set: (o, cb) => { Object.assign(lager, ren(o)); cb && cb(); } } },
      tabs: { get: async (id) => ({ id, url: 'https://x/' }) } },
    navigator: { clipboard: { writeText() {} } }, setTimeout: () => 0, Promise, JSON, Object, String, Array, Number, Boolean, Date };
  vm.createContext(ctx);
  vm.runInContext(readFileSync(ROD + '/extension/popup.js', 'utf8'), ctx, { filename: 'popup.js' });
  return { node };
}

test('popup: loggen viser navnet som tekst, aldrig som HTML, og intet felt, naar posten ikke har et navn', () => {
  const p = popup({ actionLog: [
    { time: 2, method: 'click', category: 'safe', session: 'Claude 1', color: 'blue', label: '<img src=x onerror=alert(1)>' },
    { time: 1, method: 'navigate', category: 'safe', session: 'Claude 1', color: 'blue' },
  ], sessions: {} });
  const html = p.node('log').innerHTML;
  assert.match(html, /<span class="log-label">&lt;img src=x onerror=alert\(1\)&gt;<\/span>/);
  assert.doesNotMatch(html, /<img/);
  assert.equal((html.match(/log-label/g) || []).length, 1, 'en post uden navn fik et tomt navnefelt');
});
