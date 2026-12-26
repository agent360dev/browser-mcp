/**
 * getSessionTab - hvilken fane rammer et kald? Koert, ikke grepped.
 *
 * MAALT 22/8: fem mutationer af den her funktion slap igennem hele suiten. Den er
 * det led hvert eneste vaerktoej gaar igennem, saa en fejl her rammer alt paa én gang:
 *   · chrome://-gaten fjernet → vaerktoejer forsoeger at arbejde paa Chromes egne sider
 *   · about:blank-genbruget (FIX-4) fjernet → en ny tom fane pr. laesekald
 *   · FIX-17 fjernet → en doed fane slettes ikke, og sessionen fyldes med spoegelser
 *   · `activate = false` -> `true` → fokus stjaeles fra brugeren ved hvert skaermbillede
 *   · 1.36.1 (Codex round 3): an active chrome:// page skipped the list for EVERY call, so a read created a new
 *     about:blank next to the session's tabs, and at the cap evictOldestTabs closed the oldest working tab
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { caseBlok } from './hjaelp/kildeblok.mjs';

const kilde = readFileSync(new URL('../extension/background.js', import.meta.url), 'utf8');

function udklip(navn) {
  const start = kilde.search(new RegExp(`(async )?function ${navn}\\s*\\(`));
  assert.ok(start > -1, `${navn} findes ikke`);
  let d = 0;
  for (let j = kilde.indexOf('{', start); j < kilde.length; j++) {
    if (kilde[j] === '{') d++;
    else if (kilde[j] === '}' && --d === 0) return kilde.slice(start, j + 1);
  }
  throw new Error(`kunne ikke afgraense ${navn}`);
}

/**
 * @param faner    { id: url } - faner der findes i browseren
 * @param session  { activeTabId, tabIds }
 * @param opretMed the address a navigate sends (getSessionTab's third parameter); omitted = a read or action call
 */
async function vaelg({ faner = {}, session = {}, aktivér = undefined, opretMed = undefined } = {}) {
  const s = { activeTabId: null, tabIds: new Set(), ...session };
  if (Array.isArray(s.tabIds)) s.tabIds = new Set(s.tabIds);
  const log = { oprettet: [], aktiveret: [], tilfoejet: [], lukket: [] };
  let naesteId = 900;

  const chrome = {
    tabs: {
      get: async (id) => { if (!(id in faner)) throw new Error('no tab'); return { id, url: faner[id], windowId: 1 }; },
      create: async ({ url }) => { const id = naesteId++; faner[id] = url; log.oprettet.push(url); return { id, url, windowId: 1 }; },
      update: async (id, o) => { if (o?.active) log.aktiveret.push(id); },
      remove: async (id) => { log.lukket.push(id); delete faner[id]; },
    },
    windows: { get: async () => ({ state: 'normal', focused: true }), update: async () => {} },
  };

  const loft = Number(kilde.match(/const MAX_TABS_PER_SESSION = (\d+);/)?.[1]);
  assert.ok(loft > 0, 'MAX_TABS_PER_SESSION findes ikke');
  const src = [
    // R174: skift af den aktive fane gaar gennem skiftAktiv (afvaebner en armering paa den gamle fane).
    'const armeredeDialoger = new Map(); const afvaebnDialog = () => {};',
    // The real eviction behind addTabToSession: a new tab over the cap closes the oldest one (the rest of addTabToSession,
    // grouping and persisting, does not matter here and is left out).
    `const MAX_TABS_PER_SESSION = ${loft};`,
    udklip('evictOldestTabs'),
    'const addTabToSession = async (p, id) => { const sess = getSession(p); await tilfoej(p, id);' +
      ' if (sess.tabIds.size > MAX_TABS_PER_SESSION) await evictOldestTabs(sess, id); };',
    udklip('skiftAktiv'),
    'const hemmeligTilstandLaest = true; const hemmeligLaast = async () => false;',
    udklip('faneTilListe'),
    udklip('getSessionTab'),
    `return getSessionTab(9877, ${aktivér === undefined ? 'false' : aktivér}, opretMed);`,
  ].join('\n');

  const fn = new Function('chrome', 'getSession', 'tilfoej', 'persistSessions', 'console', 'opretMed',
    `return (async () => { ${src} })()`);
  let tab = null, fejl = null;
  try {
    tab = await fn(
      chrome,
      () => s,
      async (_p, id) => { s.tabIds.add(id); log.tilfoejet.push(id); },
      () => {},
      { log() {}, warn() {} },
      opretMed,
    );
  } catch (e) { fejl = e; }
  // Et kald, der ikke burde fejle, skal stadig vaelte proeven - ikke gemme sig i `fejl`.
  if (fejl && !fejl.ingenAktiv) throw fejl;
  return { tab, fejl, session: s, log, faner };
}

// ── Mutations-verificeret: chrome://-gaten fjernet gav roed.
test('en chrome://-side vaelges ALDRIG som arbejdsfane', async () => {
  const { tab, log } = await vaelg({
    faner: { 11: 'chrome://extensions/' },
    session: { activeTabId: 11, tabIds: [11] },
  });
  assert.ok(!tab.url.startsWith('chrome://'),
    'ingen udvidelse kan koere script paa Chromes egne sider - vaelges en, fejler ' +
    'hvert eneste vaerktoej med "Cannot interact with chrome:// pages"');
  assert.equal(log.oprettet.length, 1, 'der skal laves en brugbar fane i stedet');
});

// ── Mutations-verificeret: blankFallback-grenen fjernet gav roed (FIX-4).
test('vores egen tomme fane genbruges - ikke én ny pr. kald', async () => {
  const foerste = await vaelg({ faner: {}, session: {} });
  assert.equal(foerste.log.oprettet.length, 1, 'foerste kald laver én');

  // Andet kald med samme tilstand: den tomme fane er nu i sessionen.
  const andet = await vaelg({
    faner: { 11: 'about:blank' },
    session: { activeTabId: 11, tabIds: [11] },
  });
  assert.equal(andet.log.oprettet.length, 0,
    'uden genbruget faar brugeren en ny tom fane for HVERT laesekald foer foerste navigate');
  assert.equal(andet.tab.id, 11);
});

// ── Mutations-verificeret: fallback-loekken fjernet gav roed.
//
//    MEN en aerlig note om FIX-17 (at fange id'et FOER activeTabId nulstilles):
//    jeg proevede at mutere den - `const dead = null` - og suiten forblev groen.
//    Det er ikke et hul i testen. Det er fordi FIX-17 ikke har nogen OBSERVERBAR
//    effekt: naar den aktive fane er doed, loeber fallback-loekken lige nedenfor
//    alligevel hen over tabIds, faar samme fejl paa samme id, og sletter den dér.
//    Rettelsen er defensiv redundans, ikke en adfaerdsaendring. Jeg skriver det her
//    frem for at bygge en test der lader som om den maaler noget.
test('en doed aktiv fane ryddes ud af sessionen - og der gaettes ikke paa en anden', async () => {
  const { session, fejl, log } = await vaelg({
    faner: { 22: 'https://example.com/' },     // 11 findes ikke laengere
    session: { activeTabId: 11, tabIds: [11, 22] },
  });
  assert.ok(!session.tabIds.has(11),
    'nulstilles activeTabId FOER id\'et fanges, sletter koden `null` i stedet - ' +
    'og sessionen fyldes langsomt med spoegelsesfaner der taeller mod loftet');
  // 1.33 (privat rapport 3.2): foer faldt kaldet stille tilbage paa fane 22 - og navigate skrev hen over den.
  assert.ok(fejl && fejl.ingenAktiv, 'uden aktiv fane skal kaldet svare, ikke vaelge fane 22 selv');
  assert.equal(session.activeTabId, null, 'ingen anden fane maa goeres aktiv bag kalderens ryg');
  assert.match(fejl.message, /nothing was sent/, 'svaret skal sige, at intet er sendt');
  assert.match(fejl.message, /\b22 "[^"]*" https:\/\/example\.com\//, 'svaret skal liste sessionens faner, saa agenten kan vaelge');
  assert.equal(log.oprettet.length, 0, 'og der oprettes ingen ny fane i stedet');
});

test('uden aktiv fane gaettes der ikke - heller ikke naar sessionen kun har én fane med indhold', async () => {
  const { tab, fejl, session, log } = await vaelg({
    faner: { 33: 'https://example.org/' },
    session: { activeTabId: null, tabIds: [33] },
  });
  // MAALT paa 1.27.1 (privat rapport 3.2): den ene resterende fane var en side, brugeren arbejdede i.
  assert.equal(tab, null);
  assert.ok(fejl && fejl.ingenAktiv);
  assert.equal(session.activeTabId, null);
  assert.equal(log.oprettet.length, 0);
});

test('privat rapport 2.4: er den aktive fane sessionens egen about:blank, bruges DEN - ikke en anden fane', async () => {
  const { tab, session, log } = await vaelg({
    faner: { 11: 'https://example.com/arbejde', 12: 'about:blank' },
    session: { activeTabId: 12, tabIds: [11, 12] },
  });
  assert.equal(tab.id, 12, 'foer tog kaldet fane 11 og skrev hen over den, mens 12 var aktiv');
  assert.equal(session.activeTabId, 12);
  assert.equal(log.oprettet.length, 0);
});

test('R173: uden aktiv fane og med baade en tom fane og en fane med indhold gaettes der heller ikke', async () => {
  // Astra (R173, MAALT): en mutant, der lod den tomme fane vinde over fejlen, overlevede - kombinationen manglede.
  const { tab, fejl, session, log } = await vaelg({
    faner: { 12: 'about:blank', 33: 'https://example.org/arbejde' },
    session: { activeTabId: null, tabIds: [12, 33] },
  });
  assert.equal(tab, null);
  assert.ok(fejl && fejl.ingenAktiv, 'den tomme fane maa ikke skjule, at der er en fane med indhold at vaelge mellem');
  assert.equal(session.activeTabId, null);
  assert.equal(log.oprettet.length, 0);
});

test('uden aktiv fane genbruges en egen tom fane, naar sessionen ikke har andre (FIX-4)', async () => {
  const { tab, fejl, session, log } = await vaelg({
    faner: { 12: 'about:blank' },
    session: { activeTabId: null, tabIds: [12] },
  });
  assert.equal(fejl, null, 'en tom fane har intet, der kan skrives hen over');
  assert.equal(tab.id, 12);
  assert.equal(session.activeTabId, 12);
  assert.equal(log.oprettet.length, 0);
});

test('an active chrome:// page: navigate with an address gets a new tab, never another of the session\'s pages', async () => {
  const { tab, log, fejl } = await vaelg({
    faner: { 11: 'chrome://settings/', 22: 'https://example.com/arbejde' },
    session: { activeTabId: 11, tabIds: [11, 22] },
    opretMed: 'https://example.com/ny',
  });
  assert.equal(fejl, null, 'a navigate with an address writes over nothing: the tab is created WITH the address');
  assert.notEqual(tab.id, 22, 'it used to fall back to tab 22');
  assert.deepEqual(log.oprettet, ['https://example.com/ny'], 'one new tab, created with the address');
  assert.equal(tab.oprettetMedUrl, true, 'navigate must know the address WAS sent');
  assert.deepEqual(log.lukket, [], 'no tab is closed');
});

// ── 1.36.1 (Codex round 3), BLOCKING: an active chrome:// page skipped the list for every call. A read (no address) created a
//    new about:blank next to the session's tabs, and at the cap evictOldestTabs closed the oldest working tab.
test('an active chrome:// page and tabs with content: a call without an address answers with the list, no new tab, none closed', async () => {
  const { tab, fejl, session, log } = await vaelg({
    faner: { 11: 'chrome://history/', 22: 'https://example.com/arbejde', 33: 'https://example.org/andet' },
    session: { activeTabId: 11, tabIds: [11, 22, 33] },
  });
  assert.equal(log.oprettet.length, 0, 'chrome.tabs.create kaldt 0 gange');
  assert.equal(log.lukket.length, 0, 'chrome.tabs.remove kaldt 0 gange');
  assert.equal(tab, null);
  assert.ok(fejl && fejl.ingenAktiv, 'the call must answer with the list, not create a tab next to the content');
  assert.match(fejl.message, /nothing was sent, and no tab was changed/);
  assert.match(fejl.message, /^This session's active tab is a chrome:\/\/ page, which cannot be scripted, so this call did not guess /,
    'the agent must know why there is no tab to use');
  assert.doesNotMatch(fejl.message, /has no active tab|was closed/, 'the active tab exists, so the closed-tab wording is wrong here');
  assert.match(fejl.message, /\b22 "[^"]*" https:\/\/example\.com\/arbejde; 33 "[^"]*" https:\/\/example\.org\/andet/,
    'the answer must list the session\'s tabs with content');
  assert.doesNotMatch(fejl.message, /\b11 "/, 'the chrome:// page is not a tab the call can choose');
  assert.equal(session.activeTabId, 11, 'the session\'s active tab is not changed behind the caller\'s back');
  assert.equal(session.tabIds.size, 3);
});

test('an active chrome:// page and 20 tabs in the session: a read closes no working tab (the cap)', async () => {
  const faner = { 1: 'chrome://history/' };
  const tabIds = [1];
  for (let id = 2; id <= 20; id++) { faner[id] = `https://example.com/arbejde/${id}`; tabIds.push(id); }
  const { fejl, session, log } = await vaelg({ faner, session: { activeTabId: 1, tabIds } });
  assert.equal(log.lukket.length, 0, 'chrome.tabs.remove called 0 times, otherwise the oldest working tab is closed silently');
  assert.equal(log.oprettet.length, 0, 'chrome.tabs.create kaldt 0 gange');
  assert.ok(fejl && fejl.ingenAktiv, 'the call must answer with the list');
  assert.match(fejl.message, /^This session's active tab is a chrome:\/\/ page, which cannot be scripted, so /);
  assert.match(fejl.message, /\(and 9 more\)/, 'the list shows ten tabs and says how many more there are');
  assert.equal(session.tabIds.size, 20, 'the session is unchanged at the cap');
});

test('without an active chrome:// page the error does not mention chrome:// (only in that case)', async () => {
  const { fejl } = await vaelg({
    faner: { 22: 'https://example.com/' },
    session: { activeTabId: null, tabIds: [22] },
  });
  assert.ok(fejl && fejl.ingenAktiv);
  assert.match(fejl.message, /^This session has no active tab \(the tab it worked in was closed, by the agent or the user\), so this call did not guess /);
  assert.doesNotMatch(fejl.message, /chrome:\/\//, 'the chrome:// wording belongs to an active chrome:// page only');
});

// The session's own blank placeholder holds no content and closing nothing: next to an active chrome:// page and tabs with
// content, a call without an address still reuses it (as before). Only the R173 case (no active tab) keeps answering with the list.
test('an active chrome:// page, our own blank tab and tabs with content: the blank tab is reused, nothing is created or closed', async () => {
  const { tab, fejl, session, log } = await vaelg({
    faner: { 11: 'chrome://history/', 12: 'about:blank', 22: 'https://example.com/arbejde' },
    session: { activeTabId: 11, tabIds: [11, 12, 22] },
  });
  assert.equal(fejl, null, 'the blank placeholder can be reused without touching any content');
  assert.equal(tab.id, 12, 'the call runs in the blank tab');
  assert.equal(session.activeTabId, 12, 'and it becomes the active tab');
  assert.equal(log.oprettet.length, 0, 'chrome.tabs.create called 0 times');
  assert.equal(log.lukket.length, 0, 'chrome.tabs.remove called 0 times');
});

// Mutant B7 (Opus round 4): navigate with an address must also reuse the blank tab instead of leaving it behind and creating
// another one, which at the cap would close a working tab. Same session at the cap: chrome:// page + blank tab + 18 content tabs.
test('an active chrome:// page, our own blank tab and 20 tabs: navigate with an address reuses the blank tab, nothing is created or closed', async () => {
  const faner = { 1: 'chrome://history/', 2: 'about:blank' };
  const tabIds = [1, 2];
  for (let id = 3; id <= 20; id++) { faner[id] = `https://example.com/arbejde/${id}`; tabIds.push(id); }
  const { tab, fejl, session, log } = await vaelg({ faner, session: { activeTabId: 1, tabIds }, opretMed: 'https://example.com/ny' });
  assert.equal(log.oprettet.length, 0, 'chrome.tabs.create called 0 times: the blank tab is navigated, no second tab is made');
  assert.equal(log.lukket.length, 0, 'chrome.tabs.remove called 0 times');
  assert.equal(fejl, null);
  assert.equal(tab.id, 2, 'navigate runs in the blank tab');
  assert.notEqual(tab.oprettetMedUrl, true, 'the blank tab was not created with the address, so navigate must send it');
  assert.equal(session.activeTabId, 2);
  assert.equal(session.tabIds.size, 20);
});

// Mutant B5 (Opus round 4): without an active tab (it was closed) navigate with an address gets the list, not a new tab;
// the navigate handler turns that into no-active-tab. Only an active chrome:// page lets an address create a tab.
test('a dead active tab and tabs with content: navigate with an address gets the list, nothing is created', async () => {
  const { tab, fejl, log } = await vaelg({
    faner: { 22: 'https://example.com/arbejde' },
    session: { activeTabId: 11, tabIds: [11, 22] },
    opretMed: 'https://example.com/ny',
  });
  assert.equal(log.oprettet.length, 0, 'chrome.tabs.create called 0 times');
  assert.equal(tab, null);
  assert.ok(fejl && fejl.ingenAktiv, 'the call answers with the list');
  assert.match(fejl.message, /^This session has no active tab /);
});

test('an empty session still gets one placeholder, also when only a chrome:// page is active', async () => {
  const tom = await vaelg({ faner: {}, session: {} });
  assert.equal(tom.fejl, null);
  assert.deepEqual(tom.log.oprettet, ['about:blank'], 'one blank placeholder, no address');
  assert.equal(tom.session.activeTabId, tom.tab.id, 'and it becomes the active tab, so the next call reuses it (FIX-4)');
  assert.deepEqual(tom.log.lukket, []);

  const kunChrome = await vaelg({
    faner: { 11: 'chrome://extensions/' },
    session: { activeTabId: 11, tabIds: [11] },
  });
  assert.equal(kunChrome.fejl, null, 'a chrome:// page is no content to protect');
  assert.deepEqual(kunChrome.log.oprettet, ['about:blank']);
  assert.deepEqual(kunChrome.log.lukket, []);
});

// ── Mutations-verificeret: `activate = false` -> `true` gav roed (allerede daekket i
//    baggrundsdrift.test.mjs, men her maales ADFAERDEN og ikke signaturen).
test('uden et eksplicit oenske aktiveres fanen IKKE', async () => {
  const { log } = await vaelg({
    faner: { 44: 'https://example.net/' },
    session: { activeTabId: 44, tabIds: [44] },
  });
  assert.equal(log.aktiveret.length, 0,
    'screenshot og press_key koerer konstant. Aktiveres fanen, hopper Chrome frem ' +
    'foran brugeren ved hver eneste handling.');
});

test('bedes der eksplicit om det, aktiveres den', async () => {
  const { log } = await vaelg({
    faner: { 44: 'https://example.net/' },
    session: { activeTabId: 44, tabIds: [44] },
    aktivér: true,
  });
  assert.equal(log.aktiveret.length, 1, 'et klik skal kunne bede om fokus');
});

/**
 * switch_tab skal ogsaa goere VINDUET forrest.
 *
 * MAALT 31/8-2026: `chrome.tabs.update(id, {active:true})` alene goer fanen aktiv
 * inde i sit vindue. document.hasFocus() bliver sand - men visibilityState
 * forbliver 'hidden' saa laenge vinduet ligger bagved. Chrome struber timere i
 * skjulte faner, saa Angular-apps (Google Ads, GA4, Search Console) aldrig
 * renderer faerdigt.
 *
 * Konsekvensen var ikke "klik virker ikke". Den var VAERRE: sider blev laest
 * halvt bygget, og der blev draget forkerte konklusioner af dem - bl.a. at tre
 * GA4-ejendomme laa paa en utilgaengelig konto. De laa lige for.
 */
test('switch_tab: goer kun vinduet forrest med bring_to_front, og siger om siden er skjult', () => {
  const i = kilde.indexOf("case 'switch_tab'");
  assert.ok(i > -1, "switch_tab findes");
  // ⛔ Fast antal tegn RAKTE IND I NABO-BLOKKEN (maalt 21/9). caseBlok skaerer ved den aegte graense.
  const blok = caseBlok(kilde, 'switch_tab');

  assert.match(blok, /chrome\.tabs\.update\([^)]*active:\s*true/,
    'fanen skal stadig goeres aktiv');
  // 14/10 (Gustav: «den bliver ved med at tage min computer»): vinduet tages kun frem paa opfordring. Den skjulte side
  // fra 31/8 meldes nu i svaret (visibility), i stedet for at tage brugerens skaerm. Adfaerden proeves i ingen-fane-tyveri.
  assert.match(blok, /if \(foran\) \{[\s\S]*?chrome\.windows\.update\(tab\.windowId, \{ focused: true \}\)/,
    'vinduet maa kun fokuseres naar kalderen bad om bring_to_front');
  assert.match(blok, /visibility: synlighed/, 'svaret skal sige om siden er skjult');
});

test('switch_tab: et vindue der ikke kan fokuseres vaelter ikke kaldet', () => {
  const i = kilde.indexOf("case 'switch_tab'");
  // ⛔ Fast antal tegn RAKTE IND I NABO-BLOKKEN (maalt 21/9). caseBlok skaerer ved den aegte graense.
  const blok = caseBlok(kilde, 'switch_tab');
  // Vinduet kan vaere lukket eller paa et andet Space. Fanen er stadig aktiv,
  // saa kaldet skal lykkes - men svaret skal sige aerligt at synligheden ikke
  // kunne sikres, i stedet for at lade kalderen tro at siden er synlig.
  assert.match(blok, /try\s*\{[\s\S]*chrome\.windows\.update[\s\S]*\}\s*catch/,
    'vinduesfokus skal vaere i try/catch');
  assert.match(blok, /windowFocused/,
    'svaret skal baere om vinduet faktisk blev forrest');
});
