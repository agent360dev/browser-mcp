/**
 * #159 (finding 2, external tester, Windows, 1.35.0): a call on a tab with an open JavaScript dialog waited for the full timeout.
 *
 * MEASURED by the tester: browser_execute_script while a confirm() was open answered after exactly 30 s ("The code was sent to
 * the page, but no answer came back ... It MAY already have run"), and browser_switch_tab to a tab whose close was held by
 * "Leave site?" answered "Command timed out after 30000ms: switch_tab". browser_navigate already answered dialog-open quickly.
 *
 * The extension's dialog coordinator (dialogKoordinator) knows an open box from Page.javascriptDialogOpening; navigate, pdf and
 * emulate answer from it. These tests run the REAL background.js in the harness, with a page that never answers a script (as a
 * page behind an open dialog does), and check that the two tools answer from the same knowledge - and that they still work on a
 * tab without a dialog, on another tab than the one with the dialog, and after the dialog is closed.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';

const DIALOG = 'Page.javascriptDialogOpening';
const LUKKET = 'Page.javascriptDialogClosed';
const hang = () => new Promise(() => {});
const vent = (ms) => new Promise((r) => setTimeout(r, ms));
const ren = (x) => JSON.parse(JSON.stringify(x));

// En fane (1), hvis side aldrig svarer et script - som en side bag en aaben boks. `evalSvar` svarer Runtime.evaluate, naar siden
// ikke haenger; `probe` svarer chrome.scripting.executeScript.
function sele({ sideHaenger = true, active = true } = {}) {
  const u = indlaesUdvidelse({ svar: {
    'debugger.attach': undefined, 'debugger.detach': undefined,
    'debugger.getTargets': [{ tabId: 1, attached: true }, { tabId: 2, attached: true }],
    'tabs.get': (id) => ({ id, url: 'https://x.example', title: 'Side', windowId: 9, active }),
    'tabs.update': (id) => ({ id, url: 'https://x.example', title: 'Side', windowId: 9, active: true }),
    'tabs.query': [{ id: 1, url: 'https://x.example', title: 'Side', windowId: 9, active: true }],
    'debugger.sendCommand': (_m, metode) => {
      if (metode === 'Runtime.evaluate') return sideHaenger ? hang() : { result: { value: 42 } };
      return {};
    },
    'scripting.executeScript': () => (sideHaenger ? hang() : [{ result: 'visible' }]),
  } });
  u.hent('sessions').set(9876, { tabIds: new Set([1, 2]), activeTabId: 1, groupId: 1, label: 't', color: 'blue' });
  u.hent('AGENTKODE_FRIST').budget = 2500;   // en side, der aldrig svarer, giver op her i stedet for efter 29,5 s
  const aabn = (tabId = 1, type = 'confirm', message = 'Delete this item?') => u.fyr('debugger.onEvent', { tabId }, DIALOG, { type, message });
  const luk = (tabId = 1) => u.fyr('debugger.onEvent', { tabId }, LUKKET, { result: false });
  const kald = async (metode, params) => {
    const t0 = Date.now();
    const svar = await Promise.race([
      u.hent('dispatch')(9876, metode, params).catch((e) => ({ __kastet: String(e && e.message || e) })),
      vent(4000).then(() => ({ __intet_svar: true })),
    ]);
    return { svar: ren(svar), ms: Date.now() - t0 };
  };
  const sendt = (metode) => u.optager.til('debugger.sendCommand').filter((k) => k.args[1] === metode).length;
  return { u, aabn, luk, kald, sendt, scripting: () => u.optager.antal('scripting.executeScript') };
}

test('#159: execute_script on a tab with an open confirm() answers dialog-open at once, and sends nothing', async () => {
  const s = sele();
  await s.aabn(1, 'confirm', 'Delete this item?');
  const { svar, ms } = await s.kald('execute_script', { code: 'document.title' });
  assert.equal(svar.error, 'dialog-open', JSON.stringify(svar));
  assert.equal(svar.ok, false);
  assert.equal(svar.sent, false, 'the answer must say that the code was not sent');
  assert.equal(svar.tab_id, 1);
  assert.equal(svar.dialog_type, 'confirm');
  assert.equal(svar.message, 'Delete this item?');
  assert.match(svar.note, /browser_handle_dialog/);
  assert.match(svar.note, /not run|nothing was sent/i, 'the note must say the code did not run');
  assert.ok(ms < 1000, `the answer took ${ms} ms`);
  assert.equal(s.sendt('Runtime.evaluate'), 0, 'the code was sent to a page that cannot answer');
});

test('#159: a "Leave site?" box (beforeunload) answers the same way, with its type', async () => {
  const s = sele();
  await s.aabn(1, 'beforeunload', '');
  const { svar, ms } = await s.kald('execute_script', { code: '1 + 1' });
  assert.equal(svar.error, 'dialog-open', JSON.stringify(svar));
  assert.equal(svar.dialog_type, 'beforeunload');
  assert.ok(ms < 1000, `the answer took ${ms} ms`);
});

test('#159: a box on ANOTHER tab does not stop execute_script, and neither does a box that was answered', async () => {
  const s = sele({ sideHaenger: false });
  await s.aabn(2);
  const a = await s.kald('execute_script', { code: '6 * 7' });
  assert.equal(a.svar.result, 42, JSON.stringify(a.svar));
  assert.equal(s.sendt('Runtime.evaluate'), 1);
  await s.aabn(1);
  assert.equal((await s.kald('execute_script', { code: '6 * 7' })).svar.error, 'dialog-open');
  await s.luk(1);
  const b = await s.kald('execute_script', { code: '6 * 7' });
  assert.equal(b.svar.result, 42, 'the box was closed, and the tool still refused: ' + JSON.stringify(b.svar));
  assert.equal(s.sendt('Runtime.evaluate'), 2);
});

test('#159: switch_tab to a tab with an open dialog switches, says the dialog is open, and does not wait for the page', async () => {
  const s = sele({ active: false });
  await s.aabn(1, 'beforeunload', '');
  const { svar, ms } = await s.kald('switch_tab', { tab_id: 1 });
  assert.equal(svar.id, 1, JSON.stringify(svar));
  assert.deepEqual(svar.dialog_open, { type: 'beforeunload', message: '' }, JSON.stringify(svar));
  assert.equal(svar.visibility, null, 'the page cannot be asked while a dialog holds it');
  assert.match(svar.note, /browser_handle_dialog/);
  assert.ok(ms < 1000, `the answer took ${ms} ms (the tester saw 30 s)`);
  assert.equal(s.scripting(), 0, 'a script was sent to a page held by a dialog');
  assert.deepEqual(ren(s.u.optager.til('tabs.update').map((call) => call.args)), [[1, { active: true }]],
    'The destination tab must become active even when its dialog is open');
});

test('#159: switch_tab to a page that does not answer (a dialog the extension never saw) gives up after the gate, not after 30 s', async () => {
  const s = sele();
  s.u.hent('NAV_FRISTER').port = 300;
  const { svar, ms } = await s.kald('switch_tab', { tab_id: 1 });
  assert.equal(svar.id, 1, JSON.stringify(svar));
  assert.equal(svar.visibility, null);
  assert.equal(svar.dialog_open, undefined, 'no box was seen, so none may be claimed');
  assert.match(svar.note, /did not answer/i);
  assert.ok(ms >= 250 && ms < 2000, `the answer took ${ms} ms`);
});

test('#159: switch_tab on a normal tab still reports the visibility', async () => {
  const s = sele({ sideHaenger: false });
  const { svar } = await s.kald('switch_tab', { tab_id: 1 });
  assert.equal(svar.visibility, 'visible', JSON.stringify(svar));
  assert.equal(svar.dialog_open, undefined);
  assert.equal(s.scripting(), 1);
});
