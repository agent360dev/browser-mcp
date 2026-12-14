/**
 * Stoetter-trappen, popuppens del (A1-A4). Planen: ~/.claude/plans/browsermcp-133/STOETTER-TRAPPEN-BMCP-PLAN.md, afsnittene A og «Proever, naar det bygges».
 *
 * Kortene laeser den EKSISTERENDE handlingslog (actionLog, de seneste 50 vaerktoejskald). Der er ingen ny taeller, ingen prik paa ikonet og intet sendes
 * nogen steder; det eneste, der gemmes, er brugerens eget svar (bmcpStoetter). Proeverne koerer den AEGTE popup.js og popup.html mod en lille DOM-attrap
 * og background.js i selen - ikke kun kildeteksten.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { ROD, indlaesUdvidelse, OFFSCREEN_AFSENDER } from './hjaelp/udvidelses-sele.mjs';

const laes = (p) => readFileSync(join(ROD, p), 'utf8');
const klon = (x) => JSON.parse(JSON.stringify(x));
const vent = (ms = 15) => new Promise((ok) => setTimeout(ok, ms));
const DAG = 86400000;
const T0 = Date.UTC(2026, 11, 10, 12, 0, 0);
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/150.0.0.0 Safari/537.36';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/150.0.0.0 Safari/537.36';
const LINUX = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/150.0.0.0 Safari/537.36';
const KORT = ['kortStjerne', 'kortFolg', 'kortMac'];

/** n poster i handlingsloggen, nyeste foerst, den nyeste for `nyest` ms siden (som logAction skriver dem). */
const logAf = (n, nu = T0, nyest = 1000) => Array.from({ length: n }, (_, i) => ({ time: nu - nyest - i * 1000, method: 'navigate', category: 'safe', session: 'Claude 1', color: 'blue' }));

/**
 * Den aegte popup.js i en VM. `lager` er chrome.storage.local og overlever fra aabning til aabning, hvis samme objekt gives igen.
 * Kortene starter skjulte, som i popup.html.
 */
function aabn({ lager = {}, ua = MAC, nu = T0 } = {}) {
  const el = new Map();
  const node = (id) => {
    if (!el.has(id)) {
      const n = { id, value: '', textContent: '', innerHTML: '', className: '', hidden: KORT.includes(id), lyt: {}, klasser: new Map(),
        classList: { toggle(k, til) { n.klasser.set(k, til); } },
        addEventListener(t, fn) { n.lyt[t] = fn; } };
      el.set(id, n);
    }
    return el.get(id);
  };
  const haendelser = [];   // rækkefølgen: «gem» foer «aabn», saa et svar ikke gaar tabt, naar popuppen lukker
  const gemt = [];
  const aabnet = [];
  const badge = [];
  const ctx = {
    nu,
    document: { getElementById: node },
    chrome: {
      runtime: { lastError: null, sendMessage: async (m) => (m.type === 'bmcp_parring'
        ? { ok: true, venter: [], afviste: [], alarmer: [], parret: null, servere: [], nylig: false, vedvarende: true }
        : m.type === 'bmcp_identitet' ? { ok: true, instance: '0123456789abcdef', profile: null } : { ok: true }) },
      storage: {
        local: {
          get: (d, cb) => cb && cb({ ...d, sessions: {}, mcpConnected: false, mcpCount: 0, ...klon(lager) }),
          set: (o, cb) => { Object.assign(lager, klon(o)); gemt.push(Object.keys(o)); haendelser.push(['gem', Object.keys(o)]); cb && cb(); },
        },
        onChanged: { addListener() {} },
      },
      tabs: { get: async () => ({}), create: (o) => { aabnet.push(o.url); haendelser.push(['aabn', o.url]); } },
      action: { setBadgeText: (o) => badge.push(o) },
    },
    navigator: { userAgent: ua, clipboard: { writeText() {} } },
    setTimeout: () => 0,
    Promise, JSON, Object, String, Array, Number, Boolean, Math,
  };
  ctx.Date = class extends Date { static now() { return ctx.nu; } };
  vm.createContext(ctx);
  vm.runInContext(laes('extension/popup.js'), ctx, { filename: 'popup.js' });
  const synlige = () => KORT.filter((k) => node(k).hidden === false);
  const klik = (id) => node(id).lyt.click({ preventDefault() {} });
  return { node, ctx, lager, gemt, aabnet, badge, haendelser, synlige, klik };
}

// ── Kortenes ordlyd og links står i popup.html, ordret som i planen ──────────────────────────────────────────────────────────────

const html = laes('extension/popup.html');
const tekst = (s) => s.replace(/<[^>]+>/g, ' ').replace(/&#9733;/g, '★').replace(/&middot;/g, '·').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const kortHtml = (id) => html.match(new RegExp(`<div class="stoetter-card[^"]*" id="${id}" hidden>([\\s\\S]*?)\\n    </div>`))[1];

// DOM-attrappen i aabn() opretter ethvert id og klikker ogsaa knapper paa skjulte kort, saa den beviser ikke, at en bruger kan trykke paa knappen. Det tjekkes her:
// knappen skal findes paa et kort i popup.html, og kortet skal vaere et af dem, popuppen faktisk viser (hidden === false). aldrigKnap() laeser «Don't ask again» ud af html'en.
const kortMed = (id) => KORT.find((k) => new RegExp(`\\bid="${id}"`).test(kortHtml(k)));
const aldrigKnap = (kort) => kortHtml(kort).match(/<button[^>]*\bid="(\w+)"[^>]*>\s*Don't ask again\s*<\/button>/)?.[1] ?? null;
const klikSynlig = (p, id) => {
  const kort = kortMed(id);
  assert.ok(kort, `#${id} sidder ikke paa noget kort i popup.html`);
  assert.equal(p.node(kort).hidden, false, `#${id} sidder paa ${kort}, som er skjult: brugeren kan ikke trykke paa den`);
  p.klik(id);
};

test('popup.html: A1, A2 og A3 har planens ordlyd, de rigtige links, og alle tre kort starter skjulte', () => {
  assert.equal(tekst(kortHtml('kortStjerne')), "★ Is Browser MCP saving you time? A star on GitHub helps other developers find it. Star on GitHub Not now Don't ask again");
  assert.equal(tekst(kortHtml('kortFolg')), 'Want to hear what we build next? Follow along No thanks');
  assert.equal(tekst(kortHtml('kortMac')), "Control the rest of your Mac too. Computer MCP lets the same agent use your other apps. See it work Not now Don't ask again");
  assert.match(kortHtml('kortStjerne'), /id="stjerneGo" href="https:\/\/github\.com\/agent360dev\/browser-mcp"/);
  assert.match(kortHtml('kortFolg'), /id="folgGo" href="https:\/\/browsermcp\.dev\/follow\/#from-popup"/);
  assert.match(kortHtml('kortMac'), /id="macGo" href="https:\/\/computermcp\.dev\/#recording"/);
  // A2 har kun de to knapper fra planen: ingen «Not now» og ingen «Don't ask again»
  assert.doesNotMatch(kortHtml('kortFolg'), /Not now|Don't ask again/);
  for (const a of html.matchAll(/<a [^>]*href="https?:[^"]*"[^>]*>/g)) assert.match(a[0], /target="_blank" rel="noopener"/, `et eksternt link uden noopener: ${a[0]}`);
});

test('A4: «Missing something? Make a wish» staar i bunden af popuppen og peger paa ønske-skabelonen, som findes', () => {
  assert.equal(tekst(html.match(/<p class="fod" id="fod">([\s\S]*?)<\/p>/)[1]), "Missing something? Make a wish · See what's new");
  assert.match(html, /<a href="https:\/\/github\.com\/agent360dev\/browser-mcp\/issues\/new\?template=wish\.yml"[^>]*>Make a wish<\/a>/);
  assert.ok(existsSync(join(ROD, '.github/ISSUE_TEMPLATE/wish.yml')), 'ønske-skabelonen findes ikke');
  assert.ok(html.indexOf('id="fod"') > html.indexOf('id="clearLog"'), 'linket staar ikke nederst');
  assert.match(html, /<a href="https:\/\/github\.com\/agent360dev\/browser-mcp\/releases"[^>]*>See what's new<\/a>/, '«See what\'s new» peger ikke paa udgivelsessiden paa GitHub');
});

test('hvert id, som popup.js lytter paa eller skifter, findes praecis én gang i popup.html (DOM-attrappen i proeverne kender ikke html\'en)', () => {
  const js = laes('extension/popup.js');
  const blok = js.slice(js.indexOf("const STOETTER_KEY"), js.indexOf('// ── This Chrome profile'));
  const ider = new Set([...blok.matchAll(/stoetter(?:Lyt|Link)\('(\w+)'/g)].map((m) => m[1]));
  for (const m of blok.match(/const STOETTER_KORT = \{([^}]*)\}/)[1].matchAll(/:\s*'(\w+)'/g)) ider.add(m[1]);
  assert.equal(ider.size, 11, `ider i popup.js: ${[...ider]}`);   // 8 knapper/links + 3 kort
  for (const id of ider) assert.equal((html.match(new RegExp(`\\bid="${id}"`, 'g')) || []).length, 1, `id="${id}" skal staa praecis én gang i popup.html`);
});

// ── A1: stjernekortet ────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('A1: kortet staar ved 25 linjer i loggen og ikke foer (og aldrig mere end ét kort ad gangen)', async () => {
  for (const [n, vises] of [[0, false], [1, false], [24, false], [25, true], [26, true], [50, true]]) {
    const p = aabn({ lager: { actionLog: logAf(n) } });
    await vent();
    assert.deepEqual(p.synlige(), vises ? ['kortStjerne'] : [], `${n} linjer i loggen`);
  }
});

test('A1: «Star on GitHub» gemmer svaret FOER repoet aabnes, og kortet skifter til tilmeldingen (A2), ogsaa naar popuppen aabnes igen', async () => {
  const lager = { actionLog: logAf(30) };
  const p = aabn({ lager });
  await vent();
  p.klik('stjerneGo');
  assert.deepEqual(p.haendelser, [['gem', ['bmcpStoetter']], ['aabn', 'https://github.com/agent360dev/browser-mcp']], 'svaret skal gemmes, foer fanen aabnes: popuppen lukker, naar fanen faar fokus');
  assert.deepEqual(p.synlige(), ['kortFolg']);
  assert.equal(lager.bmcpStoetter.stjerne.svar, 'klik');
  const igen = aabn({ lager, nu: T0 + 5 * 60000 });
  await vent();
  assert.deepEqual(igen.synlige(), ['kortFolg'], 'tilmeldingen forsvandt, da popuppen blev aabnet igen');
});

test('A1: «Not now» holder 30 dage - ikke 29, og kortet kommer igen efter 30', async () => {
  const lager = { actionLog: logAf(40) };
  const p = aabn({ lager });
  await vent();
  p.klik('stjerneNu');
  assert.deepEqual(p.synlige(), []);
  for (const [dage, vises] of [[1, false], [29, false], [29.99, false], [30, true], [45, true]]) {
    const nu = T0 + dage * DAG;
    const q = aabn({ lager, nu });
    await vent();
    assert.deepEqual(q.synlige(), vises ? ['kortStjerne'] : [], `${dage} dage efter «Not now»`);
  }
});

test('«Don\'t ask again» fjerner alle tre kort og lader oenske-linket staa - med en knap, brugeren kan trykke paa, og A2 har ingen at trykke paa', async () => {
  // Tilstanden, der viser hvert af de tre kort: 50 nyere poster, Mac, og for A3 baade stjerne og «No thanks» (uden stjernen viser popuppen A1, og den gamle prøve trykkede paa A3-knappen paa det skjulte kort). Kun A1 og A3 har «Don't ask again» (planen giver ikke A2 en):
  // for A2 er der ingen vej, og prøven siger det i stedet for at trykke paa A1-kortets knap, som sidder paa det skjulte kort.
  const tilfaelde = [['A1', {}, 'kortStjerne', 'stjerneAldrig'], ['A2', { stjerne: { svar: 'klik', t: T0 - DAG } }, 'kortFolg', null], ['A3', { stjerne: { svar: 'klik', t: T0 - 2 * DAG }, folg: { svar: 'nej', t: T0 - DAG } }, 'kortMac', 'macAldrig']];
  for (const [fra, tilstand, kort, knap] of tilfaelde) {
    const lager = { actionLog: logAf(50), bmcpStoetter: tilstand };
    const forste = aabn({ lager });
    await vent();
    assert.deepEqual(forste.synlige(), [kort], `${fra}: der skulle vises praecis ét kort, ${kort}`);
    assert.equal(aldrigKnap(kort), knap, `${fra}: ${kort} skal ${knap ? `have «Don't ask again» (#${knap})` : 'ikke have «Don\'t ask again»'} i popup.html`);
    if (knap === null) {
      assert.throws(() => klikSynlig(forste, 'stjerneAldrig'), /skjult/, `${fra}: A1-kortets knap skal vaere uden for rækkevidde, naar A1 er skjult`);
      assert.equal(lager.bmcpStoetter.aldrig, undefined, `${fra}: der blev gemt «aldrig» uden en knap at trykke paa`);
      assert.deepEqual(forste.synlige(), [kort], `${fra}: kortet skal staa`);
      continue;
    }
    klikSynlig(forste, knap);
    assert.deepEqual(forste.synlige(), [], `${fra}: kortet blev staaende efter «Don't ask again»`);
    assert.equal(lager.bmcpStoetter.aldrig, true);
    for (const dage of [0, 31, 400]) {
      const senere = aabn({ lager, nu: T0 + dage * DAG });
      await vent();
      assert.deepEqual(senere.synlige(), [], `${fra}: et kort kom tilbage ${dage} dage efter «Don't ask again»`);
    }
  }
  assert.match(html, /Make a wish/, 'oenske-linket maa blive');
});

// ── A2: tilmeldingen ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('A2: «Follow along» aabner tilmeldingen med #from-popup (efter at svaret er gemt), og kortet er vaek', async () => {
  const lager = { actionLog: logAf(30), bmcpStoetter: { stjerne: { svar: 'klik', t: T0 - 60000 } } };
  const p = aabn({ lager });
  await vent();
  assert.deepEqual(p.synlige(), ['kortFolg']);
  p.klik('folgGo');
  assert.deepEqual(p.haendelser, [['gem', ['bmcpStoetter']], ['aabn', 'https://browsermcp.dev/follow/#from-popup']]);
  assert.deepEqual(p.synlige(), []);
  assert.equal(lager.bmcpStoetter.folg.svar, 'folg');
});

test('A2: «No thanks» fjerner kortet, og stjerne-kortet kommer ikke tilbage', async () => {
  const lager = { actionLog: logAf(30), bmcpStoetter: { stjerne: { svar: 'klik', t: T0 - 60000 } } };
  const p = aabn({ lager });
  await vent();
  p.klik('folgNej');
  assert.deepEqual(p.synlige(), []);
  assert.equal(lager.bmcpStoetter.folg.svar, 'nej');
  const igen = aabn({ lager, nu: T0 + 100 * DAG });
  await vent();
  assert.deepEqual(igen.synlige(), [], 'et kort kom tilbage uden at der var 50 nye handlinger (og uden Mac)');
});

test('A2 -> A3: «No thanks» gemmer sit tidspunkt, og Mac-kortet kommer saa efter 50 NYE linjer - hele vejen fra klikket, ikke fra en forberedt tilstand', async () => {
  const lager = { actionLog: logAf(30), bmcpStoetter: { stjerne: { svar: 'klik', t: T0 - 60000 } } };
  const p = aabn({ lager });
  await vent();
  p.klik('folgNej');
  assert.equal(lager.bmcpStoetter.folg.t, T0, 'tidspunktet for «No thanks» blev ikke gemt');
  const senere = T0 + 2 * DAG;
  for (const [n, vises] of [[49, false], [50, true]]) {
    lager.actionLog = logAf(n, senere);   // alle n linjer er nyere end «No thanks»
    const q = aabn({ lager, nu: senere });
    await vent();
    assert.deepEqual(q.synlige(), vises ? ['kortMac'] : [], `${n} nye linjer efter «No thanks»`);
  }
});

// ── A3: Computer MCP, kun macOS ──────────────────────────────────────────────────────────────────────────────────────────────────

const NEJ = T0 - 10 * DAG;   // «No thanks» blev sagt for 10 dage siden
// A3 kommer kun efter A1 (stjernen er klikket) og A2 («No thanks»), saa det er den tilstand, kortet ses i.
const EFTER_NEJ = { stjerne: { svar: 'klik', t: NEJ - 60000 }, folg: { svar: 'nej', t: NEJ } };
const efterNej = (n, nyesteMs = 1000) => logAf(n, T0, nyesteMs);   // alle poster er yngre end NEJ

test('A3: kun paa macOS, og kun naar ALLE 50 linjer er nyere end «No thanks»', async () => {
  const folg = EFTER_NEJ;
  for (const [navn, ua, log, vises] of [
    ['Mac, 50 nyere linjer', MAC, efterNej(50), true],
    ['Windows, 50 nyere linjer', WINDOWS, efterNej(50), false],
    ['Linux, 50 nyere linjer', LINUX, efterNej(50), false],
    ['Mac, 49 nyere linjer', MAC, efterNej(49), false],
    ['Mac, 25 nyere linjer', MAC, efterNej(25), false],
    ['Mac, 50 linjer, den aeldste er FOER «No thanks»', MAC, [...efterNej(49), { time: NEJ - 1, method: 'navigate' }], false],
    ['Mac, 50 linjer, den aeldste er praecis paa «No thanks»-tidspunktet', MAC, [...efterNej(49), { time: NEJ, method: 'navigate' }], false],
    ['Mac, 50 linjer, den aeldste er 1 ms nyere', MAC, [...efterNej(49), { time: NEJ + 1, method: 'navigate' }], true],
  ]) {
    const p = aabn({ lager: { actionLog: log, bmcpStoetter: folg }, ua });
    await vent();
    assert.deepEqual(p.synlige(), vises ? ['kortMac'] : [], navn);
  }
});

test('A3: vises ikke foer brugeren har sagt «No thanks» (50 linjer, Mac, men intet svar, eller «Follow along»)', async () => {
  for (const [navn, tilstand, forventet] of [
    ['intet svar og ingen stjerne: kun stjernekortet', {}, ['kortStjerne']],
    ['«Follow along»', { stjerne: { svar: 'klik', t: NEJ }, folg: { svar: 'folg', t: NEJ } }, []],
    ['«No thanks»', { stjerne: { svar: 'klik', t: NEJ }, folg: { svar: 'nej', t: NEJ } }, ['kortMac']],
  ]) {
    const p = aabn({ lager: { actionLog: efterNej(50), bmcpStoetter: tilstand } });
    await vent();
    assert.deepEqual(p.synlige(), forventet, navn);
  }
});

test('A3: «See it work» aabner den rigtige optagelse paa computermcp.dev (efter at svaret er gemt), og kortet kommer ikke igen', async () => {
  const lager = { actionLog: efterNej(50), bmcpStoetter: EFTER_NEJ };
  const p = aabn({ lager });
  await vent();
  p.klik('macGo');
  assert.deepEqual(p.haendelser, [['gem', ['bmcpStoetter']], ['aabn', 'https://computermcp.dev/#recording']]);
  assert.deepEqual(p.synlige(), []);
  const igen = aabn({ lager, nu: T0 + 90 * DAG });
  await vent();
  assert.deepEqual(igen.synlige(), []);
});

test('A3: «Not now» holder 30 dage', async () => {
  const lager = { actionLog: efterNej(50), bmcpStoetter: EFTER_NEJ };
  const p = aabn({ lager });
  await vent();
  p.klik('macNu');
  assert.deepEqual(p.synlige(), []);
  for (const [dage, vises] of [[29, false], [30, true]]) {
    const q = aabn({ lager, nu: T0 + dage * DAG, ua: MAC });
    // loggen er blevet ved: samme 50 poster ville ellers vaere for gamle; de er stadig nyere end «No thanks»
    await vent();
    assert.deepEqual(q.synlige(), vises ? ['kortMac'] : [], `${dage} dage`);
  }
});

test('A3: tomt log (Clear log) begynder tællingen forfra: kortet er vaek, til der er 50 nye', async () => {
  const lager = { actionLog: efterNej(50), bmcpStoetter: EFTER_NEJ };
  const p = aabn({ lager });
  await vent();
  assert.deepEqual(p.synlige(), ['kortMac']);
  p.klik('clearLog');
  assert.deepEqual(p.synlige(), [], 'kortet blev staaende, selv om loggen er tom');
});

// ── Ingen ny taeller, ingen prik paa ikonet, intet sendes ────────────────────────────────────────────────────────────────────────

test('ingen ny taeller i chrome.storage: efter 60 kald indeholder lageret kun de nøgler, der var der foer, og loggen staar paa 50', async () => {
  const lager = { sessions: {} };
  const u = indlaesUdvidelse({ svar: {
    'storage.local.get': (arg) => ({ ...(arg && typeof arg === 'object' ? arg : {}), ...klon(lager) }),
    'storage.local.set': (o) => { Object.assign(lager, klon(o)); },
    'tabs.get': (id) => ({ id, url: `https://x.dk/${id}`, active: true }),
  } });
  const send = (method) => new Promise((r) => u.fyr('runtime.onMessage', { type: 'mcp_command', port: 19874, pid: 4242, gen: 'g1', method, params: {} }, OFFSCREEN_AFSENDER, r));
  for (let i = 0; i < 60; i++) await send('list_tabs');
  const skrevet = new Set(u.optager.til('storage.local.set').flatMap((k) => Object.keys(k.args[0])));
  assert.deepEqual([...skrevet].sort(), ['actionLog', 'bmcpInstans'], `udvidelsen skrev nye nøgler: ${[...skrevet]}`);
  assert.deepEqual(Object.keys(lager).sort(), ['actionLog', 'bmcpInstans', 'sessions'], `lageret efter 60 kald: ${Object.keys(lager)}`);
  assert.equal(lager.actionLog.length, 50, 'loggen skal staa paa de seneste 50');
  for (const post of lager.actionLog) assert.deepEqual(Object.keys(post).sort(), ['category', 'color', 'method', 'session', 'time'], 'en post baerer mere end tid, vaerktoej, kategori og session');
  assert.doesNotMatch(JSON.stringify(lager), /stjerne|stoetter|taeller|antal/i);
  // og ingen prik paa ikonet af den grund: de 60 kald satte intet badge (en session uden forbindelse har ikke noget at tælle)
  assert.equal(u.optager.antal('action.setBadgeText'), 0, 'et kald satte en prik paa ikonet');
});

test('popuppen skriver intet, naar den bare aabnes (ingen taeller, ingen «set»), og et svar skriver kun bmcpStoetter', async () => {
  const lager = { actionLog: logAf(50), bmcpStoetter: EFTER_NEJ };
  const p = aabn({ lager });
  await vent();
  assert.deepEqual(p.gemt, [], 'popuppen skrev i lageret, uden at brugeren havde svaret');
  p.klik('macNu');
  assert.deepEqual(p.gemt, [['bmcpStoetter']]);
  assert.deepEqual(Object.keys(lager).sort(), ['actionLog', 'bmcpStoetter']);
});

test('ingen prik paa ikonet og intet sendt nogen steder: popup.js sætter ikke badge og har intet netvaerkskald; popuppen aabnet med 60 linjer sætter intet', async () => {
  const js = laes('extension/popup.js');
  assert.doesNotMatch(js, /setBadge/, 'popup.js sætter et mærke paa ikonet');
  assert.doesNotMatch(js, /\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|new Image\b/, 'popup.js har et netvaerkskald');
  const p = aabn({ lager: { actionLog: logAf(50) } });
  await vent();
  assert.equal(p.badge.length, 0);
  // ikonets mærke betyder allerede II (Stop), PAIR (parring) og ! - ingen af dem maa faa en stjerne ved siden af
  const bg = laes('extension/background.js');
  assert.doesNotMatch(bg, /setBadgeText\(\{\s*text:\s*'[★☆]/);
  assert.doesNotMatch(bg, /bmcpStoetter/, 'baggrunden roerer stoetter-svarene');
});

test('vaelgStoetterKort: den rene funktion er enig med popuppen, og ukendte former i lageret giver intet kort i stedet for en fejl', () => {
  const p = aabn();
  const v = p.ctx.vaelgStoetterKort;
  assert.equal(typeof v, 'function');
  for (const ond of [null, 'x', 7, [], { stjerne: 'klik' }, { folg: { svar: 'nej' } }, { stjerne: { svar: 'klik' }, folg: 5 }]) {
    assert.doesNotThrow(() => v(logAf(50), ond, T0, true), JSON.stringify(ond));
  }
  assert.equal(v(null, {}, T0, true), null);
  assert.equal(v(logAf(25), {}, T0, true), 'stjerne');
  assert.equal(v(logAf(25), { aldrig: true }, T0, true), null);
  assert.equal(v(logAf(25), { aldrig: 'ja' }, T0, true), 'stjerne', 'kun en ægte true betyder «aldrig»');
});

// ── 1.36: stjerne-hintet fra 1.35 (#starHint) og A1 deler ét spoergsmaal ────────────────────────────────────────────────────────────
// Er hintet afvist (starHintDismissed: true), vaelges A1 ikke. A2 og A3 er uaendrede: de kraever et stjerne-klik, som hint-afvisningen ikke giver.
// (Hintets egen side - skjult mens A1 staar, og efter et svar - proeves i popup-star-hint.test.mjs.)

test('A1: er stjerne-hintet afvist (X), vaelges stjernekortet ikke - uanset hvor mange linjer loggen har', async () => {
  for (const n of [25, 26, 30, 50]) {
    const afvist = aabn({ lager: { actionLog: logAf(n), starHintDismissed: true } });
    await vent();
    assert.deepEqual(afvist.synlige(), [], `${n} linjer, hint afvist: A1 skulle ikke staa`);
    // kontrol: samme lager uden afvisningen (og med en udtrykkelig false) viser kortet, saa proeven kan blive roed
    for (const start of [{}, { starHintDismissed: false }]) {
      const ikkeAfvist = aabn({ lager: { actionLog: logAf(n), ...start } });
      await vent();
      assert.deepEqual(ikkeAfvist.synlige(), ['kortStjerne'], `${n} linjer, hint ikke afvist (${JSON.stringify(start)})`);
    }
  }
  // et udloebet «Not now» (31 dage) vilde bringe A1 tilbage - ikke naar hintet er afvist
  const lager = { actionLog: logAf(40, T0 + 31 * DAG), bmcpStoetter: { stjerne: { svar: 'ikke-nu', t: T0 } }, starHintDismissed: true };
  const senere = aabn({ lager, nu: T0 + 31 * DAG });
  await vent();
  assert.deepEqual(senere.synlige(), []);
  lager.starHintDismissed = false;
  const medHint = aabn({ lager, nu: T0 + 31 * DAG });
  await vent();
  assert.deepEqual(medHint.synlige(), ['kortStjerne'], 'kontrol: uden afvisningen kommer A1 igen efter 30 dage');
});

test('afvist hint aendrer ikke A2 og A3: tilmeldingen og Mac-kortet kommer, som de plejer, efter et stjerne-klik', async () => {
  const a2 = aabn({ lager: { actionLog: logAf(30), starHintDismissed: true, bmcpStoetter: { stjerne: { svar: 'klik', t: T0 - 60000 } } } });
  await vent();
  assert.deepEqual(a2.synlige(), ['kortFolg'], 'A2 efter stjerne-klik, hint afvist');
  for (const [ua, kort] of [[MAC, ['kortMac']], [WINDOWS, []]]) {
    const a3 = aabn({ lager: { actionLog: efterNej(50), starHintDismissed: true, bmcpStoetter: EFTER_NEJ }, ua });
    await vent();
    assert.deepEqual(a3.synlige(), kort, 'A3 efter «No thanks», hint afvist');
  }
  // «Don't ask again» og dens svar er uaendret
  const aldrig = aabn({ lager: { actionLog: logAf(50), starHintDismissed: true, bmcpStoetter: { aldrig: true } } });
  await vent();
  assert.deepEqual(aldrig.synlige(), []);
});

test('vaelgStoetterKort: femte parameter (hintAfvist) afviser kun A1 - kun en aegte true, og uden den er alt som foer', () => {
  const v = aabn().ctx.vaelgStoetterKort;
  assert.equal(v(logAf(25), {}, T0, true, true), null, 'afvist hint: ingen A1');
  assert.equal(v(logAf(25), {}, T0, true, false), 'stjerne');
  assert.equal(v(logAf(25), {}, T0, true), 'stjerne', 'uden femte parameter: som foer');
  assert.equal(v(logAf(25), {}, T0, true, 'ja'), 'stjerne', 'kun en aegte true betyder «afvist»');
  assert.equal(v(logAf(25), {}, T0, true, 1), 'stjerne', 'kun en aegte true betyder «afvist»');
  assert.equal(v(logAf(24), {}, T0, true, false), null, 'under 25 linjer: intet kort, som foer');
  assert.equal(v(logAf(30), { stjerne: { svar: 'klik', t: T0 } }, T0, true, true), 'folg', 'A2 er uaendret');
  assert.equal(v(efterNej(50), EFTER_NEJ, T0, true, true), 'mac', 'A3 er uaendret');
  assert.equal(v(efterNej(50), EFTER_NEJ, T0, false, true), null, 'A3 kun paa Mac, som foer');
  assert.equal(v(logAf(30), { stjerne: { svar: 'ikke-nu', t: T0 - 31 * DAG } }, T0, true, true), null, 'udloebet «Not now» og afvist hint: intet');
  assert.equal(v(logAf(30), { stjerne: { svar: 'ikke-nu', t: T0 - 31 * DAG } }, T0, true, false), 'stjerne', 'kontrol uden afvisning');
});
