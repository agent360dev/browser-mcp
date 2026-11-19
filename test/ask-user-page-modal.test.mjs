/**
 * ask_user's prompt against a page that has a modal open: runs the real renderAskPrompt from
 * background.js against the small DOM in hjaelp/prompt-dom.mjs.
 *
 * MEASURED 2026-10-22 in Chrome (login.yahoo.com app passwords, and temp/ask-user-repro): Done could
 * not be clicked and ask_user ran to its timeout when
 *  - a modal set element.inert = true on every <body> child that existed when it opened (Ariakit,
 *    the dialog Yahoo uses) - the prompt had been drawn first and was one of them;
 *  - the page had a native <dialog> open with showModal(), which leaves only the dialog alive;
 *  - a page element in the top layer (a popover) lay over the card - no z-index beats it.
 * Hit-testing and inertness are the browser's; this file proves what the prompt does about them.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROD } from './hjaelp/udvidelses-sele.mjs';
import { lavDom, iDom, vent } from './hjaelp/prompt-dom.mjs';

const bg = readFileSync(join(ROD, 'extension/background.js'), 'utf8');

function funktion(navn) {
  const start = bg.indexOf(`function ${navn}(`);
  assert.ok(start >= 0, `${navn} not found`);
  let d = 0, i = bg.indexOf('{', start);
  for (; i < bg.length; i++) { if (bg[i] === '{') d++; else if (bg[i] === '}' && --d === 0) break; }
  return bg.slice(start, i + 1);
}
const RENDER = funktion('renderAskPrompt');

const spec = (over = {}) => ({ askId: 'ask-1', message: 'Please log in, then click Done', title: 'Agent360 - Action Required',
  fields: [], hasFields: false, sessionLabel: 'Claude 1', position: null, deadline: Date.now() + 60000, ...over });

// The host can be anywhere now (inside a page dialog), so look for it in the whole document.
function tegn(dom = lavDom(), s = spec()) {
  iDom(RENDER, 'renderAskPrompt', dom)(s, false);
  const vaert = dom.document.documentElement.alle().find((n) => n.id === 'a360-overlay' && n.dataset.askId === s.askId);
  const knap = (tekst) => vaert.alle().find((n) => n.tagName === 'BUTTON' && n.textContent.includes(tekst));
  return { dom, vaert, knap };
}

function sideDialog(dom) {
  const d = dom.document.createElement('dialog');
  dom.document.body.appendChild(d);
  return d;
}

test('a modal that makes the rest of the page inert does not disable the prompt (Yahoo, Ariakit)', async () => {
  const { dom, vaert, knap } = tegn();
  // What Ariakit does when its dialog opens: every <body> child it finds, the prompt included.
  for (const n of dom.document.body.children) n.inert = true;
  vaert.setAttribute('aria-hidden', 'true');   // its fallback where inert is missing
  await vent();
  assert.equal(vaert.inert, false, 'the prompt stayed inert, so a click on Done goes to the page behind it');
  assert.equal(vaert.hasAttribute('aria-hidden'), false, 'the prompt stayed aria-hidden');
  knap('Done').fyr('click');
  assert.deepEqual(dom.beskeder, [{ type: 'ask_user_answer', action: 'done', values: {}, askId: 'ask-1' }]);
});

test('the prompt is in the top layer, and comes back on top of a popover the page opens later', () => {
  const { dom, vaert } = tegn();
  assert.ok(dom.document.topLayer.includes(vaert), 'the prompt is not in the top layer, so any page popover or modal is drawn over it');
  const banner = dom.document.createElement('div');
  banner.popover = 'manual';
  dom.document.body.appendChild(banner);
  banner.showPopover();
  dom.fyrVindue('toggle', banner);
  assert.equal(dom.document.topLayer.at(-1), vaert, 'a popover the page opened after the prompt covers it');
});

test('the page\'s own ::backdrop style does not tint the page behind the prompt', () => {
  // Measured in Chrome: a page rule "::backdrop { background: red }" reached the prompt's popover.
  const { vaert } = tegn();
  const css = vaert.alle().filter((n) => n.tagName === 'STYLE').map((n) => n.textContent).join('\n');
  assert.match(css, /:host::backdrop\s*\{[^}]*background:\s*transparent\s*!important/, 'nothing in the prompt overrides a page\'s ::backdrop style');
});

test('a prompt drawn while the page has a modal <dialog> open goes inside it, on top', () => {
  const dom = lavDom();
  const dialog = sideDialog(dom);
  dialog.showModal();
  const { vaert } = tegn(dom);
  assert.equal(vaert.parentNode, dialog, 'the prompt is outside the open modal, where the browser makes everything inert');
  assert.equal(dom.document.topLayer.at(-1), vaert, 'the modal is drawn over the prompt');
});

test('a modal opened after the prompt takes the prompt in, and lets it out again when it closes', () => {
  const { dom, vaert } = tegn();
  const dialog = sideDialog(dom);
  dialog.showModal();
  assert.equal(vaert.parentNode, dialog, 'the prompt stayed outside a modal opened after it');
  assert.equal(dom.document.topLayer.at(-1), vaert, 'the modal opened later is drawn over the prompt');
  dialog.close();
  assert.equal(vaert.parentNode, dom.document.body, 'the prompt stayed inside a closed dialog, which is display:none');
  assert.ok(dom.document.topLayer.includes(vaert), 'the prompt left the top layer when the dialog closed');
});

test('a page that keeps making the prompt inert: at most 20 times, and the background is told', async () => {
  const { dom, vaert } = tegn();
  let gentaget = 0;
  const fjendtlig = new dom.MutationObserver(() => { if (vaert.isConnected && !vaert.inert) { gentaget++; vaert.inert = true; } });
  fjendtlig.observe(dom.document.documentElement, { attributes: true, subtree: true });
  vaert.inert = true;
  for (let i = 0; i < 100; i++) await vent();
  fjendtlig.disconnect();
  assert.ok(dom.leveringer() < dom.LOEBSK, 'the prompt and the page took inert on and off without end');
  assert.ok(gentaget <= 21, `the prompt took inert off ${gentaget} times`);
  assert.deepEqual(dom.beskeder, [{ type: 'ask_user_lost', askId: 'ask-1' }], 'the background was not told, so the agent waits for the timeout');
});

// Review of #83 (30/10), first addition: the re-raise had no cap. A page that answers the prompt's raise by raising
// its own element again - or a second script doing what the prompt does - makes the two take turns on top for as long
// as the prompt lives. Like the put-back guard and the inert guard: at most 20 in 2 s, then the prompt gives up and
// the background is told.
test('a page that keeps raising its own popover over the prompt: at most 20 re-raises, and the background is told', async () => {
  const { dom, vaert } = tegn();
  // In Chrome, showing a popover queues a toggle event that capture listeners on window see. The test DOM does not.
  let loeft = 0;
  const vis = vaert.showPopover;
  vaert.showPopover = function () { loeft++; vis.call(this); setTimeout(() => dom.fyrVindue('toggle', vaert)); };
  const banner = dom.document.createElement('div');
  banner.popover = 'manual';
  dom.document.body.appendChild(banner);
  let stop = false;
  const sidenLoefter = () => { banner.hidePopover(); banner.showPopover(); setTimeout(() => dom.fyrVindue('toggle', banner)); };
  dom.window.addEventListener('toggle', (e) => { if (!stop && e.target === vaert) sidenLoefter(); });
  sidenLoefter();
  for (let i = 0; i < 300 && !dom.beskeder.length; i++) await vent(1);
  stop = true;
  assert.ok(loeft <= 21, `the prompt and the page took turns on top without end: the prompt raised itself ${loeft} times`);
  assert.deepEqual(dom.beskeder, [{ type: 'ask_user_lost', askId: 'ask-1' }], 'the background was not told, so the agent waits for the timeout');
  assert.equal(vaert.isConnected, false, 'the prompt gave up but stayed on the page');
});

// Second addition: :modal is Chrome 105+. Where the selector is unknown, querySelectorAll throws - and an unguarded
// query stopped the prompt from being drawn at all, so ask_user ran to its timeout with nothing on screen.
test('a Chrome that does not know dialog:modal still draws the prompt, and Done still answers', async () => {
  const dom = lavDom();
  dom.document.querySelectorAll = (sel) => {
    throw new SyntaxError(`Failed to execute 'querySelectorAll' on 'Document': '${sel}' is not a valid selector.`);
  };
  const { vaert, knap } = tegn(dom);
  assert.ok(vaert && vaert.isConnected, 'the prompt was not drawn');
  const banner = dom.document.createElement('div');
  banner.popover = 'manual';
  dom.document.body.appendChild(banner);
  banner.showPopover();
  assert.doesNotThrow(() => dom.fyrVindue('toggle', banner), 'a page popover made the prompt throw');
  await vent();
  knap('Done').fyr('click');
  assert.deepEqual(dom.beskeder, [{ type: 'ask_user_answer', action: 'done', values: {}, askId: 'ask-1' }]);
});

// Third addition: since #83 the prompt also gives up when the page keeps making it inert or keeps covering it, not only
// when the page keeps removing it - and the tool description is where an agent reads what removed_by_page means.
test('the tool description says removed_by_page is a page removing or disabling the prompt', () => {
  const tools = readFileSync(join(ROD, 'mcp-server/tools.js'), 'utf8');
  const ask = tools.slice(tools.indexOf("name: 'browser_ask_user'"), tools.indexOf('inputSchema', tools.indexOf("name: 'browser_ask_user'")));
  assert.match(ask, /removed_by_page when the page keeps removing or disabling the prompt/,
    'removed_by_page is still described as removal only');
});

// R2 (1.34-review F2, 19/11): the re-raise cap (#83) counted every <details> open and close - the toggle event is caught on
// window and the open attribute was watched in the whole document, so each one counted twice - and every popover that
// CLOSED. A <details> never covers the card, and a closing popover uncovers it. On a page with an "Expand all" button or
// tooltip popovers, about ten hovers or details in 2 s ended the question with removed_by_page while the user was answering.
// Now <details> is not counted, and of the popover toggles only one that opens counts (it may cover the card).
test('R2: a page that opens and closes 30 <details> one by one (Expand all, Collapse all) does not end the question', async () => {
  const { dom, vaert, knap } = tegn();
  const alle = [];
  for (let i = 0; i < 30; i++) { const d = dom.document.createElement('details'); dom.document.body.appendChild(d); alle.push(d); }
  await vent();
  for (const d of alle) { d.setAttribute('open', ''); dom.fyrVindue('toggle', d, { newState: 'open' }); await vent(); }
  for (const d of alle) { d.removeAttribute('open'); dom.fyrVindue('toggle', d, { newState: 'closed' }); await vent(); }
  assert.deepEqual(dom.beskeder, [], 'the question was ended because the page opened and closed <details>');
  assert.equal(vaert.isConnected, true, 'the prompt left the page');
  knap('Done').fyr('click');
  assert.deepEqual(dom.beskeder, [{ type: 'ask_user_answer', action: 'done', values: {}, askId: 'ask-1' }]);
});

test('R2: 15 tooltip popovers shown and hidden in 2 s do not end the question - and the prompt is on top after each', async () => {
  const { dom, vaert, knap } = tegn();
  const tip = dom.document.createElement('div');
  tip.popover = 'manual';
  dom.document.body.appendChild(tip);
  for (let i = 0; i < 15; i++) {
    tip.showPopover(); dom.fyrVindue('toggle', tip);   // newState 'open'
    assert.equal(dom.document.topLayer.at(-1), vaert, `hover ${i + 1}: the tooltip covers the prompt`);
    await vent();
    tip.hidePopover(); dom.fyrVindue('toggle', tip);   // newState 'closed'
    await vent();
  }
  assert.deepEqual(dom.beskeder, [], 'the question was ended by tooltips while the user was answering');
  knap('Done').fyr('click');
  assert.deepEqual(dom.beskeder, [{ type: 'ask_user_answer', action: 'done', values: {}, askId: 'ask-1' }]);
});

test('R2: Chrome before 132 (no toggle event for a dialog): a modal opened after the prompt still takes it in', async () => {
  const { dom, vaert } = tegn();
  const dialog = sideDialog(dom);
  // What showModal does, without the toggle event that Chrome before 132 does not fire.
  dialog.modal = true;
  dom.document.topLayer.push(dialog);
  dialog.setAttribute('open', '');
  await vent();
  assert.equal(vaert.parentNode, dialog, 'the dialog\'s open attribute no longer moves the prompt in');
  assert.equal(dom.document.topLayer.at(-1), vaert, 'the modal is drawn over the prompt');
});
