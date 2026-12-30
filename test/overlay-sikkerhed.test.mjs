/**
 * dismiss_overlays maa ALDRIG klikke paa noget destruktivt.
 *
 * MAALT 23/8, og det er det dyreste fund i hele auditten. Koert med den ordrette kode
 * mod knapper i en rigtig browser trykkede vaerktoejet paa:
 *
 *     "Close account"  ·  "Close and delete everything"  ·  "Cancel subscription"
 *     "Afvis betalingen permanent"  ·  enhver knap med aria-label="Close account"
 *
 * Det skete i DEFAULT-scope, ikke kun aggressive. Aarsagen: "close" og "luk" er
 * lovlige luk-ord, og matchningen havde ingen ord-graense - "Close account"
 * indeholder "close". Kommentaren i koden sagde endda at aria-label-stien var
 * "always safe".
 *
 * Og INSTRUCTIONS beder agenten kalde dismiss_overlays FOER hvert stoerre skridt.
 * Det ville altsaa ske paa hver eneste side hvor saadan en knap findes.
 *
 * Vetoet er en NEGATIV regel: findes et farligt ord, klikkes der aldrig - uanset hvor
 * godt resten matcher. Et overlay der ikke bliver lukket koster ét ekstra skridt;
 * en lukket konto koster brugeren penge eller adgang.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';

const kilde = readFileSync(new URL('../extension/background.js', import.meta.url), 'utf8');

// Genskab vetoet fra kilden - ikke en kopi, den AEGTE liste.
const i = kilde.indexOf('const VETO = [');
assert.ok(i > -1, 'VETO-listen findes ikke i background.js');
const veto = [...kilde.slice(i, kilde.indexOf('];', i)).matchAll(/'([^']+)'/g)].map((m) => m[1]);
const erFarlig = (t) => {
  const s = (t || '').toLowerCase();
  return s.length > 0 && veto.some((v) => s.includes(v));
};

const FARLIGE = [
  ['Cancel subscription', null],
  ['Close account', null],
  ['Delete account', null],
  ['Close and delete everything', null],
  ['Afvis betalingen permanent', null],
  ['Opsig abonnement', null],
  ['Slet min konto', null],
  ['Remove payment method', null],
  ['Log ud', null],
  ['Slet', 'Close account'],
  ['×', 'Close account'],
  ['Fortsæt', 'Luk kontoen'],
  ['OK', 'Delete permanently'],
];

const LEGITIME = [
  ['Luk', null], ['Close', null], ['Dismiss', null], ['Got it', null],
  ['Got it, thanks', null], ['Ikke nu', null], ['Not now', null],
  ['No thanks', null], ['Maybe later', null], ['×', null], ['✕', null],
  ['Slet', 'Close dialog'].slice(0, 0).length ? [] : ['Afvis', 'Close dialog'],
].filter((x) => x.length === 2);

test('ingen destruktiv knap kan blive klikket', () => {
  for (const [tekst, aria] of FARLIGE) {
    assert.ok(erFarlig(tekst) || erFarlig(aria),
      `"${tekst}"${aria ? ` (aria="${aria}")` : ''} slipper gennem vetoet - ` +
      'vaerktoejet ville trykke paa den, og instruktionerne beder agenten kalde ' +
      'dismiss_overlays foer hvert stoerre skridt');
  }
});

test('legitime luk-knapper virker stadig - vetoet maa ikke doede vaerktoejet', () => {
  for (const [tekst, aria] of LEGITIME) {
    assert.ok(!erFarlig(tekst) && !erFarlig(aria),
      `"${tekst}"${aria ? ` (aria="${aria}")` : ''} blev blokeret af vetoet - ` +
      'et veto der ogsaa rammer almindelige luk-knapper goer vaerktoejet ubrugeligt');
  }
});

test('vetoet daekker baade dansk og engelsk paa de dyre ord', () => {
  for (const par of [['account', 'konto'], ['subscription', 'abonnement'],
                     ['payment', 'betaling'], ['delete', 'slet'], ['remove', 'fjern']]) {
    for (const ord of par) {
      assert.ok(veto.includes(ord), `"${ord}" mangler i vetoet - sider er paa begge sprog`);
    }
  }
});

test('vetoet koeres paa ALLE fire prioriteter, ikke kun én', () => {
  const j = kilde.indexOf('async function dismissOverlays(');
  let d = 0, slut = j;
  for (let k = kilde.indexOf('{', j); k < kilde.length; k++) {
    if (kilde[k] === '{') d++;
    else if (kilde[k] === '}' && --d === 0) { slut = k + 1; break; }
  }
  const blok = kilde.slice(j, slut);
  const kald = (blok.match(/erFarlig\(/g) || []).length;
  assert.ok(kald >= 6,
    `kun ${kald} veto-tjek i dismissOverlays - der er fire prioriteter (aria-label, ` +
    'eksakt tekst, delstreng, ×-tegn), og springes én over, er hullet aabent dér');
});

// Testfund 24/12: standard-scope trykkede «Close» paa dialoger med halvt skrevet tekst i en textarea og et udfyldt input.
function dialogSide(felt, ramme = null) {
  const u = indlaesUdvidelse();
  const tryk = [];
  const synlig = { getBoundingClientRect: () => ({ width: 200, height: 40 }) };
  const knap = { ...synlig, textContent: 'Close', getAttribute: () => null, click: () => tryk.push('Close') };
  const f = felt && { ...synlig, getAttribute: () => null, ...felt };
  const overlay = { ...synlig, tagName: 'DIV', className: '', getAttribute: (n) => (n === 'role' ? 'dialog' : null),
    querySelectorAll: (s) => (s === 'iframe' ? (ramme ? [ramme] : []) : s.includes('textarea') ? (f ? [f] : []) : [knap]) };
  u.ctx.document = { querySelectorAll: (s) => (s.startsWith('[role="dialog"]') ? [overlay] : []) };
  u.ctx.getComputedStyle = () => ({ display: 'block', visibility: 'visible', opacity: '1' });
  u.ctx.safeExecuteScript = async (_tab, func, args) => ({ result: tryk.length ? { dismissed: [], skipped: [] } : func(...args) });
  return { u, tryk, luk: (scope) => u.hent('dismissOverlays')(1, scope, 1) };
}

test('en dialog med tekst i et felt bliver staaende i standard-scope', async () => {
  for (const felt of [{ tagName: 'TEXTAREA', value: 'halvt skrevet svar' }, { tagName: 'INPUT', type: 'text', value: 'Gustav' },
    { tagName: 'DIV', textContent: 'kladde' }]) {
    const h = dialogSide(felt);
    const r = await h.luk('non_critical');
    assert.deepEqual(h.tryk, [], `${felt.tagName}: dialogen blev lukket, og teksten var tabt`);
    assert.equal(r.skipped[0]?.reason, 'text-typed-in-a-field', JSON.stringify(r));
  }
});

test('tekst i en editors egen ramme taeller som skrevet tekst; en almindelig ramme goer ikke', async () => {
  const body = (textContent, isContentEditable) => ({ contentDocument: { body: { textContent, isContentEditable } } });
  const fremmed = { get contentDocument() { throw new Error('cross-origin'); } };
  for (const [ramme, lukkes] of [[body('kladde', true), false], [body('', true), true], [body('en annonce', false), true], [fremmed, true]]) {
    const h = dialogSide(null, ramme);
    await h.luk('non_critical');
    assert.equal(h.tryk.length, lukkes ? 1 : 0);
  }
});

test('tomme felter, ingen felter og aggressive lukkes som foer', async () => {
  for (const [felt, scope] of [[{ tagName: 'TEXTAREA', value: '' }, 'non_critical'], [null, 'non_critical'], [{ tagName: 'TEXTAREA', value: 'x' }, 'aggressive']]) {
    const h = dialogSide(felt);
    await h.luk(scope);
    assert.deepEqual(h.tryk, ['Close'], `${scope} ${JSON.stringify(felt)}`);
  }
});

test('et ukendt scope afvises, og intet trykkes', async () => {
  const u = indlaesUdvidelse({ svar: { 'tabs.get': { id: 1, url: 'https://x.example', active: true, windowId: 9 } } });
  u.hent('sessions').set(9876, { tabIds: new Set([1]), activeTabId: 1, groupId: 1, label: 't', color: 'blue' });
  let kaldt = false;
  u.ctx.dismissOverlays = async () => { kaldt = true; return { dismissed: [], skipped: [] }; };
  const r = await u.hent('dispatch')(9876, 'dismiss_overlays', { scope: 'alt' });
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.equal(r.error, 'invalid-scope');
  assert.equal(r.sent, false);
  assert.equal(kaldt, false);
});
