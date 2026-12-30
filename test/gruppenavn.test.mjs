/**
 * #91 (1.35): agenten kan give sin fanegruppe et navn (og en farve), og navnet holder ved en genstart.
 *
 * Foer 1.35 fik gruppen titlen `Claude N`, da sessionen blev oprettet, og igen ved hver gendannelse efter en genstart af service
 * workeren (restoreSessions byggede altid `Claude ${nummer}`). En omdoebning i Chrome holdt derfor ikke, og intet vaerktoej kunne
 * aendre navnet. Med flere agenter i gang kunne brugeren ikke se, hvilken gruppe der hoerte til hvilken opgave.
 * Nu: browser_set_group_label({ label, color? }) saetter sessionens navn og farve, opdaterer gruppen, hvis den findes, og gemmer
 * et maerke, saa gendannelsen beholder navnet. Et tomt navn giver `Claude N` tilbage. Standardnavne gendannes som foer (22/8).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';

test('1.36 content, released as 1.37: each of the four requests has one changelog paragraph linked to its regression tests', async () => {
  const { readFileSync } = await import('node:fs');
  const changelog = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
  // 1.36 is never released: its changelog section is merged into 1.37.0.
  const release = changelog.split(/^## 1\.37\.0\b/m)[1]?.split(/^## /m)[0];
  assert.ok(release, 'The 1.37 changelog section is missing');
  for (const [request, files] of [
    ['Tab groups are named after the program that drives them.', ['gruppenavn', 'klient-gennem-broen']],
    ['A welcome page, and up to three cards in the popup.', ['velkomst-aabning', 'stoetter-kort', 'popup-star-hint']],
    ['The server tells the agent it is not browsermcp.io.', ['ikke-browsermcp-io']],
  ]) {
    const paragraphs = release.split(/\n\s*\n/).filter((p) => p.trim().startsWith(`**${request}**`));
    assert.equal(paragraphs.length, 1, `"${request}" needs exactly one changelog paragraph`);
    for (const file of files) {
      assert.ok(paragraphs[0].includes(`](test/${file}.test.mjs)`), `"${request}" must link to ${file}.test.mjs`);
    }
  }
  // The changelog is public: no codes from our own plan ("F14: ...") in front of a point.
  assert.doesNotMatch(release, /^- \*\*[A-Z]\d{1,2}: /m, 'an internal plan code stands in the public changelog');
});

function sele(groupId = 5) {
  const u = indlaesUdvidelse({ svar: {
    'tabs.get': (id) => ({ id, url: `https://fane${id}.example`, windowId: 1 }),
    'tabs.query': [], 'tabs.group': 5, 'tabGroups.update': {}, 'tabGroups.get': { id: 5 },
  } });
  u.hent('sessions').set(9876, { tabIds: new Set([1]), activeTabId: 1, groupId, nummer: 1, label: 'Claude 1', color: 'blue', windowId: 1 });
  return u;
}
const saet = (u, params) => u.hent('dispatch')(9876, 'set_group_label', params);

test('navnet og farven saettes paa sessionen og paa gruppen i Chrome', async () => {
  const u = sele();
  const r = await saet(u, { label: 'SARS tax - Scarlett', color: 'green' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.label, 'SARS tax - Scarlett');
  const s = u.hent('sessions').get(9876);
  assert.equal(s.label, 'SARS tax - Scarlett');
  assert.equal(s.color, 'green');
  const k = u.optager.sidste('tabGroups.update');
  assert.ok(k, 'gruppen i Chrome blev ikke opdateret');
  assert.equal(k.args[0], 5);
  assert.equal(k.args[1].title, 'SARS tax - Scarlett');
  assert.equal(k.args[1].color, 'green');
});

test('navnet renses for styretegn, trimmes og afkortes til 30 tegn', async () => {
  const u = sele();
  const r = await saet(u, { label: '  Opgave\u0007 med\nlinjeskift og et meget langt navn der fortsaetter  ' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(!/[\u0000-\u001f\u007f]/.test(r.label), `styretegn i navnet: ${JSON.stringify(r.label)}`);
  assert.ok(r.label.length <= 30, `navnet er ${r.label.length} tegn`);
  assert.equal(r.label, r.label.trim());
  assert.ok(r.label.startsWith('Opgave'));
});

test('en ukendt farve afvises, og intet aendres', async () => {
  const u = sele();
  const r = await saet(u, { label: 'X', color: 'magenta' });
  assert.equal(r.error, 'bad-color', JSON.stringify(r));
  assert.ok(Array.from(r.colors).includes('green'), 'svaret naevner ikke de farver Chrome kender');
  const s = u.hent('sessions').get(9876);
  assert.equal(s.label, 'Claude 1');
  assert.equal(s.color, 'blue');
  assert.equal(u.optager.sidste('tabGroups.update'), undefined, 'gruppen blev opdateret trods afvisningen');
});

test('et tomt navn giver standardnavnet og -farven tilbage', async () => {
  const u = sele();
  await saet(u, { label: 'Min opgave', color: 'red' });
  const r = await saet(u, { label: '' });
  assert.equal(r.ok, true, JSON.stringify(r));
  const s = u.hent('sessions').get(9876);
  assert.equal(s.label, 'Claude 1');
  assert.equal(s.color, 'blue');
  assert.equal(s.egetNavn, false);
});

test('uden en gruppe endnu gemmes navnet og bruges, naar gruppen oprettes', async () => {
  const u = sele(null);
  const r = await saet(u, { label: 'Fakturaer' });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.applied, false, 'svaret siger at gruppen blev opdateret, foer den findes');
  assert.equal(u.hent('sessions').get(9876).label, 'Fakturaer');
});

test('et eget navn holder ved en genstart - et standardnavn gendannes som foer', async () => {
  const u = sele();
  await saet(u, { label: 'Fakturaer', color: 'cyan' });
  u.hent('persistSessions')();
  const gemt = u.optager.sidste('storage.local.set').args[0].sessions['9876'];
  assert.equal(gemt.egetNavn, true, 'maerket for et eget navn blev ikke gemt');
  const v = indlaesUdvidelse({ svar: { 'storage.local.get': { sessions: { 9876: gemt, 9877: { ...gemt, label: 'Gammelt', egetNavn: false, nummer: 1 } } }, 'tabs.get': (id) => ({ id, url: 'https://x' }) } });
  await v.hent('restoreSessions')();
  assert.equal(v.hent('sessions').get(9876).label, 'Fakturaer', 'det egne navn blev skrevet om ved gendannelsen');
  assert.equal(v.hent('sessions').get(9876).color, 'cyan');
  assert.match(v.hent('sessions').get(9877).label, /^Claude \d+$/, 'et standardnavn blev gendannet ordret fra lageret (22/8-fejlen)');
});

// R186 (Opus): navnet holdt kun, fordi prøven selv gemte og kun genstartede én gang. Her gemmer vaerktoejet selv, en fane lukkes,
// mens workeren sover (raa hydrering), og der genstartes to gange.
function husk(lager) {
  return {
    'storage.local.get': (arg) => Object.fromEntries(Object.entries(arg || {}).map(([k, v]) => [k, k in lager ? structuredClone(lager[k]) : v])),
    'storage.local.set': (o) => { Object.assign(lager, structuredClone(o)); },
    'tabs.get': (id) => ({ id, url: `https://fane${id}.example`, windowId: 1 }), 'tabs.query': [], 'tabs.group': 5, 'tabGroups.update': {},
  };
}
test('navnet holder over to genstarter og over en fane, mennesket lukker mens workeren sover', async () => {
  const lager = {};
  const u = indlaesUdvidelse({ svar: husk(lager) });
  u.hent('sessions').set(9876, { tabIds: new Set([1, 2]), activeTabId: 1, groupId: 5, nummer: 1, label: 'Claude 1', color: 'blue', pid: 111, faneGen: new Map() });
  await saet(u, { label: 'Fakturaer', color: 'cyan' });   // ingen persistSessions() her: vaerktoejet skal selv gemme
  const v = indlaesUdvidelse({ svar: husk(lager) });
  await v.fyr('tabs.onRemoved', 2);
  await new Promise((r) => setTimeout(r, 20));
  await v.hent('restoreSessions')();
  v.hent('persistSessions')();
  const w = indlaesUdvidelse({ svar: husk(lager) });
  await w.hent('restoreSessions')();
  const s = w.hent('sessions').get(9876);
  assert.equal(s?.label, 'Fakturaer'); assert.equal(s?.color, 'cyan');
});

test('formattegn forsvinder, styretegn bliver mellemrum, og der klippes efter tegn - aldrig midt i en emoji', async () => {
  const u = sele();
  const r = await saet(u, { label: 'a\u202eb\u2066c\u200bd\u0085e\u009bf\u061cg' });
  assert.equal(r.label, 'abcd e fg', JSON.stringify(r.label));
  const r2 = await saet(u, { label: 'x'.repeat(29) + '\u{1F4C4}' });
  assert.equal(Array.from(r2.label).length, 30);
  assert.ok(r2.label.isWellFormed(), 'et ensomt surrogat blev sendt til Chrome');
});

test('et eget navn maa ikke ligne en anden sessions standardnavn - intet aendres', async () => {
  const u = sele();
  const r = await saet(u, { label: 'Claude 2' });
  assert.equal(r.ok, false); assert.equal(r.error, 'reserved-label', JSON.stringify(r));
  assert.equal(u.hent('sessions').get(9876).label, 'Claude 1');
  assert.equal(u.optager.sidste('tabGroups.update'), undefined, 'gruppen blev omdoebt trods afvisningen');
  const egen = await saet(u, { label: 'Claude 1' });
  assert.equal(egen.ok, true, 'sessionens eget standardnavn blev afvist');
});

test('et tomt navn giver standardfarven tilbage, ogsaa naar der er bedt om en farve', async () => {
  const u = sele();
  await saet(u, { label: '', color: 'red' });
  assert.equal(u.hent('sessions').get(9876).color, 'blue');
});

test('en ukendt farve svarer ok:false', async () => {
  const u = sele();
  assert.equal((await saet(u, { label: 'X', color: 'magenta' })).ok, false);
});

// R187: sessionens eget «Claude N» blev gemt som EGET navn og gendannet ordret - ogsaa efter en omnummerering.
test('sessionens eget «Claude N» gemmes som standardnavn - ellers hedder to grupper det samme efter en omnummerering', async () => {
  const lager = {};
  const u = indlaesUdvidelse({ svar: husk(lager) });
  u.hent('sessions').set(9876, { tabIds: new Set([1, 2]), activeTabId: 1, groupId: 5, nummer: 1, label: 'Claude 1', color: 'blue', pid: 111, faneGen: new Map() });
  assert.equal((await saet(u, { label: 'claude 1' })).ok, true);
  const v = indlaesUdvidelse({ svar: husk(lager) });
  await v.fyr('tabs.onRemoved', 2);              // mennesket lukker en fane, mens workeren sover (raa hydrering)
  await new Promise((r) => setTimeout(r, 20));
  await v.hent('restoreSessions')();             // giver i dag sessionen nummer 2 (foerstaaende P1)
  v.hent('getSession')(9877, 222);               // en ny chat faar Claude 1
  const [a, b] = [9876, 9877].map((p) => v.hent('sessions').get(p));
  assert.notEqual(a.label.replace(/\s+/g, '').toLowerCase(), b.label.replace(/\s+/g, '').toLowerCase(), `${a.label}/${a.color} og ${b.label}/${b.color}`);
});

// The raw hydration put the session in the map first, and restoreSessions then counted the session's own number as taken by somebody else.
for (const [navn, fyr] of [['closes a tab', (v) => v.fyr('tabs.onRemoved', 2)], ['drags a tab out in Opera', (v) => v.fyr('tabs.onUpdated', 2, { groupId: -1 }, { id: 2 })]]) {
  test(`the person ${navn} while the worker sleeps: the session keeps its number, name and colour`, async () => {
    const gemt = { tabIds: [1, 2, 3], activeTabId: 1, groupId: 5, color: 'blue', label: 'Claude 1', egetNavn: false, nummer: 1, pid: 111 };
    const lager = { sessions: { 9876: gemt, 9877: { ...gemt, tabIds: [4], activeTabId: 4, groupId: 6, color: 'green', label: 'Claude 2', nummer: 2, pid: 222 } },
      bmcpUdenGruppe: { enlig: true, faner: [[1, 1], [2, 1], [3, 1]] } };
    const v = indlaesUdvidelse({ svar: { ...husk(lager), 'storage.session.get': husk(lager)['storage.local.get'], 'storage.session.set': husk(lager)['storage.local.set'] } });
    await fyr(v);
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(v.hent('sessions').has(9876), 'the premise: hydrated before the restore');
    await v.hent('restoreSessions')();
    assert.deepEqual([9876, 9877].map((p) => { const s = v.hent('sessions').get(p); return [s.label, s.nummer, s.color]; }), [['Claude 1', 1, 'blue'], ['Claude 2', 2, 'green']]);
  });
}

test('et ensomt surrogat i selve navnet sendes ikke til Chrome', async () => {
  const r = await saet(sele(), { label: 'Faktura \ud83d' });
  assert.ok(r.label.isWellFormed(), JSON.stringify(r.label));
});

// ── 1.36: gruppen hedder efter programmet, der styrer sessionen ─────────────────
// Gustav 7/12: «vi burde også opdaterer tab navnene afhægngi af om claude / codex / kimi / agent mv». Serveren laeser programmets
// navn i MCP-haandtrykket og sender ét ord med hver kommando; udvidelsen saetter det foran nummeret. En server foer 1.36 sender
// intet ord, og saa skal alt hedde som foer («Claude N») - butikken faar udvidelsen foer npm faar serveren (CLAUDE.md regel 10).
test('1.36: en ny session hedder efter programmet; uden ord (server foer 1.36) hedder den «Claude N» som foer', () => {
  const u = sele();
  assert.equal(u.hent('getSession')(9877, 222, null, false, 'Codex').label, 'Codex 2');
  assert.equal(u.hent('getSession')(9878, 333, null, false, undefined).label, 'Claude 3', 'en server foer 1.36 giver ikke laengere «Claude N»');
  assert.equal(u.hent('getSession')(9879, 444, null, false, 'Kimi').label, 'Kimi 4');
});

test('1.36: kun ord fra listen bliver til et navn - en fremmed tekst giver «Agent N»', () => {
  const u = sele();
  assert.equal(u.hent('getSession')(9877, 222, null, false, 'Claude 1 <script>').label, 'Agent 2', 'programmet kunne skrive sin egen tekst paa gruppen');
  assert.equal(u.hent('getSession')(9878, 333, null, false, 'codex').label, 'Agent 3', 'smaa bogstaver er ikke et af serverens ord');
});

test('1.36: en session uden programmets navn faar det med foerste kommando - et eget navn roeres ikke', async () => {
  const u = sele();
  u.hent('getSession')(9876, 111, null, false, 'Codex');
  const s = u.hent('sessions').get(9876);
  assert.equal(s.label, 'Codex 1');
  await new Promise((r) => setTimeout(r, 0));
  const k = u.optager.sidste('tabGroups.update');
  assert.ok(k, 'gruppen i Chrome fik ikke det nye navn');
  assert.equal(k.args[1].title, 'Codex 1');
  const v = sele();
  await saet(v, { label: 'Fakturaer' });
  v.hent('getSession')(9876, 111, null, false, 'Codex');
  assert.equal(v.hent('sessions').get(9876).label, 'Fakturaer', 'programmets ord skrev agentens eget navn over');
});

test('1.36: alle standardnavne er reserverede, og et tomt navn giver programmets standardnavn tilbage', async () => {
  const u = sele();
  u.hent('getSession')(9876, 111, null, false, 'Codex');
  const fremmed = await saet(u, { label: 'Claude 1' });
  assert.equal(fremmed.error, 'reserved-label', `«Claude 1» blev godtaget for en Codex-session: ${JSON.stringify(fremmed)}`);
  assert.equal((await saet(u, { label: 'Agent 7' })).error, 'reserved-label', '«Agent N» er ikke reserveret');
  assert.equal((await saet(u, { label: 'codex 1' })).ok, true, 'sessionens eget standardnavn blev afvist');
  await saet(u, { label: 'Opgave' });
  const tilbage = await saet(u, { label: '' });
  assert.equal(tilbage.label, 'Codex 1', 'et tomt navn gav ikke programmets standardnavn tilbage');
});

test('1.36: programmets navn holder ved en genstart, og lager fra foer 1.36 giver «Claude N»', async () => {
  const lager = {};
  const u = indlaesUdvidelse({ svar: husk(lager) });
  u.hent('getSession')(9876, 111, null, false, 'Codex').tabIds.add(1);
  u.hent('persistSessions')();
  await new Promise((r) => setTimeout(r, 20));
  const v = indlaesUdvidelse({ svar: husk(lager) });
  await v.hent('restoreSessions')();
  assert.equal(v.hent('sessions').get(9876)?.label, 'Codex 1', 'programmets navn gik tabt ved genstarten');
  delete lager.sessions['9876'].klient;
  const w = indlaesUdvidelse({ svar: husk(lager) });
  await w.hent('restoreSessions')();
  assert.equal(w.hent('sessions').get(9876)?.label, 'Claude 1', 'lager fra foer 1.36 giver ikke «Claude N»');
});

test('1.36: serveren goer programmets navn til ét ord og sender det med hver kommando', async () => {
  const { readFileSync } = await import('node:fs');
  const kilde = readFileSync(new URL('../mcp-server/index.js', import.meta.url), 'utf8');
  const start = kilde.indexOf('function klientEtiket(');
  assert.notEqual(start, -1, 'klientEtiket findes ikke i index.js');
  let dybde = 0, i = kilde.indexOf('{', start);
  for (; i < kilde.length; i++) { if (kilde[i] === '{') dybde++; else if (kilde[i] === '}' && --dybde === 0) break; }
  const klientEtiket = new Function(`${kilde.slice(start, i + 1)}; return klientEtiket;`)();
  // LAEST 7/12 i Codex' eget program: «codex-mcp-client».
  for (const [navn, ord] of [['codex-mcp-client', 'Codex'], ['claude-code', 'Claude'], ['Claude Desktop', 'Claude'], ['kimi-cli', 'Kimi'],
    ['cursor-vscode', 'Cursor'], ['gemini-cli', 'Gemini'], ['Visual Studio Code', 'Agent'], [undefined, 'Agent'], ['', 'Agent']]) {
    assert.equal(klientEtiket(navn), ord, `${navn} -> ${klientEtiket(navn)}`);
  }
  assert.match(kilde, /keepTabs: bane\.medPid \? BEHOLD\.virker : false, klient: klientOrd\(\) \}/, 'sendelinjen sender ikke programmets ord');
  // Review 7/12: foer haandtrykket sendes intet ord (ellers hed gruppen «Agent N» et oejeblik).
  const ordStart = kilde.indexOf('function klientOrd(');
  const klientOrd = new Function('klientEtiket', 'mcpServer', `${kilde.slice(ordStart, kilde.indexOf('\n', ordStart))}; return klientOrd;`);
  assert.equal(klientOrd(klientEtiket, { getClientVersion: () => undefined })(), undefined, 'foer haandtrykket sendes et ord');
  assert.equal(klientOrd(klientEtiket, { getClientVersion: () => ({ name: 'codex-mcp-client' }) })(), 'Codex');
  // Udvidelsen kender netop de ord, serveren kan sende.
  const ext = readFileSync(new URL('../extension/background.js', import.meta.url), 'utf8');
  const liste = JSON.parse(ext.match(/const KLIENT_NAVNE = (\[[^\]]*\]);/)[1].replace(/'/g, '"'));
  const serverOrd = [...new Set([...kilde.slice(start, i + 1).matchAll(/return '([A-Za-z]+)'/g)].map((m) => m[1]))];
  for (const o of serverOrd) assert.ok(liste.includes(o), `serveren kan sende «${o}», som udvidelsen ikke kender - gruppen ville hedde «Agent»`);
});

test('1.36 (review 7/12): den raa gendannelse (en fane lukkes, mens workeren sover) beholder programmets navn', async () => {
  const lager = { sessions: { 9876: { tabIds: [1, 2], activeTabId: 1, groupId: 5, color: 'blue', label: 'Codex 1', klient: 'Codex', egetNavn: false, nummer: 1, pid: 111 } } };
  const v = indlaesUdvidelse({ svar: husk(lager) });
  await v.fyr('tabs.onRemoved', 2);              // hydrerSessionerRaat + persistSessions
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(lager.sessions['9876']?.klient, 'Codex', `lageret mistede programmet: ${JSON.stringify(lager.sessions['9876'])}`);
  const w = indlaesUdvidelse({ svar: husk(lager) });
  await w.hent('restoreSessions')();
  assert.equal(w.hent('sessions').get(9876)?.label, 'Codex 1', 'en Codex-gruppe hed «Claude N» efter den raa gendannelse og en genstart');
});
