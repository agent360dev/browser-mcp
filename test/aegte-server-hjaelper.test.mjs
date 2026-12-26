/**
 * Hjaelperen til den AEGTE server (hjaelp/aegte-server.mjs) venter aldrig uden graense paa en server, der er vaek.
 *
 * MAALT 3-4/12 paa 0e8dec8d: parring-server.test.mjs (normalt 100-160 s) stod 42 minutter med ~0,5 s CPU, til jobporten stoppede
 * den. Serveren kunne ikke indlaeses (mcp-server/tools.js:342, «the tab group's name» i en tekst i enkelte anfoerselstegn:
 * SyntaxError: Unexpected identifier 's'), og hjaelperen ventede paa svaret paa initialize uden graense: intet afviste ventetiden,
 * naar barnet doede, saa hver proeve, der startede en server, hang i stedet for at fejle.
 *
 * Her genskabes det, uden at roere serveren: en sund server lever hele filen igennem (som de tidligere proevers servere i
 * parring-server.test.mjs, der foerst lukkes i after()), og en server doer, foer den svarer (et modul med samme SyntaxError
 * indlaeses foran den gennem NODE_OPTIONS, og node slutter med kode 1), kan slet ikke startes, eller draebes med SIGKILL. Hver
 * ventetid har en kort, udtrykkelig graense; med den gamle hjaelper naas den aldrig (initialize), foerst efter 60-120 s (et
 * ventende kald) eller aldrig (stop()).
 */
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './hjaelp/aegte-server.mjs';
import { medLaas } from './hjaelp/ledigt-spaend.mjs';

// Et doedt barn meldes paa under et sekund (+ op til 1 s til resten af stderr); 15 s er rigeligt ved load 100-250 og langt under 60-120 s.
const STRAKS = 15000;
// Samme fejl som i tools.js 3/12, i et modul, node indlaeser foer serveren (mellemrum som %20: NODE_OPTIONS deles ved mellemrum).
const SYNTAKSFEJL = "--import=data:text/javascript,const%20d%20=%20'the%20tab%20group's%20name';";

/** Venter paa loeftet i hoejst `ms` og giver { ok, vaerdi | fejl, ms }; fejler proeven, hvis det ikke blev afgjort. */
async function afgjortInden(loefte, ms, hvad) {
  const t0 = Date.now();
  let ur;
  const graense = new Promise((ok) => { ur = setTimeout(() => ok(null), ms); });
  try {
    const r = await Promise.race([loefte.then((vaerdi) => ({ ok: true, vaerdi }), (fejl) => ({ ok: false, fejl })), graense]);
    if (r === null) assert.fail(`${hvad}: ikke afgjort inden for ${ms} ms`);
    return { ...r, ms: Date.now() - t0 };
  } finally { clearTimeout(ur); }
}

describe('hjaelperen til den aegte server venter ikke paa en server, der er vaek', { concurrency: 1 }, () => {
  let sund;
  before(async () => { sund = await startServer(); });   // holder loekken i live hele filen igennem; hjaelperens after() lukker den

  test('en server, der doer ved indlaesningen (SyntaxError) foer svaret paa initialize, faar startServer til at fejle straks med koden og serverens log', async (t) => {
    const r = await afgjortInden(startServer({ env: { NODE_OPTIONS: SYNTAKSFEJL } }), STRAKS, 'startServer med et barn, der doer foer initialize');
    t.diagnostic(`afgjort efter ${r.ms} ms`);
    assert.equal(r.ok, false, 'startServer lykkedes med en server, der doede');
    assert.match(r.fejl.message, /initialize/);
    assert.match(r.fejl.message, /sluttede med kode 1\b/, 'fejlen naevner udgangskoden');
    assert.match(r.fejl.message, /SyntaxError: Unexpected identifier/, 'fejlen bringer serverens stderr-log');
    assert.equal(sund.proces.exitCode, null, 'den sunde server lever endnu: den holdt loekken i live (positiv kontrol)');
    assert.equal(sund.proces.signalCode, null);
  });

  test('en server, der slet ikke kan startes (arbejdsmappen findes ikke), faar startServer til at fejle straks', async (t) => {
    const r = await afgjortInden(startServer({ cwd: '/bmcp-k4-findes-ikke/arbejde' }), STRAKS, 'startServer med en arbejdsmappe, der ikke findes');
    t.diagnostic(`afgjort efter ${r.ms} ms`);
    assert.equal(r.ok, false, 'startServer lykkedes uden en proces');
    assert.match(r.fejl.message, /initialize: .*kunne ikke koere: .*ENOENT/s);
  });

  test('et kald, der venter, naar serveren draebes med SIGKILL, fejler straks; et kald bagefter venter heller ikke paa sit ur', async (t) => {
    const s = await startServer();
    // Det foerste kald binder porten og venter saa paa en udvidelse, der ikke kommer (serveren svarer tidligst efter 5 x 1,5 s): det staar aabent.
    const { foerste } = await s.bind();
    s.proces.kill('SIGKILL');
    const r = await afgjortInden(foerste, STRAKS, 'det ventende kald efter SIGKILL (dets eget ur er 120 s)');
    t.diagnostic(`afgjort efter ${r.ms} ms`);
    assert.equal(r.ok, false, `det ventende kald fik et svar fra en draebt server: ${JSON.stringify(r.vaerdi)}`);
    assert.match(r.fejl.message, /intet svar paa tools\/call: .*doede af SIGKILL/s, 'fejlen naevner signalet');
    assert.match(r.fejl.message, /listening on ws:\/\/127\.0\.0\.1:\d+/, 'fejlen bringer serverens log');
    const r2 = await afgjortInden(s.kald('browser_list_tabs'), STRAKS, 'et kald til en server, der allerede er doed (dets eget ur er 60 s)');
    assert.equal(r2.ok, false);
    assert.match(r2.fejl.message, /doede af SIGKILL/);
    assert.equal(sund.proces.exitCode, null, 'den sunde server lever endnu (positiv kontrol)');
  });

  test('stop() svarer for en server, der allerede er draebt af et signal, og draeber en levende', async () => {
    const s = await startServer();
    const doed = new Promise((ok) => s.proces.once('exit', ok));
    s.proces.kill('SIGKILL');
    await afgjortInden(doed, STRAKS, "'exit' efter SIGKILL");
    // Netop det, den gamle kontrol ikke saa: ingen udgangskode, men et signal, og 'exit' er allerede sendt.
    assert.equal(s.proces.exitCode, null);
    assert.equal(s.proces.signalCode, 'SIGKILL');
    const r = await afgjortInden(s.stop(), STRAKS, 'stop() paa en server, der allerede er draebt af et signal');
    assert.equal(r.ok, true);

    const levende = await startServer();
    const r2 = await afgjortInden(levende.stop(), STRAKS, 'stop() paa en levende server');
    assert.equal(r2.ok, true);
    assert.equal(levende.proces.signalCode, 'SIGKILL', 'stop() draebte den levende server');
  });
});

describe('portlaasen (hjaelp/ledigt-spaend.mjs), som alle proeveservere deler', { concurrency: 1 }, () => {
  /** En mkdir, der svarer `kode` de foerste `gange` og derefter lykkes. Med `slip` roeres den rigtige laas ikke: andre proever kan holde den. */
  const mkdir = (kode, gange) => {
    const o = () => { o.kald++; if (o.kald <= gange) throw Object.assign(new Error(`${kode}: mkdir`), { code: kode }); };
    o.kald = 0;
    return o;
  };

  const slip = () => {};

  test('Windows svarer EPERM, mens en anden proces sletter laasen: der proeves igen, og arbejdet koeres én gang', async () => {
    for (const kode of ['EEXIST', 'EPERM', 'EACCES', 'EBUSY']) {
      const opret = mkdir(kode, 3);
      let koert = 0;
      assert.equal(await medLaas(async () => { koert++; return 'faerdig'; }, { opret, slip, platform: 'win32' }), 'faerdig', kode);
      assert.deepEqual([koert, opret.kald], [1, 4], kode);
    }
  });

  test('paa macOS og Linux er EPERM en rigtig fejl og kastes straks', async () => {
    for (const platform of ['darwin', 'linux']) {
      const opret = mkdir('EPERM', 3);
      await assert.rejects(medLaas(async () => assert.fail('uden laas'), { opret, slip, platform }), { code: 'EPERM' });
      assert.equal(opret.kald, 1, platform);
    }
  });

  test('en laas, der aldrig bliver fri, giver en fejl med aarsagen i stedet for at haenge', async () => {
    const opret = mkdir('EPERM', Infinity);
    await assert.rejects(medLaas(async () => assert.fail('uden laas'), { opret, slip, platform: 'win32', graense: 60 }),
      (e) => /portlaasen blev ikke fri/.test(e.message) && e.cause?.code === 'EPERM');
  });
});
