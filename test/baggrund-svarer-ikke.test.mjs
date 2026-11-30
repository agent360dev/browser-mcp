/**
 * Broen, naar udvidelsens baggrundsdel ikke svarer (extension/offscreen.js: sendTilBaggrund).
 *
 * MAALT 29/11-2026 i Gustavs Chrome: hvert kald fra tre chats svarede i ni timer «Could not establish connection. Receiving end
 * does not exist.», til Chrome blev genstartet. Chromes ord betyder, at beskeden ikke blev leveret, saa kommandoen er ikke
 * udfoert: et nyt forsoeg er sikkert, og ellers skal agenten have en forklaring og et naeste skridt.
 * Funktionen klippes ud af den aegte kilde (samme greb som test/bro.test.mjs) og koeres mod en stubbet chrome.runtime.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const kilde = readFileSync(new URL('../extension/offscreen.js', import.meta.url), 'utf8');
function udklip(navn) {
  const start = kilde.search(new RegExp(`(async )?function ${navn}\\s*\\(`));
  assert.ok(start > -1, `${navn} findes ikke i offscreen.js`);
  let dybde = 0;
  for (let j = kilde.indexOf(') {', start) + 2; j < kilde.length; j++) {   // kroppens krølle, ikke parametrenes destrukturering
    if (kilde[j] === '{') dybde++;
    else if (kilde[j] === '}' && --dybde === 0) return kilde.slice(start, j + 1);
  }
  throw new Error(`kunne ikke afgraense ${navn}`);
}
const KONST = (kilde.match(/const BAGGRUND_IKKE_NAAET = [^\n]+/) || [])[0];

async function koer(svar, { valg = { pauseMs: 0 } } = {}) {
  assert.ok(KONST, 'BAGGRUND_IKKE_NAAET findes ikke i offscreen.js');
  const kald = [];
  const chrome = { runtime: { sendMessage: async (b) => { kald.push(b); const s = svar[Math.min(kald.length - 1, svar.length - 1)]; if (s instanceof Error) throw s; return s; } } };
  const pauser = [];
  const fn = new Function('chrome', 'setTimeout', `${KONST}\n${udklip('sendTilBaggrund')}\nreturn sendTilBaggrund;`)(chrome, (f, ms) => { pauser.push(ms); f(); });
  const besked = { type: 'mcp_command', method: 'browser_list_tabs' };
  try { return { resultat: await (valg === null ? fn(besked) : fn(besked, valg)), kald, pauser }; }   // null = produktets standardvaerdier
  catch (e) { return { fejl: e.message, kald, pauser }; }
}
const RAA = new Error('Could not establish connection. Receiving end does not exist.');

test('baggrundsdelen svarer: svaret gives uaendret videre, ét kald', async () => {
  const r = await koer([{ tabs: [] }]);
  assert.deepEqual(r.resultat, { tabs: [] });
  assert.equal(r.kald.length, 1);
});

test('baggrundsdelen svarer ikke foerste gang, men anden: ét nyt forsoeg, og svaret kommer igennem', async () => {
  const r = await koer([RAA, { tabs: [1] }]);
  assert.deepEqual(r.resultat, { tabs: [1] });
  assert.equal(r.kald.length, 2);
  assert.deepEqual(r.kald[0], r.kald[1], 'samme besked sendes igen');
});

test('baggrundsdelen svarer slet ikke: agenten faar en forklaring og et naeste skridt, ikke Chromes raa ord alene', async () => {
  const r = await koer([RAA]);
  assert.equal(r.kald.length, 2, 'ét nyt forsoeg, ikke flere');
  assert.match(r.fejl, /background part in Chrome did not answer/);
  assert.match(r.fejl, /the command was NOT run/);
  assert.match(r.fejl, /chrome:\/\/extensions/);
  assert.match(r.fejl, /Receiving end does not exist/, 'Chromes egne ord staar stadig i beskeden');
});

test('andre fejl fra baggrundsdelen gives uaendret videre uden nyt forsoeg (de kan vaere udfoert)', async () => {
  const r = await koer([new Error('No tab with id: 7'), { tabs: [] }]);
  assert.equal(r.fejl, 'No tab with id: 7');
  assert.equal(r.kald.length, 1);
});

// review R 30/11: de farlige fejl er dem, der kommer EFTER levering - de maa aldrig proeves igen (dobbelt klik eller udfyldning)
test('fejl efter levering proeves aldrig igen: Chromes tekster for en lukket kanal og en ugyldig udvidelse gives uaendret videre', async () => {
  for (const tekst of [
    'A listener indicated an asynchronous response by returning true, but the message channel closed before a response was received',
    'The message port closed before a response was received.',
    'Extension context invalidated.',
  ]) {
    const r = await koer([new Error(tekst), { tabs: [] }]);
    assert.equal(r.fejl, tekst, tekst);
    assert.equal(r.kald.length, 1, 'proevet igen efter: ' + tekst);
  }
});

test('pausen foer det nye forsoeg er en halv sekund som standard', async () => {
  const r = await koer([new Error('Could not establish connection. Receiving end does not exist.'), { ok: 1 }], { valg: null });
  assert.deepEqual(r.resultat, { ok: 1 });
  assert.deepEqual(r.pauser, [500]);
});

test('broen bruger sendTilBaggrund til kommandoer', () => {
  const m = kilde.match(/const result = await sendTilBaggrund\((\{[\s\S]*?\})\);/);
  assert.ok(m, 'broen kalder sendTilBaggrund med én besked');
  assert.doesNotMatch(m[1].replace(/params: params \|\| \{\}/, ''), /forsoeg|pauseMs/, 'broen maa ikke aendre antal forsoeg eller pausen');
  assert.match(m[1], /^\{\s*type: 'mcp_command',[\s\S]*\}$/);
  assert.match(kilde, /const result = await sendTilBaggrund\(\{\n\s+type: 'mcp_command',/);
  assert.doesNotMatch(kilde, /const result = await chrome\.runtime\.sendMessage\(\{\n\s+type: 'mcp_command'/);
});
