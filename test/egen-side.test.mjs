/**
 * #188 (1.34.x): agenten naar aldrig udvidelsens egne sider.
 *
 * MAALT 1/12-2026 i en isoleret Chrome for Testing: paa 1.33.0 og paa 1.34.0-kandidaten svarede `browser_navigate { url: "popup.html" }`
 * (og "/popup.html") ok:true og aabnede chrome-extension://<id>/popup.html. `browser_execute_script` koerte saa kode dér gennem
 * debuggeren med udvidelsens rettigheder: chrome.tabs.query og chrome.cookies.getAll findes. En agent, som en side har faaet til at
 * gøre det, kunne dermed laese alle faner og alle cookies.
 *
 * Vagten afgoer paa adressens OPRINDELSE, ikke paa dens tekst: navigate tager kun en absolut adresse, og foer hver tilkobling af
 * debuggeren og hver indsproejtning laeses BAADE tab.url og tab.pendingUrl.
 *
 * Hver proeve her er bevist roed uden den vagt, den holder (se commit-beskeden). Proevens egen oprydning sletter intet.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const bg = readFileSync(join(rod, 'extension/background.js'), 'utf8');
const ren = (x) => JSON.parse(JSON.stringify(x));
const P = 9876;
const ID = 'test-udvidelse-id';   // chrome.runtime.id i selen
const EGEN = `chrome-extension://${ID}/popup.html`;

/** En browser i modellen: faner, en debugger der kan tilsluttes, og alt hvad der sendes optages. */
function browser(startFaner = [], scriptSvar = null, ekstra = {}, ur = null) {
  const faner = new Map(startFaner.map((t) => [t.id, { windowId: 1, active: false, status: 'complete', ...t }]));
  const tilsluttet = new Set();
  let naeste = 100;
  let u;
  const faerdig = (id) => setTimeout(() => u.fyr('tabs.onUpdated', id, { status: 'complete' }, { ...faner.get(id) }), 5);
  u = indlaesUdvidelse({ svar: {
    'tabs.create': ({ url }) => { const t = { id: naeste++, url, title: url, windowId: 1, active: false, status: 'complete' }; faner.set(t.id, t); faerdig(t.id); return { ...t }; },
    'tabs.get': (id) => { if (!faner.has(id)) throw new Error('No tab with id: ' + id); return { ...faner.get(id) }; },
    'tabs.update': (id, p) => { Object.assign(faner.get(id), p, p.url ? { title: p.url } : {}); faerdig(id); return { ...faner.get(id) }; },
    'tabs.remove': (id) => { faner.delete(id); },
    'tabs.query': () => [...faner.values()].map((t) => ({ ...t })),
    'tabs.group': () => 7,
    'windows.create': ({ url }) => { const t = { id: naeste++, url, title: url, windowId: 2, active: true, status: 'complete' }; faner.set(t.id, t); faerdig(t.id); return { id: 2, focused: false, left: 10, top: 20, tabs: [{ ...t }] }; },
    'windows.get': (id) => ({ id, focused: false, left: 10, top: 20, state: 'normal' }),
    'scripting.executeScript': (o) => (scriptSvar ? scriptSvar(o, faner) : [{ result: { found: false, types: [] } }]),
    'debugger.attach': ({ tabId }) => { tilsluttet.add(tabId); },
    'debugger.getTargets': () => [...tilsluttet].map((tabId) => ({ tabId, attached: true })),
    'debugger.sendCommand': () => ({ result: { value: 1 } }),
    ...ekstra,
  }, ur });
  return { u, faner, tilsluttet };
}

/** Browser med fane 5 som sessionens aktive fane. */
function medFane(fane, scriptSvar = null, ekstra = {}, ur = null) {
  const b = browser([{ id: 5, url: 'https://normal.example/', ...fane }], scriptSvar, ekstra, ur);
  b.u.hent('sessions').set(P, { tabIds: new Set([5]), activeTabId: 5, groupId: 7, label: 'Claude 1', color: 'blue' });
  return b;
}

const SKREVET_TIL_CHROME = ['debugger.attach', 'debugger.sendCommand', 'scripting.executeScript'];
const antalTilChrome = (u) => SKREVET_TIL_CHROME.reduce((n, sti) => n + u.optager.antal(sti), 0);

// ── 1 · navigate: kun en absolut adresse, og aldrig en udvidelsesside ─────────────────────────────────────────────────────

const RELATIVE = ['popup.html', '/popup.html', './popup.html', '../popup.html', 'offscreen.html', '?x=1', '#h', 'example.com/page', '//example.com/x'];
const MODER = [{}, { new_tab: true }, { new_tab: true, eget_vindue: true }];

test('F3: en relativ adresse afvises som relative-url, og intet naar Chrome (alle tre veje: fane, ny fane, eget vindue)', async () => {
  for (const url of RELATIVE) {
    for (const mode of MODER) {
      const { u } = medFane();
      const svar = ren(await u.hent('dispatch')(P, 'navigate', { url, ...mode }));
      const hvad = `${JSON.stringify(url)} ${JSON.stringify(mode)}: ${JSON.stringify(svar).slice(0, 160)}`;
      assert.equal(svar.ok, false, `en relativ adresse blev sendt videre: ${hvad}`);
      assert.equal(svar.error, 'relative-url', hvad);
      assert.equal(svar.sent, false, hvad);
      assert.match(svar.note, /absolute address/, hvad);
      for (const sti of ['tabs.create', 'tabs.update', 'windows.create']) {
        assert.equal(u.optager.antal(sti), 0, `${sti} blev kaldt med en relativ adresse: ${hvad}`);
      }
    }
  }
});

test('F3: navigate uden adresse afvises ogsaa som relative-url', async () => {
  for (const params of [{}, { url: '' }, { url: null }]) {
    const { u } = medFane();
    const svar = ren(await u.hent('dispatch')(P, 'navigate', params));
    assert.equal(svar.error, 'relative-url', JSON.stringify(svar).slice(0, 160));
    assert.equal(svar.sent, false);
    assert.equal(u.optager.antal('tabs.update') + u.optager.antal('tabs.create') + u.optager.antal('windows.create'), 0);
  }
});

const EGNE_SIDER = [
  `chrome-extension://${ID}/popup.html`,
  `CHROME-EXTENSION://${ID.toUpperCase()}/popup.html`,
  'chrome-extension://et-andet-id/popup.html',        // uanset vaert: ogsaa en anden udvidelses side
  `chrome-extension:/${ID}/popup.html`,                // én skraastreg: ingen vaert i JavaScript
  `chrome-extension:${ID}/popup.html`,                 // ingen skraastreg
  'chrome-extension:///popup.html',
  `  chrome-extension://${ID}/popup.html  `,           // blanke
  `chrome-extension://${ID}/popup.html?a=1#b`,
  `view-source:chrome-extension://${ID}/popup.html`,   // oprindelsen staar i stien
  `blob:chrome-extension://${ID}/0b1c2d3e`,
  `filesystem:chrome-extension://${ID}/temporary/x`,
];

test('F3: en adresse paa en udvidelsesside afvises som own-extension-page - uanset vaert, bogstavstoerrelse og antal skraastreger', async () => {
  for (const url of EGNE_SIDER) {
    for (const mode of MODER) {
      const { u } = medFane();
      const svar = ren(await u.hent('dispatch')(P, 'navigate', { url, ...mode }));
      const hvad = `${JSON.stringify(url)} ${JSON.stringify(mode)}: ${JSON.stringify(svar).slice(0, 160)}`;
      assert.equal(svar.error, 'own-extension-page', `slap igennem: ${hvad}`);
      assert.equal(svar.ok, false, hvad);
      assert.equal(svar.sent, false, hvad);
      assert.match(svar.note, /own extension pages/, hvad);
      for (const sti of ['tabs.create', 'tabs.update', 'windows.create']) {
        assert.equal(u.optager.antal(sti), 0, `${sti} blev kaldt med en udvidelsesside: ${hvad}`);
      }
    }
  }
});

// Positiv kontrol: uden den kunne en vagt, der afviser ALT, bestaa de proever ovenfor.
test('F3: en absolut adresse naar stadig Chrome - ny fane, eget vindue og den eksisterende fane', async () => {
  for (const url of ['https://example.com/', 'file:///tmp/side.html', 'https://example.com/popup.html', 'about:blank']) {
    const a = medFane();
    const ny = ren(await a.u.hent('dispatch')(P, 'navigate', { url, new_tab: true }));
    assert.notEqual(ny.error, 'relative-url', JSON.stringify(ny).slice(0, 160));
    assert.notEqual(ny.error, 'own-extension-page', JSON.stringify(ny).slice(0, 160));
    assert.deepEqual(a.u.optager.til('tabs.create').map((k) => k.args[0].url), [url], `ny fane naaede ikke Chrome med ${url}`);
    const b = medFane();
    await b.u.hent('dispatch')(P, 'navigate', { url, new_tab: true, eget_vindue: true });
    assert.deepEqual(b.u.optager.til('windows.create').map((k) => k.args[0].url), [url], `eget vindue naaede ikke Chrome med ${url}`);
  }
  const c = medFane();
  const svar = ren(await c.u.hent('dispatch')(P, 'navigate', { url: 'https://example.com/' }));
  assert.notEqual(svar.error, 'relative-url', JSON.stringify(svar).slice(0, 160));
  assert.deepEqual(c.u.optager.til('tabs.update').map((k) => k.args[1].url), ['https://example.com/'], 'den eksisterende fane naaede ikke Chrome');
});

test('F3: serverens afvisningsliste kender relative-url og own-extension-page, saa klienten ser dem som fejl', () => {
  const srv = readFileSync(join(rod, 'mcp-server/index.js'), 'utf8');
  const liste = srv.match(/const NAV_DIALOG_FEJL = new Set\(\[([^\]]*)\]/);
  assert.ok(liste, 'NAV_DIALOG_FEJL findes ikke');
  assert.match(liste[1], /'relative-url'/);
  assert.match(liste[1], /'own-extension-page'/);
});

// ── 2 · oprindelsesvagten: foer hver tilkobling af debuggeren og foer hver indsproejtning ─────────────────────────────────

const ADRESSER = {
  'adressen er en udvidelsesside': { url: EGEN },
  'en anden udvidelses side': { url: 'chrome-extension://et-andet-id/side.html' },
  'en navigation venter: url er den GAMLE side, pendingUrl er udvidelsens': { url: 'https://gammel.example/', pendingUrl: EGEN },
  'en navigation venter med én skraastreg': { url: 'https://gammel.example/', pendingUrl: `chrome-extension:/${ID}/popup.html` },
  'en navigation venter, url er tom': { url: '', pendingUrl: EGEN },
  'blob-adresse paa udvidelsens oprindelse': { url: `blob:chrome-extension://${ID}/0b1c2d3e` },
};

test('F3: debuggerAttach og indsproejtning afviser en fane paa en udvidelsesside - url, pendingUrl og begge', async () => {
  for (const [hvad, fane] of Object.entries(ADRESSER)) {
    const { u } = medFane(fane);
    await assert.rejects(() => u.hent('debuggerAttach')(5), (e) => e.egenSide === true && /extension page/.test(e.message), `debuggerAttach slap igennem: ${hvad}`);
    await assert.rejects(() => u.hent('indsproejt')({ target: { tabId: 5 }, func: () => 1 }), (e) => e.egenSide === true, `indsproejtning slap igennem: ${hvad}`);
    assert.equal(antalTilChrome(u), 0, `noget naaede Chrome for en fane paa en udvidelsesside (${hvad}): ${JSON.stringify(u.optager.kald.map((k) => k.sti))}`);
  }
});

test('F3: positiv kontrol - en almindelig fane tilsluttes og indsproejtes', async () => {
  for (const fane of [{}, { url: 'https://normal.example/', pendingUrl: 'https://naeste.example/' }, { url: '', pendingUrl: 'https://naeste.example/' }]) {
    const { u } = medFane(fane);
    await u.hent('debuggerAttach')(5);
    assert.equal(u.optager.antal('debugger.attach'), 1, `en almindelig fane blev ikke tilsluttet: ${JSON.stringify(fane)}`);
    await u.hent('indsproejt')({ target: { tabId: 5 }, func: () => 1 });
    assert.equal(u.optager.antal('scripting.executeScript'), 1, `en almindelig fane blev ikke indsproejtet: ${JSON.stringify(fane)}`);
  }
});

test('F3: en fane, der allerede er tilsluttet, og som saa naar en udvidelsesside, afvises ogsaa (vagten staar foer hurtigstien)', async () => {
  const { u, faner } = medFane();
  await u.hent('debuggerAttach')(5);
  await u.hent('debuggerAttach')(5);   // hurtigstien: tilsluttet og bekraeftet af Chrome
  assert.equal(u.optager.antal('debugger.attach'), 1);
  faner.get(5).url = EGEN;
  await assert.rejects(() => u.hent('debuggerAttach')(5), (e) => e.egenSide === true, 'en tilsluttet fane paa en udvidelsesside blev brugt videre');
  faner.get(5).url = 'https://normal.example/';
  faner.get(5).pendingUrl = `chrome-extension:/${ID}/popup.html`;
  await assert.rejects(() => u.hent('debuggerAttach')(5), (e) => e.egenSide === true, 'en ventende navigation til en udvidelsesside blev overset paa hurtigstien');
});

test('F3: findes fanen ikke, faar kaldet sin egen fejl - vagten maskerer den ikke', async () => {
  const { u } = medFane();
  const e = await u.hent('debuggerAttach')(999).catch((x) => x);
  assert.notEqual(e && e.egenSide, true, 'en fane, der ikke findes, blev meldt som udvidelsesside');
});

// Hver agent-vej, der kraever debuggeren eller en indsproejtning, naar ikke Chrome for en udvidelsesside - og naar det for en
// almindelig fane (ellers maaler raekken intet).
const VAERKTOEJER = [
  ['execute_script', { code: '1 + 1' }],
  ['get_page_content', {}],
  ['click', { selector: '#a' }],
  ['fill', { selector: '#a', value: 'x' }],
  ['press_key', { key: 'a' }],
  ['scroll', {}],
  ['hover', { selector: '#a' }],
  ['screenshot', {}],
];

test('F3: ingen agent-vaerktoej naar Chrome (debugger, kommando, indsproejtning) paa en udvidelsesside', async () => {
  for (const [metode, params] of VAERKTOEJER) {
    const normal = medFane();
    await normal.u.hent('dispatch')(P, metode, { ...params }).catch(() => {});
    assert.ok(antalTilChrome(normal.u) > 0, `${metode} naaede aldrig Chrome for en almindelig fane - raekken maaler intet`);
    for (const [hvad, fane] of Object.entries(ADRESSER)) {
      const { u } = medFane(fane);
      const svar = await u.hent('dispatch')(P, metode, { ...params }).then((s) => ren(s), (e) => ({ kastet: String(e.message) }));
      assert.equal(antalTilChrome(u), 0, `${metode} naaede Chrome for en udvidelsesside (${hvad}): ${JSON.stringify(u.optager.kald.map((k) => k.sti))} ${JSON.stringify(svar).slice(0, 160)}`);
    }
  }
});

test('F3: execute_script paa en udvidelsesside giver en fejl, der siger hvorfor, og intet er sendt', async () => {
  const { u } = medFane({ url: 'https://gammel.example/', pendingUrl: `chrome-extension:/${ID}/popup.html` });
  const svar = ren(await u.hent('dispatch')(P, 'execute_script', { code: '1' }).catch((e) => ({ kastet: e.message })));
  const tekst = JSON.stringify(svar);
  assert.match(tekst, /extension page/, `agenten faar ikke at vide hvorfor: ${tekst.slice(0, 200)}`);
  assert.doesNotMatch(tekst, /MAY already have run/, 'svaret siger, at koden maaske blev koert');
  assert.equal(u.optager.antal('debugger.sendCommand'), 0);
});

// Stierne uden debugger: indsproejtningerne, som udvidelsen selv laver i en fane (spoergsmaalet til brugeren, klik-reserven,
// hjerteslags-beviserne). De gaar ogsaa gennem vagten.
test('F3: udvidelsens egne indsproejtninger i en fane gaar ogsaa forbi vagten', async () => {
  const { u } = medFane({ url: EGEN });
  await u.hent('drawAskPrompt')({ tabId: 5, spec: { askId: 'a1' } }, false).catch(() => {});
  await u.hent('eraseAskPrompt')(5, 'a1').catch(() => {});
  await u.hent('scriptingClick')(5, '#a').catch(() => {});
  await u.hent('safeExecuteScript')(5, () => 1).catch(() => {});
  await u.hent('armerTastBevis')(5, 'a').catch(() => {});
  await u.hent('armerHaendelsesBevis')(5, 'mousedown').catch(() => {});
  assert.equal(u.optager.antal('scripting.executeScript'), 0, 'en indsproejtning naaede en udvidelsesside');
});

// switch_tab proever fanens synlighed med en indsproejtning. En fane paa en udvidelsesside faar den ikke.
test('F3: switch_tab indsproejter ikke i en fane paa en udvidelsesside, men gor det i en almindelig fane', async () => {
  for (const [hvad, fane, forventet] of [['udvidelsesside', { url: EGEN }, 0], ['ventende udvidelsesside', { pendingUrl: EGEN }, 0], ['almindelig fane', {}, 1]]) {
    const { u } = medFane(fane);
    const svar = ren(await u.hent('dispatch')(P, 'switch_tab', { tab_id: 5 }));
    assert.equal(svar.id, 5, `switch_tab svarede ikke (${hvad}): ${JSON.stringify(svar).slice(0, 160)}`);
    assert.equal(u.optager.antal('scripting.executeScript'), forventet, `${hvad}: switch_tab indsproejtede ${u.optager.antal('scripting.executeScript')} gange, ventede ${forventet}`);
  }
});

// Fanen er almindelig, da klikmaalet slaas op, og staar paa en udvidelsesside, da klikket skal sendes (en navigation kom ind imellem).
// Vagten skal staa LIGE foer selve afsendelsen, ikke kun foer opslaget.
const OPSLAG_SKIFTER_FANE = (skift) => (o, faner) => {
  if (o.func && o.func.name === 'klikMaal') { if (skift) faner.get(5).pendingUrl = EGEN; return [{ result: { tag: 'BUTTON' } }]; }
  return [{ result: { ok: true, landed: true } }];
};

test('F3: klik-reserven sender ikke klikket, hvis fanen naar en udvidelsesside mellem opslag og afsendelse', async () => {
  const kontrol = medFane({}, OPSLAG_SKIFTER_FANE(false));
  await kontrol.u.hent('scriptingClick')(5, '#a').catch(() => {});
  assert.equal(kontrol.u.optager.antal('scripting.executeScript'), 2, 'positiv kontrol: uden skift skulle opslag og klik begge naa Chrome');
  const { u } = medFane({}, OPSLAG_SKIFTER_FANE(true));
  await u.hent('scriptingClick')(5, '#a').catch(() => {});
  assert.equal(u.optager.antal('scripting.executeScript'), 1, 'klikket blev sendt til en fane, der var naaet til en udvidelsesside');
});

test('F3: klik-reserven med dialogvagt sender ikke klikket, hvis fanen naar en udvidelsesside mellem opslag og afsendelse', async () => {
  const kontrol = medFane({}, OPSLAG_SKIFTER_FANE(false));
  const k = await kontrol.u.hent('scriptingClickMedDialog')(5, '#a', Date.now() + 5000);
  assert.equal(kontrol.u.optager.antal('scripting.executeScript'), 2, `positiv kontrol: opslag og klik skulle begge naa Chrome: ${JSON.stringify(ren(k)).slice(0, 160)}`);
  const { u } = medFane({}, OPSLAG_SKIFTER_FANE(true));
  const svar = await u.hent('scriptingClickMedDialog')(5, '#a', Date.now() + 5000);
  assert.equal(u.optager.antal('scripting.executeScript'), 1, `klikket blev sendt til en udvidelsesside: ${JSON.stringify(ren(svar)).slice(0, 160)}`);
  assert.notEqual(svar.sendt, true, 'svaret siger, at klikket er sendt');
});

// CAPTCHA-kontrollen lige efter et navigationsbevis (R109/R112): svaret maa ikke vente paa et nyt, ubegraenset faneopslag, saa vagten
// laeser dér den fane, som beviset saa - i et kort vindue, og kun den.
const CAPTCHA_FUND = { result: { value: { found: false, types: [] } } };

test('F3: CAPTCHA-kontrollen efter et navigationsbevis laeser beviset og slaar ikke fanen op igen', async () => {
  const { u } = medFane({}, null, { 'debugger.sendCommand': () => CAPTCHA_FUND });
  const svar = ren(await u.hent('captchaEfterBevis')(5, { id: 5, url: 'https://normal.example/', status: 'complete' }));
  assert.equal(u.optager.antal('debugger.attach'), 1, `positiv kontrol: kontrollen naaede ikke Chrome: ${JSON.stringify(svar).slice(0, 160)}`);
  assert.equal(u.optager.antal('debugger.sendCommand') > 0, true);
  assert.equal(u.optager.antal('tabs.get'), 0, 'vagten slog fanen op igen efter beviset');
});

test('F3: er beviset selv en udvidelsesside, afviser vagten stadig - ogsaa en ventende adresse', async () => {
  for (const bevis of [{ id: 5, url: EGEN }, { id: 5, url: 'https://a.example/', pendingUrl: `chrome-extension:/${ID}/popup.html` }]) {
    const { u } = medFane({}, null, { 'debugger.sendCommand': () => CAPTCHA_FUND });
    const svar = ren(await u.hent('captchaEfterBevis')(5, bevis));
    assert.equal(antalTilChrome(u), 0, `en udvidelsesside som bevis naaede Chrome: ${JSON.stringify(u.optager.kald.map((k) => k.sti))}`);
    assert.match(String(svar.error), /extension page/, JSON.stringify(svar).slice(0, 160));
  }
});

test('F3: beviset gaelder kun, mens kontrollen koerer, og kun kort: bagefter og efter vinduet slaas fanen op igen', async () => {
  let nu = 1_000_000;
  const frigiv = [];
  const { u, faner } = medFane({}, null, { 'debugger.sendCommand': () => new Promise((ok) => frigiv.push(() => ok(CAPTCHA_FUND))) }, () => nu);
  const kontrol = u.hent('captchaEfterBevis')(5, { id: 5, url: 'https://normal.example/', status: 'complete' });
  for (let i = 0; i < 50 && !u.optager.antal('debugger.sendCommand'); i++) await new Promise((r) => setTimeout(r, 5));
  assert.ok(u.optager.antal('debugger.sendCommand') > 0, 'kontrollen naaede ikke til debuggeren');
  // Inden for vinduet laeses beviset (ingen opslag): det er hele pointen.
  const foer = u.optager.antal('tabs.get');
  nu += 100;
  await u.hent('debuggerAttach')(5);
  assert.equal(u.optager.antal('tabs.get'), foer, 'inden for vinduet slog vagten fanen op');
  // Efter vinduet (2 s) gaelder beviset ikke laengere, selv om kontrollen staar endnu: fanen slaas op, og en udvidelsesside afvises.
  nu += 2500;
  faner.get(5).url = EGEN;
  await assert.rejects(() => u.hent('debuggerAttach')(5), (e) => e.egenSide === true, 'et afloebet bevis blev ved med at gaelde');
  assert.ok(u.optager.antal('tabs.get') > foer, 'efter vinduet slog vagten ikke fanen op');
  for (const f of frigiv) f();
  await kontrol;
  // Efter kontrollen er beviset vaek, ogsaa selv om uret ikke er gaaet.
  nu = 1_000_000 + 100;
  const foer2 = u.optager.antal('tabs.get');
  await assert.rejects(() => u.hent('debuggerAttach')(5), (e) => e.egenSide === true, 'beviset gaelder stadig efter kontrollen');
  assert.ok(u.optager.antal('tabs.get') > foer2, 'efter kontrollen slaar vagten fanen op igen');
});

// Selve ruten til Chrome staar ét sted: alle andre veje gaar gennem den. En ny, ubeskyttet vej fanges her.
test('F3: chrome.debugger.attach og chrome.scripting.executeScript kaldes kun inde i vagtens egne funktioner', () => {
  const linjer = bg.split('\n');
  const kode = (l) => !l.trim().startsWith('//');
  const find = (moenster) => linjer.map((l, i) => [l, i]).filter(([l]) => kode(l) && moenster.test(l)).map(([, i]) => i);
  const funktion = (navn) => {
    const fra = linjer.findIndex((l) => l.startsWith(`async function ${navn}(`));
    assert.ok(fra >= 0, `${navn} findes ikke`);
    let til = fra + 1;
    while (til < linjer.length && !linjer[til].startsWith('}')) til++;
    return [fra, til];
  };
  const [aFra, aTil] = funktion('debuggerAttach');
  const [sFra, sTil] = funktion('indsproejt');
  const attach = find(/chrome\.debugger\.attach\(/);
  const script = find(/chrome\.scripting\.executeScript\(/);
  assert.equal(attach.length, 1, `chrome.debugger.attach staar paa ${attach.length} steder`);
  assert.ok(attach[0] > aFra && attach[0] < aTil, 'chrome.debugger.attach staar uden for debuggerAttach');
  assert.equal(script.length, 1, `chrome.scripting.executeScript staar paa ${script.length} steder: ${script.map((i) => i + 1)}`);
  assert.ok(script[0] > sFra && script[0] < sTil, 'chrome.scripting.executeScript staar uden for indsproejt');
  // Vagten er det foerste, der sker i begge funktioner.
  assert.match(linjer.slice(aFra + 1, aFra + 4).join('\n'), /await vagtEgenSide\(tabId\);/, 'debuggerAttach kalder ikke vagten foerst');
  assert.match(linjer.slice(sFra + 1, sFra + 3).join('\n'), /await vagtEgenSide\(options\.target\.tabId\);/, 'indsproejt kalder ikke vagten foerst');
  for (const insertCSS of find(/\.insertCSS\(|\.registerContentScripts\(|\.userScripts\./)) assert.fail(`indsproejtning paa linje ${insertCSS + 1} gaar ikke gennem vagten`);
});

test('F3: udvidelsespakken i mcp-server/extension er en byte-ens kopi af extension/', () => {
  for (const fil of ['background.js', 'offscreen.js', 'popup.js', 'popup.html', 'offscreen.html', 'manifest.json']) {
    assert.ok(readFileSync(join(rod, 'extension', fil)).equals(readFileSync(join(rod, 'mcp-server/extension', fil))), `${fil} er ikke ens i de to mapper`);
  }
});
