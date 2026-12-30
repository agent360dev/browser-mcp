/**
 * browser_reattach_debugger: «reattached: true» skal betyde, at debuggeren FAKTISK blev koblet fra og til igen.
 *
 * MAALT 21/11 (funktionsdaekning af alle 41 vaerktoejer): flowet kalder vaerktoejet og kraever kun, at det ikke kaster. En
 * udgave, der svarede reattached:true uden at roere debuggeren, var groen i flowet - og ingen enhedsproeve sagde fra.
 * Vaerktoejet findes til «spoegelses-tilkoblingen»: udvidelsen tror, den er koblet paa, men Chrome har sluppet fanen. Det
 * eneste, der hjaelper dér, er en aegte frakobling efterfulgt af en ny tilkobling, saa det er det, proeven maaler.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';

function udvidelse() {
  const u = indlaesUdvidelse({ svar: {
    'debugger.attach': undefined, 'debugger.detach': undefined,
    'debugger.getTargets': [{ tabId: 1, attached: true }],
    'tabs.get': { id: 1, url: 'https://x.example', active: true, windowId: 9 },
    'tabs.query': [{ id: 1, url: 'https://x.example', active: true, windowId: 9 }],
    'debugger.sendCommand': {},
  } });
  u.hent('sessions').set(9876, { tabIds: new Set([1]), activeTabId: 1, groupId: 1, label: 't', color: 'blue' });
  return u;
}

test('reattach_debugger kobler sessionens fane fra og derefter til igen - i den raekkefoelge', async () => {
  const u = udvidelse();
  u.hent('debuggerAttached').add(1);   // udvidelsen tror, den er koblet paa (spoegelses-tilstanden)
  u.optager.ryd();
  const svar = await u.hent('dispatch')(9876, 'reattach_debugger', {});
  assert.equal(svar.ok, true, JSON.stringify(svar));
  assert.equal(svar.reattached, true);
  const kald = u.optager.kald.map((k) => k.sti);
  const fra = kald.indexOf('debugger.detach');
  const til = kald.lastIndexOf('debugger.attach');
  assert.ok(fra > -1, `chrome.debugger.detach blev aldrig kaldt, men svaret sagde reattached:true (kald: ${kald.join(', ')})`);
  assert.ok(til > fra, `ingen ny chrome.debugger.attach efter frakoblingen (kald: ${kald.join(', ')})`);
  assert.equal(u.optager.sidste('debugger.detach').args[0]?.tabId, 1, 'frakoblingen gjaldt ikke sessionens fane');
  assert.equal(u.optager.sidste('debugger.attach').args[0]?.tabId, 1, 'tilkoblingen gjaldt ikke sessionens fane');
});

test('reattach_debugger med en kendt, aaben boks afvises: frakoblingen ville tage den eneste vej til at svare', async () => {
  const u = udvidelse();
  u.hent('debuggerAttached').add(1);
  u.hent('dialogFane')(1).boks = { type: 'confirm', message: 'Slet ordre?' };
  u.optager.ryd();
  const svar = await u.hent('dispatch')(9876, 'reattach_debugger', {});
  assert.equal(svar.ok, false, JSON.stringify(svar));
  assert.equal(svar.error, 'dialog-open');
  assert.equal(svar.sent, false);
  assert.match(svar.note, /browser_handle_dialog/);
  assert.ok(!u.optager.kald.some((k) => k.sti === 'debugger.detach'), 'debuggeren blev koblet fra');
  assert.ok(u.hent('dialogFane')(1).boks, 'boksen blev glemt');
});

test('select_frame med et negativt eller skaevt indeks svarer med rammelisten, ikke med en JS-fejl', async () => {
  const u = udvidelse();
  u.ctx.chrome.webNavigation.getAllFrames = async () => [{ frameId: 0, url: 'https://x.example', parentFrameId: -1 }];
  for (const frame_index of [-1, 0.5]) {
    const svar = await u.hent('dispatch')(9876, 'select_frame', { frame_index, code: '1' });
    assert.match(String(svar.error), /not found/, JSON.stringify(svar));
    assert.equal(svar.sent, false);
  }
});

test('switch_tab uden et tab_id siger, at tab_id mangler', async () => {
  const u = udvidelse();
  for (const params of [{}, { tabId: 1 }, { tab_id: 'abc' }]) {
    await assert.rejects(u.hent('dispatch')(9876, 'switch_tab', params), /needs tab_id/, JSON.stringify(params));
  }
});
