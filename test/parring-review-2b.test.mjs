/**
 * #188 (del 2b), rettelserne R1, R3 og R4 efter det uafhaengige sikkerhedsreview (REVIEW-DEL2B-OPUS.md). Den AEGTE offscreen.js i husets VM, den
 * AEGTE serverside af haandtrykket i processen og en falsk IndexedDB; ingen Chrome.
 *
 *  R1a  en parring, der tilbydes under et server-id, som en forbindelse har bevist LIGE NU, faar status.afviste[].bevistPaa (popuppen raader
 *       ikke til «Remove», naar en falsk server staar bag tilbuddet)
 *  R1b  tidspunktet for seneste bevis staar i en egen post, som «Remove» ikke roerer: advarslen inden for 30 dage (4.3) overlever den
 *  R3   et lager, der ikke kan laeses, og en gemning, der fejler, siges i status; et lager, der ikke kan laeses, giver en pause paa porten
 *  R4   CHANGELOG siger, hvad den foerste hilsen indeholder: installationens id og et tilfaeldigt tal
 * (R1c, ikonet, staar i parring-baggrund.test.mjs; popuppens tekster i parring-popup.test.mjs; R2 i agentkode-debugger.test.mjs; den manglende
 * proeve, en falsk 426-tjeneste der tilbyder parring mens den aegte kode indsaettes, i parring-udvidelse-aegte.test.mjs.)
 *
 * Hver proeve er roed uden sin egen rettelse (plantede fejl, se commit-beskeden). Proeverne sletter intet selv: de midlertidige mapper er
 * selens (nyMappe, kun mapper med selens eget praefiks).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInContext } from 'node:vm';
import { lavBro, lavServerProces, parretBro, venteTil, vent, P, FalskIDB, ROD, ADRESSE_PORTE } from './hjaelp/bro-i-vm.mjs';

const typer = (s) => s.sendt.filter((m) => m.type).map((m) => m.type);
const A = 19001, B = 19002;
const bevist = (b, s) => b.forb(s)?.tilstand === 'bevist';
const TIMER = 3600 * 1000;

/** En falsk 426-tjeneste, der tilbyder en parring under et server-id (den kender id'et, ikke noeglen). */
function lavFalskTilbud(serverId) {
  const p = {
    modtaget: [], lukket() {},
    tilslut(sokkel) {
      sokkel.server = { modtag(msg) {
        p.modtaget.push(msg);
        if (msg.type !== 'hello') return;
        sokkel.fraServer({ type: 'pair_offer', v: 1, server_id: serverId, nonce_s: P.tilB64u(P.lavNonce()), pub_s: P.tilB64u(new Uint8Array([4, ...P.tilfaeldige(64)])) });
      } };
      return sokkel.server;
    },
  };
  p.leverTilServer = (sokkel, msg) => sokkel.server.modtag(msg);
  return p;
}

// ── R1a: tilbuddet fra en anden port, mens den aegte server er bevist ─────────────────────────────────────────────────────────────

test('R1a: et tilbud under det id, en bevist forbindelse har, faar bevistPaa = den aegte servers port; uden en bevist forbindelse med DET id er det null', async () => {
  const { b, proces, s } = await parretBro({ port: A });
  const id8 = proces.serverId().slice(0, 8);
  const f = await b.aabn(B, lavFalskTilbud(proces.serverId()));
  await venteTil(() => b.forb(f).tilstand === 'tilbud-afvist');
  assert.deepEqual((await b.status()).afviste, [{ port: B, server: id8, bevistPaa: A }], 'popuppen faar ikke at vide, at den aegte server er forbundet');
  // En ANDEN server (et andet id) er ogsaa bevist, og en tredje forbindelse med det aegte id er afvist, men ikke bevist: ingen af dem er «den aegte server».
  const anden = lavServerProces();
  const sa = await b.aabn(19004, anden);
  await venteTil(() => sa.sendt.some((m) => m.type === 'pair_pub'));
  await b.op('kode', { kode: anden.kode().tekst, port: 19004 });
  await venteTil(() => bevist(b, sa));
  const g = await b.aabn(19005, lavFalskTilbud(proces.serverId()));
  await venteTil(() => b.forb(g).tilstand === 'tilbud-afvist');
  // Den aegte server gaar af: nu er der ingen bevist forbindelse med id'et (kun en anden servers og en afvist), og popuppen maa raade til at fjerne den foerst.
  s.close();
  await venteTil(() => b.sendt('session_disconnect').length === 1);
  assert.deepEqual((await b.status()).afviste, [{ port: B, server: id8, bevistPaa: null }, { port: 19005, server: id8, bevistPaa: null }],
    'bevistPaa peger paa en forbindelse, der ikke er bevist med DET id (en anden servers eller en afvist)');
  // Et tilbud under et ANDET id er ikke en afvisning: ingen noegle, saa det er en ventende parring.
  const h = await b.aabn(19003, lavFalskTilbud('f'.repeat(32)));
  await venteTil(() => b.forb(h).tilstand === 'tilbud');
  const st = await b.status();
  assert.deepEqual(st.afviste.map((x) => x.port), [B, 19005]);
  assert.deepEqual(st.venter.map((x) => x.port), [19003]);
});

// ── R1b: tidspunktet for seneste bevis overlever «Remove» ─────────────────────────────────────────────────────────────────────────

test('R1b: «Remove» sletter noeglen men ikke tidspunktet for seneste bevis - et nyt tilbud efter Remove faar stadig advarslen inden for 30 dage', async () => {
  const { b, proces } = await parretBro({ port: A });
  const id = proces.serverId();
  await venteTil(() => b.idb.alle('bmcp-parring', 'bevist').length === 1);
  assert.equal((await b.status()).nylig, true);
  assert.deepEqual(await b.op('fjern', { server: id.slice(0, 8) }), { ok: true });
  assert.equal(b.idb.alle('bmcp-parring', 'noegler').length, 0, 'noeglen blev ikke slettet');
  const rest = b.idb.alle('bmcp-parring', 'bevist');
  assert.deepEqual(rest.map((x) => x.serverId), [id], 'tidspunktet for seneste bevis blev slettet sammen med noeglen');
  assert.ok(Date.now() - rest[0].senest < 60000);
  // Falsk server F tilbyder nu en parring under det samme id (der er ingen noegle mere, saa det bliver et tilbud): advarslen staar der.
  const f = await b.aabn(B, lavFalskTilbud(id));
  await venteTil(() => b.forb(f).tilstand === 'tilbud');
  const st = await b.status();
  assert.deepEqual(st.venter.map((x) => x.port), [B]);
  assert.equal(st.nylig, true, 'advarslen inden for 30 dage forsvandt med «Remove»');
  assert.deepEqual(st.servere, []);
});

test('R1b: uden noget bevis inden for 30 dage er der ingen advarsel - ogsaa naar en gammel post staar i lageret', async () => {
  const b = lavBro();
  const gammel = Date.now() - 31 * 24 * TIMER;
  b.idb.saet('bmcp-parring', 'bevist', 'serverId', { serverId: 'e'.repeat(32), senest: gammel });
  assert.equal((await b.status()).nylig, false);
  b.idb.saet('bmcp-parring', 'bevist', 'serverId', { serverId: 'd'.repeat(32), senest: Date.now() - 29 * 24 * TIMER });
  assert.equal((await b.status()).nylig, true);
});

test('R1b: «senest bevist» skrives hoejst én gang i timen: en post over en time gammel fornyes af et bevis, en yngre roeres ikke', async () => {
  const { b, proces, s } = await parretBro({ port: A });
  const id = proces.serverId();
  await venteTil(() => b.idb.laes('bmcp-parring', 'bevist', id));
  for (const [alder, skalFornys] of [[2 * TIMER, true], [10 * 60 * 1000, false]]) {
    const gammel = Date.now() - alder;
    b.idb.saet('bmcp-parring', 'bevist', 'serverId', { serverId: id, senest: gammel });
    s.close();
    const ny = await b.aabn(B, proces);    // en ny forbindelse bevises med udfordring og svar (ingen ny kode)
    await venteTil(() => bevist(b, ny), 60000);
    // Beviset kalder noterBevist, uden at nogen venter paa det; det er fire-og-glem. Intet fast vent (paa en travl maskine tog det over 40 ms): en fornyelse
    // afventes paa, at posten aendrer sig, og «ikke fornyet» afventes paa selve funktionen, som den samme forbindelses bevis ogsaa har kaldt (laeser og lader
    // posten, som den er, naar den er under en time gammel).
    if (skalFornys) await venteTil(() => b.idb.laes('bmcp-parring', 'bevist', id).senest > gammel + TIMER, 60000, 10);
    await b.ctx.noterBevist(id);
    // Lagerets egne skridt er timere paa 0 ms i FIFO-raekkefoelge: nogle ture efter det, er alt, der laa i koe foer vores kald, afsluttet - uanset maskinens hastighed.
    for (let k = 0; k < 8; k++) await new Promise((ok) => setTimeout(ok, 0));
    const nu = b.idb.laes('bmcp-parring', 'bevist', id).senest;
    if (skalFornys) assert.ok(nu > gammel + TIMER, `tidspunktet for et bevis, der er ${alder} ms gammelt, blev ikke fornyet`);
    else assert.equal(nu, gammel, 'tidspunktet blev skrevet igen inden for en time');
    ny.close();
  }
});

test('R1b: status viser den seneste af noeglens og beviset-postens tider som «proved», og nylig regnes fra begge', async () => {
  const { b, proces } = await parretBro({ port: A });
  const id = proces.serverId();
  await venteTil(() => b.idb.laes('bmcp-parring', 'bevist', id));
  const nu = Date.now();
  const dage = (d) => nu - d * 24 * TIMER;
  const saetTider = (noegleSenest, bevistSenest) => {
    const rec = b.idb.laes('bmcp-parring', 'noegler', id);
    b.idb.saet('bmcp-parring', 'noegler', 'serverId', { ...rec, senest: noegleSenest, oprettet: noegleSenest });
    b.idb.saet('bmcp-parring', 'bevist', 'serverId', { serverId: id, senest: bevistSenest });
  };
  saetTider(dage(40), dage(1));
  let st = await b.status();
  assert.equal(st.servere[0].senest, dage(1), 'status viser noeglens gamle tid i stedet for det seneste bevis');
  assert.equal(st.nylig, true);
  saetTider(dage(1), dage(40));
  st = await b.status();
  assert.equal(st.servere[0].senest, dage(1), 'status viser en aeldre bevis-tid i stedet for noeglens nyere');
  saetTider(dage(40), dage(35));
  st = await b.status();
  assert.equal(st.nylig, false, 'ingen af tiderne er inden for 30 dage, men advarslen staar');
});

test('R1b: et lager fra version 1 (kun noeglerne) faar den nye post ved aabning, beholder sine noegler, og siger ingen lagerfejl', async () => {
  const { b: foer, proces } = await parretBro({ port: A });
  const id = proces.serverId();
  const v1 = new FalskIDB();
  v1.saet('bmcp-parring', 'noegler', 'serverId', foer.idb.laes('bmcp-parring', 'noegler', id));   // som version 1 af udvidelsen lagde den
  assert.equal(v1.baser.get('bmcp-parring').version, 1);
  assert.deepEqual([...v1.baser.get('bmcp-parring').stores.keys()], ['noegler']);
  const b = lavBro({ idb: v1 });
  const s = await b.aabn(B, proces);
  await venteTil(() => bevist(b, s));
  const st = await b.status();
  assert.equal(st.lagerfejl, false, 'det gamle lager gav en lagerfejl');
  assert.equal(v1.baser.get('bmcp-parring').version, 2);
  assert.deepEqual([...v1.baser.get('bmcp-parring').stores.keys()].sort(), ['bevist', 'noegler']);
  assert.equal(v1.alle('bmcp-parring', 'noegler').length, 1, 'noeglen blev vaek ved opgraderingen');
  await venteTil(() => v1.laes('bmcp-parring', 'bevist', id));
});

// ── R3: et lager, der ikke kan laeses, og en gemning, der fejler ───────────────────────────────────────────────────────────────

test('R3: et lager, der ikke kan laeses, siges i status (lagerfejl), status svarer alligevel, og et minut efter er det vaek', async () => {
  const { b, proces } = await parretBro({ port: A });
  assert.equal((await b.status()).lagerfejl, false);
  b.idb.fejl.open = true;
  const db = await b.ctx.aabnLager();
  db.onversionchange();
  // Statusforespoergslen selv kan ikke laese noeglerne: den kaster ikke, men svarer med lagerfejl, saa popuppen kan sige det.
  const st = await b.status();
  assert.equal(st.ok, true, `status svarede ikke, da lageret ikke kunne laeses: ${JSON.stringify(st)}`);
  assert.equal(st.lagerfejl, true);
  assert.deepEqual(st.servere, []);
  // En forbindelse, der ikke kan hilses, fordi noeglen ikke kan findes, giver ogsaa lagerfejl (og intet no_key).
  const s = await b.aabn(B, proces);
  await venteTil(() => s.readyState === 3);
  assert.deepEqual(typer(s), ['hello']);
  runInContext('lagerFejlTid = Date.now() - 61000', b.ctx);
  b.idb.fejl.open = false;
  assert.equal((await b.status()).lagerfejl, false, 'lagerfejlen blev staaende efter et minut uden fejl');
});

test('R3: en forbindelse, der lukkes fordi lageret ikke kan laeses, forsoeges ikke igen hvert 2. sekund (pause paa porten) - ved udfordring og ved tilbud', async () => {
  for (const [hvad, medNoegle] of [['udfordring (udvidelsen har en noegle)', true], ['tilbud (udvidelsen har ingen noegle)', false]]) {
    const levende = new Set([A]);
    const pr = lavServerProces();
    const b = lavBro({ search: ADRESSE_PORTE, probe: async (port) => { if (levende.has(port)) return 426; throw new Error('refused'); } });
    if (medNoegle) {
      const { s } = await parretBro({ port: A, bro: b, proces: pr });
      s.close();
      await venteTil(() => b.sendt('session_disconnect').length === 1);
    }
    await vent(30);   // broens egen scanning ved indlaesning skal vaere sluppet laasen, foer proeven selv scanner
    b.autoAabn = true;
    // The bridge opens the store at start (10.12 g: it copies the Remove marks), so the open store is closed in both cases before the next open fails.
    const db = await b.ctx.aabnLager(); db.onversionchange();
    b.idb.fejl.open = true;
    const foer = b.sokler.length;
    b.server(A, pr);
    await b.ctx.scanPorts();
    assert.ok(await venteTil(() => b.sokler.length === foer + 1 && b.sokler.at(-1).readyState === 3), `${hvad}: scanneren aabnede ingen forbindelse - proeven maaler intet`);
    assert.equal(b.sokler.at(-1).sendt.length, 1, `${hvad}: forbindelsen sagde mere end hilsenen`);
    assert.equal(runInContext(`afvisteIndtil.get(${A}) > Date.now()`, b.ctx), true, `${hvad}: porten har ingen pause efter en lagerfejl`);
    // Foer status er spurgt (den kan selv sætte fejlen): det er HAANDTRYKKET, der har meldt lagerfejlen.
    assert.equal(runInContext('lagerFejlTid > 0', b.ctx), true, `${hvad}: haandtrykket meldte ikke en lagerfejl`);
    assert.equal((await b.status()).lagerfejl, true, `${hvad}: lagerfejlen staar ikke i status`);
    await b.ctx.scanPorts();
    await vent(120);
    assert.equal(b.sokler.length, foer + 1, `${hvad}: scanneren forbandt til porten igen med det samme, selv om lageret ikke kan laeses`);
  }
});

test('R3: en gemning, der fejler, lukker forbindelsen, men udfaldet staar i status i et minut - og er vaek, naar en ny kode er sendt', async () => {
  const b = lavBro();
  const pr = lavServerProces();
  const s = await b.aabn(A, pr);
  await venteTil(() => typer(s).includes('pair_pub'));
  b.idb.fejl.put = true;
  await b.op('kode', { kode: pr.kode().tekst });
  await venteTil(() => b.forb(s).tilstand === 'afvist');
  assert.equal(s.readyState, 3);
  let st = await b.status();
  assert.deepEqual(st.udfald, [{ port: A, art: 'gem-fejlede' }], 'popuppen faar ikke at vide, at gemningen fejlede');
  assert.deepEqual(st.venter, [], 'forbindelsen er lukket: raekken for den venter ikke laengere');
  // Et minut efter er det vaek.
  runInContext(`udfald.get(${A}).tid -= 61000`, b.ctx);
  assert.deepEqual((await b.status()).udfald, []);
  // En ny parring: udfaldet staar, til en ny kode er sendt til porten (serveren har noeglen, udvidelsen ikke: no_key og et nyt tilbud).
  runInContext(`husUdfald(${A}, 'gem-fejlede')`, b.ctx);
  b.idb.fejl.put = false;
  let tilbageholdt = null;
  pr.udgaaende = (conn, msg) => { if (msg.type === 'pair_ok') { tilbageholdt = msg; return null; } return msg; };
  const s2 = await b.aabn(A, pr);
  await venteTil(() => typer(s2).includes('pair_pub'));
  assert.equal((await b.status()).udfald.length, 1, 'udfaldet blev ryddet, foer en ny kode var sendt');
  await b.op('kode', { kode: pr.kode().tekst, port: A });
  await venteTil(() => tilbageholdt);
  st = await b.status();
  assert.deepEqual(st.udfald, [], 'en ny kode til porten ryddede ikke det gamle udfald');
  assert.equal(bevist(b, s2), false, 'proeven maaler ikke det, den paastaar: parringen er allerede bevist');
  s2.fraServer(tilbageholdt);
  await venteTil(() => bevist(b, s2));
});

test('R3: en kvittering, der ikke holder, lukker forbindelsen, men udfaldet staar i status - og et bevis paa porten rydder det', async () => {
  const b = lavBro();
  const pr = lavServerProces();
  pr.udgaaende = (conn, msg) => (msg.type === 'pair_ok' ? { ...msg, mac_ok: P.tilB64u(P.tilfaeldige(32)) } : msg);
  const s = await b.aabn(A, pr);
  await venteTil(() => typer(s).includes('pair_pub'));
  await b.op('kode', { kode: pr.kode().tekst });
  await venteTil(() => b.forb(s).tilstand === 'afvist');
  assert.equal(s.readyState, 3);
  assert.equal(b.idb.alle('bmcp-parring', 'noegler').length, 0);
  assert.deepEqual((await b.status()).udfald, [{ port: A, art: 'kvittering-forkert' }], 'popuppen faar ikke at vide, at kvitteringen ikke holdt');
  // En forbindelse, der bevises paa den port (her: efter en rigtig parring), rydder udfaldet: et gammelt «nothing was paired» maa ikke staa ved siden af et grønt Paired.
  pr.udgaaende = null;
  const s2 = await b.aabn(A, pr);
  await venteTil(() => typer(s2).includes('pair_pub'));
  await b.op('kode', { kode: pr.kode().tekst, port: A });
  await venteTil(() => bevist(b, s2));
  assert.deepEqual((await b.status()).udfald, []);
  // Og et bevis med udfordring og svar (ingen kode) rydder ogsaa: et udfald, der blev lagt paa en anden port, fjernes, naar den port bevises.
  runInContext(`husUdfald(${B}, 'gem-fejlede')`, b.ctx);
  assert.equal((await b.status()).udfald.length, 1);
  const s3 = await b.aabn(B, pr);
  await venteTil(() => bevist(b, s3));
  assert.deepEqual((await b.status()).udfald, []);
});

// ── R4: CHANGELOG ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('R4: CHANGELOG siger, at den foerste hilsen indeholder installationens id og et tilfaeldigt tal - ikke «kun et tilfaeldigt tal»', async () => {
  const log = readFileSync(join(ROD, 'CHANGELOG.md'), 'utf8');
  const m = /its first message holds\s+([^,]+),/.exec(log.replace(/\s+/g, ' '));
  assert.ok(m, 'CHANGELOG naevner ikke, hvad udvidelsens foerste besked indeholder');
  assert.match(m[1], /installation id/, `CHANGELOG udelader installationens id: «${m[1]}»`);
  assert.match(m[1], /random number/);
  assert.doesNotMatch(log, /only a random number/);
  // 1.35.1 lagde ét felt til (`local`), og dens afsnit skal sige det.
  const afsnit = log.slice(log.indexOf('## 1.35.1 '), log.indexOf('## 1.35.0 ')).replace(/\s+/g, ' ');
  assert.match(afsnit, /first message now also carries a fixed mark saying that it can pair this way/, 'afsnittet for 1.35.1 naevner ikke det nye felt i den foerste besked');
  // Og den er sand: hilsenen bærer pairing, instance (installationens id), nonce_e og det faste maerke local - ikke andet (jf. parring-udvidelse.test.mjs).
  const b = lavBro();
  const s = await b.aabn(A);
  assert.deepEqual(Object.keys(s.sendt[0]).sort(), ['instance', 'local', 'nonce_e', 'pairing', 'type']);
  assert.equal(s.sendt[0].local, 1, 'maerket er ikke fast');
});
