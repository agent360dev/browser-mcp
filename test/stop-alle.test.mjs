/**
 * «Stop all agents» (1.35): én knap i popuppen, der standser alle agenter i denne browser.
 * Maerket ligger i chrome.storage.local. Saa laenge det staar, svarer udvidelsen paused-by-user paa HVER kommando og sender
 * intet til browseren - ogsaa efter en genstart af service workeren. Kun brugeren fjerner det.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';

const ren = (x) => JSON.parse(JSON.stringify(x));
const P = 19874;
const vent = (ms = 20) => new Promise((ok) => setTimeout(ok, ms));
const pausetLager = { bmcpPauset: { siden: Date.UTC(2026, 10, 30, 12, 0, 0) } };

function sele(lager = {}) {
  // Selens lager svarer praecis det, det faar - sessions skal altid med, ellers kaster gendannelsen.
  const u = indlaesUdvidelse({ svar: { 'storage.local.get': { sessions: {}, ...lager }, 'tabs.get': (id) => ({ id, url: 'https://x.dk/' + id, active: true }) } });
  const send = (method, params = {}) => new Promise((r) => u.fyr('runtime.onMessage', { type: 'mcp_command', port: P, pid: 4242, gen: 'g1', method, params }, {}, r));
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

test('stop: popuppens knap saetter og fjerner maerket og siger, hvad der sker', async () => {
  const rod = new URL('..', import.meta.url).pathname;
  const el = new Map();
  const node = (id) => { if (!el.has(id)) el.set(id, { id, value: '', textContent: '', innerHTML: '', className: '', hidden: false, classList: { toggle() {} }, lyt: {}, addEventListener(t, fn) { this.lyt[t] = fn; } }); return el.get(id); };
  const lager = { mcpConnected: true, mcpCount: 1, actionLog: [], sessions: {}, bmcpPauset: null };
  const ctx = { document: { getElementById: node },
    chrome: { runtime: { sendMessage: async () => ({ ok: true }) },
      storage: { local: { get: (d, cb) => cb && cb({ ...d, ...lager }), set: (o, cb) => { Object.assign(lager, o); cb && cb(); } } },
      tabs: { get: async (id) => ({ id, url: 'https://x/' + id }) } },
    navigator: { clipboard: { writeText() {} } }, setTimeout: () => 0, Promise, Date, JSON, Object, String, Array, Number, Boolean };
  vm.createContext(ctx);
  vm.runInContext(readFileSync(rod + 'extension/popup.js', 'utf8'), ctx, { filename: 'popup.js' });
  await vent();
  assert.equal(node('stopAll').textContent, 'Stop all agents');
  assert.equal(node('stopNote').hidden, true, 'stop-teksten vises, uden at der er standset');
  node('stopAll').lyt.click();
  await vent();
  assert.equal(typeof lager.bmcpPauset?.siden, 'number', 'knappen satte ikke maerket');
  assert.equal(node('stopAll').textContent, 'Resume agents');
  assert.equal(node('stopNote').hidden, false);
  assert.equal(node('stopbar').className, 'stopbar paused');
  node('stopAll').lyt.click();
  await vent();
  assert.equal(lager.bmcpPauset, null, 'Resume fjernede ikke maerket');
  assert.equal(node('stopAll').textContent, 'Stop all agents');
  const html = readFileSync(rod + 'extension/popup.html', 'utf8');
  assert.match(html, /<button id="stopAll">Stop all agents<\/button>/);
  assert.match(html, /Agents can do nothing in this browser until you resume\. A step that was already running may still finish\./, 'popuppen siger ikke, at et trin i gang kan koere faerdigt');
});

test('stop: serverens vejledning siger, hvad agenten skal goere - og ikke goere', () => {
  const srv = readFileSync(new URL('../mcp-server/index.js', import.meta.url), 'utf8');
  assert.match(srv, /An error paused-by-user → the user clicked "Stop all agents" in the extension popup/);
  assert.match(srv, /Do not retry and do not work around it with another tool/);
});
