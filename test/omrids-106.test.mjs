/**
 * #106 «Show what the agent touches» (1.36) - designet i issuen 7/12-2026, omridset tegnet med Overlay.highlightNode (v2, 10/12).
 *
 * Lige foer et vaerktoej handler paa et element i siden (klik, dobbeltklik, hoejreklik, hover, fill, select, dato, upload og drop
 * af en fil), faar elementet en fremhaevning i sessionens gruppefarve, tegnet af Chrome selv i dets inspektionslag (Overlay) gennem
 * den debugger-forbindelse, vaerktoejerne allerede har. browser_click_xy fremhaever elementet under punktet. Fremhaevningen staar,
 * mens handlingen koerer, og fjernes, naar trinnet slutter. Kontakten i popuppen er slaaet fra, til brugeren slaar den til.
 *
 * Chrome faar en NODE, ikke et rektangel: highlightRect tager enhedspixels og lagde omridset forkert ved devicePixelRatio 2 og under
 * telefonvisningen (review 10/12, B1). Hvor omridset ligger i en rigtig Chrome proeves i test/flow/omrids-106-placering.mjs; her
 * proeves raekkefoelgen og indholdet af det, der sendes til Chrome (selen er en mock).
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
// Rektanglets midtpunkt i CSS-pixels, rundet: det punkt, Chrome bliver spurgt om (DOM.getNodeForLocation).
const MIDT = { x: 50, y: 36 };
const UDSEENDE = { showInfo: false, contentColor: { r: 26, g: 115, b: 232, a: 0.18 }, paddingColor: { r: 26, g: 115, b: 232, a: 0.1 }, borderColor: { r: 26, g: 115, b: 232, a: 0.35 } };
const venteMs = (ms) => new Promise((ok) => setTimeout(ok, ms));

// Hvert kald til Chrome i raekkefoelge: CDP-metoden, eller scripting:<funktionens navn>. t = klokken, saa en proeve kan maale tid.
function sele({ omrids = TAENDT, lager = {}, cdp = null, scripting = null, tilsluttet = true, fane = FANE, vindue = undefined, attach = undefined } = {}) {
  const spor = [];
  const domaener = new Set();   // som Chrome: Overlay.enable afvises, til DOM er slaaet til paa forbindelsen
  const tilstand = { sessions: {}, bmcpOmrids: omrids, ...lager };
  const u = indlaesUdvidelse({ svar: {
    'storage.local.get': (arg) => ({ ...(arg && typeof arg === 'object' && !Array.isArray(arg) ? arg : {}), ...ren(tilstand) }),
    'storage.local.set': (o) => { Object.assign(tilstand, ren(o)); },
    'tabs.get': (id) => ({ ...fane, id }), 'tabs.query': [fane],
    'windows.get': () => vindue,
    'debugger.attach': attach, 'debugger.detach': undefined,
    'debugger.getTargets': [{ tabId: 1, attached: true }],
    'debugger.sendCommand': medVagt((_m, metode, p) => {
      spor.push({ m: metode, p, t: Date.now() });
      const egen = cdp ? cdp(metode, p) : undefined;   // `cdp && ...` gav null uden cdp, og null blev svaret (MAALT 10/12 03.1x)
      if (egen !== undefined) return egen;
      if (metode === 'DOM.enable') domaener.add('DOM');
      if (metode === 'Overlay.enable' && !domaener.has('DOM')) throw new Error('DOM should be enabled first');
      if (metode === 'Runtime.evaluate') {
        const e = String(p?.expression || '');
        if (e.includes('function klikMaal')) return { result: { value: FUNDET } };          // et tekstmaal (text=)
        // Omridsets css-opslag: Chrome svarer en reference til elementet (subtype node), som Overlay.highlightNode tager.
        if (e.includes('function omridsCss')) return { result: { type: 'object', subtype: 'node', objectId: 'obj-css' } };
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
      // Opslaget til omridset (rekt og punkt): rulningen (standard: ikke rullet), saa peger Chrome paa en node, noden gives en reference,
      // og funktionen paa den giver elementet.
      if (metode === 'Page.getLayoutMetrics') return { cssLayoutViewport: { pageX: 0, pageY: 0, clientWidth: 800, clientHeight: 600 } };
      if (metode === 'DOM.getNodeForLocation') return { backendNodeId: 7, frameId: 'F1' };
      if (metode === 'DOM.resolveNode') return { object: { type: 'object', objectId: 'obj-1' } };
      // css-vejen spoerger, om elementet ligger uden for vinduet (S1): standardsvaret er «inde».
      if (metode === 'Runtime.callFunctionOn' && String(p?.functionDeclaration).includes('function omridsUdenfor')) return { result: { type: 'boolean', value: false } };
      if (metode === 'Runtime.callFunctionOn' && String(p?.functionDeclaration).includes('getBoundingClientRect')) return { result: { type: 'object', objectId: 'obj-2' } };
      return {};
    }),
    'scripting.executeScript': (o) => {
      const navn = String(o.func && o.func.name || 'kode');
      spor.push({ m: 'scripting:' + navn, p: o, t: Date.now() });
      const egen = scripting ? scripting(navn, o) : undefined;   // `scripting && ...` gav null uden scripting, og null blev svaret (MAALT 10/12 03.1x)
      if (egen !== undefined) return egen;
      if (navn === 'klikMaal') return [{ result: FUNDET }];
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
// Alt, der kun kan komme fra omridset: Overlay, DOM.enable (omridset slaar det til) og opslagene paa en node (punkt og rekt).
const overlay = (spor) => spor.filter((s) => String(s.m).startsWith('Overlay.') || s.m === 'DOM.enable' || s.m === 'DOM.getNodeForLocation'
  || (s.m === 'DOM.resolveNode' && s.p?.objectGroup === 'bmcp-omrids') || s.m === 'Runtime.releaseObjectGroup'
  || (s.m === 'Runtime.callFunctionOn' && String(s.p?.functionDeclaration).includes('getBoundingClientRect')));
const metoder = (spor) => spor.map((s) => s.m);
const tegnede = (spor) => spor.filter((s) => s.m === 'Overlay.highlightNode');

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
  test(`omrids: ${navn} - Chrome faar noden FOER vaerktoejet handler, og fremhaevningen fjernes bagefter`, { timeout: 15000 }, async () => {
    const { spor, kald } = sele(ekstra || {});
    await kald(metode, params);
    const tegn = idx(spor, (s) => s.m === 'Overlay.highlightNode');
    const handling = idx(spor, handler);
    assert.ok(handling >= 0, `${navn} naaede aldrig sin handling: ${metoder(spor).join(' ')}`);
    assert.ok(tegn >= 0, `${navn}: intet omrids blev tegnet: ${metoder(spor).join(' ')}`);
    assert.ok(tegn < handling, `${navn}: omridset kom efter handlingen (${tegn} > ${handling}): ${metoder(spor).join(' ')}`);
    assert.ok(idx(spor, (s) => s.m === 'Overlay.enable') < tegn, 'Overlay blev ikke slaaet til foer tegningen');
    assert.ok(idx(spor, (s) => s.m === 'DOM.enable') < idx(spor, (s) => s.m === 'Overlay.enable'), 'Overlay kraever DOM-domaenet foerst');
    const skjul = metoder(spor).lastIndexOf('Overlay.hideHighlight');
    assert.ok(skjul > handling, `${navn}: omridset blev ikke fjernet efter handlingen`);
    assert.equal(spor.filter((s) => s.m === 'Overlay.highlightRect').length, 0, 'highlightRect tager enhedspixels og staar forkert ved Retina og telefonvisning');
  });
}

test('omrids: ingen Overlay.highlightRect i koden - kun highlightNode (B1: CSS-pixels blev tegnet som enhedspixels)', () => {
  const kilde = readFileSync(ROD + '/extension/background.js', 'utf8');
  assert.doesNotMatch(kilde, /Overlay\.highlightRect|Overlay\.highlightQuad/, 'en tegnevej med raa koordinater er tilbage');
  assert.match(kilde, /Overlay\.highlightNode/);
});

test('omrids: N3 - det foerste kald paa en fane uden tilsluttet debugger tegner ogsaa (hvert vaerktoej tilslutter alligevel lige efter)', { timeout: 30000 }, async () => {
  for (const [metode, params, handler, ekstra] of VAERKTOEJER) {
    const navn = `${metode} ${JSON.stringify(params)}`;
    const { spor, kald, u } = sele({ ...(ekstra || {}), tilsluttet: false });
    await kald(metode, params);
    const tegn = idx(spor, (s) => s.m === 'Overlay.highlightNode');
    const handling = idx(spor, handler);
    assert.ok(handling >= 0, `${navn} naaede aldrig sin handling paa en fane uden forbindelse: ${metoder(spor).join(' ')}`);
    assert.ok(tegn >= 0, `${navn}: det foerste kald paa fanen tegnede intet: ${metoder(spor).join(' ')}`);
    assert.ok(tegn < handling, `${navn}: omridset kom efter handlingen`);
    assert.ok(u.optager.antal('debugger.attach') >= 1, `${navn}: debuggeren blev aldrig tilsluttet`);
  }
});

test('omrids: elementets node og sessionens farve - fyld, polstring og kant med lav alfa; click_xy fremhaever elementet under punktet', async () => {
  // rekt-vejen: Chrome peger paa en node i midtpunktet, noden faar en reference, og funktionen paa den giver elementet, hvis boks passer.
  const a = sele();
  await a.kald('click', { selector: '#knap' });
  const sted = a.spor.find((s) => s.m === 'DOM.getNodeForLocation');
  // KAN-4: i klikpunktet (klikMaal's x/y), ikke i boksens midte - et link brudt over to linjer klikkes i foerste linjes boks.
  assert.deepEqual(ren(sted.p), { x: FUNDET.x, y: FUNDET.y }, 'Chrome skal spoerges i vaerktoejets klikpunkt, i CSS-pixels (rundet)');
  const aaben = a.spor.find((s) => s.m === 'DOM.resolveNode');
  assert.deepEqual(ren(aaben.p), { backendNodeId: 7, objectGroup: 'bmcp-omrids' });
  const fn = a.spor.find((s) => s.m === 'Runtime.callFunctionOn');
  assert.equal(fn.p.objectId, 'obj-1');
  assert.deepEqual(ren(fn.p.arguments), [{ value: REKT }], 'funktionen faar det maalte rektangel');
  assert.ok(!('returnByValue' in fn.p) || fn.p.returnByValue === false, 'elementet skal gives som reference, ikke som vaerdi');
  const p = ren(a.spor.find((s) => s.m === 'Overlay.highlightNode').p);
  assert.deepEqual(p, { objectId: 'obj-2', highlightConfig: UDSEENDE });
  // punktet: elementet under det
  const b = sele();
  await b.kald('click_xy', { x: 100, y: 200 });
  assert.deepEqual(ren(b.spor.find((s) => s.m === 'DOM.getNodeForLocation').p), { x: 100, y: 200 });
  assert.deepEqual(ren(b.spor.find((s) => s.m === 'Overlay.highlightNode').p), { backendNodeId: 7, highlightConfig: UDSEENDE });
  assert.ok(!b.spor.some((s) => s.m === 'DOM.resolveNode' || s.m === 'Runtime.callFunctionOn'), 'click_xy skal ikke gaa gennem en funktion i siden');
  // css: en reference fra sidens verden (ingen nodeId, saa vaerktoejets egne nodeId'er overlever)
  const c = sele();
  await c.kald('fill', { selector: '#felt', value: 'x' });
  assert.deepEqual(ren(c.spor.find((s) => s.m === 'Overlay.highlightNode').p), { objectId: 'obj-css', highlightConfig: UDSEENDE });
  // en ukendt farve bliver graa; hver sessionsfarve bruges i alle tre lag
  const d = sele();
  d.u.hent('sessions').get(9876).color = 'ukendt';
  await d.kald('click', { selector: '#knap' });
  assert.deepEqual(ren(d.spor.find((s) => s.m === 'Overlay.highlightNode').p.highlightConfig.borderColor), { r: 95, g: 99, b: 104, a: 0.35 }, 'en ukendt farve skal blive graa');
});

test('omrids: de tre veje sender praecis de beskeder - ingen maaling i siden, intet rulles, og objektgruppen slippes', async () => {
  // etiket: null - kaldet har allerede sit navn, saa her ses kun beskederne til Chrome (navnets maaling: omrids-etiket-106.test.mjs).
  const rekt = sele();
  await rekt.u.hent('omridsVis')({ omrids: [], etiket: null }, 1, 9876, { rekt: REKT });
  assert.deepEqual(metoder(rekt.spor), ['DOM.enable', 'Overlay.enable', 'Page.getLayoutMetrics', 'DOM.getNodeForLocation', 'DOM.resolveNode', 'Runtime.callFunctionOn', 'Overlay.highlightNode', 'Runtime.releaseObjectGroup']);
  assert.deepEqual(ren(rekt.spor.at(-1).p), { objectGroup: 'bmcp-omrids' });
  assert.deepEqual(ren(rekt.spor[3].p), MIDT, 'uden klikpunkt: boksens midte');
  const klik = sele();
  await klik.u.hent('omridsVis')({ omrids: [], etiket: null }, 1, 9876, { rekt: REKT, klik: { x: 12.4, y: 22.6 } });
  assert.deepEqual(ren(klik.spor.find((x) => x.m === 'DOM.getNodeForLocation').p), { x: 12, y: 23 }, 'med klikpunkt: klikpunktet (KAN-4)');
  const css = sele();
  await css.u.hent('omridsVis')({ omrids: [], etiket: null }, 1, 9876, { css: '#felt' });
  assert.deepEqual(metoder(css.spor), ['DOM.enable', 'Overlay.enable', 'Runtime.evaluate', 'Runtime.callFunctionOn', 'Overlay.highlightNode', 'Runtime.releaseObjectGroup']);
  const ude = ren(css.spor[3].p);
  assert.equal(ude.objectId, 'obj-css', 'vindues-tjekket koerer paa det element, opslaget gav');
  assert.match(ude.functionDeclaration, /^function omridsUdenfor/);
  assert.equal(ude.returnByValue, true);
  assert.deepEqual(ren(css.spor[4].p), { objectId: 'obj-css', highlightConfig: UDSEENDE }, 'kun referencen og udseendet gaar til Chrome');
  const ev = ren(css.spor[2].p);
  assert.match(ev.expression, /function omridsCss[\s\S]*\("#felt"\)$/, 'css-opslaget skal kalde omridsCss med selectoren som JSON');
  assert.equal(ev.objectGroup, 'bmcp-omrids');
  assert.equal(ev.returnByValue, false, 'opslaget skal give en reference, ikke en kopi');
  assert.ok(!css.spor.some((x) => x.m === 'DOM.getDocument' || x.m === 'DOM.querySelector'), 'omridset maa ikke kalde DOM.getDocument (det kasserer vaerktoejets nodeId\'er)');
  const punkt = sele();
  await punkt.u.hent('omridsVis')({ omrids: [], etiket: null }, 1, 9876, { punkt: { x: 100, y: 200 } });
  assert.deepEqual(metoder(punkt.spor), ['DOM.enable', 'Overlay.enable', 'Page.getLayoutMetrics', 'DOM.getNodeForLocation', 'Overlay.highlightNode']);
});

// MAALT 10/12 12.29 i Chrome for Testing (b106v2/probe-tegning.mjs): DOM.getNodeForLocation tager DOKUMENTETS koordinater. Punktet i
// vinduet midt paa et element, der var rullet 747 px ned, svarede «No node found at given location», og intet blev tegnet - flowproeven
// saa ingen fremhaevning ved DSF 1 og 2. Rulningen laeses i Chrome (cssLayoutViewport) og laegges til; kan den ikke laeses, tegnes intet.
test('omrids: paa en rullet side spoerges Chrome i dokumentets koordinater - vinduets punkt plus rulningen fra Chrome', async () => {
  const rullet = (pageX, pageY) => (m) => (m === 'Page.getLayoutMetrics' ? { cssLayoutViewport: { pageX, pageY, clientWidth: 800, clientHeight: 600 } } : undefined);
  const sted = (spor) => ren(spor.find((x) => x.m === 'DOM.getNodeForLocation').p);
  const a = sele({ cdp: rullet(7, 747) });
  await a.kald('click', { selector: '#knap' });
  assert.deepEqual(sted(a.spor), { x: FUNDET.x + 7, y: FUNDET.y + 747 }, 'click: klikpunktet plus rulningen');
  assert.equal(tegnede(a.spor).length, 1, 'click paa en rullet side skal tegne');
  const b = sele({ cdp: rullet(0, 1200.5) });
  await b.kald('click_xy', { x: 100, y: 200 });
  assert.deepEqual(sted(b.spor), { x: 100, y: 1401 }, 'click_xy: punktet plus rulningen, rundet');
  const c = sele({ cdp: rullet(0, 300) });
  await c.u.hent('omridsVis')({ omrids: [], etiket: null }, 1, 9876, { rekt: REKT });
  assert.deepEqual(sted(c.spor), { x: MIDT.x, y: MIDT.y + 300 }, 'rekt uden klikpunkt: boksens midte plus rulningen');
  // Navnets maaling (elementFromPoint i udvidelsens verden) tager vinduets punkt: den faar IKKE rulningen lagt til.
  const d = sele({ cdp: rullet(0, 747), omrids: { paa: true, pause: 0 } });
  await d.u.hent('omridsVis')({ omrids: [] }, 1, 9876, { rekt: REKT, klik: { x: 12, y: 23 } });
  const maaling = d.spor.find((x) => x.m === 'scripting:omridsMaal');
  assert.deepEqual(ren(maaling.p.args), [null, { x: 12, y: 23 }], 'navnet maales i vinduets punkt');
});

test('omrids: kan rulningen ikke laeses i Chrome, spoerges der ikke efter en node, og intet tegnes', async () => {
  for (const [navn, svar] of [['intet svar', {}], ['uden cssLayoutViewport', { layoutViewport: { pageX: 0, pageY: 0 } }],
    ['ikke et tal', { cssLayoutViewport: { pageX: 0, pageY: null } }], ['Chrome afviser', () => { throw new Error('Not attached'); }]]) {
    for (const maal of [{ rekt: REKT, klik: { x: 12, y: 23 } }, { punkt: { x: 1, y: 2 } }]) {
      const s = sele({ cdp: (m) => (m === 'Page.getLayoutMetrics' ? (typeof svar === 'function' ? svar() : svar) : undefined) });
      const tegnet = await s.u.hent('omridsTegn')(1, maal, { r: 1, g: 2, b: 3 });
      assert.equal(tegnet, false, `${navn} (${Object.keys(maal)[0]}): noget blev tegnet`);
      assert.ok(!s.spor.some((x) => x.m === 'DOM.getNodeForLocation' || x.m === 'Overlay.highlightNode'), `${navn}: Chrome blev spurgt uden rulningen: ${metoder(s.spor).join(' ')}`);
    }
  }
});

test('omrids: Chrome kan ikke pege paa elementet - intet tegnes, ingen pause, og der sendes ingen fjernelse (rekt uden match, css uden node, punkt uden node)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const vent = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
  const tilfaelde = [
    ['rekt: funktionen finder ingen forfader med den boks (noget andet ligger i punktet)', { rekt: REKT },
      (m, p) => (m === 'Runtime.callFunctionOn' && String(p?.functionDeclaration).includes('getBoundingClientRect') ? { result: { type: 'undefined' } } : undefined)],
    ['rekt: Chrome har ingen node i punktet', { rekt: REKT }, (m) => (m === 'DOM.getNodeForLocation' ? {} : undefined)],
    ['rekt: Chrome afviser opslaget (punktet er uden for vinduet)', { rekt: REKT }, (m) => { if (m === 'DOM.getNodeForLocation') throw new Error('Node is not found at given location'); }],
    ['rekt: noden kan ikke omsaettes til en reference', { rekt: REKT }, (m) => (m === 'DOM.resolveNode' ? {} : undefined)],
    ['css: intet element (selectoren rammer intet)', { css: '#skjult' }, (m, p) => (m === 'Runtime.evaluate' && String(p?.expression).includes('omridsCss') ? { result: { type: 'object', subtype: 'null', value: null } } : undefined)],
    ['css: siden kaster i opslaget', { css: '##' }, (m, p) => (m === 'Runtime.evaluate' && String(p?.expression).includes('omridsCss') ? { result: { type: 'object', objectId: 'fejl-1' }, exceptionDetails: { text: 'Uncaught' } } : undefined)],
    // Det kastede kan selv vaere et element (throw document.body): en undtagelse er aldrig svaret, heller ikke naar den peger paa en node.
    ['css: siden kaster et element i stedet for at give det', { css: '#felt' }, (m, p) => (m === 'Runtime.evaluate' && String(p?.expression).includes('omridsCss') ? { result: { type: 'object', subtype: 'node', objectId: 'kastet-node' }, exceptionDetails: { text: 'Uncaught' } } : undefined)],
    ['css: svaret er en reference, men ikke til et element', { css: '#felt' }, (m, p) => (m === 'Runtime.evaluate' && String(p?.expression).includes('omridsCss') ? { result: { type: 'object', objectId: 'obj-9' } } : undefined)],
    ['css: Chrome afviser opslaget', { css: '#felt' }, (m, p) => { if (m === 'Runtime.evaluate' && String(p?.expression).includes('omridsCss')) throw new Error('Cannot find default execution context'); }],
    ['punkt: ingen node i punktet', { punkt: { x: 1, y: 2 } }, (m) => (m === 'DOM.getNodeForLocation' ? {} : undefined)],
  ];
  for (const [navn, maal, cdp] of tilfaelde) {
    const s = sele({ omrids: { paa: true, pause: 1000 }, cdp });
    const k = { omrids: [] };
    let faerdig = false;
    const p = s.u.hent('omridsVis')(k, 1, 9876, maal).then(() => { faerdig = true; });
    await vent();
    assert.equal(faerdig, true, `${navn}: pausen blev taget, selv om intet blev tegnet`);
    await p;
    await s.u.hent('omridsSkjul')(k);
    await vent();
    assert.equal(s.spor.filter((x) => x.m === 'Overlay.highlightNode').length, 0, `${navn}: noget blev tegnet`);
    assert.equal(s.spor.filter((x) => x.m === 'Overlay.hideHighlight').length, 0, `${navn}: en fjernelse blev sendt, selv om intet var tegnet`);
    // KAN-1: rekt og css kan have lagt en reference i objektgruppen, ogsaa naar intet tegnes - den slippes alligevel, saa en fjernet node
    // ikke holdes i live til naeste tegning paa fanen. click_xy's punkt laaner ingen.
    const slip = s.spor.filter((x) => x.m === 'Runtime.releaseObjectGroup');
    assert.equal(slip.length, maal.punkt ? 0 : 1, `${navn}: objektgruppen blev ${slip.length ? '' : 'ikke '}sluppet`);
    if (slip.length) assert.deepEqual(ren(slip[0].p), { objectGroup: 'bmcp-omrids' });
  }
});

test('omrids: funktionen i siden (omridsForfader) - gaar op fra en tekstnode eller et barn til elementet, hvis boks passer inden for 2 px paa alle sider', () => {
  const { u } = sele();
  const forf = u.hent('omridsForfader');
  const boks = (r) => ({ left: r.x, top: r.y, right: r.x + r.w, bottom: r.y + r.h, width: r.w, height: r.h });
  const el = (r, forelder = null, ekstra = {}) => ({ nodeType: 1, getBoundingClientRect: () => boks(r), parentElement: forelder, ...ekstra });
  const tekst = (forelder) => ({ nodeType: 3, parentElement: forelder });
  const R = { x: 40, y: 40, w: 200, h: 50 };
  const knap = el(R);
  assert.equal(forf.call(knap, R), knap, 'selve elementet');
  assert.equal(forf.call(tekst(knap), R), knap, 'en tekstnode: op til dens element');
  assert.equal(forf.call(el({ x: 50, y: 50, w: 20, h: 10 }, knap), R), knap, 'et barn, der er mindre: op til elementet med den rigtige boks');
  assert.equal(forf.call(tekst(el({ x: 50, y: 50, w: 20, h: 10 }, el({ x: 45, y: 45, w: 100, h: 30 }, knap))), R), knap, 'flere led op');
  assert.equal(forf.call(el({ x: 42, y: 38, w: 198, h: 52 }), R)?.getBoundingClientRect().left, 42, '2 px fra hver side passer');
  // Intet passer: noget andet ligger i punktet, eller kun en forfader med en anden boks. Intet tegnes.
  assert.equal(forf.call(el({ x: 300, y: 300, w: 10, h: 10 }, el({ x: 0, y: 0, w: 800, h: 600 })), R), undefined, 'et andet element i punktet');
  for (const [navn, r] of [['venstre', { x: 43, y: 40, w: 197, h: 50 }], ['top', { x: 40, y: 43, w: 200, h: 47 }], ['hoejre', { x: 40, y: 40, w: 203, h: 50 }], ['bund', { x: 40, y: 40, w: 200, h: 53 }]]) {
    assert.equal(forf.call(el(r), R), undefined, `3 px forkert paa ${navn} er for meget`);
  }
  // Op gennem en shadow root til dens vaert; stop, naar der ikke er mere (ingen uendelig loekke).
  const vaert = el(R);
  const iSkygge = el({ x: 50, y: 50, w: 10, h: 10 }, null, { parentNode: { host: vaert } });
  assert.equal(forf.call(iSkygge, R), vaert, 'op gennem en shadow root');
  // Tekst direkte i en shadow root har intet parentElement, kun parentNode (shadow root'en): den skal ogsaa naa vaerten.
  assert.equal(forf.call({ nodeType: 3, parentElement: null, parentNode: { host: vaert } }, R), vaert, 'tekst direkte i en shadow root: op til vaerten');
  // Ud af en iframe fra samme oprindelse: fra <html> (parentNode = dokumentet) til iframe-elementet og videre op (KAN-4).
  const ramme = el({ x: 60, y: 50, w: 100, h: 30 }, knap);
  const html = el({ x: 0, y: 0, w: 100, h: 30 }, null, { parentNode: { nodeType: 9, defaultView: { frameElement: ramme } } });
  assert.equal(forf.call(tekst(el({ x: 5, y: 5, w: 20, h: 10 }, html)), R), knap, 'ud af en iframe til elementet med den rigtige boks');
  const fremmed = el({ x: 0, y: 0, w: 100, h: 30 }, null, { parentNode: { nodeType: 9, defaultView: { frameElement: null } } });
  assert.equal(forf.call(fremmed, R), undefined, 'en fremmed iframe (frameElement null): stop');
  const soejfe = el({ x: 0, y: 0, w: 1, h: 1 }); soejfe.parentElement = soejfe;
  assert.equal(forf.call(soejfe, R), undefined, 'en loekke i forfaedrene skal stoppe');
  assert.equal(forf.call(null, R), undefined);
  assert.doesNotMatch(String(forf), /scrollIntoView|scrollTo|focus\(|setAttribute|dispatchEvent|\.click\(/, 'funktionen aendrer noget i siden');
});

test('omrids: funktionerne i siden (omridsCss, omridsUdenfor) - kun et element med en boks, og «uden for vinduet» regnes rigtigt', () => {
  const { u } = sele();
  const css = String(u.hent('omridsCss'));
  const udenfor = String(u.hent('omridsUdenfor'));
  // Koeres med et falsk dokument i sin egen verden, som Chrome koerer dem i siden (de sendes som tekst).
  const boks = (x, y, w, h) => ({ left: x, top: y, right: x + w, bottom: y + h, width: w, height: h });
  const element = (b) => ({ nodeType: 1, getBoundingClientRect: () => b });
  const iSiden = (fund, sel) => vm.runInNewContext(`(${css})(sel)`, { sel, document: { querySelector: (q) => { if (q === '##') throw new SyntaxError('ugyldig'); return fund; } } });
  const synlig = element(boks(10, 10, 100, 20));
  assert.equal(iSiden(synlig, '#felt'), synlig, 'et element med en boks');
  assert.equal(iSiden(null, '#intet'), null, 'intet element');
  assert.equal(iSiden(element(boks(0, 0, 0, 0)), '#fil'), null, 'SKAL-2: et skjult felt (display:none, ingen boks) giver null - intet tegnes, ingen pause');
  assert.equal(iSiden(element(boks(10, 10, 100, 0)), '#flad'), null, 'hoejde 0: ingen boks');
  assert.equal(iSiden(element(boks(10, 10, 0, 20)), '#smal'), null, 'bredde 0: ingen boks');
  assert.equal(iSiden(synlig, '##'), null, 'en ugyldig selector giver null, ikke en fejl');
  assert.equal(iSiden({ nodeType: 3 }, '#tekst'), null, 'noget uden boks-funktion');
  const ude = (b) => vm.runInNewContext(`(${udenfor}).call(el)`, { el: element(b), innerWidth: 800, innerHeight: 600 });
  assert.equal(ude(boks(10, 10, 100, 20)), false, 'i vinduet');
  assert.equal(ude(boks(10, 590, 100, 20)), false, 'delvist i vinduet (nederst)');
  assert.equal(ude(boks(10, 900, 100, 20)), true, 'under folden');
  assert.equal(ude(boks(10, 600, 100, 20)), true, 'lige under vinduets kant');
  assert.equal(ude(boks(10, -40, 100, 20)), true, 'rullet op over vinduet');
  assert.equal(ude(boks(900, 10, 100, 20)), true, 'til hoejre for vinduet');
  assert.equal(ude(boks(-200, 10, 100, 20)), true, 'til venstre for vinduet');
  for (const k of [css, udenfor]) assert.doesNotMatch(k, /scrollIntoView|scrollTo|focus\(|setAttribute|dispatchEvent|\.click\(/, 'funktionen aendrer noget i siden');
});

test('omrids: S1 - et css-element uden for vinduet tegnes, men pausen springes over; fjernelsen sendes, og etiketten skrives', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const vent = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
  const kor = async (svar) => {
    const s = sele({ omrids: { paa: true, pause: 1000 },
      // Et svar kan vaere en funktion: saa laves det foerst, naar Chrome spoerges (et afvist loefte maa ikke vente uden modtager).
      cdp: (m, p) => (m === 'Runtime.callFunctionOn' && String(p?.functionDeclaration).includes('function omridsUdenfor') ? (typeof svar === 'function' ? svar() : svar) : undefined),
      scripting: (navn) => (navn === 'omridsMaal' ? [{ result: { rekt: { x: 0, y: 900, w: 100, h: 20 }, etiket: 'Email' } }] : undefined) });
    const k = {omrids: [] };
    let faerdig = false;
    const p = s.u.hent('omridsVis')(k, 1, 9876, { css: '#felt' }).then(() => { faerdig = true; });
    await vent();
    return { s, k, p, faerdig: () => faerdig };
  };
  const ude = await kor({ result: { type: 'boolean', value: true } });
  assert.equal(ude.faerdig(), true, 'pausen blev taget for et element uden for vinduet');
  await ude.p;
  assert.equal(tegnede(ude.s.spor).length, 1, 'elementet uden for vinduet skal tegnes - fill ruller det frem bagefter');
  assert.equal(ude.k.etiket, 'Email', 'etiketten skal skrives, naar noget blev fremhaevet');
  await ude.s.u.hent('omridsSkjul')(ude.k); await vent();
  assert.equal(ude.s.spor.filter((x) => x.m === 'Overlay.hideHighlight').length, 1, 'fremhaevningen skal fjernes igen');
  // I vinduet, eller kan det ikke afgoeres (fejl, intet svar, en undtagelse): pausen tages, som brugeren har bedt om.
  for (const [navn, svar] of [['i vinduet', { result: { type: 'boolean', value: false } }], ['en undtagelse', { result: { type: 'boolean', value: true }, exceptionDetails: { text: 'x' } }],
    ['intet svar', {}], ['en fejl', () => Promise.reject(new Error('Cannot find context with specified id'))]]) {
    // Fejlen laves foerst, naar Chrome spoerges - et afvist loefte, der ventede i listen, blev meldt som uhaandteret (MAALT 10/12 12.1x).
    const i = await kor(svar);
    assert.equal(i.faerdig(), false, `${navn}: pausen blev ikke taget`);
    t.mock.timers.tick(1000); await vent();
    assert.equal(i.faerdig(), true, `${navn}: pausen varede mere end 1 s`);
  }
});

test('omrids: KAN-3 - kan fanen ikke tilsluttes, proever omridset ÉN gang og giver op (vaerktoejet proever selv bagefter)', async () => {
  const s = sele({ tilsluttet: false, attach: () => { throw new Error('Cannot attach to this target.'); } });
  const start = Date.now();
  assert.equal(await s.u.hent('omridsVis')({ omrids: [] }, 1, 9876, { rekt: REKT, tilslut: true }), false);
  assert.equal(s.u.optager.antal('debugger.attach'), 1, 'omridset skal proeve én gang, ikke tre');
  assert.ok(Date.now() - start < 200, `omridset ventede ${Date.now() - start} ms mellem forsoeg`);
  assert.deepEqual(overlay(s.spor).map((x) => x.m), [], 'intet maa sendes til Chrome uden forbindelse');
  // Vaerktoejets egen tilslutning har stadig sine tre forsoeg (fejlteksten er den, serveren kender).
  const v = sele({ tilsluttet: false, attach: () => { throw new Error('Cannot attach to this target.'); } });
  await assert.rejects(v.u.hent('debuggerAttach')(1), /Debugger attach failed after 3 attempts \(tab 1\)\. Last: Cannot attach to this target\./);
  assert.equal(v.u.optager.antal('debugger.attach'), 3);
});

// Tidsgraensen er kun en vagt mod en haengning: proeven indlaeser udvidelsen ~40 gange og tog 17 s (MAALT 10/12) - og over 30 s, naar
// Mac'en er belastet (load 73-83, ogsaa paa 084226aa foer P1). Den maaler ingen tid.
test('omrids: slaaet fra (standarden) - ingen besked til Overlay, intet opslag, og vaerktoejet handler som foer', { timeout: 120000 }, async () => {
  for (const omrids of [null, { paa: false, pause: 1000 }, { paa: 'ja' }, 'til']) {
    for (const [metode, params, handler, ekstra] of VAERKTOEJER) {
      const { spor, kald } = sele({ ...(ekstra || {}), omrids });
      await kald(metode, params);
      assert.deepEqual(overlay(spor).map((s) => s.m), [], `${metode} tegnede med kontakten ${JSON.stringify(omrids)}`);
      assert.ok(idx(spor, handler) >= 0, `${metode} handlede ikke med kontakten fra`);
    }
  }
  // Heller ikke et ekstra opslag i dokumentet: fill paa en css-selector bruger DOM.getDocument/querySelector til sig selv. Med kontakten
  // til kommer ét css-opslag i sidens verden til - og ALDRIG et getDocument, som ville kassere fill's eget nodeId.
  const fra = sele({ omrids: null });
  await fra.kald('fill', { selector: '#felt', value: 'x' });
  const til = sele();
  await til.kald('fill', { selector: '#felt', value: 'x' });
  const tael = (sp, m) => sp.filter((x) => x.m === m).length;
  const cssOpslag = (sp) => sp.filter((x) => x.m === 'Runtime.evaluate' && String(x.p?.expression).includes('omridsCss')).length;
  assert.equal(cssOpslag(fra.spor), 0, 'kontakten fra skal ikke slaa noget op i dokumentet');
  assert.equal(cssOpslag(til.spor), 1);
  assert.equal(tael(til.spor, 'DOM.getDocument'), tael(fra.spor, 'DOM.getDocument'), 'omridset maa ikke kalde DOM.getDocument');
  assert.equal(tael(til.spor, 'DOM.querySelector'), tael(fra.spor, 'DOM.querySelector'));
  // Og fill's eget nodeId bruges efter omridset: intet getDocument mellem fill's querySelector og dets DOM.focus.
  const q = til.spor.findIndex((x) => x.m === 'DOM.querySelector'), fo = til.spor.findIndex((x) => x.m === 'DOM.focus');
  assert.ok(q >= 0 && fo > q, 'fill skulle slaa op og fokusere');
  assert.ok(!til.spor.slice(q + 1, fo).some((x) => x.m === 'DOM.getDocument'), 'et getDocument kom mellem fill\'s opslag og fokus');
  // Og en fane uden forbindelse faar ingen tilslutning af omridset, naar kontakten er fra.
  const udenForbindelse = sele({ omrids: null, tilsluttet: false });
  await udenForbindelse.u.hent('omridsVis')({ omrids: [] }, 1, 9876, { rekt: REKT, tilslut: true });
  assert.equal(udenForbindelse.u.optager.antal('debugger.attach'), 0, 'omridset tilsluttede debuggeren, selv om kontakten er fra');
});

test('omrids: vaerktoejer, der ikke handler paa et element i siden, tegner aldrig', { timeout: 30000 }, async () => {
  for (const [metode, params] of [['press_key', { key: 'Enter' }], ['scroll', { y: 300 }], ['list_tabs', {}], ['get_page_content', {}],
    ['execute_script', { code: '1' }], ['wait', { selector: '#x', timeout: 1 }], ['dismiss_overlays', {}], ['screenshot', {}]]) {
    const { spor, kald } = sele();
    await kald(metode, params);
    assert.deepEqual(overlay(spor).map((s) => s.m), [], `${metode} tegnede et omrids`);
  }
});

test('omrids: en tegning, der fejler eller aldrig svarer, fejler ikke vaerktoejet - svaret er det samme som uden omrids', { timeout: 120000 }, async () => {
  const fra = sele({ omrids: null });
  const uden = ren(await fra.kald('click', { selector: '#knap' }));
  assert.equal(uden.ok, true, `grundlinjen klikkede ikke: ${JSON.stringify(uden)}`);
  for (const [hvad, cdp] of [
    ['highlightNode kaster', (m) => (m === 'Overlay.highlightNode' ? new Error('Overlay must be enabled') : undefined)],
    ['Overlay.enable kaster', (m) => (m === 'Overlay.enable' ? new Error('DOM should be enabled first') : undefined)],
    ['DOM.getNodeForLocation kaster', (m) => (m === 'DOM.getNodeForLocation' ? new Error('Node is not found at given location') : undefined)],
    ['Runtime.callFunctionOn kaster', (m, p) => (m === 'Runtime.callFunctionOn' && String(p?.functionDeclaration).includes('getBoundingClientRect') ? new Error('Cannot find context with specified id') : undefined)],
    ['highlightNode svarer aldrig', (m) => (m === 'Overlay.highlightNode' ? new Promise(() => {}) : undefined)],
    ['DOM.getNodeForLocation svarer aldrig', (m) => (m === 'DOM.getNodeForLocation' ? new Promise(() => {}) : undefined)],
    ['hideHighlight svarer aldrig', (m) => (m === 'Overlay.hideHighlight' ? new Promise(() => {}) : undefined)],
  ]) {
    const s = sele({ cdp: (m, p) => { const v = cdp(m, p); if (v instanceof Error) throw v; return v; } });
    // Fristen pr. besked til Chrome (cdpMs) saettes over proevens graense, saa det er omridsets EGEN frist (tegnMs/skjulMs), der
    // holder vaerktoejet fri. Med cdpMs 500 overlevede mutanterne «ingen frist paa tegningen» (MAALT 10/12 03.3x, M07/M08).
    // Graensen 8 s og cdpMs 15 s (10/12 13.2x): et klik tog 4,4 s paa en belastet Mac (load 80) - uden fristerne tager det mindst 15 s.
    vm.runInContext('OMRIDS.cdpMs = 15000', s.u.ctx);
    const start = Date.now();
    const med = ren(await s.kald('click', { selector: '#knap' }));
    assert.deepEqual(med, uden, `${hvad}: svaret aendrede sig`);
    assert.ok(Date.now() - start < 8000, `${hvad}: omridset holdt vaerktoejet hen i ${Date.now() - start} ms`);
  }
  // css-vejen (set_date bruger intet DOM-opslag selv): et opslag, der fejler, aendrer ikke svaret.
  const opslag = sele({ cdp: (m, p) => { if (m === 'Runtime.evaluate' && String(p?.expression).includes('omridsCss')) throw new Error('Cannot find default execution context'); } });
  const dato = ren(await opslag.kald('set_date', { selector: '#dato', date: '2026-12-09' }));
  const datoUden = ren(await sele({ omrids: null }).kald('set_date', { selector: '#dato', date: '2026-12-09' }));
  assert.deepEqual(dato, datoUden, 'et opslag, der fejlede, aendrede set_date-svaret');
});

test('omrids: S5 - et sent omrids (opslaget svarer EFTER tegnMs og efter handlingen) bliver ikke staaende: sidste Overlay-besked er hideHighlight, efter highlightNode', { timeout: 60000 }, async () => {
  for (const [navn, metode, params, sen] of [
    ['rekt (click)', 'click', { selector: '#knap' }, 'DOM.getNodeForLocation'],
    ['css (fill)', 'fill', { selector: '#felt', value: 'x' }, 'omridsCss'],
  ]) {
    let forsinket = 0;
    const s = sele({ cdp: (m, p) => {
      // Kun omridsets eget opslag er sent: getNodeForLocation (rekt) eller css-opslaget i sidens verden (fill's egne kald venter ikke).
      const omridsets = sen === 'omridsCss' ? (m === 'Runtime.evaluate' && String(p?.expression).includes('omridsCss')) : m === sen;
      if (!omridsets || ++forsinket > 1) return undefined;
      // 4 s (10/12 13.2x, var 1,2 s): paa en belastet Mac tog selve klikket over 1,2 s, saa opslaget ikke var sent nok til proeven.
      return new Promise((ok) => setTimeout(() => ok(sen === 'omridsCss' ? { result: { type: 'object', subtype: 'node', objectId: 'obj-css' } } : { backendNodeId: 7 }), 4000));
    } });
    vm.runInContext('OMRIDS.cdpMs = 8000', s.u.ctx);   // opslaget maa vare laengere end tegnMs (200) og skjulMs (200)
    const svar = await s.kald(metode, params);
    assert.ok(svar && svar.kastet === undefined, `${navn}: ${JSON.stringify(svar)}`);
    const handling = idx(s.spor, (x) => x.m === 'Input.dispatchMouseEvent' || x.m === 'DOM.focus');
    assert.ok(handling >= 0, `${navn}: handlingen blev ikke udfoert`);
    assert.equal(tegnede(s.spor).length, 0, `${navn}: tegningen var allerede faerdig - opslaget var ikke sent nok til proeven`);
    await venteMs(5000);   // opslaget svarer efter 4 s (se ovenfor)
    const ov = metoder(s.spor).filter((m) => m.startsWith('Overlay.'));
    assert.ok(ov.includes('Overlay.highlightNode'), `${navn}: det sene omrids blev aldrig tegnet: ${ov.join(' ')}`);
    assert.equal(ov.at(-1), 'Overlay.hideHighlight', `${navn}: sidste Overlay-besked skal vaere hideHighlight, men er ${ov.at(-1)} (${ov.join(' ')})`);
    assert.ok(ov.lastIndexOf('Overlay.hideHighlight') > ov.indexOf('Overlay.highlightNode'), `${navn}: fjernelsen kom foer tegningen`);
  }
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
  assert.ok(idx(anden.spor, (x) => x.m === 'Overlay.highlightNode') >= 0, 'en optagelse af en ANDEN fane slukkede omridset');
});

test('omrids: tilslutter kun selv debuggeren, hvor vaerktoejet beder om det (tilslut) - og gaar forbi vagten mod udvidelsens egne sider', async () => {
  const s = sele({ tilsluttet: false });
  await s.u.hent('omridsVis')({ omrids: [] }, 1, 9876, { rekt: REKT });
  assert.equal(s.u.optager.antal('debugger.attach'), 0, 'omridset tilsluttede debuggeren uden at blive bedt om det');
  assert.deepEqual(overlay(s.spor).map((x) => x.m), []);
  const med = sele({ tilsluttet: false });
  assert.equal(await med.u.hent('omridsVis')({ omrids: [] }, 1, 9876, { rekt: REKT, tilslut: true }), true);
  assert.equal(med.u.optager.antal('debugger.attach'), 1, 'tilslut: debuggeren skulle tilsluttes');
  assert.equal(tegnede(med.spor).length, 1);
  const egen = sele({ fane: { ...FANE, url: 'chrome-extension://test-udvidelse-id/popup.html' } });
  const k = { omrids: [] };
  await egen.u.hent('omridsVis')(k, 1, 9876, { rekt: REKT });
  await egen.u.hent('omridsVis')(k, 1, 9876, { css: '#felt' });
  await egen.u.hent('omridsSkjul')(k);
  assert.deepEqual(egen.spor.map((x) => x.m), [], 'en besked naaede Chrome paa en udvidelsesside');
  const egenTilslut = sele({ fane: { ...FANE, url: 'chrome-extension://test-udvidelse-id/popup.html' }, tilsluttet: false });
  await egenTilslut.u.hent('omridsVis')({ omrids: [] }, 1, 9876, { rekt: REKT, tilslut: true });
  assert.equal(egenTilslut.u.optager.antal('debugger.attach'), 0, 'omridset tilsluttede debuggeren paa en udvidelsesside');
  assert.equal(egen.u.optager.antal('scripting.executeScript'), 0, 'etikettens maaling naaede en udvidelsesside');
  assert.equal(egenTilslut.u.optager.antal('scripting.executeScript'), 0, 'etikettens maaling naaede en udvidelsesside (tilslut)');
});

test('omrids: etikettens maaling ved en CSS-vaelger koerer i udvidelsens ISOLATED-verden og ruller ikke siden', async () => {
  const s = sele();
  await s.kald('fill', { selector: '#felt', value: 'x' });
  const m = s.spor.find((x) => x.m === 'scripting:omridsMaal');
  assert.ok(m, 'feltet blev ikke maalt');
  assert.equal(m.p.world, 'ISOLATED');
  assert.deepEqual([...m.p.args], ['#felt', null]);
  const kilde = String(s.u.hent('omridsMaal'));
  assert.doesNotMatch(kilde, /scrollIntoView|scrollTo|focus\(|setAttribute|dispatchEvent/, 'maalingen aendrer noget i siden');
});

test('omrids: pausen foer handlingen er den valgte - og ingen pause, naar intet blev tegnet', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  // setImmediate er ikke falsk her: den lader alle ventende loefter blive faerdige, uden at uret flytter sig.
  const vent = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
  const kor = async (indstilling, cdp = null, maal = { rekt: REKT }) => {
    const s = sele({ omrids: indstilling, cdp });
    let faerdig = false;
    const p = s.u.hent('omridsVis')({ omrids: [] }, 1, 9876, maal).then(() => { faerdig = true; });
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
  const fejl = await kor({ paa: true, pause: 1000 }, (m) => { if (m === 'Overlay.highlightNode') throw new Error('nej'); });
  await vent();
  assert.equal(fejl.faerdig(), true, 'et omrids, der ikke blev tegnet, holdt alligevel pausen');
  const udenPause = await kor({ paa: true, pause: 1000 }, null, { rekt: REKT, udenPause: true });
  await vent();
  assert.equal(udenPause.faerdig(), true, 'udenPause: pausen blev taget alligevel');
});

test('omrids: N4 - pausen springes over paa en fane, ingen kan se (baggrundsfane, minimeret vindue) - men omridset tegnes', { timeout: 20000 }, async () => {
  const tid = async (opsaetning) => {
    const s = sele({ omrids: { paa: true, pause: 1000 }, ...opsaetning });
    const start = Date.now();
    const k = { omrids: [] };
    await s.u.hent('omridsVis')(k, 1, 9876, { rekt: REKT });
    return { ms: Date.now() - start, tegnet: tegnede(s.spor).length };
  };
  const synlig = await tid({});
  assert.ok(synlig.ms >= 990, `en synlig fane skal tage pausen (tog ${synlig.ms} ms)`);
  assert.equal(synlig.tegnet, 1);
  const normalt = await tid({ vindue: { state: 'normal' } });
  assert.ok(normalt.ms >= 990, `et normalt vindue skal tage pausen (tog ${normalt.ms} ms)`);
  const baggrund = await tid({ fane: { ...FANE, active: false } });
  assert.ok(baggrund.ms < 500, `en baggrundsfane skal ikke vente (tog ${baggrund.ms} ms)`);
  assert.equal(baggrund.tegnet, 1, 'omridset skal stadig tegnes paa en baggrundsfane');
  const minimeret = await tid({ vindue: { state: 'minimized' } });
  assert.ok(minimeret.ms < 500, `et minimeret vindue skal ikke vente (tog ${minimeret.ms} ms)`);
  assert.equal(minimeret.tegnet, 1, 'omridset skal stadig tegnes i et minimeret vindue');
  // Kan synligheden ikke afgoeres, er pausen det, brugeren har bedt om.
  const ukendt = sele({ omrids: { paa: true, pause: 300 } });
  ukendt.u.chrome.windows.get = async () => { throw new Error('No window with id'); };
  const start = Date.now();
  await ukendt.u.hent('omridsVis')({ omrids: [] }, 1, 9876, { rekt: REKT });
  assert.ok(Date.now() - start >= 290, 'et vindue, der ikke kan slaas op, skal ikke fjerne pausen');
});

test('omrids: S2 - set_combobox maaler feltet igen efter omridset og klikker ikke, hvis det er flyttet mere end 1 px eller vaek', { timeout: 20000 }, async () => {
  const kommando = { selector: '#kombi', value: 'Danmark', wait_ms: 100 };
  const flyt = (dy, vaek = false, skjult = false) => {
    let n = 0;
    const igen = () => (vaek ? null : skjult ? { found: false, hidden: true, tag: 'INPUT' } : { ...FUNDET, y: FUNDET.y + dy });
    return { scripting: (navn) => (navn === 'klikMaal' ? [{ result: ++n === 1 ? FUNDET : igen() }] : undefined) };
  };
  for (const [navn, opsaet, klikker] of [
    ['uaendret', flyt(0), true], ['1 px', flyt(1), true], ['5 px nede', flyt(5), false], ['5 px oppe', flyt(-5), false], ['vaek', flyt(0, true), false],
    ['skjult (found: false)', flyt(0, false, true), false],
  ]) {
    const s = sele(opsaet);
    const svar = ren(await s.kald('set_combobox', kommando));
    const klik = s.spor.filter((x) => x.m === 'Input.dispatchMouseEvent').length;
    if (klikker) assert.ok(klik > 0, `${navn}: feltet stod stille, men der blev ikke klikket (${JSON.stringify(svar)})`);
    else {
      assert.equal(klik, 0, `${navn}: feltet var flyttet, men der blev klikket alligevel`);
      assert.equal(svar.results[0].error, 'field-moved-before-click', JSON.stringify(svar));
      assert.equal(svar.results[0].sent, false);
      assert.match(svar.results[0].note, /moved|disappeared/);
      assert.ok(!s.spor.some((x) => x.m === 'Input.insertText'), `${navn}: soegeteksten blev skrevet`);
    }
  }
  // Kontakten fra: ingen ekstra maaling (set_combobox maaler som foer).
  const fra = sele({ omrids: null });
  await fra.kald('set_combobox', kommando);
  assert.equal(fra.spor.filter((x) => x.m === 'scripting:klikMaal').length, 1, 'kontakten fra skal ikke give en ekstra maaling');
  const til = sele();
  await til.kald('set_combobox', kommando);
  assert.equal(til.spor.filter((x) => x.m === 'scripting:klikMaal').length, 2, 'kontakten til: feltet maales igen efter omridset');
});

test('omrids: S2 - set_combobox tager pausen kun ved den FOERSTE vaerdi', { timeout: 30000 }, async () => {
  const s = sele({ omrids: { paa: true, pause: 1000 } });
  await s.kald('set_combobox', { selector: '#kombi', values: ['Danmark', 'Sverige'], wait_ms: 100 });
  const tegn = s.spor.filter((x) => x.m === 'Overlay.highlightNode');
  const tryk = s.spor.filter((x) => x.m === 'Input.dispatchMouseEvent' && x.p?.type === 'mousePressed');
  assert.equal(tegn.length, 2, `omridset tegnes foer hvert klik: ${metoder(s.spor).join(' ')}`);
  assert.equal(tryk.length, 2);
  assert.ok(tryk[0].t - tegn[0].t >= 990, `den foerste vaerdi skal tage pausen (${tryk[0].t - tegn[0].t} ms)`);
  assert.ok(tryk[1].t - tegn[1].t < 700, `den anden vaerdi skal ikke tage pausen (${tryk[1].t - tegn[1].t} ms)`);
});

test('omrids: gennem broen er omridset fjernet, FOER svaret sendes til agenten', { timeout: 15000 }, async () => {
  const s = sele();
  let svaretVed = -1;
  const svar = await new Promise((r) => s.u.fyr('runtime.onMessage', { type: 'mcp_command', port: 9876, pid: 1, gen: 'g1', method: 'click', params: { selector: '#knap' } },
    OFFSCREEN_AFSENDER, (x) => { svaretVed = s.spor.length; r(x); }));
  assert.equal(svar.ok, true, JSON.stringify(svar));
  const skjul = metoder(s.spor).lastIndexOf('Overlay.hideHighlight');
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
  assert.equal(p.node('omridsPause').disabled, true, 'N7: pausevalget skal vaere slaaet fra, naar kontakten er fra');
  p.node('omridsPaa').checked = true;
  p.node('omridsPause').value = '300';
  p.node('omridsPaa').lyt.change();
  assert.deepEqual(lager.bmcpOmrids, { paa: true, pause: 300 });
  assert.equal(p.node('omridsPause').disabled, false, 'N7: pausevalget skal kunne vaelges, naar kontakten er til');
  p.node('omridsPause').value = '1000';
  p.node('omridsPause').lyt.change();
  assert.deepEqual(lager.bmcpOmrids, { paa: true, pause: 1000 });
  p.node('omridsPause').value = '5';   // et vaerdi, popuppen ikke tilbyder
  p.node('omridsPause').lyt.change();
  assert.deepEqual(lager.bmcpOmrids, { paa: true, pause: 0 });
  const lager2 = { bmcpOmrids: { paa: true, pause: 1000 } };
  const igen = popup(lager2);
  assert.equal(igen.node('omridsPaa').checked, true, 'det gemte valg blev ikke vist');
  assert.equal(igen.node('omridsPause').value, '1000');
  assert.equal(igen.node('omridsPause').disabled, false, 'N7: kontakten er til, saa pausevalget kan aendres');
  // Slaas kontakten fra igen, graaes valget, men det gemte valg bliver staaende.
  igen.node('omridsPaa').checked = false;
  igen.node('omridsPaa').lyt.change();
  assert.deepEqual(lager2.bmcpOmrids, { paa: false, pause: 1000 });
  assert.equal(igen.node('omridsPause').disabled, true, 'N7: kontakten blev slaaet fra, saa pausevalget graaes');
  const fra = popup({ bmcpOmrids: { paa: false, pause: 300 } });
  assert.equal(fra.node('omridsPause').disabled, true, 'N7: kontakten er fra, saa pausevalget er slaaet fra');
  assert.equal(fra.node('omridsPause').value, '300', 'det gemte pausevalg vises stadig');
});

test('popup: kontaktens tekst og de tre pauser, som designet', () => {
  const html = readFileSync(ROD + '/extension/popup.html', 'utf8');
  assert.match(html, /<label><input type="checkbox" id="omridsPaa"> Show what the agent touches<\/label>/);
  assert.match(html, /<option value="0">No pause<\/option>\s*<option value="300">0\.3 s pause<\/option>\s*<option value="1000">1 s pause<\/option>/);
  assert.doesNotMatch(html, /id="omridsPaa"[^>]*checked/, 'kontakten staar til i HTML');
  assert.match(html, /<select id="omridsPause"[^>]*\sdisabled/, 'N7: pausevalget skal vaere slaaet fra fra start (kontakten er fra), til popuppen har laest lageret');
});

test('manifestet: ingen nye tilladelser til omridset', () => {
  const mf = JSON.parse(readFileSync(ROD + '/extension/manifest.json', 'utf8'));
  assert.deepEqual(mf.permissions, ['tabs', 'tabGroups', 'cookies', 'scripting', 'storage', 'alarms', 'offscreen', 'notifications', 'webNavigation', 'debugger']);
  assert.deepEqual(mf.host_permissions, ['<all_urls>']);
});

// #106 (P1): fremhaevningen maa ikke aendre handlingen. MAALT 10/12 i Chrome for Testing (flowproevens trin 2): siden rullede 40 px under
// pausen, klikket gik til det gamle punkt, og vaerktoejets maalvagt svarede «covered» af BODY - intet klik. Nu maales elementet igen,
// naar fremhaevningen tog tid, og klikket gaar dertil, hvor det staar; er det vaek eller daekket, svares som uden pause.
test('omrids: P1 - flytter siden sig under pausen, klikkes elementet, hvor det staar nu (click, fill text=, select_option)', { timeout: 20000 }, async () => {
  const FLYTTET = { ...FUNDET, y: FUNDET.y - 40, rekt: { ...REKT, y: REKT.y - 40 } };
  const tryk = (spor) => spor.filter((x) => x.m === 'Input.dispatchMouseEvent' && x.p?.type === 'mousePressed').map((x) => [x.p.x, x.p.y]);
  // click (css): anden maaling giver det flyttede element
  let n = 0;
  const a = sele({ scripting: (navn) => (navn === 'klikMaal' ? [{ result: ++n === 1 ? FUNDET : FLYTTET }] : undefined) });
  const svarA = ren(await a.kald('click', { selector: '#knap' }));
  assert.equal(n, 2, 'click: elementet blev ikke maalt igen efter fremhaevningen');
  assert.deepEqual(tryk(a.spor), [[FLYTTET.x, FLYTTET.y]], `click: trykket gik ikke til elementets nye sted: ${JSON.stringify(tryk(a.spor))}`);
  assert.notEqual(svarA.ok, false, JSON.stringify(svarA));
  // select_option, en liste af egen slags: udloeseren maales igen
  let m = 0;
  const c = sele({ scripting: (navn) => (navn === 'klikMaal' ? [{ result: ++m === 1 ? FUNDET : FLYTTET }] : undefined) });
  await c.kald('select_option', { selector: '#land', option: 'Danmark', wait: 1 });
  assert.ok(m >= 2, 'select_option: udloeseren blev ikke maalt igen');
  assert.deepEqual(tryk(c.spor)[0], [FLYTTET.x, FLYTTET.y], `select_option: udloeserens tryk gik ikke til det nye sted: ${JSON.stringify(tryk(c.spor))}`);
  // fill text= (tekstmaal gaar gennem debuggeren): anden maaling giver det flyttede felt
  let f = 0;
  const b = sele({ cdp: (mm, p) => (mm === 'Runtime.evaluate' && String(p?.expression).includes('function klikMaal') ? { result: { value: ++f === 1 ? FUNDET : FLYTTET } } : undefined) });
  await b.kald('fill', { selector: 'text=Email', value: 'x' });
  assert.equal(f, 2, 'fill text=: feltet blev ikke maalt igen');
  assert.deepEqual(tryk(b.spor)[0], [FLYTTET.x, FLYTTET.y], `fill text=: trykket gik ikke til feltets nye sted: ${JSON.stringify(tryk(b.spor))}`);
  // Kontakten fra: ingen ekstra maaling, og trykket gaar til det foerste punkt.
  let o = 0;
  const fra = sele({ omrids: null, scripting: (navn) => (navn === 'klikMaal' ? [{ result: ++o === 1 ? FUNDET : FLYTTET }] : undefined) });
  await fra.kald('click', { selector: '#knap' });
  assert.equal(o, 1, 'kontakten fra: elementet blev maalt to gange');
  assert.deepEqual(tryk(fra.spor), [[FUNDET.x, FUNDET.y]]);
});

test('omrids: P1 - er elementet vaek eller daekket efter pausen, klikkes der ikke, og svaret er det samme som uden pause', { timeout: 20000 }, async () => {
  const tryk = (spor) => spor.filter((x) => x.m === 'Input.dispatchMouseEvent').length;
  // klikMaal svarer null, naar elementet ikke findes, og { found: false, hidden: true } for et element uden boks (background.js, klikMaal).
  for (const [navn, anden] of [['vaek', null], ['skjult', { found: false, hidden: true, tag: 'BUTTON', rect: { w: 0, h: 0 } }],
    ['daekket', { ...FUNDET, covered: { tag: 'DIV', id: 'banner', text: 'Cookies' } }]]) {
    let n = 0;
    const s = sele({ scripting: (nv) => (nv === 'klikMaal' ? [{ result: ++n === 1 ? FUNDET : anden }] : undefined) });
    const svar = ren(await s.kald('click', { selector: '#knap' }));
    let u = 0;
    const uden = sele({ omrids: null, scripting: (nv) => (nv === 'klikMaal' ? [{ result: ++u === 1 ? anden : anden }] : undefined) });
    const svarUden = ren(await uden.kald('click', { selector: '#knap' }));
    assert.equal(tryk(s.spor), 0, `${navn}: der blev klikket`);
    assert.equal(svar.ok, false, `${navn}: ${JSON.stringify(svar)}`);
    assert.equal(svar.error, svarUden.error, `${navn}: svaret efter pausen (${svar.error}) er ikke det samme som uden pause (${svarUden.error})`);
  }
});
