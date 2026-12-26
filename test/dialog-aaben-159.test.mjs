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
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';

// The ask_user control can outlive the 4-second race. Close only timers started by these harnesses.
const timers = new Set();
afterEach(() => { for (const timer of timers) { clearTimeout(timer); clearInterval(timer); } timers.clear(); });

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
  u.ctx.setTimeout = (...args) => { const timer = setTimeout(...args); timers.add(timer); return timer; };
  u.ctx.setInterval = (...args) => { const timer = setInterval(...args); timers.add(timer); return timer; };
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

// The rest of finding 2: every tool that talks to the page answers from the same knowledge, at one place (dispatch), not only the two
// tools the tester happened to call.
const SIDE_KALD = {
  get_page_content: {}, snapshot: {}, extract_list: { container_selector: 'ul', item_selector: 'li' }, screenshot: {},
  click: { selector: '#a' }, fill: { selector: '#a', value: 'x' }, set_date: { selector: '#a', date: '2026-01-02' },
  dismiss_overlays: {}, set_combobox: { selector: '#a', value: 'x' }, drop_file: { selector: '#a', name: 'a.txt', data: 'eA==' },
  wait: { selector: '#a', timeout: 3000 }, press_key: { key: 'Enter' }, scroll: {}, double_click: { selector: '#a' },
  right_click: { selector: '#a' }, click_xy: { x: 1, y: 1 }, hover: { selector: '#a' }, select_option: { selector: '#a', option: 'x' },
  get_local_storage: {}, set_local_storage: { items: { a: 'b' } }, console_logs: {}, ask_user: { question: 'Leave?' },
  select_frame: { selector: 'iframe' }, solve_captcha: {}, upload_file: { selector: '#a', files: [] },
  fill_secret: { selector: '#a' }, secret_to_keychain: { selector: '#a' },
};

for (const [metode, params] of Object.entries(SIDE_KALD)) {
  test(`#159: ${metode} on a tab with an open dialog answers dialog-open at once, and touches nothing`, async () => {
    const s = sele();
    await s.aabn(1, 'confirm', 'Delete this item?');
    const { svar, ms } = await s.kald(metode, { ...params });
    assert.equal(svar.error, 'dialog-open', JSON.stringify(svar));
    assert.equal(svar.ok, false);
    assert.equal(svar.sent, false);
    assert.equal(svar.tab_id, 1);
    assert.equal(svar.dialog_type, 'confirm');
    assert.match(svar.note, /browser_handle_dialog/);
    assert.match(svar.note, /nothing was sent/i);
    assert.ok(svar.note.length <= 700, 'the server drops a longer note on the two secret tools');
    assert.ok(ms < 1000, `the answer took ${ms} ms`);
    assert.equal(s.u.optager.antal('debugger.sendCommand'), 0, 'something was sent to the debugger');
    assert.equal(s.scripting(), 0, 'a script was sent to a page held by a dialog');
  });
}

test('#159: list_tabs and close_tab still work while the dialog is open', async () => {
  const s = sele();
  await s.aabn(1, 'confirm', 'Delete this item?');
  assert.notEqual((await s.kald('list_tabs', {})).svar.error, 'dialog-open');
  assert.notEqual((await s.kald('close_tab', { tab_id: 2 })).svar.error, 'dialog-open');
  assert.notEqual((await s.kald('handle_dialog', { action: 'dismiss' })).svar.error, 'dialog-open');
});

test('#159: the advice for "Leave site?" does not send the agent to browser_ask_user while the box is still open', async () => {
  const s = sele();
  await s.aabn(1, 'beforeunload', '');
  const { svar } = await s.kald('click', { selector: '#a' });
  assert.match(svar.note, /dismiss[^.]*first[^.]*browser_ask_user/i, svar.note);
});

// Review of the guard: it may only refuse while the box STANDS. The coordinator can hold a box that is already answered (Chrome never
// confirmed it) and could hold one from before our own detach (Chrome sends no onDetach for that) - a guard that trusted those would shut every
// page tool out of the tab, for good.
test('#159: a box that was answered, but never confirmed closed, does not shut the page tools out', async () => {
  const s = sele({ sideHaenger: false });
  s.u.hent('NAV_FRISTER').luk = 60;
  await s.aabn(1, 'confirm', 'Delete this item?');
  const svaret = await s.kald('handle_dialog', { action: 'dismiss' });
  assert.equal(svaret.svar.error, 'dialog-unconfirmed', JSON.stringify(svaret.svar));
  assert.match(svaret.svar.note, /browser_screenshot/, 'the advice names a page tool, so that tool must be let through');
  for (const metode of ['execute_script', 'screenshot', 'ask_user', 'snapshot']) {
    const { svar } = await s.kald(metode, metode === 'execute_script' ? { code: '6 * 7' } : { question: 'Is a dialog open?' });
    assert.notEqual(svar.error, 'dialog-open', `${metode}: ${JSON.stringify(svar)}`);
  }
});

test('#159: a box from before our own detach is forgotten, and the page tools work after the next attach', async () => {
  const s = sele({ sideHaenger: false });
  assert.equal((await s.kald('execute_script', { code: '6 * 7' })).svar.result, 42);   // attaches the debugger
  await s.aabn(1, 'confirm', 'Delete this item?');
  assert.equal((await s.kald('execute_script', { code: '6 * 7' })).svar.error, 'dialog-open');
  s.u.hent('debuggerForceDetach')(1);
  const { svar } = await s.kald('execute_script', { code: '6 * 7' });
  assert.equal(svar.result, 42, JSON.stringify(svar));
  assert.equal(s.u.hent('dialogFaner').get(1)?.boks ?? null, null, 'navigate, pdf and emulate answer from the same box');
});

test('c-M1: a confirm() that the script itself opens answers dialog-open at once', async () => {
  const s = sele();
  const send = s.u.ctx.chrome.debugger.sendCommand;
  s.u.ctx.chrome.debugger.sendCommand = (maal, metode, p) => {
    if (metode === 'Runtime.evaluate') { queueMicrotask(() => s.aabn(1, 'confirm', 'synkron?')); return hang(); }
    return send(maal, metode, p);
  };
  const { svar, ms } = await s.kald('execute_script', { code: "confirm('synkron?')" });
  assert.equal(svar.error, 'dialog-open', JSON.stringify(svar));
  assert.equal(svar.ok, false);
  assert.equal(svar.sent, true);
  assert.equal(svar.maybe_landed, true);
  assert.deepEqual(svar.dialog_open, { type: 'confirm', message: 'synkron?' });
  assert.match(svar.note, /browser_handle_dialog/);
  assert.ok(ms < 1500, `the answer took ${ms} ms`);
});
