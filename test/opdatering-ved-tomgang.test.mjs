/**
 * En butiksopdatering slaar igennem uden en genstart af Chrome (28/11-2026).
 *
 * MAALT i en rigtig Chrome: butikken udleverede 1.33.0 fra 06.15, Chrome hentede den 07.18.35 og lagde den i
 * «idle_install_info» (delay_install_reason 2 = vent paa tomgang), og udvidelsen koerte stadig 1.31.0 over fire timer senere.
 * Broen lader aldrig udvidelsen blive tom, og uden en lytter paa runtime.onUpdateAvailable venter Chrome til naeste genstart.
 *
 * Kontrakten:
 *  - onUpdateAvailable genindlaeser udvidelsen, naar ingen kommando koerer og ingen har koert i 30 s
 *  - en kommando, der er i gang (fx browser_ask_user, der venter paa brugeren), bliver aldrig afbrudt af genindlaesningen
 *  - den ventende version overlever en suspenderet service worker (storage.session), og hjerteslaget proever igen
 *  - uden en ventende opdatering genindlaeser hjerteslaget ingenting
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { indlaesUdvidelse, OFFSCREEN_AFSENDER } from './hjaelp/udvidelses-sele.mjs';

const STILLE = 30_000;

/** Udvidelsen med et virtuelt ur, et storage.session der husker, og et sessionslager der kan holdes tilbage. */
function udvidelse({ session = {}, sessionerHoldes = null } = {}) {
  let nu = 1_000_000_000;
  const gemt = { ...session };
  const u = indlaesUdvidelse({
    ur: () => nu,
    svar: {
      'storage.session.get': (spec) => {
        const ud = {};
        for (const [k, v] of Object.entries(spec || {})) ud[k] = k in gemt ? gemt[k] : v;
        return ud;
      },
      'storage.session.set': (o) => { Object.assign(gemt, o); },
      // restoreSessions er kommandoens foerste skridt: holdes lageret tilbage, er kommandoen i gang
      'storage.local.get': (spec) => (spec && 'sessions' in spec && sessionerHoldes ? sessionerHoldes.then(() => ({ sessions: {} })) : { ...(spec || {}) }),
      'runtime.sendMessage': (m) => (m?.type === 'bmcp_ping' ? { ok: true, version: '1.34.0' } : undefined),
    },
  });
  return { u, gemt, frem: (ms) => { nu += ms; }, genindlaest: () => u.optager.antal('runtime.reload') };
}

// 1.35 (F8): baggrunden udfoerer kun en kommando fra udvidelsens eget offscreen-dokument uden fane. Med en tom afsender afviser den
// kommandoen, foer kommandoStart() koerer, og saa er ingen kommando «i gang» - proeven maaler da intet. Derfor broens egen afsender.
const kommando = (u, svar) => u.fyr('runtime.onMessage',
  { type: 'mcp_command', port: 9009, method: 'findes_ikke', params: {}, pid: 1, gen: 1 }, OFFSCREEN_AFSENDER, svar);
const naeste = () => new Promise((r) => setImmediate(r));

test('udvidelsen lytter paa onUpdateAvailable', () => {
  const { u } = udvidelse();
  assert.equal((u.lyttere.get('runtime.onUpdateAvailable') || []).length, 1,
    'ingen lytter: Chrome venter med opdateringen til browseren genstartes');
});

test('en opdatering uden kommandoer i gang genindlaeser udvidelsen én gang og gemmer versionen', async () => {
  const { u, gemt, genindlaest } = udvidelse();
  await u.fyr('runtime.onUpdateAvailable', { version: '1.34.0' });
  await naeste();
  assert.equal(genindlaest(), 1, 'opdateringen blev ikke installeret');
  assert.equal(gemt.bmcpOpdateringVenter, '1.34.0', 'versionen blev ikke gemt til en suspenderet service worker');
});

test('en kommando i gang afbrydes ikke; genindlaesningen venter 30 s stille efter den', async () => {
  let slip;
  const holdt = new Promise((r) => { slip = r; });
  const { u, frem, genindlaest } = udvidelse({ sessionerHoldes: holdt });
  const svar = [];
  await kommando(u, (r) => svar.push(r));
  await u.fyr('runtime.onUpdateAvailable', { version: '1.34.0' });
  await naeste();
  assert.equal(genindlaest(), 0, 'udvidelsen blev genindlaest midt i en kommando');
  assert.equal(await u.hent('opdaterVedTomgang')(), false);
  assert.equal(genindlaest(), 0);

  slip();
  for (let i = 0; i < 5 && !svar.length; i++) await naeste();
  assert.equal(svar.length, 1, 'kommandoen blev ikke svaret');
  frem(STILLE - 5_000);
  assert.equal(await u.hent('opdaterVedTomgang')(), false, 'genindlaest 25 s efter en kommando - for tidligt');
  assert.equal(genindlaest(), 0);

  frem(5_001);
  assert.equal(await u.hent('opdaterVedTomgang')(), true, 'ikke genindlaest efter 30 s stilhed');
  assert.equal(genindlaest(), 1);
});

test('efter en suspenderet service worker finder hjerteslaget den ventende opdatering', async () => {
  const { u, genindlaest } = udvidelse({ session: { bmcpOpdateringVenter: '1.34.0' } });
  await u.fyr('alarms.onAlarm', { name: 'ensure-offscreen' });
  for (let i = 0; i < 5 && !genindlaest(); i++) await naeste();
  assert.equal(genindlaest(), 1, 'hjerteslaget saa ikke den gemte opdatering');
});

test('uden en ventende opdatering genindlaeser hjerteslaget ingenting', async () => {
  const { u, genindlaest } = udvidelse();
  await u.fyr('alarms.onAlarm', { name: 'ensure-offscreen' });
  for (let i = 0; i < 5; i++) await naeste();
  assert.equal(genindlaest(), 0, 'hjerteslaget genindlaeste uden en opdatering - broen ville falde hvert minut');
});
