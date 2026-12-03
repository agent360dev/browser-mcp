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
import { execFileSync } from 'node:child_process';
import { laesSvar, erGammelAdvarsel, GAMMEL_ADVARSEL, sammenlign, vaerktoejsnavne, nyeVaerktoejer, tjekNye, aerligtNej, godtagNej, kodefiler } from './flow/svar.mjs';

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

// ── Raekke 44: en udgivet udvidelse, der er aeldre end serveren (managerens krav 3/12 06.4x) ─────────────────────────────────────
// Listen kommer fra koden: serverens tools.js nu minus tools.js paa 1.34.0's udgivelse i git (tagget v1.34.0, naar det findes; ellers
// 7a1d19b7, som butikkens 1.34.0-pakke er bygget af - kvitteringen i plans). CI tjekker hele historikken ud (fetch-depth: 0).
const REF_134 = (() => {
  for (const ref of ['v1.34.0', '7a1d19b7']) {
    try { execFileSync('git', ['-C', ROD, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { stdio: 'ignore' }); return ref; } catch {}
  }
  return null;
})();
const toolsPaa = (ref) => execFileSync('git', ['-C', ROD, 'show', `${ref}:mcp-server/tools.js`], { encoding: 'utf8' });
const nu = vaerktoejsnavne(readFileSync(join(ROD, 'mcp-server', 'tools.js'), 'utf8'));

test('listen afledes af git: serverens vaerktoejer minus dem paa 1.34.0, kun nye navne', () => {
  assert.ok(REF_134, 'hverken v1.34.0 eller 7a1d19b7 findes i git - proeven kan ikke aflede listen (CI skal tjekke hele historikken ud)');
  const gamle = vaerktoejsnavne(toolsPaa(REF_134));
  assert.equal(gamle.size, 41, `1.34.0 havde 41 vaerktoejer, ${REF_134} giver ${gamle.size}`);
  const nye = nyeVaerktoejer({ serverVaerktoejer: nu, gamleVaerktoejer: gamle, udvidelse: '1.34.0', server: '1.35.0' });
  // Uafhaengigt regnet: hvert navn i nu, der ikke staar i 1.34.0-kilden som navn
  const forventet = [...nu].filter((n) => !toolsPaa(REF_134).includes(`'${n}'`) && !toolsPaa(REF_134).includes(`"${n}"`)).sort();
  assert.deepEqual([...nye].sort(), forventet);
  assert.ok(nye.size > 0 && nye.size === nu.size - [...nu].filter((n) => gamle.has(n)).length);
  assert.deepEqual(tjekNye(nye, gamle, nu), [], 'en afledt liste skal holde reglerne');
});

test('mutant «et 7. vaerktoej paa listen»: et gammelt vaerktoej paa listen er et brud', () => {
  const gamle = new Set(['browser_click', 'browser_navigate']);
  const server = new Set(['browser_click', 'browser_navigate', 'browser_pdf']);
  assert.deepEqual(tjekNye(new Set(['browser_pdf']), gamle, server), []);
  assert.equal(tjekNye(new Set(['browser_pdf', 'browser_click']), gamle, server).length, 1);
  assert.equal(tjekNye(new Set(['browser_pdf', 'browser_findes_ikke']), gamle, server).length, 1);
});

test('mutant «samme version»: undtagelsen gaelder kun en udvidelse, der er AELDRE end serveren', () => {
  const a = { serverVaerktoejer: new Set(['browser_click', 'browser_pdf']), gamleVaerktoejer: new Set(['browser_click']) };
  assert.deepEqual([...nyeVaerktoejer({ ...a, udvidelse: '1.34.0', server: '1.35.0' })], ['browser_pdf']);
  assert.equal(nyeVaerktoejer({ ...a, udvidelse: '1.35.0', server: '1.35.0' }).size, 0, 'samme version: ingen undtagelse');
  assert.equal(nyeVaerktoejer({ ...a, udvidelse: '1.36.0', server: '1.35.0' }).size, 0, 'nyere udvidelse: ingen undtagelse');
  assert.equal(nyeVaerktoejer({ ...a, udvidelse: null, server: '1.35.0' }).size, 0, 'ukendt version: ingen undtagelse');
  assert.equal(nyeVaerktoejer({ ...a, udvidelse: '1.34.0', server: null }).size, 0, 'ukendt serverversion: ingen undtagelse');
  assert.equal(sammenlign('1.34.9', '1.35.0'), -1);
  assert.equal(sammenlign('1.35.0', '1.35'), 0);
});

const AERLIGT = {
  browser_network: 'Error: browser_network exists in this server, but not in your Chrome extension.\n\nThe server can get a newer npm version',
  browser_batch: '{ "ok": false, "error": "batch-not-supported", "sent": false, "extension_version": "1.34.0", "needs": "1.35.0" }',
  browser_recording: '{ "ok": false, "error": "extension-too-old-for-recording", "sent": false, "extension_version": "1.34.0" }',
};

test('mutant «Unknown method godtages»: kun serverens aerlige nej godtages, aldrig den raa fejl', () => {
  for (const [navn, besked] of Object.entries(AERLIGT)) assert.equal(aerligtNej(navn, besked), true, navn);
  assert.equal(aerligtNej('browser_network', 'Error: Unknown method: network'), false);
  assert.equal(aerligtNej('browser_network', 'Error: Unknown method: network ⚠️ ' + GAMMEL_ADVARSEL), false);
  assert.equal(aerligtNej('browser_network', AERLIGT.browser_network.replace('browser_network', 'browser_pdf')), false, 'et andet vaerktoejs nej');
  assert.equal(aerligtNej('browser_batch', AERLIGT.browser_batch.replace('"sent": false', '"sent": true')), false, 'sendt er ikke et nej');
  assert.equal(aerligtNej('browser_network', 'Command timed out after 30000ms: network'), false);
});

test('mutant «et gammelt vaerktoej maa sige aerligt nej»: kun vaerktoejer paa den afledte liste', () => {
  const nye = new Set(['browser_network', 'browser_batch']);
  assert.equal(godtagNej({ navn: 'browser_network', besked: AERLIGT.browser_network, nye }), true);
  const klik = 'Error: browser_click exists in this server, but not in your Chrome extension.';
  assert.equal(godtagNej({ navn: 'browser_click', besked: klik, nye }), false, 'et gammelt vaerktoej skal virke, ikke sige nej');
  assert.equal(godtagNej({ navn: 'browser_network', besked: AERLIGT.browser_network, nye: new Set() }), false, 'uden liste ingen undtagelse');
  assert.equal(godtagNej({ navn: 'browser_network', besked: AERLIGT.browser_network, nye: undefined }), false);
});

test('aftrykket tages af de filer, den maalte udvidelse selv bruger (1.34 to, 1.35 tre)', () => {
  assert.deepEqual(kodefiler("const KODEFILER = ['background.js', 'offscreen.js'];"), ['background.js', 'offscreen.js']);
  assert.deepEqual(kodefiler(readFileSync(join(ROD, 'extension', 'offscreen.js'), 'utf8')), ['background.js', 'offscreen.js', 'parring-protokol.js']);
  assert.throws(() => kodefiler('ingen liste her'), /KODEFILER/);
});

test('flowet bruger reglerne: undtagelsen i proev, svarlaeseren i #klik-aerlighed og aftrykslisten i provide_feedback', () => {
  const run = readFileSync(join(ROD, 'test', 'flow', 'run.mjs'), 'utf8');
  const proev = run.slice(run.indexOf('async function proev('), run.indexOf('\n}\n', run.indexOf('async function proev(')));
  assert.match(proev, /godtagNej\(\{ navn: vaerktoej, besked: e\?\.message, nye: NYE \}\)/);
  const klik = run.slice(run.indexOf("proev('#klik-aerlighed'"), run.indexOf('\n  });', run.indexOf("proev('#klik-aerlighed'")));
  assert.match(klik, /laesSvar\(raa\)/);
  assert.doesNotMatch(klik, /JSON\.parse/);
  assert.match(run, /for \(const fil of kodefiler\(readFileSync\(join\(udvidelsesMappe, 'offscreen\.js'\)/);
  assert.match(run, /if \(process\.env\.BMCP_UDVIDELSE_KILDE\) \{[\s\S]{0,900}nyeVaerktoejer\(/, 'listen afledes kun for en udgivet udvidelse');
  assert.match(run, /tjekNye\(NYE, gamle, new Set\(alle\)\)[\s\S]{0,300}UGYLDIG MAALING/, 'en liste, der bryder reglerne, gor maalingen ugyldig');
});
