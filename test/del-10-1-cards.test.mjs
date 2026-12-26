import './del-10-1-mirrors.mjs';
/**
 * Del 10.1 (NYT2): the three tools that show a card, on a page that has not answered since the extension attached. No browser, no keychain.
 * They answer within 3 s with nothing shown, filled or saved; their own checks come first, in the same order; a card that IS shown keeps its deadline.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { lavHarness, lavFelt, P, TAB, ventPaa } from './hjaelp/hemmelig-sele.mjs';
import { stopwatch } from './del-10-1-ur.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const slot = (h) => vm.runInContext('hemmelighed', h.u.ctx);   // a `let` of the extension: not a property of its context
const hang = () => new Promise(() => {});
const FILL = ['fill_secret', { selector: '#pw', reason: 'Log in' }];
const KEYCHAIN = ['secret_to_keychain', { selector: '#pw', service: 'del-10-1', account: 'test', exists: 'none' }];
const ASK = ['ask_user', { message: 'Which one?', timeout: 60000 }];

/** `silent.on` decides whether the page answers scripts; `scripts` are the names of what was sent to it. */
function setup({ on = true, svar = {} } = {}) {
  const silent = { on }, scripts = [];
  const h = lavHarness({ felter: { '#pw': lavFelt() }, svar: {
    'scripting.executeScript': (o) => { scripts.push(o.func?.name || 'other'); return silent.on ? hang() : [{ frameId: 0, result: true }]; },
    ...svar,
  } });
  const seen = () => ['tabs.update', 'notifications.create', 'action.setBadgeText'].flatMap((n) => h.optager.til(n).map((c) => [n, c.args]))
    .filter(([n, a]) => n !== 'action.setBadgeText' || ['!', 'KEY'].includes(a[0]?.text));
  return { h, silent, scripts, seen };
}
async function timed(p, ms = 4000) {
  const elapsed = stopwatch(); let t;
  const r = await Promise.race([p, new Promise((ok) => { t = setTimeout(() => ok({ noAnswer: true }), ms); })]);
  clearTimeout(t);
  return { r, ms: elapsed() };
}

for (const [call, truth] of [[ASK, /Nothing was shown to the user\./], [FILL, /Nothing was shown\. Nothing was filled\./], [KEYCHAIN, /Nothing was shown\. Nothing was saved\./]]) {
  test(`cards: ${call[0]} on a silent page answers under 3 s, truthfully, and shows nothing`, async () => {
    const { h, scripts, seen } = setup();
    const { r, ms } = await timed(h.send(...call));
    assert.equal(r.error, 'tab-not-responding', JSON.stringify(r));
    assert.ok(ms < 3000, `${ms} ms`);
    assert.equal(r.ok, false); assert.equal(r.sent, false); assert.equal(r.tab_id, TAB);
    assert.match(r.note, truth);
    assert.doesNotMatch(r.note.replace(truth, ''), /saved|filled|stored|shown/i);
    for (const k of ['filled', 'saved', 'acknowledged']) assert.notEqual(r[k], true);
    // Only the question went to the page: no lookup, no reading, no card.
    assert.deepEqual(scripts, ['sideSvarer']);
    assert.deepEqual(seen(), []);
    assert.equal(h.u.hent('pendingAsks').size, 0);
    assert.equal(slot(h), null, 'the one slot is free again');
  });
}

test('cards: the checks of the secret tools come before the page is asked anything', async () => {
  const cases = [
    ['bad selector type', (h) => h.send('fill_secret', { selector: 'text=Password', reason: 'x' }), 'css-selector-only'],
    ['no reason', (h) => h.send('fill_secret', { selector: '#pw' }), 'invalid-argument'],
    ['bad keychain name', (h) => h.send('secret_to_keychain', { ...KEYCHAIN[1], service: 'a b' }), 'invalid-keychain-name'],
    ['unknown document', (h) => { h.side.dokUkendt = true; return h.send(...FILL); }, 'document-unknown'],
    ['unknown document, keychain', (h) => { h.side.dokUkendt = true; return h.send(...KEYCHAIN); }, 'document-unknown'],
    ['not a web page', (h) => { h.nytDokument('doc-3', 'file:///x.html'); return h.send(...FILL); }, 'page-not-supported'],
    ['own code ran', (h) => { h.u.hent('hemmeligTilfoej')(h.u.hent('agentKodeDok'), TAB, 'doc-1'); return h.send(...FILL); }, 'document-not-clean'],
    ['own code ran, keychain', (h) => { h.u.hent('hemmeligTilfoej')(h.u.hent('agentKodeDok'), TAB, 'doc-1'); return h.send(...KEYCHAIN); }, 'document-not-clean'],
  ];
  for (const [name, run, error] of cases) {
    const { h, scripts } = setup();
    const { r } = await timed(run(h));
    assert.equal(r.error, error, `${name}: ${JSON.stringify(r)}`);
    assert.deepEqual(scripts, [], `${name}: the page was touched before the check`);
  }
});

test('cards: ask_user leaves an older question alone when the page cannot show the new one', async () => {
  const { h, silent } = setup({ on: false });
  let first = null;
  h.send(...ASK).then((x) => { first = x; });
  await ventPaa(() => h.u.hent('pendingAsks').size === 1);
  silent.on = true;
  const { r } = await timed(h.send(...ASK));
  assert.equal(r.error, 'tab-not-responding', JSON.stringify(r));
  assert.equal(first, null, 'the older question was ended: ' + JSON.stringify(first));
  assert.equal(h.u.hent('pendingAsks').size, 1);
  for (const a of [...h.u.hent('pendingAsks').values()]) a.finish({ acknowledged: false, action: 'timeout', values: {} });
});

test('cards: a card that IS shown is not ended after 3 s, not even when the page then goes silent', async () => {
  const a = setup({ on: false });
  const b = lavHarness({ felter: { '#pw': lavFelt() } });
  let asked = null, filled = null;
  a.h.send(...ASK).then((x) => { asked = x; });
  b.send(...FILL).then((x) => { filled = x; });
  await ventPaa(() => a.h.u.hent('pendingAsks').size === 1);
  assert.ok((await b.kort()).id, 'the card of fill_secret is shown');
  a.silent.on = true;
  await sleep(3600);
  assert.equal(asked, null, JSON.stringify(asked));
  assert.equal(filled, null, JSON.stringify(filled));
  assert.equal(a.h.u.hent('pendingAsks').size, 1);
  assert.equal(slot(b)?.tilstand, 'klar');
  for (const q of [...a.h.u.hent('pendingAsks').values()]) q.finish({ acknowledged: false, action: 'timeout', values: {} });
  b.u.hent('afsluttHemmelig')(slot(b), { ok: false, error: 'secret-expired' });
});

test('cards: a page that answers late, but in time, still gets its card', async () => {
  const h = lavHarness({ felter: { '#pw': lavFelt() } });
  const real = h.u.ctx.chrome.scripting.executeScript;
  h.u.ctx.chrome.scripting.executeScript = async (o) => { if (o.func?.name === 'sideSvarer') await sleep(1200); return real(o); };
  const p = h.send(...FILL);
  assert.ok((await h.kort()).id);
  h.u.hent('afsluttHemmelig')(slot(h), { ok: false, error: 'secret-expired' });
  assert.equal((await p).error, 'secret-expired');
});

test('cards: a tab switch while the page is asked stops ask_user: nothing is drawn in the other tab', async () => {
  const { h, seen, scripts } = setup();
  const p = h.send(...ASK);
  await ventPaa(() => scripts.length === 1);
  const s = h.u.hent('sessions').get(P);
  s.tabIds.add(8); s.activeTabId = 8;
  const { r } = await timed(p);
  assert.match(JSON.stringify(r), /active tab changed/);
  assert.deepEqual(seen(), []);
  assert.equal(h.u.hent('pendingAsks').size, 0);
});

// ── round 6: the page goes silent after it has answered the question, before the next call to it ─────────────────────────────────────────────
/** The page stops answering right before the script `name` (`handling`: the first argument, for the two field functions). `wake()` lets it go on. */
function silentFrom(name, handling = null) {
  const h = lavHarness({ felter: { '#pw': lavFelt() } });
  const real = h.u.ctx.chrome.scripting.executeScript, held = [], seen = [];
  let silent = false;
  h.u.ctx.chrome.scripting.executeScript = (o) => {
    seen.push(o.func?.name || 'other');
    if (o.func?.name === name && (handling === null || o.args?.[0] === handling)) silent = true;
    const run = async () => (o.func?.name === 'renderAskPrompt' ? [{ frameId: 0, result: null }] : real(o));
    return silent ? new Promise((ok, no) => held.push(() => run().then(ok, no))) : run();
  };
  return { h, seen, wake: async () => { silent = false; for (const f of held.splice(0)) f(); await sleep(100); } };
}
// A plain field with text can be read by the keychain tool when it is read-only.
const readable = () => ({ '#pw': Object.assign(lavFelt({ type: 'text', label: 'Token', readOnly: true }), { value: 'made-up-MARKER-7731-abcd' }) });

for (const [what, call, name, handling, truth] of [
  ['the lookup', FILL, 'hemmeligtFelt', 'find', /Nothing was shown\. Nothing was filled\./],
  ['the lookup', KEYCHAIN, 'noegleriFelt', 'find', /Nothing was shown\. Nothing was saved\./],
  ['the reading', KEYCHAIN, 'noegleriFelt', 'laes', /Nothing was shown\. Nothing was saved\./],
  ['the drawing', ASK, 'renderAskPrompt', null, /The user has not seen the question in the page\./],
]) {
  test(`cards: the page goes silent before ${what}: ${call[0]} answers under 3 s, frees the slot, and does nothing late`, async () => {
    const { h, seen, wake } = silentFrom(name, handling);
    if (call === KEYCHAIN) Object.assign(h.side.felter, readable());
    const { r, ms } = await timed(h.send(...call));
    assert.ok(seen.includes(name), 'the call had reached ' + what);
    assert.equal(r.error, 'tab-not-responding', JSON.stringify(r));
    assert.ok(ms < 3000, `${ms} ms`);
    assert.equal(r.ok, false); assert.equal(r.sent, false); assert.equal(r.tab_id, TAB);
    assert.match(r.note, truth);
    for (const k of ['filled', 'saved', 'acknowledged']) assert.notEqual(r[k], true);
    assert.equal(slot(h), null, 'the one slot is free again');
    assert.equal(h.u.hent('pendingAsks').size, 0);
    await wake();
    const card = (await h.popup({ op: 'status' })).kort;
    if (card && call === FILL) await h.popup({ op: 'udfyld', id: card.id, vaerdi: 'made-up-late' });
    if (call === FILL) assert.equal(h.felt._v ?? '', '', 'a late card filled the field');
    assert.equal(card, null, 'a card was shown after the call had ended');
    assert.equal(slot(h), null);
    assert.ok(!JSON.stringify([r, h.konsol]).includes('MARKER'));
  });
}

test('cards: the end of the question itself releases ask_user when the page never drew it', async () => {
  const { h } = silentFrom('renderAskPrompt');
  const { r, ms } = await timed(h.send('ask_user', { message: 'Which one?', timeout: 500 }));
  assert.equal(r.error, 'tab-not-responding', JSON.stringify(r));
  assert.ok(ms < 1500, `${ms} ms`);
});

test('cards: a tab we have listened to all along is only busy: the card is waited for, unless a dialog is seen on it', async () => {
  for (const [call, name] of [[FILL, 'hemmeligtFelt'], [ASK, 'renderAskPrompt']]) for (const box of [false, true]) {
    const { h, wake } = silentFrom(name);
    vm.runInContext(`debuggerAttached.add(${TAB}); sideLytter.add(${TAB});`, h.u.ctx);
    let answer = null;
    h.send(...call).then((x) => { answer = x; });
    await sleep(100);
    if (box) vm.runInContext(`staaendeBoks = () => ({ type: 'confirm', message: 'x' });`, h.u.ctx);
    await sleep(2900);
    if (box) { assert.equal(answer?.error, 'tab-not-responding', JSON.stringify(answer)); continue; }
    assert.equal(answer, null, JSON.stringify(answer));
    await wake();
    if (call === FILL) { assert.ok((await h.kort()).id); h.u.hent('afsluttHemmelig')(slot(h), { ok: false, error: 'secret-expired' }); }
    else { assert.equal(answer, null); for (const q of [...h.u.hent('pendingAsks').values()]) q.finish({ acknowledged: true, action: 'done', values: {} }); await ventPaa(() => answer); assert.equal(answer.action, 'done'); }
  }
});

test('cards: the raw text of a refused question to the page goes nowhere', async () => {
  for (const call of [['ask_user', { message: 'Which one?', timeout: 300 }], FILL, KEYCHAIN]) {
    const h = lavHarness({ felter: call === KEYCHAIN ? readable() : { '#pw': lavFelt() } });
    const real = h.u.ctx.chrome.scripting.executeScript;
    h.u.ctx.chrome.scripting.executeScript = async (o) => {
      if (o.func?.name === 'sideSvarer') throw new Error('made-up-SECRET-MARKER-93847');
      return o.func?.name === 'renderAskPrompt' ? [{ frameId: 0, result: null }] : real(o);
    };
    const p = h.send(...call);
    if (call[0] !== 'ask_user') { await ventPaa(() => slot(h)?.tilstand === 'klar'); h.u.hent('afsluttHemmelig')(slot(h), { ok: false, error: 'secret-expired' }); }
    const { r } = await timed(p);
    assert.ok(!r.noAnswer && (r.action === 'timeout' || r.error === 'secret-expired'), JSON.stringify(r));
    assert.ok(!JSON.stringify([r, h.konsol]).includes('MARKER-93847'), JSON.stringify(r));
  }
});
