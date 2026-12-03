/**
 * Flowets svarlaeser (test/flow/svar.mjs): advarslen om en udvidelse uden parring maa ikke goere svaret ulaeseligt.
 *
 * MAALT 3/12-2026: flowet med 1.35-serveren mod butikkens 1.34-udvidelse (forproeven til npm-foerst, raekke 44) gav 52 roede,
 * fordi serveren laegger advarslen som et ekstra tekstfelt, og flowet laeste JSON af alle felter sat sammen. Spaerren mod
 * butikkens udvidelse kunne derfor aldrig blive groen. Proeverne her er roede med den gamle laesning.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { laesSvar, erGammelAdvarsel, GAMMEL_ADVARSEL } from './flow/svar.mjs';

const ROD = dirname(dirname(fileURLToPath(import.meta.url)));
const kilde = readFileSync(join(ROD, 'mcp-server', 'index.js'), 'utf8');
const serverTekst = kilde.match(/const GAMMEL_UDVIDELSE_ADVARSEL = '([^']+)'/)?.[1];
// Saadan som serveren laegger den paa (index.js: svar.content.push({ type: 'text', text: '\n⚠️ ' + GAMMEL_UDVIDELSE_ADVARSEL }))
const advarsel = { type: 'text', text: '\n⚠️ ' + serverTekst };
const svar = (...content) => ({ result: { content } });

test('serverens advarsel er den, flowet skiller fra (ordlyden og formen)', () => {
  assert.ok(serverTekst, 'fandt ikke GAMMEL_UDVIDELSE_ADVARSEL i mcp-server/index.js');
  assert.ok(serverTekst.startsWith(GAMMEL_ADVARSEL), `serverens tekst begynder ikke med flowets: ${serverTekst}`);
  assert.match(kilde, /content\.push\(\{ type: 'text', text: '\\n⚠️ ' \+ GAMMEL_UDVIDELSE_ADVARSEL \}\)/, 'serveren laegger ikke advarslen paa i den form, proeven efterligner');
  assert.equal(erGammelAdvarsel(advarsel), true);
});

test('et svar med advarslen bagefter kan laeses, og advarslen taelles', () => {
  const r = laesSvar(svar({ type: 'text', text: '{"tabs":[],"session":"Claude 1"}' }, advarsel));
  assert.deepEqual(r.data, { tabs: [], session: 'Claude 1' });
  assert.equal(r.advaret, true);
  assert.ok(r.tekst.includes(GAMMEL_ADVARSEL), 'hele teksten skal stadig baere advarslen');
  // pairing-needed og ok:false skal stadig kunne ses, ogsaa med advarslen
  const p = laesSvar(svar({ type: 'text', text: '{"ok":false,"error":"pairing-needed","sent":false}' }, advarsel));
  assert.equal(p.data.error, 'pairing-needed');
});

test('uden advarslen er intet aendret, og en tekst, der blot naevner den, skilles ikke fra', () => {
  const r = laesSvar(svar({ type: 'text', text: '{"ok":true}' }));
  assert.deepEqual(r.data, { ok: true });
  assert.equal(r.advaret, false);
  const n = laesSvar(svar({ type: 'text', text: JSON.stringify({ note: serverTekst }) }));
  assert.equal(n.advaret, false);
  assert.equal(n.data.note, serverTekst);
  assert.equal(laesSvar(svar({ type: 'text', text: 'ikke json' })).data, null);
  assert.deepEqual(laesSvar({}), { tekst: '', data: null, advaret: false });
});

test('kalibrering: den gamle laesning (alle felter sat sammen) kunne ikke laese et advaret svar', () => {
  const content = [{ type: 'text', text: '{"tabs":[]}' }, advarsel];
  let gammel = null; try { gammel = JSON.parse(content.map((c) => c.text).join('\n')); } catch {}
  assert.equal(gammel, null);
});

test('flowets to kaldehjaelpere bruger svarlaeseren', () => {
  const run = readFileSync(join(ROD, 'test', 'flow', 'run.mjs'), 'utf8');
  for (const navn of ['const kald = async', 'const raaKald = async']) {
    const i = run.indexOf(navn);
    assert.ok(i >= 0, `${navn} findes ikke i run.mjs`);
    const krop = run.slice(i, run.indexOf('\n};', i));
    assert.match(krop, /laesSvar\(r\)/, `${navn} laeser ikke svaret med laesSvar`);
    assert.doesNotMatch(krop, /JSON\.parse\(tekst\)/, `${navn} laeser stadig JSON af hele teksten`);
  }
});
