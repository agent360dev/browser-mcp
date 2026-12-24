/**
 * En gammel baggrundsdel efter en opdatering (extension/offscreen.js: genindlaesGammelBaggrund).
 *
 * MAALT 24/12-2026 i en rigtig Chrome: skiftes udvidelsens filer, mens Chrome er lukket, starter Chrome den GAMLE service worker sammen med
 * de nye sider, ogsaa efter endnu en genstart, og dens getManifest() svarer med de NYE filers version. Den lokale parring er en ny besked,
 * som den gamle baggrund ikke kender, saa brugeren blev ved med at skulle bruge en kode. Broen spoerger derfor baggrunden, hvilken version
 * dens KODE er, og genindlaeser udvidelsen én gang, hvis den er en anden.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runInContext } from 'node:vm';
import { lavBro, parretBro, vent, venteTil } from './hjaelp/bro-i-vm.mjs';

const V = '1.35.0';          // versionen i selens adresse (?v=)
const NOEGLE = 'bmcpGenindlaest';
const GAMMEL = () => ({ ok: true, instance: '0123456789abcdef', profile: null });   // 1.31-1.35.0: intet `kode`
const NY = () => ({ ...GAMMEL(), kode: V });

function lager(start = {}, { skrivFejler = false } = {}) {
  const d = new Map(Object.entries(start));
  return { d, getItem: (k) => (d.has(k) ? d.get(k) : null), removeItem: (k) => { d.delete(k); },
    setItem: (k, v) => { if (skrivFejler) throw new Error('QuotaExceededError'); d.set(k, String(v)); } };
}
/** En bro ved opstart. Skanningen ved indlaesning finder en server paa port 19001 (selen lader ellers den foerste skanning vaere uden svar). */
function start({ identitetSvar, kommandoSvar = () => ({ ok: true, message: 'reloading' }), ls = lager(), search } = {}) {
  const b = lavBro({ identitetSvar, kommandoSvar, globale: ls ? { localStorage: ls } : {}, ...(search ? { search } : {}) });
  b.genindlaest = () => b.sendt('mcp_command').filter((m) => m.method === 'reload_extension');
  return { b, ls };
}
const afgjort = (b) => runInContext('baggrundTjekket', b.ctx).then(() => true);
const inden = (p, ms) => { let t; return Promise.race([p, new Promise((r) => { t = setTimeout(r, ms, false); })]).finally(() => clearTimeout(t)); };

test('en baggrund uden versionen i sit svar er gammel: udvidelsen genindlaeses præcis én gang, og ingen forbindelse aabnes imens', async () => {
  const { b, ls } = start({ identitetSvar: GAMMEL });
  await venteTil(() => b.genindlaest().length > 0);
  assert.equal(b.genindlaest().length, 1);
  assert.equal(b.genindlaest()[0].port, 0, 'genindlaesningen maa ikke hoere til en forbindelse');
  assert.equal(ls.d.get(NOEGLE), V, 'maerket skal vaere sat, foer udvidelsen genindlaeses');
  assert.ok(b.logs.some(([, t]) => /background part of an older version/.test(t)), 'aarsagen staar ikke i loggen');
  assert.equal(await inden(afgjort(b), 300), false, 'skanningen slap igennem, mens udvidelsen var paa vej til at blive genindlaest');
});

test('en baggrund af en anden version er ogsaa gammel (naeste opdatering oven paa 1.35.1)', async () => {
  const { b } = start({ identitetSvar: () => ({ ...GAMMEL(), kode: '1.34.9' }) });
  await venteTil(() => b.genindlaest().length > 0);
  assert.equal(b.genindlaest().length, 1);
});

test('stadig gammel efter genindlaesningen: der genindlaeses ikke igen, og broen gaar i gang', async () => {
  const { b, ls } = start({ identitetSvar: GAMMEL, ls: lager({ [NOEGLE]: V }) });
  assert.equal(await inden(afgjort(b), 2000), true, 'broen gik ikke i gang');
  assert.equal(b.genindlaest().length, 0, 'udvidelsen ville genindlaese sig selv i ring');
  assert.equal(ls.d.get(NOEGLE), V);
});

test('et maerke fra en tidligere opdatering spaerrer ikke for den naeste', async () => {
  const { b, ls } = start({ identitetSvar: GAMMEL, ls: lager({ [NOEGLE]: '1.34.0' }) });
  await venteTil(() => b.genindlaest().length > 0);
  assert.equal(ls.d.get(NOEGLE), V);
});

test('en ny baggrund: ingen genindlaesning, maerket ryddes, og broen gaar i gang', async () => {
  const { b, ls } = start({ identitetSvar: NY, ls: lager({ [NOEGLE]: V }) });
  assert.equal(await inden(afgjort(b), 2000), true, 'broen gik ikke i gang');
  assert.equal(b.genindlaest().length, 0);
  assert.equal(ls.d.has(NOEGLE), false, 'maerket skal ryddes, saa samme version kan genindlaeses igen, hvis filerne skiftes frem og tilbage');
});

test('genindlaesningen afvises («Stop all agents»): maerket fjernes, saa det naeste dokument proever igen, og broen gaar i gang', async () => {
  const { b, ls } = start({ identitetSvar: GAMMEL, kommandoSvar: () => ({ ok: false, error: 'stopped' }) });
  assert.equal(await inden(afgjort(b), 2000), true, 'broen gik ikke i gang');
  assert.equal(b.genindlaest().length, 1);
  assert.equal(ls.d.has(NOEGLE), false);
});

for (const [navn, identitetSvar] of [['intet svar', () => undefined], ['et svar uden ok', () => ({ ok: false })], ['en fejl', () => { throw new Error('No SW'); }]]) {
  test(`baggrunden giver ${navn}: det er ikke et bevis for en gammel baggrund, og broen gaar i gang`, async () => {
    const { b } = start({ identitetSvar });
    assert.equal(await inden(afgjort(b), 2000), true, 'broen gik ikke i gang');
    assert.equal(b.genindlaest().length, 0);
  });
}

test('kan maerket ikke gemmes, genindlaeses der ikke (ellers i ring)', async () => {
  for (const ls of [lager({}, { skrivFejler: true }), null]) {
    const { b } = start({ identitetSvar: GAMMEL, ls });
    assert.equal(await inden(afgjort(b), 2000), true, 'broen gik ikke i gang');
    assert.equal(b.genindlaest().length, 0);
  }
});

test('uden versionen i dokumentets adresse sker der intet, heller ikke med et maerke fra en tidligere version', async () => {
  for (const maerke of [undefined, '1.34.0']) {
    const { b, ls } = start({ identitetSvar: GAMMEL, search: '?i=0123456789abcdef', ls: lager(maerke ? { [NOEGLE]: maerke } : {}) });
    assert.equal(await inden(afgjort(b), 2000), true, `broen gik ikke i gang (maerke: ${maerke})`);
    assert.equal(b.genindlaest().length, 0, `genindlaest uden at kende versionen (maerke: ${maerke})`);
    assert.equal(ls.d.get(NOEGLE), maerke, 'maerket maa ikke roeres, naar versionen ikke kendes');
  }
});

test('en baggrund, der haenger, spaerrer ikke broen: efter ventetiden aabnes forbindelsen', async () => {
  const { b } = start({ identitetSvar: () => new Promise(() => {}) });
  assert.equal(await inden(afgjort(b), 1500), false, 'proeven maaler intet, hvis tjekket allerede er afgjort');
  assert.equal(await inden(afgjort(b), 6000), true, 'broen kom ikke i gang inden for ventetiden (3 s) og lidt til');
  assert.equal(b.genindlaest().length, 0);
});

test('svaret kommer foerst efter ventetiden, og en forbindelse er bevist: udvidelsen genindlaeses ikke midt i en agents arbejde, men naeste gang', async () => {
  let svar;
  const { b, ls } = start({ identitetSvar: () => new Promise((ok) => { svar = ok; }) });
  assert.equal(await inden(afgjort(b), 6000), true, 'ventetiden udloeb ikke');
  await parretBro({ bro: b });
  svar(GAMMEL());
  await vent(500);
  assert.equal(b.genindlaest().length, 0, 'udvidelsen blev genindlaest, mens en agent var forbundet');
  assert.equal(ls.d.has(NOEGLE), false, 'maerket maa ikke saettes: det naeste dokument skal proeve igen');
});

test('svaret kommer foerst efter ventetiden, og ingen forbindelse er bevist: udvidelsen genindlaeses, for ellers bliver parringen ved med at kraeve en kode', async () => {
  let svar;
  const { b, ls } = start({ identitetSvar: () => new Promise((ok) => { svar = ok; }) });
  assert.equal(await inden(afgjort(b), 6000), true, 'ventetiden udloeb ikke');
  assert.equal(b.genindlaest().length, 0);
  svar(GAMMEL());
  await venteTil(() => b.genindlaest().length > 0);
  assert.equal(b.genindlaest().length, 1);
  assert.equal(ls.d.get(NOEGLE), V);
});

test('skanneren aabner foerst en forbindelse, naar baggrunden er tjekket', async () => {
  let svar;
  const b = lavBro({ identitetSvar: () => new Promise((ok) => { svar = ok; }), probe: (p) => (p === 19001 ? 426 : 0), search: `?v=${V}&i=0123456789abcdef&porte=19001-19002`, globale: { localStorage: lager() } });
  runInContext('skanner = false; iLuften.clear();', b.ctx);   // skanningen ved indlaesning fik intet svar af selen; denne gaar til serveren
  const skan = b.ctx.scanPorts();
  await vent(300);
  assert.equal(b.sokler.length, 0, 'der blev aabnet en forbindelse, foer det var afgjort, om udvidelsen skal genindlaeses');
  svar(NY());
  await skan;
  assert.deepEqual(b.sokler.map((s) => s.port), [19001]);
});
