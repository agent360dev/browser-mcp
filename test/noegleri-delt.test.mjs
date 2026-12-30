/**
 * A key split over sibling elements (a page that colours the prefix): browser_secret_to_keychain must save the whole key or nothing, never a half.
 * The real background.js in the house's VM. The keys are made up and built from pieces.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lavFelt, lavHarness } from './hjaelp/hemmelig-sele.mjs';

const FOR = 'sk_' + 'live_';
const BAG = '51H' + 'notarealkey'.repeat(2) + '77Yt';
const HEL = FOR + BAG;
const KAL = { selector: '#key', service: 'stripe', account: 'main', exists: 'none' };

/** An element (or, from a string, a text node) with its children, its box and its display. */
function node(o) {
  if (typeof o === 'string') return { nodeType: 3, nodeValue: o, textContent: o, childNodes: [] };
  const { tag = 'SPAN', boern = [], x = 0, bredde = 100, y = 100, display = 'inline', tekstMellem = '' } = o;
  const el = lavFelt({ tag, label: '' });
  const born = boern.map((b) => (b.nodeType ? b : node(b)));
  Object.assign(el, { nodeType: 1, childNodes: born, display, getBoundingClientRect: () => ({ x, y, left: x, top: y, right: x + bredde, bottom: y + 20, width: bredde, height: 20 }) });
  el.textContent = born.map((b) => b.textContent).join('');
  el.innerText = born.map((b) => b.textContent).join(tekstMellem);
  born.forEach((b, i) => Object.assign(b, { parentNode: el, previousSibling: born[i - 1] ?? null, nextSibling: born[i + 1] ?? null }));
  return el;
}
const span = (tekst, o = {}) => node({ boern: [tekst], ...o });
const rad = (boern, o = {}) => node({ tag: 'DIV', display: 'block', bredde: 600, boern, ...o });
const to = (o = {}, forælder = {}) => rad([span(FOR, { x: 0, ...o }), span(BAG, { x: 100, ...o })], forælder);

async function gem(valgt) {
  const h = lavHarness({ felter: { '#key': valgt } });
  const kald = h.send('secret_to_keychain', KAL);
  const vundet = await Promise.race([kald.then((svar) => ({ svar })), h.kort().then((kort) => ({ kort }))]);
  if (!vundet.kort) return vundet.svar;
  await h.popup({ op: 'gem', id: vundet.kort.id });
  const svar = await kald;
  assert.ok(!JSON.stringify(vundet.kort).includes(BAG), 'the card shows the key');
  return { ...svar, laengde: vundet.kort.laengde };
}
const hele = async (valgt, hvad) => {
  const svar = await gem(valgt);
  assert.equal(svar.ok, true, `${hvad}: ${svar.error}`);
  assert.equal(svar.__forsegl.vaerdi, HEL, `${hvad}: not the whole key`);
  assert.equal(svar.laengde, HEL.length, hvad);
};
const uroert = async (valgt, vaerdi, hvad) => {
  const svar = await gem(valgt);
  assert.equal(svar.ok, true, `${hvad}: ${svar.error}`);
  assert.equal(svar.__forsegl.vaerdi, vaerdi, hvad);
};

test('either half of a split key gives the whole key, from the element that holds them', async () => {
  await hele(to().childNodes[0], 'the prefix');
  await hele(to().childNodes[1], 'the rest');
  await hele(to({}, { tekstMellem: '\n' }).childNodes[1], 'a flex row, where the text of the row has a line break between the pieces');
  await hele(rad([span(FOR, { x: 0 }), BAG]).childNodes[0], 'the rest as a bare text');
  await hele(rad([FOR, span(BAG, { x: 100 })]).childNodes[1], 'the prefix as a bare text');
  await hele(rad([span(FOR, { x: 0 }), node(''), span(BAG, { x: 100 })]).childNodes[2], 'an empty node in between');
  await hele(rad(['\n  ', span(FOR, { x: 0 }), span(BAG, { x: 100 }), '\n']).childNodes[2], 'indented markup');
});

test('when the element around holds more than the key, nothing is read', async () => {
  for (const [hvad, r] of [
    ['a label', rad(['Secret key: ', span(FOR, { x: 80 }), span(BAG, { x: 180 })])],
    ['a button', rad([span(FOR, { x: 0 }), span(BAG, { x: 100 }), node({ tag: 'BUTTON', boern: ['Copy'], x: 260 })])],
  ]) {
    const svar = await gem(r.childNodes[1]);
    assert.equal(svar.ok, false, hvad);
    assert.equal(svar.error, 'field-split', hvad);
    assert.ok(!JSON.stringify(svar).includes(BAG) && !JSON.stringify(svar).includes(FOR), `${hvad}: the answer carries a piece of the key`);
  }
});

test('an element that only stands near others is read as before', async () => {
  const K = HEL;
  await uroert(rad([span(K, { x: 0 }), node({ tag: 'BUTTON', boern: ['Copy_2'], x: 100 })]).childNodes[0], K, 'a button right after');
  await uroert(rad([span(K, { x: 0 }), span('Copy', { x: 100 })]).childNodes[0], K, 'the word Copy right after');
  await uroert(rad([span('Key:', { x: 0 }), span(K, { x: 100 })]).childNodes[1], K, 'a label right before');
  await uroert(rad([span(K, { x: 0 }), span('id_42', { x: 110 })]).childNodes[0], K, 'a span with space around it');
  await uroert(rad([span(K, { x: 0 }), ' ', span('id_42', { x: 100 })]).childNodes[0], K, 'white space between');
  await uroert(rad([span(K, { x: 0 }), node({ tag: 'BR' }), span('id_42', { x: 0, y: 120 })]).childNodes[0], K, 'a line break between');
  await uroert(rad([span(K, { x: 0, display: 'block' }), span('id_42', { x: 0, y: 120, display: 'block' })]).childNodes[0], K, 'blocks under each other');
  await uroert(rad([span('key_77', { x: 0, display: 'table-cell' }), span(K, { x: 100, display: 'table-cell' })]).childNodes[1], K, 'two cells of a table');
  await uroert(rad([span(K, { x: 0 }), '.']).childNodes[0], K, 'a full stop after');
});
