import './del-10-1-mirrors.mjs';
/**
 * #90 (1.36, arasmileska): browser_handle_dialog uden action accepterede en confirm («Delete this item?») og svarede en prompt.
 *
 * 1.33 lukkede «Leave site?»-delen (leave_page). Her er resten: uden action besvares kun en alert (den har kun OK).
 *  - En AABEN confirm eller prompt besvares ikke: svaret er action-required med dialog_type og message, intet sendes til
 *    Chrome, og boksen staar aaben, til agenten kalder igen med action "accept" eller "dismiss".
 *  - En ARMERING uden action svarer kun den naeste alert (som 1.33's armering uden leave_page, der lader «Leave site?» staa):
 *    en confirm/prompt, der aabner, lades staa, den der venter paa armeringen (wait: true, eller klikket) faar action-required
 *    straks, og armeringen bliver til en alert, til den udloeber.
 * Proeverne koerer den AEGTE background.js i udvidelses-selen. Alle var roede paa ffcd21b6 (foer rettelsen), paa naer
 * kontrollerne (alert uden action, action givet, leave_page), som skal vaere groenne begge steder.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { indlaesUdvidelse, ROD } from './hjaelp/udvidelses-sele.mjs';

const ADR = 'https://kladde.example/';
const AABNER = 'Page.javascriptDialogOpening';
const LUKKET = 'Page.javascriptDialogClosed';
const sov = (ms) => new Promise((r) => setTimeout(r, ms));
const vis = (r) => JSON.stringify(r);
// Et kald, der aldrig svarer (eller svarer for sent), bliver et roedt udfald i stedet for en haengende proeve.
const inden = (p, ms) => {
  let ur;
  return Promise.race([p, new Promise((r) => { ur = setTimeout(() => r({ for_sent: ms }), ms); })]).finally(() => clearTimeout(ur));
};

/** En fane med en session, en debugger og en Chrome, der lukker en besvaret boks og melder Closed med svaret (F2). */
function fane() {
  let u = null;
  u = indlaesUdvidelse({ svar: {
    'debugger.attach': undefined,
    'debugger.getTargets': [{ tabId: 1, attached: true }],
    'tabs.get': { id: 1, url: ADR, windowId: 1, active: true, status: 'complete' },
    'tabs.query': [{ id: 1, url: ADR, windowId: 1, active: true }],
    'debugger.sendCommand': (_m, metode, p = {}) => {
      if (metode === 'Page.handleJavaScriptDialog') {
        setTimeout(() => u.fyr('debugger.onEvent', { tabId: 1 }, LUKKET, { result: p.accept === true }), 5);
      }
      return {};
    },
  } });
  u.hent('sessions').set(9876, { tabIds: new Set([1]), activeTabId: 1, groupId: 1, label: 'Claude 1', color: 'blue' });
  Object.assign(u.hent('NAV_FRISTER'), { port: 250, luk: 300, loft: 900 });
  return {
    u,
    dialog: (params = {}) => u.hent('dispatch')(9876, 'handle_dialog', params),
    aabn: (type, message = 'Delete this item?') =>
      u.fyr('debugger.onEvent', { tabId: 1 }, AABNER, { type, message: type === 'beforeunload' ? '' : message }),
    menneskeLukker: (accept) => u.fyr('debugger.onEvent', { tabId: 1 }, LUKKET, { result: accept }),
    svar: () => u.optager.til('debugger.sendCommand').filter((k) => k.args[1] === 'Page.handleJavaScriptDialog').map((k) => k.args[2]),
    boks: () => u.hent('dialogFaner').get(1)?.boks || null,
    armering: () => u.hent('armeredeDialoger').get(1) || null,
    loefte: () => u.hent('dialogLoefter').get(1),
    ryd: () => { const a = u.hent('armeredeDialoger').get(1); if (a) clearTimeout(a.timer); },
  };
}

// ── En aaben boks ───────────────────────────────────────────────────────────────────────────────────────────────────────

test('#90: en aaben confirm uden action besvares ikke - action-required med type og besked, intet sendt, boksen staar', async () => {
  const f = fane();
  await f.aabn('confirm', 'Delete this item?');
  const r = await inden(f.dialog({}), 2000);
  assert.equal(r.ok, false, vis(r));
  assert.equal(r.error, 'action-required', vis(r));
  assert.equal(r.dialog_type, 'confirm');
  assert.equal(r.message, 'Delete this item?', 'agenten skal kunne se, hvad den bliver spurgt om');
  assert.equal(r.sent, false);
  assert.match(r.note, /action "accept" or "dismiss"/);
  assert.match(r.note, /browser_ask_user/, 'noten skal sige: spoerg brugeren, naar valget betyder noget');
  assert.deepEqual(f.svar(), [], 'confirm\'en blev besvaret uden action - «Delete this item?» blev accepteret');
  assert.ok(f.boks(), 'boksen skal staa aaben, til agenten vaelger');
});

test('#90: en aaben prompt uden action besvares ikke - heller ikke med text', async () => {
  for (const params of [{}, { text: 'Gustav' }, { action: 'ok' }]) {
    const f = fane();
    await f.aabn('prompt', 'Name?');
    const r = await inden(f.dialog(params), 2000);
    assert.equal(r.error, params.action === undefined ? 'action-required' : 'invalid-action', `${vis(params)}: ${vis(r)}`);
    if (params.action === undefined) assert.equal(r.dialog_type, 'prompt');
    assert.deepEqual(f.svar(), [], `${vis(params)}: prompten blev besvaret uden action`);
    assert.ok(f.boks());
  }
});

test('#90: et action, der ikke er accept eller dismiss, taeller som intet action - en confirm besvares ikke', async () => {
  const f = fane();
  await f.aabn('confirm');
  const r = await inden(f.dialog({ action: 'ok' }), 2000);
  assert.equal(r.error, 'invalid-action', vis(r));
  assert.deepEqual(f.svar(), []);
  assert.ok(f.boks(), 'the confirm must remain open');
});

test('#90 kontrol: en aaben alert uden action accepteres stadig - den har kun OK', async () => {
  const f = fane();
  await f.aabn('alert', 'Saved');
  const r = await inden(f.dialog({}), 2000);
  assert.equal(r.ok, true, vis(r));
  assert.equal(r.action, 'accept');
  assert.equal(r.dialog_type, 'alert');
  assert.deepEqual(f.svar().map((p) => p.accept), [true]);
  assert.equal(f.boks(), null);
});

test('#90 kontrol: en aaben confirm med action besvares som bedt - accept og dismiss', async () => {
  for (const action of ['accept', 'dismiss']) {
    const f = fane();
    await f.aabn('confirm');
    const r = await inden(f.dialog({ action }), 2000);
    assert.equal(r.ok, true, vis(r));
    assert.equal(r.action, action);
    assert.deepEqual(f.svar().map((p) => p.accept), [action === 'accept']);
  }
  const p = fane();
  await p.aabn('prompt', 'Name?');
  const r = await inden(p.dialog({ action: 'accept', text: 'Gustav' }), 2000);
  assert.equal(r.ok, true, vis(r));
  assert.equal(p.svar()[0].promptText, 'Gustav');
});

// ── En armering ─────────────────────────────────────────────────────────────────────────────────────────────────────────

test('#90: en armering uden action siger, at den kun svarer en alert (action_required_for)', async () => {
  const f = fane();
  const r = await f.dialog({ timeout: 2000 });
  f.ryd();
  assert.equal(r.ok, true, vis(r));
  assert.equal(r.armed, true);
  // Listen skabes i udvidelsens vm-kontekst (en anden Array-prototype), saa den strenge sammenligning faar en kopi i proevens egen.
  // MAALT 9/12 23.36: uden kopien var proeven roed med to lister, der saa ens ud.
  assert.ok(Array.isArray(r.action_required_for), vis(r));
  assert.deepEqual([...r.action_required_for], ['confirm', 'prompt'], vis(r));
  assert.match(r.note, /only the next alert/);
  assert.doesNotMatch(r.note, /alert, confirm or prompt on this tab is accepted/, 'noten lover stadig, at en confirm accepteres');
  const med = await fane().dialog({ action: 'accept', timeout: 2000 });
  assert.equal(med.action_required_for, undefined, 'med action gaelder armeringen alle tre - feltet hoerer kun til uden action');
});

test('#90: en armering uden action svarer ikke en confirm - den ventende faar action-required, og armeringen er brugt (én armering, ét svar)', async () => {
  const f = fane();
  await f.dialog({ timeout: 2000 });
  const loefte = f.loefte();
  await f.aabn('confirm', 'Delete this item?');
  await sov(30);
  assert.deepEqual(f.svar(), [], 'armeringen uden action accepterede confirm\'en');
  assert.ok(f.boks(), 'confirm\'en skal staa aaben til agenten');
  const venter = await inden(loefte, 500);
  assert.equal(venter.error, 'action-required', `klikket/wait skal have besked med det samme: ${vis(venter)}`);
  assert.equal(venter.dialog_type, 'confirm');
  assert.equal(venter.message, 'Delete this item?');
  // Review 10/12 (Opus S3): armeringen er brugt, da den ventende fik action-required. Blev den staaende, accepterede den den
  // alert, der kom efter agentens svar paa confirm'en, i stilhed - og ingen fik alertens tekst.
  assert.equal(f.armering(), null, 'armeringen blev staaende efter action-required');
  await f.menneskeLukker(false);
  await f.aabn('alert', 'Could not delete');
  await sov(30);
  assert.deepEqual(f.svar(), [], 'en gammel armering accepterede alerten efter confirm\'en');
  assert.equal(f.boks() && f.boks().message, 'Could not delete', 'alerten skal staa aaben med sin tekst til agentens naeste kald');
});

test('#90: en armering uden action svarer heller ikke en prompt', async () => {
  const f = fane();
  await f.dialog({ text: 'Gustav', timeout: 2000 });
  await f.aabn('prompt', 'Name?');
  await sov(30);
  f.ryd();
  assert.deepEqual(f.svar(), [], 'armeringen uden action svarede prompten');
  assert.ok(f.boks());
});

test('#90: wait:true uden action svarer action-required, saa snart en confirm aabner - ikke efter armeringens levetid', async () => {
  const f = fane();
  const p = f.dialog({ wait: true, timeout: 2000 });
  for (let i = 0; i < 100 && !f.armering(); i++) await sov(5);
  assert.ok(f.armering(), 'armeringen blev ikke sat');
  await f.aabn('confirm', 'Delete this item?');
  const r = await inden(p, 1000);
  f.ryd();
  assert.equal(r.error, 'action-required', vis(r));
  assert.equal(r.dialog_type, 'confirm');
  assert.deepEqual(f.svar(), []);
});

test('#90 kontrol: en armering med action accept svarer stadig en confirm', async () => {
  const f = fane();
  await f.dialog({ action: 'accept', timeout: 2000 });
  await f.aabn('confirm');
  await sov(30);
  assert.deepEqual(f.svar().map((p) => p.accept), [true]);
});

test('#90 kontrol: uden action, men med leave_page:true svarer armeringen «Leave site?» som foer - men stadig ikke en confirm', async () => {
  const f = fane();
  const r = await f.dialog({ leave_page: true, timeout: 2000 });
  assert.match(r.note, /only the next alert or "Leave site\?"/, vis(r));
  assert.match(r.note, /dropped, so an alert or "Leave site\?" after it is not answered either/, vis(r));
  // Uden en confirm imellem svarer armeringen stadig «Leave site?», som foer.
  await f.aabn('beforeunload');
  await sov(30);
  assert.deepEqual(f.svar().map((p) => p.accept), [true]);
});

test('#90 (review S3): en armering med leave_page:true, men uden action, droppes ogsaa, naar en confirm aabner foerst - én armering, ét svar', async () => {
  const f = fane();
  await f.dialog({ leave_page: true, timeout: 2000 });
  await f.aabn('confirm');
  await sov(30);
  assert.deepEqual(f.svar(), [], 'leave_page er samtykke til at forlade siden, ikke til en confirm');
  assert.equal(f.armering(), null, 'armeringen skulle vaere droppet, da confirm\'en fik action-required');
  await f.menneskeLukker(false);
  await f.aabn('beforeunload');
  await sov(30);
  assert.deepEqual(f.svar(), [], 'en droppet armering maa ikke svare en senere «Leave site?»');
});

// ── Hilsenen og kopien ──────────────────────────────────────────────────────────────────────────────────────────────────

test('#90: udvidelsens fulde hilsen melder dialog_action_required, og npm-pakkens kopi af udvidelsen er byteidentisk', () => {
  const kilde = readFileSync(join(ROD, 'extension/offscreen.js'), 'utf8');
  const fra = kilde.indexOf('function byggFuldHilsen()');
  assert.ok(fra >= 0, 'byggFuldHilsen findes ikke');
  const blok = kilde.slice(fra, kilde.indexOf('\n}\n', fra));
  assert.match(blok, /dialog_action_required: true/, 'serveren kan ikke se, at udvidelsen lader en confirm uden action staa');
  for (const fil of ['background.js', 'offscreen.js']) {
    assert.ok(readFileSync(join(ROD, 'extension', fil)).equals(readFileSync(join(ROD, 'mcp-server/extension', fil))),
      `mcp-server/extension/${fil} er ikke en byteidentisk kopi`);
  }
});
