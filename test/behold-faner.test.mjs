/**
 * #95: BROWSER_MCP_KEEP_TABS - fanerne bliver staaende, naar forbindelsen ender.
 *
 * Rapportoeren koerer serveren under LM Studio og MAALTE selv aarsagen (3/11): «it does seem that the server stops after
 * each reply.» LM Studio stopper serveren, naar et svar er faerdigt, saa HVERT svar ender en session - og udvidelsen lukker
 * sessionens faner et oejeblik efter, fordi en afbrydelse uden varsel er netop den vej, der SKAL lukke dem (en chat der er
 * vaek, maa ikke efterlade faner i en farvet gruppe uden ejer).
 *
 * Kontakten laader den uventede vej gaa ud ad den FRIVILLIGE, der allerede findes i releaseSession: fanerne bliver,
 * sessionen beholdes, og naeste start adopterer den (adoptOrphanedSession matcher paa klientens pid, som er den samme saa
 * laenge LM Studio koerer). Standard forbliver slukket.
 *
 * Hver proeve her er verificeret ved at braekke praecis den linje den vogter og se den blive roed (mutations-tabellen i
 * ~/.claude/plans/browsermcp-133/i95/MUTATIONER.md).
 */
import { test as nodeTest } from 'node:test';
const test = (navn, fn) => nodeTest(navn, { timeout: 60000 }, fn);
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { indlaesUdvidelse, OFFSCREEN_AFSENDER } from './hjaelp/udvidelses-sele.mjs';

const srv = readFileSync(new URL('../mcp-server/index.js', import.meta.url), 'utf8');
const bro = readFileSync(new URL('../extension/offscreen.js', import.meta.url), 'utf8');

const P = 19874;
const PID = 4242;
const vent = (ms = 30) => new Promise((ok) => setTimeout(ok, ms));
const lukkede = (u) => u.optager.til('tabs.remove').map((b) => b.args[0]);

// En session paa P, ejet af generationen `gen`, med fanerne `faner` - som en kommando paa forbindelsen ville lave den.
async function sessionPaa(u, gen, faner, { keepTabs = undefined, pid = PID } = {}) {
  u.hent('getSession')(P, pid, gen, keepTabs);
  for (const f of faner) await u.hent('addTabToSession')(P, f);
}

// ── Kontaktens tolkning ───────────────────────────────────────────────────────

test('kontakten er slukket som standard og taendes kun af et ja', async () => {
  const { beholdFaner } = await import('../mcp-server/vagt.js');

  // Slukket er standarden: en chat der er forbi, skal ikke efterlade faner.
  for (const d of [undefined, null, '', '   ']) {
    assert.equal(beholdFaner(d), false, `"${d}" taendte kontakten - standarden skal vaere slukket`);
  }
  for (const d of ['1', 'true', 'TRUE', ' yes ', 'Yes', 'on']) {
    assert.equal(beholdFaner(d), true, `"${d}" taendte ikke kontakten`);
  }
  for (const d of ['0', 'false', 'NO', ' no ', 'off', 'none', 'DISABLED']) {   // 1.35 slukkede ved «none» og «disabled»; de maa ikke blive navne
    assert.equal(beholdFaner(d), false, `"${d}" slukkede ikke kontakten`);
  }
  // En vaerdi, der hverken er ja, nej eller et NAVN (1.36.1: et navn taender og binder fanerne til navnet, se keep-tabs-navn.test.mjs),
  // maa ALDRIG se ud som taendt - og brugeren skal have det at vide. 1.36.1: «on» er nu et ja og «off» et nej; «ja», «keep» og «tru» er
  // gyldige navne og er flyttet til keep-tabs-navn.test.mjs.
  for (const d of ['2', 'keep tabs', 'a/b', '-x', 'æøå']) {
    const sagt = [];
    assert.equal(beholdFaner(d, (m) => sagt.push(m)), false, `"${d}" blev laest som et ja`);
    assert.equal(sagt.length, 1, `"${d}" blev kasseret i tavshed`);
    assert.match(sagt[0], /BROWSER_MCP_KEEP_TABS/, 'linjen skal naevne kontakten ved navn');
  }
  for (const d of [undefined, '', '1', 'true', '0', 'no', 'on', 'off', 'lmstudio']) {
    const sagt = [];
    beholdFaner(d, (m) => sagt.push(m));
    assert.equal(sagt.length, 0, `"${d}" blev brugt som den var og skal ikke advare`);
  }
});

// ── Selve loeftet ─────────────────────────────────────────────────────────────

test('med kontakten taget lukker en uventet afbrydelse INGEN faner, og sessionen beholdes', async () => {
  const u = indlaesUdvidelse();
  await sessionPaa(u, 'g1', [41, 42], { keepTabs: true });
  u.optager.ryd();
  await u.fyr('runtime.onMessage', { type: 'session_disconnect', port: P, gen: 'g1' }, {}, () => {});
  await vent();
  assert.deepEqual(lukkede(u), [], `kontakten var taget, og fanerne blev lukket alligevel: ${lukkede(u)}`);
  const s = u.hent('sessions').get(P);
  assert.ok(s, 'sessionen blev slettet - naeste start kan ikke adoptere den, og fanerne staar uden ejer');
  assert.deepEqual([...s.tabIds].sort(), [41, 42], 'sessionen beholdt ikke sine faner');
  assert.equal(s.pid, PID, 'pid\'en skal blive paa sessionen - adoptionen matcher paa den');
});

// Positiv kontrol: UDEN kontakten gaar samme vej som foer. Uden denne maalte proeven ovenfor
// maaske slet ikke kontakten, men en frigivelse der i forvejen ikke lukkede noget.
test('uden kontakten lukker samme afbrydelse fanerne og sletter sessionen', async () => {
  const u = indlaesUdvidelse();
  await sessionPaa(u, 'g1', [41, 42], { keepTabs: false });
  u.optager.ryd();
  await u.fyr('runtime.onMessage', { type: 'session_disconnect', port: P, gen: 'g1' }, {}, () => {});
  await vent();
  assert.deepEqual(lukkede(u).sort(), [41, 42], 'standarden lukker fanerne - det er den adfaerd kontakten slaar fra');
  assert.equal(u.hent('sessions').get(P), undefined, 'sessionen skulle vaere slettet uden kontakten');
});

test('kontakten gaelder ogsaa en frigivelse fra en TIDLIGERE forbindelse paa samme port', async () => {
  // Kaploebet: LM Studio starter serveren igen til naeste svar, FOER den forrige forbindelses
  // session_disconnect er behandlet. Sessionen ejes nu af g2, og frigivelsen for g1 ville ellers
  // lukke netop de faner, forrige tur aabnede - dem vi lovede at beholde.
  const u = indlaesUdvidelse();
  await sessionPaa(u, 'g1', [41], { keepTabs: true });
  await sessionPaa(u, 'g2', [99], { keepTabs: true });
  u.optager.ryd();
  await u.fyr('runtime.onMessage', { type: 'session_disconnect', port: P, gen: 'g1' }, {}, () => {});
  await vent();
  assert.deepEqual(lukkede(u), [], `den gamle forbindelses frigivelse lukkede faner trods kontakten: ${lukkede(u)}`);
  const s = u.hent('sessions').get(P);
  assert.deepEqual([...s.tabIds].sort(), [41, 99], 'begge turs faner skal staa tilbage');

  // Positiv kontrol paa samme vej: uden kontakten lukkes den gamle generations fane - og kun den.
  const v = indlaesUdvidelse();
  await sessionPaa(v, 'g1', [41], { keepTabs: false });
  await sessionPaa(v, 'g2', [99], { keepTabs: false });
  v.optager.ryd();
  await v.fyr('runtime.onMessage', { type: 'session_disconnect', port: P, gen: 'g1' }, {}, () => {});
  await vent();
  assert.deepEqual(lukkede(v), [41], 'uden kontakten lukkes den doede forbindelses egen fane - ellers maaler proeven ingenting');
});

test('kontakten overlever en genstart af service-workeren', async () => {
  // Uden at kontakten gemmes, lukker en frigivelse efter en genstart fanerne alligevel - og en service
  // worker suspenderes rutinemaessigt mellem to svar, altsaa praecis i det vindue, #95 handler om.
  const u = indlaesUdvidelse();
  await sessionPaa(u, 'g1', [41], { keepTabs: true });
  // Det SIDSTE storage.local.set kan vaere handlingsloggen; vi vil have den sidste, der gemte sessioner.
  const skrevne = u.optager.til('storage.local.set').map((b) => b.args[0]).filter((d) => d && d.sessions);
  assert.ok(skrevne.length, 'sessionerne blev aldrig gemt');
  const gemt = skrevne[skrevne.length - 1].sessions[String(P)];
  assert.equal(gemt.keepTabs, true, 'kontakten blev ikke gemt - en genstart glemmer den');

  const v = indlaesUdvidelse({ svar: {
    'storage.local.get': { sessions: { [String(P)]: gemt } },
    'tabs.get': (id) => ({ id, url: 'https://x' }),
  } });
  await v.hent('restoreSessions')();
  assert.equal(v.hent('sessions').get(P)?.keepTabs, true, 'gendannelsen tabte kontakten');
  v.optager.ryd();
  await v.fyr('runtime.onMessage', { type: 'session_disconnect', port: P, gen: 'g1' }, {}, () => {});
  await vent();
  assert.deepEqual(lukkede(v), [], `efter en genstart lukkede frigivelsen fanerne trods kontakten: ${lukkede(v)}`);
});

test('den raa hydrering (en fane lukket af mennesket) baerer ogsaa kontakten', async () => {
  // hydrerSessionerRaat laeser lageret uden at filtrere paa om fanerne findes - og dens egenskaber
  // skrives tilbage af naeste persistSessions. Glemmes kontakten her, slaas den tavst fra. Samme
  // faelde som #91's egetNavn.
  const u = indlaesUdvidelse({ svar: {
    'storage.local.get': { sessions: { [String(P)]: { tabIds: [41], pid: PID, gen: 'g1', keepTabs: true } } },
  } });
  await u.hent('hydrerSessionerRaat')();
  assert.equal(u.hent('sessions').get(P)?.keepTabs, true, 'den raa hydrering tabte kontakten');
});

// ── Vejen hele vejen igennem ──────────────────────────────────────────────────

test('kontakten foelger kommandoen og kan slaas baade til og fra', async () => {
  const u = indlaesUdvidelse();
  const send = (m) => new Promise((r) => u.fyr('runtime.onMessage', m, OFFSCREEN_AFSENDER, r));
  await send({ type: 'mcp_command', port: P, pid: PID, gen: 'g1', keepTabs: true, method: 'list_tabs', params: {} });
  assert.equal(u.hent('sessions').get(P)?.keepTabs, true, 'kommandoens keepTabs naaede ikke sessionen');

  // En genstartet server UDEN variablen skal lukke faner igen - ikke arve et «behold» fra den forrige.
  await send({ type: 'mcp_command', port: P, pid: PID, gen: 'g1', keepTabs: false, method: 'list_tabs', params: {} });
  assert.equal(u.hent('sessions').get(P)?.keepTabs, false, 'kontakten kunne ikke slaas fra igen');
});

test('et bart getSession(port) nedstroems maa ikke nulstille kontakten', async () => {
  // De fem nedstroems kald naevner ikke kontakten. Stemplede getSession paa hvert kald, ville det
  // foerste vaerktoej efter stemplingen slaa den fra - og fejlen ville kun vise sig ved frigivelsen.
  const u = indlaesUdvidelse();
  await sessionPaa(u, 'g1', [41], { keepTabs: true });
  u.hent('getSession')(P);
  assert.equal(u.hent('sessions').get(P)?.keepTabs, true, 'et bart getSession(port) slog kontakten fra');
});

// ── Serveren og broen ─────────────────────────────────────────────────────────

test('serveren laeser kontakten gennem beholdFaner og sender den med hver kommando', () => {
  assert.match(srv, /beholdFaner\(process\.env\.BROWSER_MCP_KEEP_TABS/, 'index.js skal laese kontakten gennem beholdFaner');
  assert.match(srv, /keepTabs: bane\.medPid \? BEHOLD\.virker : false/,
    'kontakten skal foelge kommandoen og vaere bundet til medPid: en partition hilser med pid null, og saa kan ingen senere ' +
    'start adoptere fanerne - at beholde dem ville efterlade faner, ingen kan tage tilbage');
  assert.ok(!/keepTabs: true\b/.test(srv), 'kontakten maa ikke vaere haardkodet taendt nogen steder i serveren');
  // Broen skal baere feltet videre - ellers naar det aldrig baggrunden, uanset hvad serveren sender.
  // MAALT 3/11: `/keepTabs,/` var groen med linjen UDKOMMENTERET - ordet stod der stadig. Paastanden
  // bindes derfor til STRUKTUREN: feltet skal staa paa sin egen linje INDE i beskeden til baggrunden.
  assert.match(bro, /const \{[^}]*\bkeepTabs\b[^}]*\} = cmd;/, 'offscreen.js skal laese keepTabs ud af kommandoen');
  const i = bro.indexOf("type: 'mcp_command'");
  assert.ok(i > 0, "beskeden til baggrunden blev ikke fundet i offscreen.js");
  const besked = bro.slice(i, bro.indexOf('});', i));
  assert.match(besked, /^\s*keepTabs,\s*(\/\/.*)?$/m, 'offscreen.js skal sende keepTabs videre til baggrunden');
});

// ── #95 review (30/11, Opus): de beholdte faner tilhoerer deres egen klient ────────────────────────────────────────────
// Mellem to svar ligger en beholdt session paa porten. Fik en ANDEN chat (eller en partition) porten, arvede den fanerne og
// deres logins, og dens kommando slog kontakten fra, saa LM Studios faner blev lukket, naar den anden chat sluttede.

test('#95 review: en anden klient paa porten faar ikke de beholdte faner - den rette klient adopterer dem bagefter', async () => {
  const u = indlaesUdvidelse({ svar: { 'tabs.get': (id) => ({ id, url: 'https://x' }) } });
  const send = (m) => new Promise((r) => u.fyr('runtime.onMessage', m, OFFSCREEN_AFSENDER, r));
  await sessionPaa(u, 'g1', [41, 42], { keepTabs: true });
  await u.fyr('runtime.onMessage', { type: 'session_disconnect', port: P, gen: 'g1' }, {}, () => {});
  await vent();
  assert.equal(u.hent('sessions').get(P)?.beholdt, true, 'sessionen blev ikke maerket som beholdt af kontakten');
  u.optager.ryd();

  await send({ type: 'mcp_command', port: P, pid: 7777, gen: 'h1', keepTabs: false, method: 'list_tabs', params: {} });
  const ny = u.hent('sessions').get(P);
  assert.ok(ny, 'den fremmede klient fik ingen session');
  assert.equal(ny.tabIds.size, 0, `den fremmede klient arvede de beholdte faner: ${[...ny.tabIds]}`);
  assert.equal(ny.pid, 7777, 'den fremmede klients session baerer ikke dens egen pid');
  const parkeret = [...u.hent('sessions')].find(([k]) => Number(k) < 0);
  assert.ok(parkeret, 'de beholdte faner blev ikke parkeret uden for porten');
  assert.deepEqual([...parkeret[1].tabIds].sort(), [41, 42], 'den parkerede session mistede faner');
  assert.equal(parkeret[1].keepTabs, true, 'parkeringen slog kontakten fra - fanerne lukkes saa, naar den fremmede chat slutter');
  assert.deepEqual(lukkede(u), [], `parkeringen lukkede faner: ${lukkede(u)}`);

  const Q = P + 1;
  await send({ type: 'mcp_command', port: Q, pid: PID, gen: 'g2', keepTabs: true, method: 'list_tabs', params: {} });
  const tilbage = u.hent('sessions').get(Q);
  assert.deepEqual([...(tilbage?.tabIds || [])].sort(), [41, 42], 'den rette klient fik ikke sine faner tilbage paa sin nye port');
  assert.equal(tilbage.beholdt, false, 'den genoptagne session staar stadig som beholdt');
});

test('#95 review: en partition (ingen pid) faar heller ikke de beholdte faner', async () => {
  const u = indlaesUdvidelse();
  const send = (m) => new Promise((r) => u.fyr('runtime.onMessage', m, OFFSCREEN_AFSENDER, r));
  await sessionPaa(u, 'g1', [41], { keepTabs: true });
  await u.fyr('runtime.onMessage', { type: 'session_disconnect', port: P, gen: 'g1' }, {}, () => {});
  await vent();
  await send({ type: 'mcp_command', port: P, pid: null, gen: 'p1', keepTabs: false, method: 'list_tabs', params: {} });
  assert.equal(u.hent('sessions').get(P)?.tabIds.size, 0, 'partitionen arvede den beholdte fane');
});

test('#95 review: samme klient paa samme port genoptager den beholdte session', async () => {
  // list_tabs rydder faner, chrome.tabs.get ikke kender - fanerne skal findes i attrappen.
  const u = indlaesUdvidelse({ svar: { 'tabs.get': (id) => ({ id, url: 'https://x' }) } });
  const send = (m) => new Promise((r) => u.fyr('runtime.onMessage', m, OFFSCREEN_AFSENDER, r));
  await sessionPaa(u, 'g1', [41, 42], { keepTabs: true });
  await u.fyr('runtime.onMessage', { type: 'session_disconnect', port: P, gen: 'g1' }, {}, () => {});
  await vent();
  await send({ type: 'mcp_command', port: P, pid: PID, gen: 'g2', keepTabs: true, method: 'list_tabs', params: {} });
  const s = u.hent('sessions').get(P);
  assert.deepEqual([...s.tabIds].sort(), [41, 42], 'samme klient fik ikke sine faner paa samme port');
  assert.equal(s.beholdt, false, 'den genoptagne session staar stadig som beholdt');
  assert.equal([...u.hent('sessions').keys()].filter((k) => Number(k) < 0).length, 0, 'sin egen klient blev parkeret');
});

test('#95 review: en server uden feltet (aeldre end 1.35) slaar kontakten fra', async () => {
  const u = indlaesUdvidelse();
  const send = (m) => new Promise((r) => u.fyr('runtime.onMessage', m, OFFSCREEN_AFSENDER, r));
  await send({ type: 'mcp_command', port: P, pid: PID, gen: 'g1', keepTabs: true, method: 'list_tabs', params: {} });
  await send({ type: 'mcp_command', port: P, pid: PID, gen: 'g2', method: 'list_tabs', params: {} });
  assert.equal(u.hent('sessions').get(P)?.keepTabs, false, 'en aeldre server arvede «behold» - dens faner ville aldrig blive lukket');
});

// ── #95 review: klientens identitet gennem npx (MAALT paa Mac'en 30/11: server -> «npm exec <pakke>» -> klienten) ─────────
test('#95 review: klientPid springer npx-laget over og finder klienten, ogsaa naar npx koeres gennem en skal', async () => {
  const { klientPid } = await import('../mcp-server/vagt.js');
  const kaede = (k) => [(p) => k[p]?.pp, (p) => k[p]?.a];
  const npx = { 9: { pp: 8, a: 'npm exec @agent360/browser-mcp@latest' }, 8: { pp: 1, a: '/Applications/LM Studio.app/Contents/MacOS/LM Studio' } };
  assert.equal(klientPid(9, ...kaede(npx)), 8, 'npm exec blev taget som klienten - en ny pid ved hver start');
  const skal = { 9: { pp: 7, a: 'npm exec @agent360/browser-mcp@latest' }, 7: { pp: 6, a: '/bin/sh -c npx -y @agent360/browser-mcp@latest' }, 6: { pp: 1, a: 'claude' } };
  assert.equal(klientPid(9, ...kaede(skal)), 6, 'en skal, der kun koerer npx, blev taget som klienten');
  const npm = { 9: { pp: 5, a: 'node /usr/local/lib/node_modules/npm/bin/npm-cli.js exec @agent360/browser-mcp' }, 5: { pp: 1, a: 'Code Helper' } };
  assert.equal(klientPid(9, ...kaede(npm)), 5, 'npm-cli.js exec blev ikke genkendt som npx-laget');
  // Review 30/11 (LAEST i @npmcli/promise-spawn): paa Linux starter npm exec bin'en gennem `sh -c browser-mcp`.
  const linux = { 9: { pp: 7, a: '/bin/sh -c browser-mcp' }, 7: { pp: 6, a: 'npm exec @agent360/browser-mcp@latest' }, 6: { pp: 1, a: 'lm-studio' } };
  assert.equal(klientPid(9, ...kaede(linux)), 6, 'skallen, npm exec bruger paa Linux, blev taget som klienten');
  const direkte = { 8: { pp: 1, a: '/Applications/LM Studio.app/Contents/MacOS/LM Studio' } };
  assert.equal(klientPid(8, ...kaede(direkte)), 8, 'en server startet med node direkte skal beholde sin foraelder');
});

test('#95 review: klientPid falder tilbage til foraelderen, naar processerne ikke kan laeses', async () => {
  const { klientPid } = await import('../mcp-server/vagt.js');
  assert.equal(klientPid(9, () => { throw new Error('ps'); }, () => { throw new Error('ps'); }), 9, 'en fejl i ps skal give foraelderen');
  assert.equal(klientPid(9, () => null, () => ''), 9, 'Windows (ingen ps) skal give foraelderen');
  assert.equal(klientPid(9, () => 1, () => 'npm exec x'), 9, 'npx direkte under launchd skal give foraelderen, ikke pid 1');
  assert.equal(klientPid(9, (p) => p, () => 'npm exec x'), 9, 'en kaede, der peger paa sig selv, maa ikke loebe i ring');
});

test('#95 review: serveren sender klientens pid, ikke process.ppid', () => {
  assert.match(srv, /const KLIENT_PID = klientPid\(process\.ppid, \(p\) => laesPpid\(p\), \(p\) => laesArgs\(p\)\);/, 'klientens pid beregnes ikke ved start');
  // 1.36.1 (#95): med et navn i BROWSER_MCP_KEEP_TABS er noeglen navnets tal (navnTilNoegle), ellers stadig klientens pid.
  assert.match(srv, /const SESSION_NOEGLE = BEHOLD_NAVN \? navnTilNoegle\(BEHOLD_NAVN\) : KLIENT_PID;/, 'noeglen vaelges ikke mellem navnet og klientens pid');
  assert.match(srv, /pid: bane\.medPid \? SESSION_NOEGLE : null/, 'sendelinjen bruger ikke noeglen - npx giver en ny pid ved hver start');
});

// ── Final review (30/11 11.0x): to parkeringer paa samme port, og sessionen slutter med sin sidste fane ──────────────────
async function beholdtPaa(u, gen, faner, port = P, pid = PID) {
  u.hent('getSession')(port, pid, gen, true);
  for (const f of faner) await u.hent('addTabToSession')(port, f);
  await u.fyr('runtime.onMessage', { type: 'session_disconnect', port, gen }, {}, () => {});
  await vent();
}

test('#95 review: to beholdte sessioner parkeret fra samme port overskriver ikke hinanden', async () => {
  const u = indlaesUdvidelse();
  const send = (m) => new Promise((r) => u.fyr('runtime.onMessage', m, OFFSCREEN_AFSENDER, r));
  await beholdtPaa(u, 'g1', [41]);
  await send({ type: 'mcp_command', port: P, pid: 7777, gen: 'h1', keepTabs: true, method: 'list_tabs', params: {} });
  await u.hent('addTabToSession')(P, 51);
  await u.fyr('runtime.onMessage', { type: 'session_disconnect', port: P, gen: 'h1' }, {}, () => {});
  await vent();
  await send({ type: 'mcp_command', port: P, pid: 8888, gen: 'i1', keepTabs: false, method: 'list_tabs', params: {} });
  const parkerede = [...u.hent('sessions')].filter(([k]) => Number(k) < 0).map(([, s]) => [...s.tabIds].sort());
  assert.deepEqual(parkerede.sort(), [[41], [51]], `en parkeret session blev overskrevet af den naeste: ${JSON.stringify(parkerede)}`);
});

test('#95 review: en parkeret eller beholdt session slutter, naar mennesket lukker dens sidste fane', async () => {
  const u = indlaesUdvidelse();
  const send = (m) => new Promise((r) => u.fyr('runtime.onMessage', m, OFFSCREEN_AFSENDER, r));
  await beholdtPaa(u, 'g1', [41]);
  await send({ type: 'mcp_command', port: P, pid: 7777, gen: 'h1', keepTabs: false, method: 'list_tabs', params: {} });
  await u.fyr('tabs.onRemoved', 41);
  await vent();
  assert.equal([...u.hent('sessions').keys()].filter((k) => Number(k) < 0).length, 0, 'den parkerede session blev staaende uden faner');

  const v = indlaesUdvidelse();
  await beholdtPaa(v, 'g1', [42]);
  await v.fyr('tabs.onRemoved', 42);
  await vent();
  assert.equal(v.hent('sessions').get(P), undefined, 'den beholdte session paa sin egen port blev staaende uden faner');
});

test('#95 delta-review: kontakten slaas kun fra gennem npx, naar processerne ikke kan laeses', async () => {
  const { beholdVirker } = await import('../mcp-server/vagt.js');
  assert.deepEqual(beholdVirker(false, 'exec', false), { virker: false, advarsel: null }, 'en slukket kontakt skal ikke advare');
  assert.equal(beholdVirker(true, undefined, true).virker, true, 'node direkte skal holde kontakten taendt');
  const arvet = beholdVirker(true, 'exec', true);
  assert.equal(arvet.virker, true, 'npm_command arvet fra en klient, der selv blev startet med npx, slog kontakten fra');
  assert.equal(arvet.advarsel, null, 'npm_command arvet fra klienten gav en falsk advarsel');
  const win = beholdVirker(true, 'exec', false);
  assert.equal(win.virker, false, 'gennem npx uden laesbare processer blev kontakten staaende - hvert svar efterlader en gruppe');
  assert.match(win.advarsel, /BROWSER_MCP_KEEP_TABS is off for this server/, 'brugeren faar ikke at vide, at kontakten er slaaet fra');
  assert.match(srv, /keepTabs: bane\.medPid \? BEHOLD\.virker : false/, 'sendelinjen bruger ikke afgoerelsen');
});

// ── #95 (30/11): popuppen taeller ikke beholdte sessioner som aktive ──────────────────────────────────────────────────
test('#95: popuppen taeller en beholdt eller parkeret session som beholdt, ikke som aktiv', async () => {
  const vm = await import('node:vm');
  const { join, dirname } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const rod = join(dirname(fileURLToPath(import.meta.url)), '..');
  const el = new Map();
  const node = (id) => { if (!el.has(id)) el.set(id, { id, value: '', textContent: '', innerHTML: '', className: '', classList: { toggle() {} }, addEventListener() {} }); return el.get(id); };
  const lager = { mcpConnected: true, mcpCount: 1, actionLog: [], sessions: {
    9876: { label: 'Claude 1', color: 'blue', tabIds: [1] },
    9877: { label: 'Claude 2', color: 'red', tabIds: [2], beholdt: true },
    '-9878': { label: 'Claude 3', color: 'green', tabIds: [3], beholdt: true },
  } };
  const ctx = { document: { getElementById: node },
    chrome: { runtime: { sendMessage: async () => ({ ok: true }) },
      storage: { local: { get: (d, cb) => cb && cb({ ...d, ...lager }), set: (_o, cb) => cb && cb() } },
      tabs: { get: async (id) => ({ id, url: 'https://x/' + id }) } },
    navigator: { clipboard: { writeText() {} } }, setTimeout: () => 0, Promise, Date, JSON, Object, String, Array, Number };
  vm.createContext(ctx);
  vm.runInContext(readFileSync(join(rod, 'extension/popup.js'), 'utf8'), ctx, { filename: 'popup.js' });
  await vent(20);
  assert.match(node('label').textContent, /1 active session\b/, `beholdte sessioner blev talt som aktive: ${node('label').textContent}`);
  const kort = node('sessions').innerHTML;
  assert.equal((kort.match(/kept for its client/g) || []).length, 2, 'de to beholdte sessioner vises ikke som beholdt');
  assert.ok(!/port -9878/.test(kort), 'den parkerede session vises med sin negative noegle');
  assert.match(kort, /port 9876/, 'den levende session mistede sin port');
});
