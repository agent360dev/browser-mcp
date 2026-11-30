/**
 * #132 (1.35): browser_emulate - vis sessionens fane, som en telefon ser den (DevTools' Emulation-domaene).
 * Oensket af arasmileska 27/11-2026. Proeverne koerer den AEGTE kode fra background.js i udvidelses-selen:
 * parametrene (forvalg, stoerrelser, user agent, tema), hvad Chrome bliver bedt om, at et kald ERSTATTER hele tilstanden,
 * og livscyklussen: nulstilling, ny tilkobling (Chrome glemmer tilsidesaettelserne), lukket fane, forbindelsens slut og
 * «Stop all agents». Kun sessionens egen fane roeres.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';

const bg = readFileSync(new URL('../extension/background.js', import.meta.url), 'utf8');
const ren = (x) => JSON.parse(JSON.stringify(x));   // objekter fra selens VM har en anden prototype
const vent = (ms = 20) => new Promise((r) => setTimeout(r, ms));

function sele({ url = 'https://x.dk/', cdpFejl = null, gemt = undefined, vedhaeftet = true, langsom = null, lager = null, faner = [1] } = {}) {
  const kald = [];
  let koblet = vedhaeftet;
  const u = indlaesUdvidelse({ svar: {
    'debugger.attach': () => { koblet = true; },
    'debugger.detach': () => { koblet = false; },
    'debugger.getTargets': () => [1, 2].map((tabId) => ({ tabId, attached: koblet })),
    'tabs.get': (id) => ({ id, url, title: 'Side', windowId: 1, active: true }),
    'tabs.query': [{ id: 1, url, title: 'Side', windowId: 1, active: true }],
    'storage.session.get': () => (lager ? lager : gemt === undefined ? {} : { bmcpEmulering: gemt }),
    'debugger.sendCommand': (maal, metode, p) => {
      kald.push([metode, p, maal.tabId]);
      if (cdpFejl && cdpFejl(metode, p)) throw new Error('Chrome sagde nej til ' + metode);
      return langsom ? langsom(metode, p, maal.tabId) : {};
    },
  } });
  u.hent('sessions').set(9876, { tabIds: new Set(faner), activeTabId: faner[0], groupId: 1, label: 't', color: 'blue' });
  const emu = () => kald.filter(([m]) => m.startsWith('Emulation.')).map(([m, p]) => [m.replace('Emulation.', ''), ren(p)]);
  return { u, kald, emu, ryd: () => { kald.length = 0; }, emuler: (params = {}) => u.hent('dispatch')(9876, 'emulate', params), losriv: () => { koblet = false; } };
}
const TELEFON = { width: 390, height: 844, device_scale_factor: 3, mobile: true, touch: true };

test('#132: forvalget phone saetter stoerrelse, taethed, mobil og beroering - og svaret viser hele tilstanden', async () => {
  const s = sele();
  const r = ren(await s.emuler({ preset: 'phone' }));
  assert.equal(r.ok, true);
  assert.equal(r.tab_id, 1);
  assert.deepEqual(r.emulating, TELEFON);
  assert.match(r.note, /until reset: true, until the tab closes, until this chat's connection ends, or until the user stops all agents/);
  assert.deepEqual(s.emu(), [
    ['setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true }],
    ['setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }],
    ['setUserAgentOverride', { userAgent: '' }],
    ['setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: '' }] }],
  ]);
  assert.deepEqual(ren(await s.emuler({ preset: 'TABLET' })).emulating, { width: 820, height: 1180, device_scale_factor: 2, mobile: true, touch: true });
  assert.deepEqual(ren(await s.emuler({ preset: 'desktop' })).emulating, { width: 1280, height: 800, device_scale_factor: 1, mobile: false, touch: false });
});

test('#132: egne maal, user agent og tema - og et forvalg kan justeres', async () => {
  const s = sele();
  const r = ren(await s.emuler({ width: 360, height: 640, user_agent: 'Mozilla/5.0 (Linux; Android 14) Proeve', color_scheme: 'dark' }));
  assert.deepEqual(r.emulating, { width: 360, height: 640, device_scale_factor: 1, mobile: false, touch: false, user_agent: 'Mozilla/5.0 (Linux; Android 14) Proeve', color_scheme: 'dark' });
  assert.match(r.note, /reload the page/, 'svaret siger ikke, at user agenten foerst gaelder fra naeste kald');
  assert.deepEqual(s.emu(), [
    ['setDeviceMetricsOverride', { width: 360, height: 640, deviceScaleFactor: 1, mobile: false }],
    ['setTouchEmulationEnabled', { enabled: false }],
    ['setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Linux; Android 14) Proeve' }],
    ['setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] }],
  ]);
  const justeret = ren(await s.emuler({ preset: 'phone', width: 412, height: 915, touch: false }));
  assert.deepEqual(justeret.emulating, { width: 412, height: 915, device_scale_factor: 3, mobile: true, touch: false });
  // Beroering foelger mobil, naar den ikke er naevnt: en mobil visning uden beroering er sjaeldent det, man mener.
  assert.equal(ren(await s.emuler({ width: 400, height: 800, mobile: true })).emulating.touch, true, 'mobile: true gav ikke beroering');
  assert.equal(ren(await s.emuler({ width: 400, height: 800, mobile: true, touch: false })).emulating.touch, false);
  // Kun tema: ingen stoerrelse saettes, og en gammel fjernes.
  s.ryd();
  assert.deepEqual(ren(await s.emuler({ color_scheme: 'light' })).emulating, { color_scheme: 'light' });
  assert.deepEqual(s.emu()[0], ['clearDeviceMetricsOverride', {}], 'et kald uden stoerrelse lod den gamle stoerrelse staa');
});

test('#132: et kald ERSTATTER fanens emulering, uden parametre svares kun status, og reset nulstiller alt', async () => {
  const s = sele();
  assert.deepEqual(ren(await s.emuler()), { ok: true, tab_id: 1, emulating: null, note: 'Nothing is being emulated on this tab. Pass a preset ("phone", "tablet", "desktop") or width and height.' });
  assert.equal(s.emu().length, 0, 'et statuskald sendte noget til Chrome');
  await s.emuler({ preset: 'phone', color_scheme: 'dark' });
  const efter = ren(await s.emuler({ preset: 'tablet' }));
  assert.equal(efter.emulating.color_scheme, undefined, 'det gamle tema overlevede et nyt kald');
  assert.match(efter.note, /replaced any earlier emulation/);
  s.ryd();
  const status = ren(await s.emuler({}));
  assert.deepEqual(status.emulating, { width: 820, height: 1180, device_scale_factor: 2, mobile: true, touch: true });
  assert.equal(s.emu().length, 0);
  const liste = ren(await s.u.hent('dispatch')(9876, 'list_tabs', {}));
  assert.deepEqual(liste.tabs[0].emulating, status.emulating, 'list_tabs viser ikke, at fanen emuleres');
  const nul = ren(await s.emuler({ reset: true }));
  assert.deepEqual([nul.emulating, nul.was_emulating], [null, true]);
  assert.deepEqual(s.emu(), [
    ['clearDeviceMetricsOverride', {}],
    ['setTouchEmulationEnabled', { enabled: false }],
    ['setUserAgentOverride', { userAgent: '' }],
    ['setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: '' }] }],
  ]);
  assert.equal(ren(await s.emuler({ reset: true })).was_emulating, false);
  assert.equal(ren(await s.u.hent('dispatch')(9876, 'list_tabs', {})).tabs[0].emulating, undefined);
});

test('#132: ugyldige parametre afvises med en fejlkode, og Chrome bliver ikke bedt om noget', async () => {
  const s = sele();
  for (const [params, kode] of [
    [{ preset: 'ur' }, 'invalid-preset'], [{ width: 100, height: 800 }, 'invalid-size'], [{ width: 390, height: 9000 }, 'invalid-size'],
    [{ width: 390.5, height: 800 }, 'invalid-size'], [{ width: 390 }, 'invalid-size'], [{ height: 800 }, 'invalid-size'],
    [{ preset: 'phone', device_scale_factor: 9 }, 'invalid-size'], [{ mobile: true }, 'invalid-size'], [{ device_scale_factor: 2 }, 'invalid-size'],
    [{ preset: 'phone', mobile: 'ja' }, 'invalid-value'], [{ color_scheme: 'sepia' }, 'invalid-value'],
    [{ user_agent: 'A\r\nX-Injected: 1' }, 'invalid-user-agent'], [{ user_agent: 'x'.repeat(401) }, 'invalid-user-agent'], [{ user_agent: '   ' }, 'invalid-user-agent'],
    [{ user_agent: 'Mozilla æøå' }, 'invalid-user-agent'],
  ]) {
    const r = ren(await s.emuler(params));
    assert.equal(r.error, kode, `${JSON.stringify(params)} -> ${JSON.stringify(r).slice(0, 140)}`);
  }
  assert.equal(s.emu().length, 0, 'Chrome blev bedt om en emulering med parametre, der var afvist');
  assert.equal(s.u.hent('emulering').size, 0);
});

test('#132: siger Chrome nej undervejs, nulstilles det halve, og intet huskes', async () => {
  const s = sele({ cdpFejl: (m, p) => m === 'Emulation.setUserAgentOverride' && p.userAgent !== '' });
  const r = ren(await s.emuler({ preset: 'phone', user_agent: 'Proeve/1' }));
  assert.equal(r.error, 'emulation-failed');
  assert.equal(r.emulating, null);
  assert.match(r.detail, /setUserAgentOverride/);
  assert.deepEqual(s.emu().at(-4), ['clearDeviceMetricsOverride', {}], 'den halve emulering blev ikke nulstillet');
  assert.equal(s.u.hent('emulering').size, 0, 'en emulering, Chrome afviste, blev husket');
});

test('#132: efter en frakobling har Chrome glemt alt - den naeste tilkobling saetter emuleringen paa igen, foer kaldet koerer', async () => {
  const s = sele();
  await s.emuler({ preset: 'phone' });
  // Chrome kobler fra (brugeren lukkede baeltet, DevTools aabnede, en side genindlaeste).
  s.losriv();
  await s.u.fyr('debugger.onDetach', { tabId: 1 }, 'canceled_by_user');
  assert.equal(s.u.hent('emulering').has(1), true, 'tilstanden blev glemt ved frakoblingen');
  s.ryd();
  await s.u.hent('debuggerAttach')(1);
  assert.deepEqual(s.emu()[0], ['setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true }], 'emuleringen blev ikke sat paa igen ved tilkoblingen');
  assert.equal(s.emu().length, 4);
  // En fane UDEN emulering faar intet ekstra ved tilkoblingen.
  s.losriv(); s.ryd();
  await s.u.hent('debuggerAttach')(2);
  assert.equal(s.emu().length, 0, 'en fane uden emulering fik Emulation-kald ved tilkoblingen');
  // Kan den ikke saettes paa igen, siger status det.
  const t = sele({ cdpFejl: (m) => m === 'Emulation.setDeviceMetricsOverride' && t.fejlNu });
  await t.emuler({ preset: 'phone' });
  t.fejlNu = true; t.losriv();
  await t.u.hent('debuggerAttach')(1);
  assert.equal(ren(await t.emuler({})).emulating.applied, false, 'status siger ikke, at emuleringen ikke kunne saettes paa igen');
});

test('#132: emuleringen slutter med fanen, med forbindelsen og med «Stop all agents» - og kun sessionens egne faner ryddes', async () => {
  // Lukket fane: tilstanden glemmes, og der sendes intet til en fane, der er vaek.
  const a = sele();
  await a.emuler({ preset: 'phone' });
  a.ryd();
  await a.u.fyr('tabs.onRemoved', 1, {});
  await vent();
  assert.equal(a.u.hent('emulering').size, 0, 'en lukket fanes emulering blev husket');
  assert.equal(a.emu().length, 0, 'der blev sendt Emulation-kald til en lukket fane');

  // Forbindelsens slut: sessionens faner nulstilles - en anden sessions emulering roeres ikke.
  const b = sele();
  await b.emuler({ preset: 'phone' });
  b.u.hent('emulering').set(2, { ...TELEFON, applied: true });   // en anden sessions fane
  b.ryd();
  b.u.hent('emuRydSession')(b.u.hent('sessions').get(9876));
  await vent();
  assert.deepEqual(b.emu().map(([m]) => m), ['clearDeviceMetricsOverride', 'setTouchEmulationEnabled', 'setUserAgentOverride', 'setEmulatedMedia']);
  assert.ok(b.kald.every(([, , tabId]) => tabId === 1), 'en anden sessions fane blev nulstillet');
  assert.deepEqual([...b.u.hent('emulering').keys()], [2]);
  const i = bg.indexOf('async function releaseSession');
  assert.match(bg.slice(i, i + 4500), /emuRydSession\(session\);/, 'releaseSession nulstiller ikke sessionens emulering');

  // «Stop all agents»: brugeren tager over, og alle faner ser ud, som de plejer.
  const c = sele();
  await c.emuler({ preset: 'tablet' });
  c.ryd();
  await c.u.fyr('storage.onChanged', { bmcpPauset: { newValue: { siden: 1 } } }, 'local');
  await vent();
  assert.equal(c.u.hent('emulering').size, 0, 'emuleringen overlevede Stop');
  assert.equal(c.emu()[0]?.[0], 'clearDeviceMetricsOverride', 'fanen blev ikke nulstillet ved Stop');
});

test('#132: tilstanden overlever en genstart af service workeren, og en tom fane kan ikke emuleres paa chrome://', async () => {
  const s = sele();
  await s.emuler({ preset: 'phone' });
  const skrevet = s.u.optager.til('storage.session.set').at(-1)?.args[0];
  assert.deepEqual(ren(skrevet), { bmcpEmulering: { 1: { ...TELEFON, applied: true } } }, 'tilstanden blev ikke gemt');
  // En ny service worker laeser den igen og kan baade vise og nulstille den.
  const ny = sele({ gemt: ren(skrevet).bmcpEmulering });
  assert.deepEqual(ren(await ny.emuler({})).emulating, TELEFON);
  assert.equal(ren(await ny.emuler({ reset: true })).was_emulating, true);
  assert.equal(ny.emu()[0][0], 'clearDeviceMetricsOverride');
});

test('#132: vaerktoejet staar i tools.js og i serveren, og beskrivelsen lover det, koden goer', async () => {
  const t = (await import('../mcp-server/tools.js')).TOOLS.find((x) => x.name === 'browser_emulate');
  assert.ok(t, 'browser_emulate mangler i tools.js');
  assert.deepEqual(t.inputSchema.properties.preset.enum, ['phone', 'tablet', 'desktop']);
  assert.deepEqual(t.inputSchema.properties.color_scheme.enum, ['light', 'dark']);
  for (const ord of ['390x844', '820x1180', '1280x800', 'never the user\'s tabs', 'replaces the tab\'s whole emulation', 'until the user stops all agents', 'put back by the next tool that uses the debugger', 'applied: false', 'reset: true stands alone', 'Needs extension 1.35']) {
    assert.ok(t.description.includes(ord), `beskrivelsen naevner ikke «${ord}»`);
  }
  // Beroering: siden ser en beroeringsskaerm, men klik er stadig museklik (reviewet: den gamle tekst lovede beroeringshaendelser).
  assert.match(t.inputSchema.properties.touch.description, /clicks from browser_click are still mouse events/);
  assert.match(t.inputSchema.properties.device_scale_factor.description, /at most 8192 device pixels/);
  assert.match(readFileSync(new URL('../mcp-server/index.js', import.meta.url), 'utf8'), /browser_emulate: 'emulate',/);
});

// ── Efter det uafhaengige review 30/11 (Opus): hvordan emuleringen SLUTTER, og hvad der sker, mens et kald koerer ──

test('#132 review 1: «Stop all agents», forbindelsens slut eller reset, MENS et kald koerer, lader ikke emuleringen staa', async () => {
  for (const [navn, afbryd] of [
    ['Stop', (s) => s.u.fyr('storage.onChanged', { bmcpPauset: { newValue: { siden: 1 } } }, 'local')],
    ['forbindelsens slut', (s) => s.u.hent('emuRydSession')(s.u.hent('sessions').get(9876))],
    ['reset', (s) => s.u.hent('dispatch')(9876, 'emulate', { reset: true })],
  ]) {
    let slip = null;
    // Chrome svarer i raekkefoelge; det foerste Emulation-kald holdes tilbage, til vi har afbrudt.
    const s = sele({ langsom: (m) => (m === 'Emulation.setDeviceMetricsOverride' && !slip ? new Promise((ok) => { slip = () => ok({}); }) : {}) });
    const kald = s.emuler({ preset: 'phone' });
    for (let i = 0; i < 100 && !slip; i++) await vent(5);
    await afbryd(s);
    await vent();
    slip();
    const r = ren(await kald);
    await vent();
    assert.equal(r.error, 'emulation-cleared', `${navn}: kaldet svarede ${JSON.stringify(r).slice(0, 160)}`);
    assert.equal(s.u.hent('emulering').size, 0, `${navn}: emuleringen blev husket`);
    assert.deepEqual(s.emu().slice(-4).map(([m]) => m), ['clearDeviceMetricsOverride', 'setTouchEmulationEnabled', 'setUserAgentOverride', 'setEmulatedMedia'], `${navn}: Chrome blev ikke nulstillet til sidst`);
    assert.deepEqual(s.emu().at(-3), ['setTouchEmulationEnabled', { enabled: false }]);
  }
  // Et nyere kald, der kommer imens, vinder - og det gamle svarer, at det blev erstattet.
  let slip = null;
  const s = sele({ langsom: (m, p) => (m === 'Emulation.setDeviceMetricsOverride' && p.width === 390 && !slip ? new Promise((ok) => { slip = () => ok({}); }) : {}) });
  const gammelt = s.emuler({ preset: 'phone' });
  for (let i = 0; i < 100 && !slip; i++) await vent(5);
  const nyt = ren(await s.emuler({ preset: 'tablet' }));
  slip();
  assert.equal(ren(await gammelt).error, 'emulation-cleared');
  assert.equal(nyt.ok, true);
  assert.equal(s.u.hent('emulering').get(1).width, 820, 'det nyeste kald vandt ikke');
});

test('#132 review 2: en frisk service worker rydder ogsaa det, den endnu ikke har laest fra lageret', async () => {
  for (const [navn, ryd] of [
    ['Stop', (u) => u.fyr('storage.onChanged', { bmcpPauset: { newValue: { siden: 1 } } }, 'local')],
    ['forbindelsens slut', (u) => u.hent('emuRydSession')(u.hent('sessions').get(9876))],
    ['lukket fane', (u) => u.fyr('tabs.onRemoved', 1, {})],
  ]) {
    let aflever;
    const s = sele({ lager: new Promise((ok) => { aflever = () => ok({ bmcpEmulering: { 1: { ...TELEFON, applied: true } } }); }) });
    await ryd(s.u);          // foer den gemte tilstand er laest
    await vent();
    aflever();
    await vent(40);
    assert.equal(s.u.hent('emulering').size, 0, `${navn}: den gemte emulering overlevede og ville blive sat paa igen`);
    s.ryd(); s.losriv();
    await s.u.hent('debuggerAttach')(1);
    assert.equal(s.emu().length, 0, `${navn}: emuleringen blev sat paa igen ved naeste tilkobling`);
  }
});

test('#132 review 3: forbindelsens slut gennem den aegte frigivelse (med og uden beholdte faner), Stop med to faner, og en anden sessions fane', async () => {
  for (const behold of [false, true]) {
    const s = sele();
    Object.assign(s.u.hent('sessions').get(9876), { pid: 4242, gen: 'g1', keepTabs: behold, faneGen: new Map() });
    await s.emuler({ preset: 'phone' });
    s.ryd();
    await s.u.fyr('runtime.onMessage', { type: 'session_disconnect', port: 9876, gen: 'g1' }, {}, () => {});
    await vent(60);
    assert.equal(s.u.hent('emulering').size, 0, `behold=${behold}: emuleringen overlevede, at forbindelsen sluttede`);
    assert.ok(s.emu().some(([m]) => m === 'clearDeviceMetricsOverride'), `behold=${behold}: fanen blev ikke nulstillet, da forbindelsen sluttede`);
  }
  // Stop med to faner: begge nulstilles.
  const to = sele({ faner: [1, 2] });
  await to.emuler({ preset: 'phone' });
  to.u.hent('emulering').set(2, { ...TELEFON, applied: true });
  to.ryd();
  await to.u.fyr('storage.onChanged', { bmcpPauset: { newValue: { siden: 1 } } }, 'local');
  await vent(40);
  assert.deepEqual([...new Set(to.kald.filter(([m]) => m === 'Emulation.clearDeviceMetricsOverride').map(([, , id]) => id))].sort(), [1, 2], 'Stop nulstillede ikke begge faner');
  assert.equal(to.u.hent('emulering').size, 0);
  // En anden sessions fane (2): reset roerer den ikke, og list_tabs viser den ikke.
  const a = sele();
  await a.emuler({ preset: 'phone' });
  a.u.hent('emulering').set(2, { ...TELEFON, applied: true });
  a.ryd();
  await a.emuler({ reset: true });
  assert.ok(a.kald.every(([, , id]) => id === 1), 'reset sendte kald til en anden sessions fane');
  assert.deepEqual([...a.u.hent('emulering').keys()], [2]);
  assert.ok(!JSON.stringify(ren(await a.u.hent('dispatch')(9876, 'list_tabs', {}))).includes('emulating'), 'list_tabs viste en anden sessions emulering');
});

test('#132 review 5-6: en frakobling siger applied: false, en haengende Chrome forsinker ikke andre vaerktoejer, og status opretter ingen fane', async () => {
  const s = sele();
  await s.emuler({ preset: 'phone' });
  s.losriv();
  await s.u.fyr('debugger.onDetach', { tabId: 1 }, 'canceled_by_user');
  const status = ren(await s.emuler({}));
  assert.equal(status.emulating.applied, false, 'status siger ikke, at emuleringen er faldet af');
  assert.match(status.note, /put back by the next tool that uses the debugger/);
  assert.equal(ren(await s.u.hent('dispatch')(9876, 'list_tabs', {})).tabs[0].emulating.applied, false);
  await s.u.hent('debuggerAttach')(1);
  assert.equal(ren(await s.emuler({})).emulating.applied, undefined, 'efter en ny tilkobling staar emuleringen stadig som faldet af');
  // Svarer Chrome aldrig paa et Emulation-kald, bruger tilkoblingen hoejst det samlede budget - ikke 4 x 3 s.
  const h = sele({ langsom: (m) => (h.haeng && m.startsWith('Emulation.') ? new Promise(() => {}) : {}) });
  await h.emuler({ preset: 'phone' });
  h.haeng = true; h.losriv();
  h.u.hent('EMU_LOFT').genMs = 120;
  const t = Date.now();
  await h.u.hent('debuggerAttach')(1);
  assert.ok(Date.now() - t < 1000, `tilkoblingen ventede ${Date.now() - t} ms paa emuleringen`);
  assert.equal(ren(await h.emuler({})).emulating.applied, false);
  // … og et kald, hvor Chrome aldrig svarer, giver en fejl efter sin frist, og intet huskes - heller ikke den gamle tilstand.
  h.u.hent('EMU_LOFT').sendMs = 60;
  const r = ren(await h.emuler({ preset: 'tablet' }));
  assert.equal(r.error, 'emulation-failed');
  assert.equal(h.u.hent('emulering').size, 0, 'en emulering, der ikke kunne saettes, blev husket');
  // Status og reset slaar ikke fanen op: paa en chrome://-fane oprettes ingen ny fane, og reset sender nulstillingen alligevel.
  const c = indlaesUdvidelse({ svar: { 'debugger.sendCommand': (m, metode) => { c.kald.push(metode); return {}; }, 'tabs.get': (id) => ({ id, url: 'chrome://settings/', windowId: 1 }),
    'tabs.create': () => { throw new Error('status/reset oprettede en fane'); }, 'tabs.query': [], 'storage.session.get': () => ({}) } });
  c.kald = [];
  c.hent('sessions').set(9876, { tabIds: new Set([1]), activeTabId: 1, groupId: 1, label: 't', color: 'blue' });
  assert.equal(ren(await c.hent('dispatch')(9876, 'emulate', {})).emulating, null);
  const nul = ren(await c.hent('dispatch')(9876, 'emulate', { reset: true }));
  assert.equal(nul.was_emulating, false);
  assert.deepEqual(c.kald, ['Emulation.clearDeviceMetricsOverride', 'Emulation.setTouchEmulationEnabled', 'Emulation.setUserAgentOverride', 'Emulation.setEmulatedMedia'], 'reset sendte ikke nulstillingen, naar intet var husket');
  assert.equal(c.optager.til('tabs.create').length, 0);
});

test('#132 review 7+10: forvalg er kun egne navne, reset staar alene, beroering kraever en stoerrelse, enhedspixels har et loft, og en aaben boks svarer dialog-open', async () => {
  const s = sele();
  for (const [params, kode] of [[{ preset: '__proto__' }, 'invalid-preset'], [{ preset: 'constructor' }, 'invalid-preset'], [{ touch: false }, 'invalid-size'], [{ touch: true }, 'invalid-size'],
    [{ reset: true, preset: 'phone' }, 'invalid-value'], [{ width: 3840, height: 2160, device_scale_factor: 4 }, 'invalid-size'], [{ width: 3841, height: 800 }, 'invalid-size'],
    [{ width: 199, height: 800 }, 'invalid-size'], [{ width: 800, height: 4321 }, 'invalid-size'], [{ width: 800, height: 600, device_scale_factor: 0.4 }, 'invalid-size'],
    [{ width: 800, height: 600, device_scale_factor: 4.1 }, 'invalid-size']]) {
    assert.equal(ren(await s.emuler(params)).error, kode, JSON.stringify(params));
  }
  assert.equal(s.emu().length, 0);
  assert.equal(ren(await s.emuler({ width: 3840, height: 2160, device_scale_factor: 2 })).ok, true, '4K ved 2x blev afvist');
  assert.equal(ren(await s.emuler({ width: 200, height: 200, device_scale_factor: 0.5 })).ok, true, 'de mindste lovlige vaerdier blev afvist');
  // Efter reset er lageret tomt - ellers ville en genstartet service worker tro, emuleringen stadig stod.
  await s.emuler({ reset: true });
  assert.deepEqual(ren(s.u.optager.til('storage.session.set').at(-1).args[0]), { bmcpEmulering: {} }, 'nulstillingen blev ikke gemt');
  const boks = sele();
  boks.u.hent('dialogFaner').set(1, { boks: { type: 'alert', message: 'Hej' } });
  const r = ren(await boks.emuler({ preset: 'phone' }));
  assert.equal(r.error, 'dialog-open');
  assert.equal(boks.emu().length, 0, 'emuleringen blev sendt, mens en boks stod aaben');
});
