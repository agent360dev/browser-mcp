/**
 * #106 «Show what the agent touches» (1.36) - designet i issuen 7/12-2026.
 *
 * Lige foer et vaerktoej handler paa et element i siden (klik, dobbeltklik, hoejreklik, hover, fill, select, dato, upload og drop
 * af en fil), tegner Chrome et omrids om elementet i sessionens gruppefarve, i sit eget inspektionslag (Overlay) gennem den
 * debugger-forbindelse, vaerktoejerne allerede har. browser_click_xy faar en lille ring om punktet. Omridset staar, mens
 * handlingen koerer, og er vaek, foer svaret gaar til agenten. Kontakten i popuppen er slaaet fra, til brugeren slaar den til.
 *
 * Proeverne koerer den rigtige background.js i selen og laeser raekkefoelgen af det, der sendes til Chrome.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { indlaesUdvidelse, medVagt, OFFSCREEN_AFSENDER, ROD } from './hjaelp/udvidelses-sele.mjs';

const ren = (x) => JSON.parse(JSON.stringify(x));
const FANE = { id: 1, url: 'https://x.example/', windowId: 1, active: true };
const REKT = { x: 10.4, y: 20.6, w: 80, h: 30 };
const FUNDET = { found: true, x: 50, y: 35, tag: 'BUTTON', text: 'OK', rekt: REKT };
const TAENDT = { paa: true, pause: 0 };

// Hvert kald til Chrome i raekkefoelge: CDP-metoden, eller scripting:<funktionens navn>.
function sele({ omrids = TAENDT, lager = {}, cdp = null, scripting = null, tilsluttet = true, fane = FANE } = {}) {
  const spor = [];
  const domaener = new Set();   // som Chrome: Overlay.enable afvises, til DOM er slaaet til paa forbindelsen
  const tilstand = { sessions: {}, bmcpOmrids: omrids, ...lager };
  const u = indlaesUdvidelse({ svar: {
    'storage.local.get': (arg) => ({ ...(arg && typeof arg === 'object' && !Array.isArray(arg) ? arg : {}), ...ren(tilstand) }),
    'storage.local.set': (o) => { Object.assign(tilstand, ren(o)); },
    'tabs.get': (id) => ({ ...fane, id }), 'tabs.query': [fane],
    'debugger.attach': undefined, 'debugger.detach': undefined,
    'debugger.getTargets': [{ tabId: 1, attached: true }],
    'debugger.sendCommand': medVagt((_m, metode, p) => {
      spor.push({ m: metode, p });
      const egen = cdp ? cdp(metode, p) : undefined;   // `cdp && ...` gav null uden cdp, og null blev svaret (MAALT 10/12 03.1x)
      if (egen !== undefined) return egen;
      if (metode === 'DOM.enable') domaener.add('DOM');
      if (metode === 'Overlay.enable' && !domaener.has('DOM')) throw new Error('DOM should be enabled first');
      if (metode === 'Runtime.evaluate') {
        const e = String(p?.expression || '');
        if (e.includes('function klikMaal')) return { result: { value: FUNDET } };          // et tekstmaal (text=)
        // debuggerFill spoerger foerst, om feltet er contenteditable. Standardsvaret nedenfor er et objekt (sandt), saa uden denne linje
        // tog fill(#felt) contenteditable-vejen og naaede aldrig DOM.focus (MAALT 10/12 03.1x).
        if (e.includes('isContentEditable')) return { result: { value: false } };
        if (e.includes("tagName === 'SELECT'")) return { result: { value: false } };
        if (e.includes('inputType:')) return { result: { value: JSON.stringify({ found: true, tag: 'INPUT', inputType: 'date', placeholder: '', ariaLabel: '', value: '' }) } };
        if (e.includes('JSON.stringify({ value:')) return { result: { value: JSON.stringify({ value: '2026-12-09' }) } };
        if (e.includes('File input not found')) return { result: { value: JSON.stringify({ found: true, tag: 'INPUT', type: 'file' }) } };
        return { result: { value: { landed: true } } };
      }
      if (metode === 'DOM.getDocument') return { root: { nodeId: 1 } };
      if (metode === 'DOM.querySelector') return { nodeId: 2 };
      return {};
    }),
    'scripting.executeScript': (o) => {
      const navn = String(o.func && o.func.name || 'kode');
      spor.push({ m: 'scripting:' + navn, p: o });
      const egen = scripting ? scripting(navn, o) : undefined;   // `scripting && ...` gav null uden scripting, og null blev svaret (MAALT 10/12 03.1x)
      if (egen !== undefined) return egen;
      if (navn === 'klikMaal') return [{ result: FUNDET }];
      if (navn === 'omridsMaal') return [{ result: { rekt: REKT } }];
      return [{ result: null }];
    },
  } });
  u.hent('sessions').set(9876, { label: 'Claude 1', color: 'blue', tabIds: new Set([1]), activeTabId: 1, groupId: 1, windowId: 1 });
  if (tilsluttet) u.hent('debuggerAttached').add(1);   // som efter browser_navigate: forbindelsen staar allerede
  // Tiderne kortes ned, saa en tegning, der aldrig svarer, ikke koster proeven sekunder (OMRIDS er en const i udvidelsen).
  vm.runInContext('Object.assign(OMRIDS, { tegnMs: 200, skjulMs: 200, cdpMs: 500 })', u.ctx);
  const kald = (metode, params) => {
    const k = { omrids: [] };
    return u.hent('dispatch')(9876, metode, params, Date.now(), null, k)
      .catch((e) => ({ kastet: String(e && e.message || e) }))
      .then(async (svar) => { await u.hent('omridsSkjul')(k); return svar; });
  };
  return { u, spor, kald, tilstand };
}
const idx = (spor, fn) => spor.findIndex(fn);
const overlay = (spor) => spor.filter((s) => String(s.m).startsWith('Overlay.') || s.m === 'DOM.enable' || s.m === 'scripting:omridsMaal');

// Hvert vaerktoej fra designets liste, med den foerste besked, der HANDLER paa siden (musen, fokus, en skrivning, filerne).
const MUS = (s) => s.m === 'Input.dispatchMouseEvent';
const VAERKTOEJER = [
  ['click', { selector: '#knap' }, MUS],
  ['double_click', { selector: '#knap' }, MUS],
  ['right_click', { selector: '#knap' }, MUS],
  ['hover', { selector: '#knap', duration: 1 }, MUS],
  ['click_xy', { x: 100, y: 200 }, MUS],
  ['fill', { selector: 'text=Email', value: 'hemmelig-1' }, MUS],
  ['fill', { selector: '#felt', value: 'hemmelig-2' }, (s) => s.m === 'DOM.focus'],
  ['select_option', { selector: '#land', option: 'Danmark', wait: 1 }, MUS],
  ['select_option', { selector: '#land', option: 'Danmark' }, (s) => s.m === 'Runtime.evaluate' && String(s.p?.expression).includes('saetter.call'),
    { cdp: (m, p) => (m === 'Runtime.evaluate' && String(p?.expression).includes("tagName === 'SELECT'") ? { result: { value: true } } : undefined) }],
  ['set_date', { selector: '#dato', date: '2026-12-09' }, (s) => s.m === 'scripting:kode' && String(s.p?.func).includes('dispatchEvent')],
  ['set_combobox', { selector: '#kombi', value: 'Danmark', wait_ms: 100 }, MUS],
  ['upload_file', { selector: '#fil', files: ['/tmp/a.png'] }, (s) => s.m === 'DOM.setFileInputFiles'],
  ['drop_file', { selector: '#zone', files: ['/tmp/a.png'] }, (s) => s.m === 'Runtime.evaluate' && String(s.p?.expression).includes('data-bmcp-drop-tag')],
];

for (const [metode, params, handler, ekstra] of VAERKTOEJER) {
  const navn = `${metode} ${JSON.stringify(params)}`;
  test(`omrids: ${navn} - Chrome tegner omridset FOER vaerktoejet handler, og fjerner det bagefter`, { timeout: 15000 }, async () => {
    const { spor, kald } = sele(ekstra || {});
    await kald(metode, params);
    const tegn = idx(spor, (s) => s.m === 'Overlay.highlightRect');
    const handling = idx(spor, handler);
    assert.ok(handling >= 0, `${navn} naaede aldrig sin handling: ${spor.map((s) => s.m).join(' ')}`);
    assert.ok(tegn >= 0, `${navn}: intet omrids blev tegnet: ${spor.map((s) => s.m).join(' ')}`);
    assert.ok(tegn < handling, `${navn}: omridset kom efter handlingen (${tegn} > ${handling}): ${spor.map((s) => s.m).join(' ')}`);
    assert.ok(idx(spor, (s) => s.m === 'Overlay.enable') < tegn, 'Overlay blev ikke slaaet til foer tegningen');
    assert.ok(idx(spor, (s) => s.m === 'DOM.enable') < idx(spor, (s) => s.m === 'Overlay.enable'), 'Overlay kraever DOM-domaenet foerst');
    const skjul = spor.map((s) => s.m).lastIndexOf('Overlay.hideHighlight');
    assert.ok(skjul > handling, `${navn}: omridset blev ikke fjernet efter handlingen`);
  });
}

test('omrids: elementets boks og sessionens farve - et omrids, ikke en fyldt flade; click_xy faar en lille ring om punktet', async () => {
  const a = sele();
  await a.kald('click', { selector: '#knap' });
  const p = ren(a.spor.find((s) => s.m === 'Overlay.highlightRect').p);
  assert.deepEqual(p, { x: 10, y: 21, width: 80, height: 30, color: { r: 26, g: 115, b: 232, a: 0.12 }, outlineColor: { r: 26, g: 115, b: 232, a: 1 } });
  const b = sele();
  await b.kald('click_xy', { x: 100, y: 200 });
  const ring = ren(b.spor.find((s) => s.m === 'Overlay.highlightRect').p);
  assert.deepEqual(ring, { x: 88, y: 188, width: 24, height: 24, color: { r: 26, g: 115, b: 232, a: 0 }, outlineColor: { r: 26, g: 115, b: 232, a: 1 } });
  const c = sele();
  c.u.hent('sessions').get(9876).color = 'ukendt';
  await c.kald('click', { selector: '#knap' });
  assert.deepEqual(ren(c.spor.find((s) => s.m === 'Overlay.highlightRect').p.outlineColor), { r: 95, g: 99, b: 104, a: 1 }, 'en ukendt farve skal blive graa');
});

test('omrids: et select med en egen liste - omridset flytter fra udloeseren til valget, hvert foer sit eget klik', { timeout: 15000 }, async () => {
  const { spor, kald } = sele();
  await kald('select_option', { selector: '#land', option: 'Danmark', wait: 1 });
  const m = spor.map((s) => s.m);
  const tegn = m.flatMap((x, i) => (x === 'Overlay.highlightRect' ? [i] : []));
  const tryk = m.flatMap((x, i) => (x === 'Input.dispatchMouseEvent' && spor[i].p?.type === 'mousePressed' ? [i] : []));
  assert.equal(tegn.length, 2, `to omrids ventet (udloeser og valg): ${m.join(' ')}`);
  assert.equal(tryk.length, 2);
  assert.ok(tegn[0] < tryk[0] && tryk[0] < tegn[1] && tegn[1] < tryk[1], `raekkefoelgen er forkert: ${m.join(' ')}`);
});

test('omrids: slaaet fra (standarden) - ingen besked til Overlay, ingen maaling, og vaerktoejet handler som foer', { timeout: 30000 }, async () => {
  for (const omrids of [null, { paa: false, pause: 1000 }, { paa: 'ja' }, 'til']) {
    for (const [metode, params, handler, ekstra] of VAERKTOEJER) {
      const { spor, kald } = sele({ ...(ekstra || {}), omrids });
      await kald(metode, params);
      assert.deepEqual(overlay(spor).map((s) => s.m), [], `${metode} tegnede med kontakten ${JSON.stringify(omrids)}`);
      assert.ok(idx(spor, handler) >= 0, `${metode} handlede ikke med kontakten fra`);
    }
  }
});

test('omrids: vaerktoejer, der ikke handler paa et element i siden, tegner aldrig', { timeout: 30000 }, async () => {
  for (const [metode, params] of [['press_key', { key: 'Enter' }], ['scroll', { y: 300 }], ['list_tabs', {}], ['get_page_content', {}],
    ['execute_script', { code: '1' }], ['wait', { selector: '#x', timeout: 1 }], ['dismiss_overlays', {}], ['screenshot', {}]]) {
    const { spor, kald } = sele();
    await kald(metode, params);
    assert.deepEqual(overlay(spor).map((s) => s.m), [], `${metode} tegnede et omrids`);
  }
});

test('omrids: en tegning, der fejler eller aldrig svarer, fejler ikke vaerktoejet - svaret er det samme som uden omrids', { timeout: 15000 }, async () => {
  const fra = sele({ omrids: null });
  const uden = ren(await fra.kald('click', { selector: '#knap' }));
  assert.equal(uden.ok, true, `grundlinjen klikkede ikke: ${JSON.stringify(uden)}`);
  for (const [hvad, cdp] of [
    ['highlightRect kaster', (m) => (m === 'Overlay.highlightRect' ? new Error('Overlay must be enabled') : undefined)],
    ['Overlay.enable kaster', (m) => (m === 'Overlay.enable' ? new Error('DOM should be enabled first') : undefined)],
    ['highlightRect svarer aldrig', (m) => (m === 'Overlay.highlightRect' ? new Promise(() => {}) : undefined)],
    ['hideHighlight svarer aldrig', (m) => (m === 'Overlay.hideHighlight' ? new Promise(() => {}) : undefined)],
  ]) {
    const s = sele({ cdp: (m) => { const v = cdp(m); if (v instanceof Error) throw v; return v; } });
    // Fristen pr. besked til Chrome (cdpMs) saettes over proevens graense, saa det er omridsets EGEN frist (tegnMs/skjulMs), der
    // holder vaerktoejet fri. Med cdpMs 500 overlevede mutanterne «ingen frist paa tegningen» (MAALT 10/12 03.3x, M07/M08).
    vm.runInContext('OMRIDS.cdpMs = 5000', s.u.ctx);
    const start = Date.now();
    const med = ren(await s.kald('click', { selector: '#knap' }));
    assert.deepEqual(med, uden, `${hvad}: svaret aendrede sig`);
    assert.ok(Date.now() - start < 2000, `${hvad}: omridset holdt vaerktoejet hen i ${Date.now() - start} ms`);
  }
  const maaling = sele({ scripting: (navn) => (navn === 'omridsMaal' ? Promise.reject(new Error('Cannot access contents of the page')) : undefined) });
  const fyld = ren(await maaling.kald('fill', { selector: '#felt', value: 'x' }));
  const fyldUden = ren(await sele({ omrids: null }).kald('fill', { selector: '#felt', value: 'x' }));
  assert.deepEqual(fyld, fyldUden, 'en maaling, der fejlede, aendrede fill-svaret');
});

test('omrids: «Stop all agents» - intet tegnes, heller ikke for et trin, der allerede koerer', { timeout: 15000 }, async () => {
  const s = sele({ lager: { bmcpPauset: { siden: 1 } } });
  await s.kald('click', { selector: '#knap' });
  assert.deepEqual(overlay(s.spor).map((x) => x.m), [], 'et omrids blev tegnet, mens agenterne var standset');
  // Lageret afgoer, ogsaa naar maerket i hukommelsen (kun til ikonet) ikke er sat endnu (MAALT 10/12 03.3x: mutanten, der ignorerede
  // lageret, overlevede, fordi opstarten allerede havde sat maerket).
  const l = sele({ lager: { bmcpPauset: { siden: 1 } } });
  await new Promise((ok) => setTimeout(ok, 20));
  vm.runInContext('pausetNu = false', l.u.ctx);
  await l.kald('click', { selector: '#knap' });
  assert.deepEqual(overlay(l.spor).map((x) => x.m), [], 'et omrids blev tegnet, mens lageret sagde standset');
  // Stop trykket, mens et trin koerer: maerket i hukommelsen (pausetNu) slaar til, foer lageret er laest.
  const t = sele();
  // Udvidelsen laeser Stop-tilstanden ved start (pauseTilstand().then, background.js) og satte pausetNu tilbage til false efter
  // proevens tildeling (MAALT 10/12 03.1x). Som i stop-alle.test.mjs: lad starten falde paa plads foerst.
  await new Promise((ok) => setTimeout(ok, 20));
  vm.runInContext('pausetNu = true', t.u.ctx);
  await t.kald('click', { selector: '#knap' });
  assert.deepEqual(overlay(t.spor).map((x) => x.m), [], 'et omrids blev tegnet efter Stop');
  // Gennem broen: kommandoen naar slet ikke vaerktoejet.
  const b = sele({ lager: { bmcpPauset: { siden: 1 } } });
  const svar = await new Promise((r) => b.u.fyr('runtime.onMessage', { type: 'mcp_command', port: 9876, pid: 1, gen: 'g1', method: 'click', params: { selector: '#knap' } }, OFFSCREEN_AFSENDER, r));
  assert.equal(svar.error, 'paused-by-user');
  assert.deepEqual(overlay(b.spor).map((x) => x.m), []);
});

test('omrids: mens fanen optages, tegnes intet - optagelsens billeder er de samme som uden', { timeout: 15000 }, async () => {
  const s = sele();
  vm.runInContext('optagelse = { tabId: 1, slutter: false }', s.u.ctx);
  await s.kald('click', { selector: '#knap' });
  assert.deepEqual(overlay(s.spor).map((x) => x.m), [], 'et omrids blev tegnet ind i en optagelse');
  const anden = sele();
  vm.runInContext('optagelse = { tabId: 2, slutter: false }', anden.u.ctx);
  await anden.kald('click', { selector: '#knap' });
  assert.ok(idx(anden.spor, (x) => x.m === 'Overlay.highlightRect') >= 0, 'en optagelse af en ANDEN fane slukkede omridset');
});

test('omrids: tilslutter aldrig selv debuggeren, og gaar forbi vagten mod udvidelsens egne sider', async () => {
  const s = sele({ tilsluttet: false });
  await s.u.hent('omridsVis')({ omrids: [] }, 1, 9876, { rekt: REKT });
  assert.equal(s.u.optager.antal('debugger.attach'), 0, 'omridset tilsluttede debuggeren');
  assert.deepEqual(overlay(s.spor).map((x) => x.m), []);
  const egen = sele({ fane: { ...FANE, url: 'chrome-extension://test-udvidelse-id/popup.html' } });
  const k = { omrids: [] };
  await egen.u.hent('omridsVis')(k, 1, 9876, { rekt: REKT });
  await egen.u.hent('omridsVis')(k, 1, 9876, { css: '#felt' });
  await egen.u.hent('omridsSkjul')(k);
  assert.deepEqual(overlay(egen.spor).filter((x) => x.m !== 'scripting:omridsMaal').map((x) => x.m), [], 'en besked naaede Chrome paa en udvidelsesside');
  assert.equal(egen.u.optager.antal('scripting.executeScript'), 0, 'maalingen naaede en udvidelsesside');
});

test('omrids: maalingen ved en CSS-vaelger koerer i udvidelsens ISOLATED-verden og ruller ikke siden', async () => {
  const s = sele();
  await s.kald('fill', { selector: '#felt', value: 'x' });
  const m = s.spor.find((x) => x.m === 'scripting:omridsMaal');
  assert.ok(m, 'feltet blev ikke maalt');
  assert.equal(m.p.world, 'ISOLATED');
  assert.deepEqual([...m.p.args], ['#felt']);
  const kilde = String(s.u.hent('omridsMaal'));
  assert.doesNotMatch(kilde, /scrollIntoView|scrollTo|focus\(|setAttribute|dispatchEvent/, 'maalingen aendrer noget i siden');
});

test('omrids: pausen foer handlingen er den valgte - og ingen pause, naar intet blev tegnet', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  // setImmediate er ikke falsk her: den lader alle ventende loefter blive faerdige, uden at uret flytter sig.
  const vent = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };
  const kor = async (indstilling, cdp = null) => {
    const s = sele({ omrids: indstilling, cdp });
    let faerdig = false;
    const p = s.u.hent('omridsVis')({ omrids: [] }, 1, 9876, { rekt: REKT }).then(() => { faerdig = true; });
    return { p, faerdig: () => faerdig };
  };
  const et = await kor({ paa: true, pause: 1000 });
  await vent();
  assert.equal(et.faerdig(), false, 'handlingen fik lov at gaa, foer pausen var gaaet');
  t.mock.timers.tick(999); await vent();
  assert.equal(et.faerdig(), false, 'pausen var kortere end 1 s');
  t.mock.timers.tick(1); await vent();
  assert.equal(et.faerdig(), true, 'pausen var laengere end 1 s');
  const ingen = await kor({ paa: true, pause: 0 });
  await vent();
  assert.equal(ingen.faerdig(), true, '«No pause» ventede alligevel');
  const ugyldig = await kor({ paa: true, pause: 999999 });
  await vent();
  assert.equal(ugyldig.faerdig(), true, 'en ukendt pause fra lageret blev brugt');
  const fejl = await kor({ paa: true, pause: 1000 }, (m) => { if (m === 'Overlay.highlightRect') throw new Error('nej'); });
  await vent();
  assert.equal(fejl.faerdig(), true, 'et omrids, der ikke blev tegnet, holdt alligevel pausen');
});

test('omrids: gennem broen er omridset fjernet, FOER svaret sendes til agenten', { timeout: 15000 }, async () => {
  const s = sele();
  let svaretVed = -1;
  const svar = await new Promise((r) => s.u.fyr('runtime.onMessage', { type: 'mcp_command', port: 9876, pid: 1, gen: 'g1', method: 'click', params: { selector: '#knap' } },
    OFFSCREEN_AFSENDER, (x) => { svaretVed = s.spor.length; r(x); }));
  assert.equal(svar.ok, true, JSON.stringify(svar));
  const skjul = s.spor.map((x) => x.m).lastIndexOf('Overlay.hideHighlight');
  assert.ok(skjul >= 0 && skjul < svaretVed, `omridset blev ikke fjernet foer svaret (${skjul}, svar ved ${svaretVed})`);
});

// ── Popuppen ────────────────────────────────────────────────────────────────────────────────────────────────────────────

function popup(lager) {
  const el = new Map();
  const node = (id) => { if (!el.has(id)) el.set(id, { id, value: '', checked: false, textContent: '', innerHTML: '', className: '', hidden: false, classList: { toggle() {} }, lyt: {}, addEventListener(t, fn) { this.lyt[t] = fn; } }); return el.get(id); };
  const skrevet = [];
  const ctx = { document: { getElementById: node },
    chrome: { runtime: { lastError: null, sendMessage: async () => ({ ok: true }) },
      storage: { local: { get: (d, cb) => cb && cb({ ...d, ...ren(lager) }), set: (o, cb) => { skrevet.push(ren(o)); Object.assign(lager, ren(o)); cb && cb(); } } },
      tabs: { get: async (id) => ({ id, url: 'https://x/' }) } },
    navigator: { clipboard: { writeText() {} } }, setTimeout: () => 0, Promise, JSON, Object, String, Array, Number, Boolean, Date };
  vm.createContext(ctx);
  vm.runInContext(readFileSync(ROD + '/extension/popup.js', 'utf8'), ctx, { filename: 'popup.js' });
  return { node, skrevet };
}

test('popup: kontakten er slaaet fra uden et valg, viser det gemte, og gemmer brugerens valg i bmcpOmrids', async () => {
  const lager = { actionLog: [], sessions: {} };
  const p = popup(lager);
  assert.equal(p.node('omridsPaa').checked, false, 'kontakten staar til, foer brugeren har valgt');
  assert.equal(p.node('omridsPause').value, '0');
  assert.deepEqual(p.skrevet, [], 'popuppen skrev noget, bare ved at blive aabnet');
  p.node('omridsPaa').checked = true;
  p.node('omridsPause').value = '300';
  p.node('omridsPaa').lyt.change();
  assert.deepEqual(lager.bmcpOmrids, { paa: true, pause: 300 });
  p.node('omridsPause').value = '1000';
  p.node('omridsPause').lyt.change();
  assert.deepEqual(lager.bmcpOmrids, { paa: true, pause: 1000 });
  p.node('omridsPause').value = '5';   // et vaerdi, popuppen ikke tilbyder
  p.node('omridsPause').lyt.change();
  assert.deepEqual(lager.bmcpOmrids, { paa: true, pause: 0 });
  const igen = popup({ bmcpOmrids: { paa: true, pause: 1000 } });
  assert.equal(igen.node('omridsPaa').checked, true, 'det gemte valg blev ikke vist');
  assert.equal(igen.node('omridsPause').value, '1000');
});

test('popup: kontaktens tekst og de tre pauser, som designet', () => {
  const html = readFileSync(ROD + '/extension/popup.html', 'utf8');
  assert.match(html, /<label><input type="checkbox" id="omridsPaa"> Show what the agent touches<\/label>/);
  assert.match(html, /<option value="0">No pause<\/option>\s*<option value="300">0\.3 s pause<\/option>\s*<option value="1000">1 s pause<\/option>/);
  assert.doesNotMatch(html, /id="omridsPaa"[^>]*checked/, 'kontakten staar til i HTML');
});

test('manifestet: ingen nye tilladelser til omridset', () => {
  const mf = JSON.parse(readFileSync(ROD + '/extension/manifest.json', 'utf8'));
  assert.deepEqual(mf.permissions, ['tabs', 'tabGroups', 'cookies', 'scripting', 'storage', 'alarms', 'offscreen', 'notifications', 'webNavigation', 'debugger']);
  assert.deepEqual(mf.host_permissions, ['<all_urls>']);
});
