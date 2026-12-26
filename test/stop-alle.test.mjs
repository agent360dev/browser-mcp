/**
 * «Stop all agents» (1.35): én knap i popuppen, der standser alle agenter i denne browser.
 * Maerket ligger i chrome.storage.local. Saa laenge det staar, svarer udvidelsen paused-by-user paa HVER kommando og sender
 * intet til browseren - ogsaa efter en genstart af service workeren. Kun brugeren fjerner det.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { indlaesUdvidelse, OFFSCREEN_AFSENDER } from './hjaelp/udvidelses-sele.mjs';

const ren = (x) => JSON.parse(JSON.stringify(x));
const P = 19874;
const vent = (ms = 20) => new Promise((ok) => setTimeout(ok, ms));
const pausetLager = { bmcpPauset: { siden: Date.UTC(2026, 10, 30, 12, 0, 0) } };

function sele(lager = {}) {
  // Selens lager svarer praecis det, det faar - sessions skal altid med, ellers kaster gendannelsen.
  const u = indlaesUdvidelse({ svar: { 'storage.local.get': { sessions: {}, ...lager }, 'tabs.get': (id) => ({ id, url: 'https://x.dk/' + id, active: true }) } });
  const send = (method, params = {}) => new Promise((r) => u.fyr('runtime.onMessage', { type: 'mcp_command', port: P, pid: 4242, gen: 'g1', method, params }, OFFSCREEN_AFSENDER, r));
  return { u, send };
}

test('stop: med maerket sat svarer hver kommando paused-by-user, og intet sendes til browseren', async () => {
  const { u, send } = sele(pausetLager);
  for (const [metode, params] of [['list_tabs', {}], ['navigate', { url: 'https://example.com' }], ['click', { selector: '#a' }], ['execute_script', { code: '1' }], ['screenshot', {}]]) {
    u.optager.ryd();
    const svar = ren(await send(metode, params));
    assert.equal(svar.error, 'paused-by-user', `${metode} koerte, mens agenterne var standset: ${JSON.stringify(svar).slice(0, 160)}`);
    assert.equal(svar.ok, false);
    assert.equal(svar.sent, false);
    assert.equal(svar.paused_since, '2026-11-30T12:00:00.000Z');
    assert.match(svar.note, /Do not call again on your own/);
    for (const sti of ['tabs.create', 'tabs.update', 'tabs.remove', 'debugger.attach', 'debugger.sendCommand', 'scripting.executeScript']) {
      assert.equal(u.optager.til(sti).length, 0, `${metode} naaede ${sti}, mens agenterne var standset`);
    }
  }
  assert.equal(u.hent('sessions').size, 0, 'en standset kommando oprettede en session');
});

test('stop: uden maerket koerer kommandoerne som foer, og en ugyldig vaerdi i lageret standser ikke', async () => {
  const { send } = sele();
  const fri = ren(await send('list_tabs'));
  assert.notEqual(fri.error, 'paused-by-user');
  assert.ok(Array.isArray(fri.tabs), `list_tabs svarede ikke med faner: ${JSON.stringify(fri).slice(0, 120)}`);
  const skaev = sele({ bmcpPauset: 'ja' });
  assert.notEqual(ren(await skaev.send('list_tabs')).error, 'paused-by-user', 'en vaerdi uden tidsstempel standsede agenterne');
});

test('stop: en standset kommando adopterer heller ikke en anden sessions faner', async () => {
  // En foraeldreloes session med samme pid paa en anden port: uden stop ville det foerste kald adoptere den.
  const lager = { ...pausetLager, sessions: { [String(P + 1)]: { tabIds: [41], pid: 4242, gen: 'g0', nummer: 1 } } };
  const { u, send } = sele(lager);
  await send('list_tabs');
  assert.equal(u.hent('sessions').get(P), undefined, 'en standset kommando adopterede en session');
  assert.deepEqual([...u.hent('sessions').get(P + 1).tabIds], [41], 'den anden sessions faner blev roert');
});

test('stop: ikonet viser «II», mens der er standset - ogsaa naar broen melder sit antal - og ryddes ved Resume', async () => {
  const u = indlaesUdvidelse();
  await u.fyr('storage.onChanged', { bmcpPauset: { newValue: { siden: 1 } } }, 'local');
  assert.equal(u.optager.sidste('action.setBadgeText')?.args[0].text, 'II');
  await u.fyr('runtime.onMessage', { type: 'ws_status', connected: true, count: 3 }, {}, () => {});
  await vent();
  assert.equal(u.optager.sidste('action.setBadgeText')?.args[0].text, 'II', 'broens antal overskrev stop-maerket');
  await u.fyr('storage.onChanged', { bmcpPauset: { newValue: null } }, 'local');
  assert.equal(u.optager.sidste('action.setBadgeText')?.args[0].text, '', 'stop-maerket blev staaende efter Resume');
  await u.fyr('storage.onChanged', { andet: { newValue: 1 } }, 'local');
  await u.fyr('storage.onChanged', { bmcpPauset: { newValue: { siden: 1 } } }, 'sync');
  assert.equal(u.optager.sidste('action.setBadgeText')?.args[0].text, '', 'en anden noegle eller et andet lager satte stop-maerket');
});

test('stop: a card for a secret that waits has its KEY on the icon again after Resume, also when the count of agents is read late', async () => {
  for (const [kort, ventet] of [[true, 'KEY'], [false, '2']]) {
    const { u } = sele({ ...pausetLager, mcpCount: 2 });
    await vent();
    if (kort) vm.runInContext("hemmelighed = { id: 'k', art: 'felt', tilstand: 'venter', afsluttet: false }", u.ctx);
    u.fyr('storage.onChanged', { bmcpPauset: { newValue: undefined } }, 'local');
    await vent();
    assert.equal(u.optager.sidste('action.setBadgeText')?.args[0].text, ventet);
  }
});

function popup(lager, { setFejler = false } = {}) {
  const rod = fileURLToPath(new URL('..', import.meta.url)); // .pathname gav D:\\D:\\... paa Windows
  const el = new Map();
  const node = (id) => { if (!el.has(id)) el.set(id, { id, value: '', textContent: '', innerHTML: '', className: '', hidden: false, classList: { toggle() {} }, lyt: {}, addEventListener(t, fn) { this.lyt[t] = fn; } }); return el.get(id); };
  const runtime = { lastError: null, sendMessage: async () => ({ ok: true }) };
  let nu = 1_000_000;
  const ctx = { document: { getElementById: node },
    chrome: { runtime,
      storage: { local: { get: (d, cb) => cb && cb({ ...d, ...lager }),
        set: (o, cb) => { if (setFejler) { runtime.lastError = { message: 'QUOTA_BYTES quota exceeded' }; cb && cb(); runtime.lastError = null; return; } Object.assign(lager, o); cb && cb(); } } },
      tabs: { get: async (id) => ({ id, url: 'https://x/' + id }) } },
    navigator: { clipboard: { writeText() {} } }, setTimeout: () => 0, Promise, JSON, Object, String, Array, Number, Boolean,
    Date: { now: () => nu } };
  vm.createContext(ctx);
  vm.runInContext(readFileSync(rod + 'extension/popup.js', 'utf8'), ctx, { filename: 'popup.js' });
  return { node, frem: (ms) => { nu += ms; }, rod };
}

test('stop: popuppen har to knapper, viser det lageret siger, og Resume kan ikke rammes af et dobbeltklik paa Stop', async () => {
  const lager = { mcpConnected: true, mcpCount: 1, actionLog: [], sessions: {}, bmcpPauset: null };
  const p = popup(lager);
  await vent();
  assert.equal(p.node('stopAll').hidden, false);
  assert.equal(p.node('resumeAll').hidden, true);
  assert.equal(p.node('stopNote').hidden, true, 'stop-teksten vises, uden at der er standset');
  p.node('stopAll').lyt.click();
  await vent();
  assert.equal(typeof lager.bmcpPauset?.siden, 'number', 'Stop satte ikke maerket');
  assert.equal(p.node('stopAll').hidden, true);
  assert.equal(p.node('resumeAll').hidden, false);
  assert.equal(p.node('stopNote').hidden, false);
  p.node('resumeAll').lyt.click();   // andet klik i et dobbeltklik: 0 ms efter Stop
  await vent();
  assert.equal(typeof lager.bmcpPauset?.siden, 'number', 'et dobbeltklik paa Stop slog agenterne til igen');
  p.frem(1000);
  p.node('resumeAll').lyt.click();
  await vent();
  assert.equal(lager.bmcpPauset, null, 'Resume fjernede ikke maerket');
  assert.equal(p.node('stopAll').hidden, false);
  const html = readFileSync(p.rod + 'extension/popup.html', 'utf8');
  assert.match(html, /<button id="stopAll">Stop all agents<\/button>/);
  assert.match(html, /<button id="resumeAll" hidden>Resume agents<\/button>/);
  assert.match(html, /id="stopNote" role="status" aria-live="polite" hidden>Stopped by you\. Agents can do nothing in this Chrome profile until you resume\./, 'teksten siger ikke, at det gaelder denne Chrome-profil, eller laeses ikke op');
});

test('stop: kan maerket ikke gemmes, siger popuppen det - og viser ikke «stoppet», mens agenterne koerer', async () => {
  const lager = { mcpConnected: true, mcpCount: 1, actionLog: [], sessions: {}, bmcpPauset: null };
  const p = popup(lager, { setFejler: true });
  await vent();
  p.node('stopAll').lyt.click();
  await vent();
  assert.equal(lager.bmcpPauset, null);
  assert.equal(p.node('stopNote').hidden, true, 'popuppen siger «stoppet», selv om maerket ikke blev gemt');
  assert.equal(p.node('stopAll').hidden, false);
  assert.equal(p.node('stopError').hidden, false, 'fejlen ved at gemme blev ikke vist');
});

test('stop: kan maerket ikke LAESES, koerer kommandoen ikke (fejl lukket)', async () => {
  const u = indlaesUdvidelse({ svar: { 'storage.local.get': (k) => { if (k && typeof k === 'object' && 'bmcpPauset' in k) throw new Error('quota'); return { sessions: {} }; } } });
  const svar = ren(await new Promise((r) => u.fyr('runtime.onMessage', { type: 'mcp_command', port: P, pid: 4242, gen: 'g1', method: 'navigate', params: { url: 'https://example.com' } }, OFFSCREEN_AFSENDER, r)));
  assert.equal(svar.error, 'stop-state-unreadable', `kommandoen koerte, selv om stop-maerket ikke kunne laeses: ${JSON.stringify(svar).slice(0, 160)}`);
  assert.equal(svar.sent, false);
  assert.equal(u.optager.til('tabs.create').length, 0);
});

test('stop: det, agenten satte i gang paa forhaand, standses ogsaa - armeret dialog, netvaerksoptagelse og ventende spoergsmaal', async () => {
  const cdp = [];
  const u = indlaesUdvidelse({ svar: { 'debugger.attach': undefined, 'debugger.getTargets': [{ tabId: 7, attached: true }], 'debugger.sendCommand': (_m, metode) => { cdp.push(metode); return {}; } } });
  let dialogSvar = null, spurgt = null;
  u.hent('armeredeDialoger').set(7, { timer: null, opfyld: (r) => { dialogSvar = r; }, action: 'accept' });
  u.hent('pendingAsks').set('a1', { tabId: 7, finish: (r) => { spurgt = r; } });
  await u.hent('netStart')(7, 9876);
  await u.fyr('storage.onChanged', { bmcpPauset: { newValue: { siden: 1 } } }, 'local');
  assert.equal(u.hent('armeredeDialoger').size, 0, 'en armeret dialog-besvarelse overlevede Stop');
  assert.match(String(dialogSvar?.error), /stopped all agents/);
  assert.deepEqual(ren(spurgt), { acknowledged: false, action: 'paused_by_user', values: {} }, 'et ventende spoergsmaal blev ikke trukket tilbage');
  const net = ren(await u.hent('netLaes')(7, {}, 9876));
  assert.equal(net.capturing, false, 'netvaerksoptagelsen koerte videre efter Stop');
  assert.match(net.interrupted, /stopped all agents/);
  assert.ok(cdp.includes('Network.disable'), 'Network blev staaende taendt efter Stop: Chrome sender stadig fanens trafik til udvidelsen');
  const bg = readFileSync(new URL('../extension/background.js', import.meta.url), 'utf8');
  assert.match(bg, /const gyldig = !!a && !udloebet && !forbeholdt && !flyttet && !pausetNu;/, 'en armering kan stadig besvare en dialog, mens der er standset');
});

test('stop: lange loekker ser efter maerket mellem runderne, og udvidelsens egne sider roeres ikke', async () => {
  const bg = readFileSync(new URL('../extension/background.js', import.meta.url), 'utf8');
  const i = bg.indexOf("case 'extract_list'");
  const liste = bg.slice(i, bg.indexOf("case 'screenshot'", i));
  assert.match(liste, /while \(seen\.size < maxRows && rounds < MAX_ROUNDS\) \{\s*\/\/[^\n]*\n\s*if \(pausetNu\) \{ stoppetAfBruger = true; break; \}/, 'extract_list ruller videre efter Stop');
  assert.match(liste, /stoppetAfBruger \? \{ reached_end: false, stopped_by_user: true,/, 'svaret siger ikke, at listen blev standset');
  const j = bg.indexOf('async function setCombobox');
  assert.match(bg.slice(j, j + 3000), /for \(const val of valueList\) \{\s*\/\/[^\n]*\n\s*if \(pausetNu\) \{ results\.push\(\{ value: val, ok: false, error: 'paused-by-user', sent: false \}\); continue; \}/, 'set_combobox vaelger videre efter Stop');
  const { send } = sele();
  const egen = ren(await send('navigate', { url: 'chrome-extension://test-udvidelse-id/popup.html' }));
  assert.equal(egen.error, 'own-extension-page', `agenten kan aabne udvidelsens egen side (og dér naa dens lager): ${JSON.stringify(egen).slice(0, 140)}`);
  assert.equal(egen.sent, false);
});

test('stop: efter Resume faar ikonet antallet af forbundne agenter tilbage', async () => {
  const u = indlaesUdvidelse({ svar: { 'storage.local.get': { sessions: {}, mcpCount: 3 } } });
  await u.fyr('storage.onChanged', { bmcpPauset: { newValue: { siden: 1 } } }, 'local');
  assert.equal(u.optager.sidste('action.setBadgeText')?.args[0].text, 'II');
  await u.fyr('storage.onChanged', { bmcpPauset: { newValue: null } }, 'local');
  await vent();
  assert.equal(u.optager.sidste('action.setBadgeText')?.args[0].text, '3', 'ikonet stod tomt efter Resume');
});

test('stop: serverens vejledning siger, hvad agenten skal goere - og ikke goere', () => {
  const srv = readFileSync(new URL('../mcp-server/index.js', import.meta.url), 'utf8');
  assert.match(srv, /An error paused-by-user → the user clicked "Stop all agents" in the extension popup/);
  assert.match(srv, /Do not retry and do not work around it with another tool/);
  // Review 30/11: svaret skal vaere en fejl (isError), og extract_token maa ikke sige «Navigated», naar intet blev sendt.
  assert.match(srv, /const NAV_DIALOG_FEJL = new Set\(\['paused-by-user', 'stop-state-unreadable', 'own-extension-page',/);
  assert.match(srv, /if \(nav && nav\.ok === false\) return \{ content: \[\{ type: 'text', text: JSON\.stringify\(nav, null, 2\) \}\], isError: true \};/);
});
