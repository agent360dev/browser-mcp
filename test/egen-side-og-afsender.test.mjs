/**
 * #188 (del 1): agenten naar aldrig udvidelsens egne sider, og baggrunden tager kun imod fra baggrundsdokumentet.
 *
 * F3 (review af parringen 30/11): navigate afviste kun en adresse, hvis TEKSTEN begyndte med chrome-extension://<id>. En relativ
 * adresse (`popup.html`) loeses af tabs-API'et op til udvidelsens egen side, og `chrome-extension:/<id>/popup.html` (én
 * skraastreg) begynder ikke med de to skraastreger. Et script paa udvidelsens egen side har udvidelsens rettigheder og dens
 * IndexedDB. Vagten afgoer nu paa adressens OPRINDELSE: navigate tager kun en absolut adresse, og foer hver tilkobling af
 * debuggeren og hver indsproejtning laeses BAADE tab.url og tab.pendingUrl.
 *
 * F8: `mcp_command` udfoertes fra enhver afsender i udvidelsen. Nu kun fra udvidelsens eget offscreen.html uden fane, og
 * offscreen.js' egne lyttere (ping, frakobling, profilnavn) tager kun imod fra udvidelsen selv uden fane.
 *
 * Hver proeve her er bevist roed uden den vagt, den holder (se commit-beskeden).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { indlaesUdvidelse, OFFSCREEN_AFSENDER, BAGGRUND_AFSENDER, UDVIDELSES_ID } from './hjaelp/udvidelses-sele.mjs';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const bg = readFileSync(join(rod, 'extension/background.js'), 'utf8');
const ren = (x) => JSON.parse(JSON.stringify(x));
const vent = (ms = 20) => new Promise((ok) => setTimeout(ok, ms));
const P = 9876;
const ID = UDVIDELSES_ID;
const EGEN = `chrome-extension://${ID}/popup.html`;

/** En browser i modellen: faner, en debugger der kan tilsluttes, og alt hvad der sendes optages. */
function browser(startFaner = []) {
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
    'scripting.executeScript': () => [{ result: { found: false, types: [] } }],
    'debugger.attach': ({ tabId }) => { tilsluttet.add(tabId); },
    'debugger.getTargets': () => [...tilsluttet].map((tabId) => ({ tabId, attached: true })),
    'debugger.sendCommand': () => ({ result: { value: 1 } }),
  } });
  return { u, faner, tilsluttet };
}

/** Browser med fane 5 som sessionens aktive fane. */
function medFane(fane) {
  const b = browser([{ id: 5, url: 'https://normal.example/', ...fane }]);
  b.u.hent('sessions').set(P, { tabIds: new Set([5]), activeTabId: 5, groupId: 7, nummer: 1, label: 'Claude 1', color: 'blue' });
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
      for (const sti of ['tabs.create', 'tabs.update', 'windows.create']) {
        assert.equal(u.optager.antal(sti), 0, `${sti} blev kaldt med en udvidelsesside: ${hvad}`);
      }
    }
  }
});

// Positiv kontrol: uden den kunne en vagt, der afviser ALT, bestaa de to proever ovenfor.
test('F3: en absolut adresse naar stadig Chrome - ny fane og eget vindue', async () => {
  for (const url of ['https://example.com/', 'file:///tmp/side.html', 'https://example.com/popup.html']) {
    const a = medFane();
    const ny = ren(await a.u.hent('dispatch')(P, 'navigate', { url, new_tab: true }));
    assert.notEqual(ny.error, 'relative-url', JSON.stringify(ny).slice(0, 160));
    assert.notEqual(ny.error, 'own-extension-page', JSON.stringify(ny).slice(0, 160));
    assert.deepEqual(a.u.optager.til('tabs.create').map((k) => k.args[0].url), [url], `ny fane naaede ikke Chrome med ${url}`);
    const b = medFane();
    await b.u.hent('dispatch')(P, 'navigate', { url, new_tab: true, eget_vindue: true });
    assert.deepEqual(b.u.optager.til('windows.create').map((k) => k.args[0].url), [url], `eget vindue naaede ikke Chrome med ${url}`);
  }
});

test('F3: serverens afvisningsliste kender relative-url, saa klienten ser den som en fejl', () => {
  const srv = readFileSync(join(rod, 'mcp-server/index.js'), 'utf8');
  assert.match(srv, /const NAV_DIALOG_FEJL = new Set\(\[[^\]]*'relative-url'/);
});

// ── 2 · oprindelsesvagten: før hver tilkobling af debuggeren og før hver indsprøjtning ─────────────────────────────────────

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
  await u.hent('eraseAskPrompt')(5, 'a1');
  await u.hent('scriptingClick')(5, '#a').catch(() => {});
  await u.hent('armerTastBevis')(5, 'a').catch(() => {});
  await u.hent('armerHaendelsesBevis')(5, 'mousedown').catch(() => {});
  assert.equal(u.optager.antal('scripting.executeScript'), 0, 'en indsproejtning naaede en udvidelsesside');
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
  for (const insertCSS of find(/\.insertCSS\(/)) assert.fail(`insertCSS paa linje ${insertCSS + 1} gaar ikke gennem vagten`);
});

// ── 3 · afsenderen: mcp_command kun fra udvidelsens eget offscreen-dokument uden fane ──────────────────────────────────────

const send = (u, besked, afsender) => new Promise((ok) => {
  const lytter = u.lyttere.get('runtime.onMessage')[0];
  const r = lytter({ port: P, pid: 4242, gen: 'g1', ...besked }, afsender, ok);
  if (r !== true) ok({ intetSvar: true });   // en lytter, der ikke holder kanalen aaben, svarer ikke senere
});

test('F8: mcp_command fra offscreen-dokumentet udfoeres - ogsaa med forespoergslen paa adressen', async () => {
  for (const url of ['chrome-extension://test/offscreen.html', 'chrome-extension://test/offscreen.html?v=1.35.0&i=0123456789abcdef&porte=1-2&p=arbejde']) {
    const { u } = medFane();
    const svar = ren(await send(u, { type: 'mcp_command', method: 'list_tabs', params: {} }, { id: ID, url }));
    assert.ok(Array.isArray(svar.tabs), `en kommando fra offscreen blev afvist (${url}): ${JSON.stringify(svar).slice(0, 160)}`);
  }
});

const FREMMEDE = {
  'ingen afsender': undefined,
  'tom afsender': {},
  'et andet udvidelses-id': { id: 'en-anden-udvidelse', url: OFFSCREEN_AFSENDER.url },
  'popuppen': { id: ID, url: 'chrome-extension://test/popup.html' },
  'baggrunden selv': BAGGRUND_AFSENDER,
  'offscreen-adressen, men fra en fane': { id: ID, url: OFFSCREEN_AFSENDER.url, tab: { id: 5, url: 'https://normal.example/' } },
  'en indsproejtet funktion i en fane': { id: ID, url: 'https://normal.example/', tab: { id: 5 } },
  'en anden sti paa samme dokumenttype': { id: ID, url: 'chrome-extension://test/offscreen.html.html' },
  'en anden mappe': { id: ID, url: 'chrome-extension://test/ekstra/offscreen.html' },
  'en anden udvidelses offscreen': { id: ID, url: 'chrome-extension://en-anden/offscreen.html' },
  'en webside, der hedder offscreen.html': { id: ID, url: 'https://evil.example/offscreen.html' },
  'ingen adresse': { id: ID },
  'en adresse, der ikke kan laeses': { id: ID, url: 'offscreen.html' },
};

test('F8: mcp_command fra enhver anden afsender afvises, og intet udfoeres', async () => {
  for (const [hvem, afsender] of Object.entries(FREMMEDE)) {
    for (const [metode, params] of [['list_tabs', {}], ['get_cookies', { domain: 'example.com' }], ['navigate', { url: 'https://example.com/', new_tab: true }], ['execute_script', { code: '1' }]]) {
      const { u } = medFane();
      const foer = u.hent('sessions').size;
      const svar = ren(await send(u, { type: 'mcp_command', method: metode, params }, afsender));
      await vent();
      assert.match(String(svar.__error), /refused/, `${hvem}: ${metode} blev ikke afvist: ${JSON.stringify(svar).slice(0, 160)}`);
      for (const sti of ['tabs.create', 'tabs.update', 'cookies.getAll', 'debugger.attach', 'debugger.sendCommand', 'scripting.executeScript', 'tabs.query']) {
        assert.equal(u.optager.antal(sti), 0, `${hvem}: ${metode} naaede ${sti}`);
      }
      assert.equal(u.hent('sessions').size, foer, `${hvem}: ${metode} roerte sessionerne`);
    }
  }
});

// ── 4 · offscreen.js' egne lyttere ──────────────────────────────────────────────────────────────────────────────────────

const OFFSCREEN_ID = 'a'.repeat(32);

/** offscreen.js i en VM (samme model som test/identitet.test.mjs): sokler, lyttere, og det der sendes til baggrunden. */
function bro(search = '?v=1.31.0&i=0123456789abcdef&p=gammel') {
  const sokler = [];
  const lyttere = [];
  function WS(url) {
    const o = { readyState: 0, url, sendt: [], send(d) { o.sendt.push(JSON.parse(d)); }, close() { o.readyState = 3; } };
    sokler.push(o);
    return o;
  }
  WS.CONNECTING = 0; WS.OPEN = 1; WS.CLOSING = 2; WS.CLOSED = 3;
  const ctx = {
    console: { log() {}, warn() {}, error() {} },
    setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
    URLSearchParams, JSON, Promise, Uint8Array, Array, Error, String, Boolean, WeakSet, Map, Set, Object, Number, Date, Math,
    location: { search },
    WebSocket: WS,
    fetch: async () => { throw new Error('ingen server'); },
    crypto: { subtle: { digest: async () => new Uint8Array([1, 2, 3]).buffer } },
    chrome: { runtime: { id: OFFSCREEN_ID, getURL: (f) => 'chrome-extension://x/' + f,
      sendMessage: async () => ({ ok: true }), onMessage: { addListener(fn) { lyttere.push(fn); } } } },
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(readFileSync(join(rod, 'extension/offscreen.js'), 'utf8'), ctx, { filename: 'offscreen.js' });
  const aaben = async (port) => {
    ctx.tryConnect(port);
    const s = sokler.at(-1);
    s.readyState = 1;
    await s.onopen();
    return s;
  };
  // Besked til alle lyttere fra en afsender; svar samles.
  const besked = (msg, afsender) => { const svar = []; for (const fn of lyttere) fn(msg, afsender, (r) => svar.push(r)); return svar; };
  return { ctx, sokler, aaben, besked };
}

const SELV = { id: OFFSCREEN_ID, url: `chrome-extension://${OFFSCREEN_ID}/background.js` };
const IKKE_SELV = {
  'ingen afsender': undefined,
  'tom afsender': {},
  'et andet udvidelses-id': { id: 'en-anden-udvidelse' },
  'en indsproejtet funktion i en fane': { id: OFFSCREEN_ID, tab: { id: 5, url: 'https://normal.example/' } },
};

test('F8: bmcp_ping besvares kun for udvidelsen selv uden fane', async () => {
  const b = bro();
  const svar = b.besked({ type: 'bmcp_ping' }, SELV);
  assert.equal(svar.length, 1, 'hjerteslaget fra baggrunden blev ikke besvaret - broen ville blive revet ned igen og igen');
  assert.equal(svar[0].ok, true);
  for (const [hvem, afsender] of Object.entries(IKKE_SELV)) {
    assert.deepEqual(b.besked({ type: 'bmcp_ping' }, afsender), [], `hjerteslaget blev besvaret for ${hvem}`);
  }
});

test('F8: terminate_mcp_session lukker kun forbindelsen for udvidelsen selv uden fane', async () => {
  for (const [hvem, afsender] of Object.entries(IKKE_SELV)) {
    const b = bro();
    const s = await b.aaben(9876);
    b.besked({ type: 'terminate_mcp_session', port: 9876 }, afsender);
    assert.equal(s.readyState, 1, `en frakobling fra ${hvem} lukkede forbindelsen`);
    assert.equal(s.sendt.filter((m) => m.type === 'terminate').length, 0, `en frakobling fra ${hvem} sendte terminate til serveren`);
  }
  const b = bro();
  const s = await b.aaben(9876);
  b.besked({ type: 'terminate_mcp_session', port: 9876 }, SELV);
  assert.equal(s.readyState, 3, 'positiv kontrol: frakoblingen fra baggrunden lukkede ikke forbindelsen');
  assert.equal(s.sendt.filter((m) => m.type === 'terminate').length, 1);
});

test('F8: bmcp_profil omdoeber kun for udvidelsen selv uden fane', async () => {
  for (const [hvem, afsender] of Object.entries(IKKE_SELV)) {
    const b = bro();
    const s = await b.aaben(9876);
    b.besked({ type: 'bmcp_profil', profile: 'ny-navn' }, afsender);
    assert.equal(s.sendt.filter((m) => m.type === 'hello').length, 1, `et profilnavn fra ${hvem} blev sendt til serveren`);
  }
  const b = bro();
  const s = await b.aaben(9876);
  b.besked({ type: 'bmcp_profil', profile: 'ny-navn' }, SELV);
  const hilsner = s.sendt.filter((m) => m.type === 'hello');
  assert.equal(hilsner.length, 2, 'positiv kontrol: profilnavnet fra baggrunden blev ikke sendt');
  assert.equal(hilsner[1].profile, 'ny-navn');
});
