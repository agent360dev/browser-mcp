/**
 * One-time star hint in the extension popup.
 * It appears only after a successful connection, and dismissal is stored in
 * chrome.storage.local. The link is the only outbound thing, and nothing is fetched.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const LINK = 'https://github.com/agent360dev/browser-mcp?ref=popup';
const TEKST = 'Browser MCP is free and open source. A GitHub star helps others find it.';

test('popuppen viser den aftalte saetning og kun det link', () => {
  const html = readFileSync(join(rod, 'extension/popup.html'), 'utf8');
  const synlig = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, '');
  assert.match(synlig, new RegExp(TEKST.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(html, new RegExp(`href="${LINK.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`));
  assert.match(html, /id="dismissStar"/);
  assert.equal(html.includes('fetch('), false);
  assert.equal(html.includes('google-analytics'), false);
});

// valg.udskudt: lagerets svar parkeres i valg-koen (koe) og slippes af toem(), saa proeverne kan lade de to laesninger blive faerdige i hver sin raekkefoelge.
// valg.ua: navigator.userAgent (Mac-kortet A3 kraever macOS).
function koerPopup(start, valg = {}) {
  const koe = [];
  const store = {
    mcpConnected: false,
    mcpCount: 0,
    sessions: {},
    actionLog: [],
    starHintDismissed: false,
    ...start,
  };
  const skrevet = [];
  const el = new Map();
  const node = (id) => {
    if (!el.has(id)) {
      const n = {
        id,
        value: '',
        textContent: '',
        innerHTML: id === 'profileNote' ? 'standardtekst' : '',
        className: '',
        lyt: {},
        classList: {
          toggle(navn, til) {
            const har = new Set(n.className.split(/\s+/).filter(Boolean));
            if (til) har.add(navn); else har.delete(navn);
            n.className = [...har].join(' ');
          },
          remove(navn) { this.toggle(navn, false); },
        },
        addEventListener(t, fn) { this.lyt[t] = fn; },
      };
      el.set(id, n);
    }
    return el.get(id);
  };
  const ctx = {
    document: { getElementById: node },
    chrome: {
      runtime: {
        lastError: undefined,
        sendMessage: async (m) => (m.type === 'bmcp_identitet'
          ? { ok: true, instance: '0123456789abcdef', profile: '' }
          : { ok: true }),
      },
      storage: {
        local: {
          get(defaults, cb) {
            const svar = () => {
              const ud = { ...defaults };
              for (const k of Object.keys(ud)) if (k in store) ud[k] = store[k];
              cb(ud);
            };
            if (valg.udskudt) koe.push(svar); else svar();
          },
          set(obj, cb) {
            Object.assign(store, obj);
            skrevet.push(obj);
            if (cb) cb();
          },
        },
      },
      tabs: { get: async () => ({}) },
    },
    navigator: { userAgent: valg.ua || '', clipboard: { writeText() {} } },
    setTimeout: () => 0,
    Promise, Date, JSON, Object, String, Array,
  };
  vm.createContext(ctx);
  vm.runInContext(readFileSync(join(rod, 'extension/popup.js'), 'utf8'), ctx, { filename: 'popup.js' });
  // Slipper de parkerede svar i en given raekkefoelge (frem | tilbage | blandet) til koen er tom; et svar kan parkere et nyt.
  const toem = (orden) => {
    let runde = 0;
    while (koe.length) {
      const nu = koe.splice(0);
      const rk = orden === 'tilbage' ? nu.reverse() : orden === 'blandet' ? nu.map((f, i) => [(i * 7 + 3 + runde) % 11, f]).sort((a, b) => a[0] - b[0]).map((x) => x[1]) : nu;
      for (const f of rk) f();
      runde++;
    }
  };
  return { node, store, skrevet, toem };
}

test('hintet vises foerst naar forbindelsen lykkes, og afvisning huskes', () => {
  const kold = koerPopup({ mcpConnected: false });
  assert.equal(kold.node('starHint').className.includes('show'), false, 'vist foer foerste forbindelse');

  const forbundet = koerPopup({ mcpConnected: true, mcpCount: 1 });
  assert.equal(forbundet.node('starHint').className.includes('show'), true);
  forbundet.node('dismissStar').lyt.click();
  assert.equal(forbundet.store.starHintDismissed, true);
  assert.equal(JSON.stringify(forbundet.skrevet), JSON.stringify([{ starHintDismissed: true }]));
  assert.equal(forbundet.node('starHint').className.includes('show'), false);

  const igen = koerPopup({ mcpConnected: true, mcpCount: 1, starHintDismissed: true });
  assert.equal(igen.node('starHint').className.includes('show'), false, 'vist igen efter afvisning');
  assert.equal(igen.skrevet.length, 0, 'en afvist hint maa ikke skrive noget');
});

test('popup.js henter ikke hintet nogen steder fra', () => {
  const js = readFileSync(join(rod, 'extension/popup.js'), 'utf8');
  assert.match(js, /starHintDismissed/);
  const kode = js.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  assert.equal(/\bfetch\s*\(|XMLHttpRequest|sendBeacon|google-analytics/.test(kode), false);
});

// ── 1.36: ét stjerne-spoergsmaal ad gangen ───────────────────────────────────────────────────────────────────────────────────────
// #starHint (1.35) og stjernekortet A1 (stoetter-trappen, kortStjerne) spoerger begge om stjernen. Reglen:
//   1. mens A1 er det valgte kort, er hintet skjult;
//   2. har brugeren svaret paa A1 (stjerne.svar sat, eller aldrig: true), forbliver hintet skjult;
//   3. har brugeren afvist hintet (starHintDismissed), vaelges A1 ikke (kortets side af reglen proeves i stoetter-kort.test.mjs).
const KORT = ['kortStjerne', 'kortFolg', 'kortOenske', 'kortMac'];
const DAG = 86400000;
const logAf = (n) => Array.from({ length: n }, (_, i) => ({ time: Date.now() - 1000 - i * 1000, method: 'navigate', category: 'safe', session: 'Claude 1', color: 'blue' }));
const hintVist = (p) => p.node('starHint').className.includes('show');
const kortVist = (p) => KORT.filter((k) => p.node(k).hidden === false);
/** Et lager, hvor serveren er forbundet og handlingsloggen har n linjer; `stoetter` er brugerens svar (bmcpStoetter). */
const lager = (n, stoetter, ekstra = {}) => ({ mcpConnected: true, mcpCount: 1, actionLog: logAf(n), ...(stoetter === undefined ? {} : { bmcpStoetter: stoetter }), ...ekstra });

test('uaendret: forbundet og under 25 linjer i loggen viser hintet og intet kort; ikke forbundet viser aldrig hintet', () => {
  for (const n of [0, 1, 24]) {
    const p = koerPopup(lager(n));
    assert.equal(hintVist(p), true, `${n} linjer, forbundet: hintet skulle staa`);
    assert.deepEqual(kortVist(p), [], `${n} linjer: der skulle ikke vaere noget kort`);
  }
  for (const [n, kort] of [[10, []], [25, ['kortStjerne']], [50, ['kortStjerne']]]) {
    const p = koerPopup(lager(n, undefined, { mcpConnected: false, mcpCount: 0 }));
    assert.equal(hintVist(p), false, `${n} linjer, ikke forbundet: hintet maa ikke staa`);
    assert.deepEqual(kortVist(p), kort, `${n} linjer, ikke forbundet`);
  }
});

test('regel 1: mens stjernekortet (A1) er det valgte kort, er hintet skjult - fra 25 linjer og opefter', () => {
  for (const n of [25, 26, 30, 50]) {
    const p = koerPopup(lager(n));
    assert.deepEqual(kortVist(p), ['kortStjerne'], `${n} linjer: A1 skulle staa`);
    assert.equal(hintVist(p), false, `${n} linjer: hintet og A1 stod begge, to stjerne-spoergsmaal paa én gang`);
  }
  // graensen: 24 linjer er hintet, 25 er kortet - aldrig begge og aldrig ingen af dem
  assert.equal(hintVist(koerPopup(lager(24))), true);
  assert.equal(hintVist(koerPopup(lager(25))), false);
});

test('regel 2: et svar paa A1 (klik, ikke-nu, andre svar, aldrig) holder hintet skjult - ogsaa naar A1 ikke staar (mere)', () => {
  const nu = Date.now();
  const tilfaelde = [
    // [navn, bmcpStoetter, kort der staar ved 30 linjer]
    ['klik', { stjerne: { svar: 'klik', t: nu - DAG } }, ['kortFolg']],
    ['klik og saa «Follow along»', { stjerne: { svar: 'klik', t: nu - 2 * DAG }, folg: { svar: 'folg', t: nu - DAG } }, []],
    ['klik og saa «No thanks»', { stjerne: { svar: 'klik', t: nu - 2 * DAG }, folg: { svar: 'nej', t: nu - DAG } }, []],
    ['ikke-nu for en dag siden', { stjerne: { svar: 'ikke-nu', t: nu - DAG } }, []],
    ['ikke-nu for 29 dage siden', { stjerne: { svar: 'ikke-nu', t: nu - 29 * DAG } }, []],
    ['ikke-nu for 31 dage siden (A1 er kommet igen)', { stjerne: { svar: 'ikke-nu', t: nu - 31 * DAG } }, ['kortStjerne']],
    ['«nej»-svar paa stjernen', { stjerne: { svar: 'nej', t: nu - DAG } }, ['kortStjerne']],
    ['et svar, der ikke er et af de kendte', { stjerne: { svar: 'maaske', t: nu - DAG } }, ['kortStjerne']],
    ['«Don\'t ask again» (aldrig)', { aldrig: true }, []],
    ['aldrig oven i et ikke-nu', { stjerne: { svar: 'ikke-nu', t: nu - 40 * DAG }, aldrig: true }, []],
  ];
  for (const [navn, stoetter, kortVed30] of tilfaelde) {
    for (const n of [5, 30]) {
      const p = koerPopup(lager(n, stoetter));
      assert.equal(hintVist(p), false, `${navn}, ${n} linjer: hintet kom tilbage efter et svar paa stjerne-spoergsmaalet`);
      if (n === 30) assert.deepEqual(kortVist(p), kortVed30, `${navn}: kortet ved 30 linjer`);
    }
  }
  // kontrol: noget, der IKKE er et svar paa A1, aendrer ikke hintet
  for (const [navn, stoetter] of [['ingen svar', {}], ['stjerne uden svar', { stjerne: { t: nu } }], ['aldrig, der ikke er sandt', { aldrig: 'ja' }], ['stjerne er ikke et objekt', { stjerne: 'klik' }]]) {
    assert.equal(hintVist(koerPopup(lager(5, stoetter))), true, `${navn}: hintet skulle staa (A1 er ikke besvaret, og der er under 25 linjer)`);
  }
});

test('regel 2, levende: at svare paa A1 i popuppen (Not now, Don\'t ask again, Star on GitHub) lader hintet blive skjult', () => {
  for (const knap of ['stjerneNu', 'stjerneAldrig', 'stjerneGo']) {
    const p = koerPopup(lager(30));
    assert.equal(hintVist(p), false);
    assert.deepEqual(kortVist(p), ['kortStjerne']);
    p.node(knap).lyt.click({ preventDefault() {} });
    assert.equal(hintVist(p), false, `${knap}: hintet dukkede op efter svaret`);
    assert.notDeepEqual(kortVist(p), ['kortStjerne'], `${knap}: A1 blev staaende`);
    // og en ny aabning af popuppen med det gemte svar ser det samme
    const igen = koerPopup(p.store);
    assert.equal(hintVist(igen), false, `${knap}: hintet kom igen, naar popuppen blev aabnet paany`);
  }
});

test('tom log (Clear log): hintet og kortet er det samme som ved en ny aabning - aldrig begge og aldrig et gammelt billede', () => {
  const p = koerPopup(lager(30));
  assert.deepEqual([hintVist(p), kortVist(p)], [false, ['kortStjerne']]);
  p.node('clearLog').lyt.click();
  const ny = koerPopup(p.store);
  assert.deepEqual([hintVist(p), kortVist(p)], [hintVist(ny), kortVist(ny)], 'popuppen viser noget andet live end ved en ny aabning');
  assert.deepEqual([hintVist(p), kortVist(p)], [true, []], 'uden 25 linjer er A1 vaek, og saa er hintet tilbage');
});

test('regel 3 set fra hintet: afvist hint (X) bliver skjult, og A1 kommer heller ikke senere - kun ét X, intet andet skrevet', () => {
  const p = koerPopup(lager(10));
  assert.equal(hintVist(p), true);
  p.node('dismissStar').lyt.click();
  assert.equal(hintVist(p), false);
  assert.equal(JSON.stringify(p.skrevet), JSON.stringify([{ starHintDismissed: true }]), 'X skal kun gemme starHintDismissed');
  for (const n of [25, 30, 50]) {
    const igen = koerPopup(lager(n, undefined, { starHintDismissed: true }));
    assert.equal(hintVist(igen), false, `${n} linjer efter X: hintet kom igen`);
    assert.deepEqual(kortVist(igen), [], `${n} linjer efter X: stjernekortet kom i stedet - samme spoergsmaal to gange`);
    assert.equal(igen.skrevet.length, 0, 'popuppen skrev noget ved aabning');
  }
});

test('raekkefoelgen mellem de to laesninger af lageret er ligegyldig: hint og kort ender ens, hvad enten statuslaesningen eller kortlaesningen bliver faerdig sidst', () => {
  const nu = Date.now();
  const scenarier = [
    ['forbundet, 30 linjer, intet svar', lager(30)],
    ['forbundet, 10 linjer, intet svar', lager(10)],
    ['forbundet, 30 linjer, ikke-nu', lager(30, { stjerne: { svar: 'ikke-nu', t: nu - DAG } })],
    ['forbundet, 10 linjer, klik', lager(10, { stjerne: { svar: 'klik', t: nu - DAG } })],
    ['forbundet, 30 linjer, aldrig', lager(30, { aldrig: true })],
    ['forbundet, 30 linjer, hint afvist', lager(30, undefined, { starHintDismissed: true })],
    ['ikke forbundet, 30 linjer', lager(30, undefined, { mcpConnected: false, mcpCount: 0 })],
  ];
  for (const [navn, start] of scenarier) {
    const facit = koerPopup(start);   // lagerets svar kommer i samme taek som kaldet
    for (const orden of ['frem', 'tilbage', 'blandet']) {
      const p = koerPopup(start, { udskudt: true });
      assert.equal(hintVist(p), false, `${navn}: intet maa vaere malet, foer lageret har svaret`);
      p.toem(orden);
      assert.equal(hintVist(p), hintVist(facit), `${navn}, ${orden}: hintet`);
      assert.deepEqual(kortVist(p), kortVist(facit), `${navn}, ${orden}: kortene`);
    }
  }
});

test('popuppen vaelter ikke, naar lagerets svar kommer i samme taek som kaldet (konstanterne staar foer det foerste kald), og alle tre taerskler er i brug', () => {
  const nu = Date.now();
  const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/150.0.0.0 Safari/537.36';
  const NEJ = nu - 10 * DAG;
  for (const [navn, start] of [
    ['25-linjers-taerskel', lager(30)],
    ['30-dages-taerskel', lager(30, { stjerne: { svar: 'ikke-nu', t: nu - DAG } })],
    ['50-linjers-taerskel (Mac)', lager(50, { stjerne: { svar: 'klik', t: NEJ - 60000 }, folg: { svar: 'nej', t: NEJ } })],
  ]) {
    let p;
    assert.doesNotThrow(() => { p = koerPopup(start, { ua: MAC }); }, navn);
    assert.equal(hintVist(p), false, navn);
  }
  assert.deepEqual(kortVist(koerPopup(lager(50, { stjerne: { svar: 'klik', t: NEJ - 60000 }, folg: { svar: 'nej', t: NEJ }, oenske: { svar: 'klik', t: NEJ } }), { ua: MAC })), ['kortMac']);
});
