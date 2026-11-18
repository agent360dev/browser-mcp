/**
 * 1.34 (#99): BROWSER_MCP_IDLE_TIMEOUT_HOURS styrer serverens tomgangs-exit. Lovet paa GitHub 14/11-2026:
 * «Unset keeps 4 hours, a number sets the hours (`24`), and `0` turns the idle exit off ... Anything under 2 hours, or not a
 * number, is refused with a line on stderr, and the default is used.»
 *
 * vagter.test.mjs koerer reglen (tomgangMs) direkte. Denne fil koerer serverens EGEN blok (broen i en VM, se bro-model.mjs)
 * og maaler at timeren foelger kontakten: at 24 faktisk holder serveren i live efter 5 timer, at 0 ikke saetter nogen timer
 * op (og at et tjek alligevel aldrig lukker), og at linjen paa stderr naar brugerens log.
 */
import assert from 'node:assert/strict';
import { broModel, proeve } from './hjaelp/bro-model.mjs';

const T = 60 * 60 * 1000;

function bro(vaerdi) {
  const env = vaerdi === undefined ? {} : { BROWSER_MCP_IDLE_TIMEOUT_HOURS: vaerdi };
  const m = broModel(env);
  // gracefulShutdown er en attrap i modellen; her husker den grunden, saa proeven kan se HVILKEN graense der lukkede.
  m.k('globalThis.__lukket = []; gracefulShutdown = (g) => { __lukket.push(String(g)); };');
  const efter = (ms) => {
    m.k(`lastActivity = Date.now() - ${ms}; __lukket.length = 0; tomgangTjek();`);
    return JSON.parse(m.k('JSON.stringify(__lukket)'));
  };
  const linjer = () => m.log.filter((l) => l.includes('BROWSER_MCP_IDLE_TIMEOUT_HOURS'));
  return { m, efter, linjer };
}

proeve('uden kontakten: 4 timer, som foer, og ingen linje', () => {
  const { m, efter, linjer } = bro(undefined);
  try {
    assert.equal(m.k('TOMGANG_MS'), 4 * T);
    assert.equal(m.k('tomgangsvagt !== null'), true, 'standarden skal have en timer');
    assert.deepEqual(efter(3.9 * T), [], 'lukkede foer de 4 timer');
    assert.deepEqual(efter(4.1 * T), ['Idle timeout (4h)'], 'lukkede ikke efter de 4 timer');
    assert.deepEqual(linjer(), [], 'en server uden kontakten skal ikke skrive om den');
  } finally { m.luk(); }
});

proeve('24: serveren bliver efter 5 timer og gaar foerst efter 24', () => {
  const { m, efter, linjer } = bro('24');
  try {
    assert.deepEqual(efter(5 * T), [], 'kontakten naaede ikke timeren: serveren gik efter 5 timer med 24 sat');
    assert.deepEqual(efter(23.9 * T), []);
    assert.deepEqual(efter(24.1 * T), ['Idle timeout (24h)']);
    assert.deepEqual(linjer(), [], 'en gyldig vaerdi skal ikke advare');
  } finally { m.luk(); }
});

proeve('0: ingen timer, intet tjek der lukker, og en linje der siger at den er slaaet fra', () => {
  const { m, efter, linjer } = bro('0');
  try {
    assert.equal(m.k('TOMGANG_MS'), 0);
    assert.equal(m.k('tomgangsvagt'), null, 'med 0 maa der ikke saettes nogen tomgangs-timer op');
    assert.deepEqual(efter(1000 * T), [], 'med 0 lukkede tjekket alligevel serveren');
    const l = linjer();
    assert.equal(l.length, 1, `forventede én linje om kontakten, fik ${l.length}`);
    assert.match(l[0], /^\[MCP\] BROWSER_MCP_IDLE_TIMEOUT_HOURS=0: the idle exit is off/);
  } finally { m.luk(); }
});

proeve('under 2 timer eller ikke et tal: afvist med en linje, og standarden gaelder', () => {
  for (const d of ['1', '0.5', 'tomorrow', '-0', '0x0']) {
    const { m, efter, linjer } = bro(d);
    try {
      assert.equal(m.k('TOMGANG_MS'), 4 * T, `"${d}" gav ikke standarden`);
      assert.notEqual(m.k('tomgangsvagt'), null, `"${d}" slog tomgangen fra`);
      assert.deepEqual(efter(1.5 * T), [], `"${d}" gav en kortere graense end standarden`);
      assert.deepEqual(efter(4.1 * T), ['Idle timeout (4h)'], `"${d}": standarden gjaldt ikke`);
      const l = linjer();
      assert.equal(l.length, 1, `"${d}" sagde ikke noget paa stderr`);
      assert.match(l[0], /refused[\s\S]*Using the default, 4 hours/, `"${d}": linjen siger ikke afvist og standarden`);
    } finally { m.luk(); }
  }
});
