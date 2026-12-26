/**
 * 1.36.1 (#95): BROWSER_MCP_KEEP_TABS=<navn> binder fanerne til NAVNET, så rettelsen virker ens på alle styresystemer.
 *
 * Fejlen (#95, LM Studio på Windows): LM Studio stopper serveren efter hvert svar. Fanerne skal blive stående og tages op af den næste
 * start - det matcher udvidelsen på klientens proces-id. Startes serveren gennem npx på Windows, kan klienten ikke findes (laesArgs
 * giver '' på win32), så kontakten blev slået FRA, og rettelsen virkede ikke for den eneste bruger, der meldte fejlen.
 *
 * Rettelsen er serverens alene: udvidelsen bruger `pid` kun som et tal, den sammenligner (extension/background.js getSession,
 * adoptOrphanedSession `session.pid !== pid`, parkerBeholdtVedFremmed, husketPlads) og slår aldrig en proces op. Et navn bliver derfor
 * et fast negativt heltal i samme felt, og en rigtig pid er aldrig negativ.
 *
 * Proven starter den AEGTE server med `process.platform` sat til win32 (en attrap, indlæst med NODE_OPTIONS=--require), npm_command=exec
 * (som npx) og en falsk udvidelse, der optager kommandoen - altså det, udvidelsen ville få - ikke en rigtig Windows.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer, nytHjem } from './hjaelp/aegte-server.mjs';
import { FalskUdvidelse, venteTil } from './hjaelp/falsk-udvidelse.mjs';
import { indlaesUdvidelse, OFFSCREEN_AFSENDER } from './hjaelp/udvidelses-sele.mjs';
import { navnTilNoegle } from '../mcp-server/vagt.js';

const INSTANS = '0123456789abcdef';
const attrapMappe = realpathSync.native(mkdtempSync(join(tmpdir(), 'bmcp-win32-')));
const attrap = join(attrapMappe, 'win32.cjs');
writeFileSync(attrap, "Object.defineProperty(process, 'platform', { value: 'win32' });\n");
after(() => { rmSync(attrapMappe, { recursive: true, force: true }); });

const WINDOWS_NPX = { NODE_OPTIONS: `--require=${attrap}`, npm_command: 'exec' };

/** Starter en server med `env`, lader en falsk udvidelse optage den første kommando og giver pid, keepTabs og serverens log. */
async function foersteKommando(env) {
  const s = await startServer({ hjem: nytHjem(), env });
  try {
    const { port, foerste } = await s.bind();
    const u = await new FalskUdvidelse({ port, auto: false, instans: INSTANS }).forbind();
    u.ws.on('message', (d) => { const m = JSON.parse(String(d)); if (m.method) u.send({ id: m.id, result: { ok: true } }); });
    u.send({ type: 'hello', extensionId: u.id, version: '1.34.0', name: null, instance: INSTANS, profile: null });
    await venteTil(() => u.kommandoer.length > 0);
    await foerste;
    const k = u.kommandoer[0];
    u.luk();
    return { pid: k.pid, keepTabs: k.keepTabs, log: s.log() };
  } finally { await s.stop(); }
}

test('Windows (attrap) gennem npx: KEEP_TABS=<navn> virker - fanerne bindes til navnet, ens ved hver start', { timeout: 240000 }, async () => {
  const [a, b, c, d] = await Promise.all([
    foersteKommando({ ...WINDOWS_NPX, BROWSER_MCP_KEEP_TABS: 'lmstudio' }),
    foersteKommando({ ...WINDOWS_NPX, BROWSER_MCP_KEEP_TABS: 'lmstudio' }),
    foersteKommando({ ...WINDOWS_NPX, BROWSER_MCP_KEEP_TABS: 'LMStudio' }),
    foersteKommando({ ...WINDOWS_NPX, BROWSER_MCP_KEEP_TABS: 'andet-navn' }),
  ]);
  assert.equal(a.keepTabs, true, `kontakten blev slaaet fra gennem npx paa Windows: ${a.log}`);
  assert.ok(Number.isInteger(a.pid) && a.pid < 0, `noeglen er ikke et negativt heltal: ${a.pid}`);
  assert.doesNotMatch(a.log, /is off for this server/);
  assert.equal(b.pid, a.pid, 'samme navn skal give samme noegle ved hver start - ellers kan den naeste start ikke tage fanerne op');
  assert.equal(c.pid, a.pid, 'store og smaa bogstaver er samme navn');
  assert.equal(c.keepTabs, true);
  assert.notEqual(d.pid, a.pid, 'et andet navn skal give en anden noegle - to klienter maa ikke tage hinandens faner');
  assert.equal(d.keepTabs, true);
});

test('Windows (attrap) gennem npx: KEEP_TABS=1 er stadig slaaet fra, og advarslen peger paa et navn', { timeout: 120000 }, async () => {
  // Kontrol af attrappen: paa en Mac kan klienten findes med ps, saa «1» ville vaere taendt. Slaaet fra beviser, at serveren
  // koerer som paa Windows (laesArgs giver '').
  const r = await foersteKommando({ ...WINDOWS_NPX, BROWSER_MCP_KEEP_TABS: '1' });
  assert.equal(r.keepTabs, false, 'attrappen virker ikke: «1» gennem npx skulle vaere slaaet fra uden en laesbar klient');
  assert.match(r.log, /BROWSER_MCP_KEEP_TABS is off for this server/);
  assert.match(r.log, /Set BROWSER_MCP_KEEP_TABS to a name of your choice \(for example lmstudio\) instead of 1/);
});

test('uden attrappen: navnet giver samme noegle som paa Windows, og «1» bruger stadig klientens pid', { timeout: 240000 }, async () => {
  const [navn, et, windows] = await Promise.all([
    foersteKommando({ npm_command: '', BROWSER_MCP_KEEP_TABS: 'lmstudio' }),
    foersteKommando({ npm_command: '', BROWSER_MCP_KEEP_TABS: '1' }),
    foersteKommando({ ...WINDOWS_NPX, BROWSER_MCP_KEEP_TABS: 'lmstudio' }),
  ]);
  assert.equal(navn.keepTabs, true);
  assert.equal(navn.pid, windows.pid, 'navnet skal give samme noegle paa alle styresystemer');
  assert.equal(et.keepTabs, true);
  assert.ok(Number.isInteger(et.pid) && et.pid > 1, `«1» skal stadig binde til klientens proces-id: ${et.pid}`);
});

test('vagt.js: navn, ja/nej og noegle', async () => {
  const v = await import('../mcp-server/vagt.js');
  assert.equal(typeof v.beholdNavn, 'function', 'beholdNavn findes ikke');
  assert.equal(typeof v.navnTilNoegle, 'function', 'navnTilNoegle findes ikke');
  // et navn er taendt; ja/nej er det ikke et navn
  for (const n of ['lmstudio', 'LM-Studio', 'my.client_2', 'a']) {
    assert.equal(v.beholdFaner(n), true, n);
    assert.equal(v.beholdNavn(n), n.toLowerCase(), n);
  }
  for (const ja of ['1', 'true', 'YES', ' on ']) { assert.equal(v.beholdFaner(ja), true, ja); assert.equal(v.beholdNavn(ja), null, `${ja} er et ja, ikke et navn`); }
  for (const nej of ['0', 'false', 'No', 'off', 'none', 'Disabled', '', '  ', undefined, null]) { assert.equal(v.beholdFaner(nej), false, String(nej)); assert.equal(v.beholdNavn(nej), null, String(nej)); }
  // en vaerdi, der hverken er ja, nej eller et navn, er slukket - med en linje, og den kaldes ikke et navn
  for (const daarlig of ['2', 'to ord', 'a/b', '-x', 'x'.repeat(65), 'æøå']) {
    const sagt = [];
    assert.equal(v.beholdFaner(daarlig, (m) => sagt.push(m)), false, daarlig);
    assert.equal(sagt.length, 1, `${daarlig}: ingen advarsel`);
    assert.match(sagt[0], /BROWSER_MCP_KEEP_TABS/);
    assert.equal(v.beholdNavn(daarlig), null, daarlig);
  }
  // noeglen: negativ, fast, ufoelsom for store/smaa bogstaver, forskellig pr. navn
  const k = v.navnTilNoegle('lmstudio');
  assert.ok(Number.isInteger(k) && k < 0 && k >= -2147483647, String(k));
  assert.equal(v.navnTilNoegle('lmstudio'), k);
  assert.equal(v.navnTilNoegle('LMStudio'), k);
  assert.notEqual(v.navnTilNoegle('andet'), k);
  // beholdVirker: et navn virker gennem npx uden laesbare processer; «1» gor det ikke, og advarslen peger paa et navn
  assert.deepEqual(v.beholdVirker(true, 'exec', false, 'lmstudio'), { virker: true, advarsel: null });
  const et = v.beholdVirker(true, 'exec', false, null);
  assert.equal(et.virker, false);
  assert.match(et.advarsel, /BROWSER_MCP_KEEP_TABS is off for this server/);
  assert.match(et.advarsel, /a name of your choice/);
  assert.deepEqual(v.beholdVirker(false, 'exec', false, null), { virker: false, advarsel: null });
});

// ── Udvidelsen skal ikke aendres: den AEGTE background.js behandler navnets noegle som en pid ───────────────────────────────────────
// Her fra serverens side: hvad udvidelsen faar i `pid`, naar KEEP_TABS er et navn. Samme forloeb som behold-faner.test.mjs, men med
// navnets negative tal i stedet for 4242: sessionen beholdes, den naeste start (samme navn) faar fanerne igen - ogsaa paa en anden port -
// og en klient med et andet navn faar dem aldrig.
const P = 19874, Q = P + 1;
const vent = (ms = 30) => new Promise((ok) => setTimeout(ok, ms));
const lukkede = (u) => u.optager.til('tabs.remove').map((b) => b.args[0]);
const NOEGLE = navnTilNoegle('lmstudio');

async function beholdtSession(u) {
  const send = (m) => new Promise((r) => u.fyr('runtime.onMessage', m, OFFSCREEN_AFSENDER, r));
  await send({ type: 'mcp_command', port: P, pid: NOEGLE, gen: 'g1', keepTabs: true, method: 'list_tabs', params: {} });
  for (const f of [41, 42]) await u.hent('addTabToSession')(P, f);
  u.optager.ryd();
  await u.fyr('runtime.onMessage', { type: 'session_disconnect', port: P, gen: 'g1' }, {}, () => {});
  await vent();
  return send;
}

test('udvidelsen (uaendret): en session med navnets noegle beholder sine faner og faar dem igen af samme navn - paa en ny port', async () => {
  const u = indlaesUdvidelse({ svar: { 'tabs.get': (id) => ({ id, url: 'https://x' }) } });
  const send = await beholdtSession(u);
  assert.deepEqual(lukkede(u), [], `fanerne blev lukket trods kontakten: ${lukkede(u)}`);
  assert.equal(u.hent('sessions').get(P)?.pid, NOEGLE, 'sessionen bar ikke navnets noegle - udvidelsen smed den vaek som «ikke et tal»');
  await send({ type: 'mcp_command', port: Q, pid: NOEGLE, gen: 'g2', keepTabs: true, method: 'list_tabs', params: {} });
  assert.deepEqual([...(u.hent('sessions').get(Q)?.tabIds || [])].sort(), [41, 42], 'samme navn fik ikke sine faner tilbage paa den nye port');
});

test('udvidelsen (uaendret): en klient med et ANDET navn (eller en rigtig pid) faar ikke de beholdte faner', async () => {
  const u = indlaesUdvidelse({ svar: { 'tabs.get': (id) => ({ id, url: 'https://x' }) } });
  const send = await beholdtSession(u);
  await send({ type: 'mcp_command', port: Q, pid: navnTilNoegle('andet'), gen: 'h1', keepTabs: true, method: 'list_tabs', params: {} });
  assert.equal(u.hent('sessions').get(Q)?.tabIds.size, 0, 'et andet navn arvede fanerne');
  await send({ type: 'mcp_command', port: Q + 1, pid: 4242, gen: 'i1', keepTabs: false, method: 'list_tabs', params: {} });
  assert.equal(u.hent('sessions').get(Q + 1)?.tabIds.size, 0, 'en rigtig pid arvede fanerne');
  assert.deepEqual(lukkede(u), [], 'fanerne blev lukket af en fremmed klient');
});
