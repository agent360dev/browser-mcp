/**
 * Otte vaerktoejer, der kunne svare «det lykkedes» uden at have gjort noget - og ingen enhedsproeve sagde fra.
 *
 * MAALT 21/11 (funktionsdaekning af alle 41 vaerktoejer): for hvert vaerktoej blev én stille mutant lavet - svaret ser
 * ud som succes, men kaldet til Chrome eller siden er vaek. 33 af 41 mutanter fik en enhedsproeve til at fejle. De otte
 * herunder gjorde ikke: ingen proeve saa efter, om vaerktoejet FAKTISK bad Chrome om det, det lover. Hver proeve her er
 * koert roed mod sin mutant og groen uden.
 *
 * Proeverne maaler kontrakten mellem udvidelsen og Chrome (hvad der sendes, og hvad svaret bygger paa) gennem selen.
 * Om siden saa reagerer, maaler flowet i en aegte Chrome (test/flow/run.mjs).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';

const FANE = { id: 1, url: 'https://x.example/', title: 'X', active: true, windowId: 9 };

function udvidelse(ekstra = {}) {
  const u = indlaesUdvidelse({ svar: {
    'debugger.attach': undefined, 'debugger.detach': undefined,
    'debugger.getTargets': [{ tabId: 1, attached: true }],
    'tabs.get': FANE, 'tabs.query': [FANE], 'debugger.sendCommand': {},
    ...ekstra,
  } });
  u.hent('sessions').set(9876, { tabIds: new Set([1]), activeTabId: 1, groupId: 1, label: 't', color: 'blue' });
  return u;
}
const scripts = (u) => u.optager.til('scripting.executeScript').map((k) => k.args[0]);

test('get_local_storage svarer med det, siden har gemt', async () => {
  const u = udvidelse({ 'scripting.executeScript': (o) => [{ result: o.args[0] === 'flow' ? 'ja' : null }] });
  const svar = await u.hent('dispatch')(9876, 'get_local_storage', { key: 'flow' });
  assert.equal(svar.value, 'ja', `vaerdien fra siden kom ikke med: ${JSON.stringify(svar)}`);
  // JSON, fordi arrayet er skabt i selens VM (en anden Array-prototype end testens).
  assert.equal(JSON.stringify(scripts(u).map((o) => o.args)), JSON.stringify([['flow']]), 'siden blev ikke spurgt om netop den noegle');
});

test('set_local_storage beder siden om at gemme vaerdien - og koden goer det', async () => {
  const u = udvidelse({ 'scripting.executeScript': [{ result: { ok: true } }] });
  const svar = await u.hent('dispatch')(9876, 'set_local_storage', { key: 'flow', value: 'ja' });
  assert.equal(svar.ok, true);
  const s = scripts(u);
  assert.equal(s.length, 1, 'svaret sagde ok, men intet blev sendt til siden');
  const gemt = new Map();
  u.ctx.localStorage = { setItem: (k, v) => gemt.set(k, v) };
  s[0].func(...s[0].args);   // den kode, Chrome skulle koere i siden
  assert.equal(gemt.get('flow'), 'ja', 'koden, der blev sendt, gemmer ikke vaerdien');
});

test('console_logs giver de linjer tilbage, siden har skrevet', async () => {
  const u = udvidelse({ 'debugger.sendCommand': (_m, metode) => (metode === 'Runtime.evaluate'
    ? { result: { value: JSON.stringify([{ type: 'log', text: 'flow-markoer-42', ts: 1 }]) } } : {}) });
  const svar = await u.hent('dispatch')(9876, 'console_logs', {});
  assert.ok((svar.logs || []).some((l) => l.text === 'flow-markoer-42'), `linjen kom ikke med: ${JSON.stringify(svar)}`);
});

test('list_frames lister ogsaa sidens iframes, ikke kun hovedrammen', async () => {
  const u = udvidelse({ 'webNavigation.getAllFrames': [
    { frameId: 0, parentFrameId: -1, url: 'https://x.example/' },
    { frameId: 5, parentFrameId: 0, url: 'about:srcdoc' },
  ] });
  const svar = await u.hent('dispatch')(9876, 'list_frames', {});
  assert.equal(svar.frames.length, 2, `rammerne: ${JSON.stringify(svar.frames)}`);
  assert.ok(svar.frames.some((f) => f.frame_id === 5 && f.parent_frame_id === 0), 'iframen mangler i listen');
});

test('get_new_tab: en fane, sessionens side aabnede, findes OG bliver sessionens', async () => {
  const pop = { id: 7, openerTabId: 1, url: 'https://x.example/#popup', title: 'Popup', active: true, windowId: 9 };
  const u = udvidelse({ 'tabs.get': (id) => (id === 7 ? pop : FANE) });
  await u.fyr('tabs.onCreated', pop);
  const svar = await u.hent('dispatch')(9876, 'get_new_tab', {});
  assert.equal(svar.id, 7, `den nye fane blev ikke fundet: ${JSON.stringify(svar)}`);
  assert.ok(u.hent('sessions').get(9876).tabIds.has(7),
    'fanen blev meldt fundet, men ikke lagt i sessionen - browser_switch_tab afviser den bagefter');
});

test('scroll til et element beder siden om at rulle det frem', async () => {
  const u = udvidelse({ 'scripting.executeScript': [{ result: { found: true, x: 10, y: 10, tag: 'DIV' } }] });
  const svar = await u.hent('dispatch')(9876, 'scroll', { selector: '#bund' });
  assert.equal(svar.ok, true);
  const opslag = scripts(u).filter((o) => o.args?.[0] === '#bund');
  assert.ok(opslag.length >= 1, 'svaret sagde ok, men siden blev aldrig bedt om elementet');
  assert.equal(opslag[0].args[5], false, 'det foerste opslag beder ikke siden om at rulle (ingenRul skal vaere false)');
});

test('set_date paa et native datofelt saetter vaerdien i siden og laeser den tilbage', async () => {
  let vaerdi = '';
  const u = udvidelse({
    'debugger.sendCommand': (_m, metode, p) => {
      if (metode !== 'Runtime.evaluate') return {};
      const x = String(p?.expression || '');
      if (x.includes('inputType')) return { result: { value: JSON.stringify({ found: true, tag: 'INPUT', inputType: 'date', readOnly: false, disabled: false, placeholder: '', ariaLabel: '', value: vaerdi }) } };
      return { result: { value: JSON.stringify({ value: vaerdi }) } };
    },
    'scripting.executeScript': (o) => { if (o.args?.[1] === '2026-08-21') vaerdi = o.args[1]; return [{ result: { ok: true, value: vaerdi } }]; },
  });
  const svar = await u.hent('dispatch')(9876, 'set_date', { selector: '#datofelt', date: '2026-08-21' });
  assert.equal(svar.ok, true, JSON.stringify(svar));
  assert.ok(scripts(u).some((o) => o.args?.[0] === '#datofelt' && o.args?.[1] === '2026-08-21'),
    'svaret sagde ok, men datoen blev aldrig sendt til feltet');
  assert.equal(vaerdi, '2026-08-21');
});

test('dismiss_overlays koerer lukkeren i siden og melder det, den lukkede', async () => {
  let runde = 0;
  const u = udvidelse({ 'scripting.executeScript': () => [{ result: runde++ === 0
    ? { dismissed: [{ selector: '#banner button', text: 'x' }], skipped: [] } : { dismissed: [], skipped: [] } }] });
  const svar = await u.hent('dispatch')(9876, 'dismiss_overlays', {});
  assert.ok(scripts(u).length >= 1, 'svaret sagde ok, men lukkeren blev aldrig koert i siden');
  assert.equal(svar.count, 1, `banneret, siden lukkede, staar ikke i svaret: ${JSON.stringify(svar)}`);
});
