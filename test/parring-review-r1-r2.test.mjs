/**
 * #188 (del 2a), rettelserne R1 og R2 efter det uafhaengige sikkerhedsreview (REVIEW-DEL2A-OPUS.md).
 *
 *  R1  loftet paa ventende parringstilbud holder ikke en udvidelse med en noegle ude; det aeldste tilbud lukkes, ikke den nye
 *      forbindelse; en udvidelse med en gyldig noegle faar aldrig et agentkald til at udstede en kode
 *  R2  pairing-needed og extension-too-old-to-pair springer ikke genforsoegene og profile-disconnected over, naar banen er laast
 *
 * Hver proeve er roed uden sin egen rettelse (plantede fejl, se commit-beskeden). Oprydning: kun mapper, denne fil selv har lavet med
 * mkdtemp, og kun efter et tjek af mappens eget praefiks.
 */
import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as P from '../extension/parring-protokol.js';
import { lavParring, lavLager } from '../mcp-server/parring.js';
import { proeve } from './hjaelp/bro-model.mjs';
import { FalskUdvidelse, vent, venteTil } from './hjaelp/falsk-udvidelse.mjs';
import { A, B, C, bro, bind, kald, svarFra, bevisteAntal, kode, parr, laastTil, forbindIgen, gammel } from './hjaelp/parring-review.mjs';

const mapper = [];
// Kun mapper, denne fil selv har lavet (navnet tjekkes, foer noget slettes).
after(() => { for (const d of mapper) if (/\/bmcp-r1-[A-Za-z0-9]+$/.test(d)) { try { rmSync(d, { recursive: true, force: true }); } catch {} } });
const nyMappe = () => { const d = realpathSync.native(mkdtempSync(join(tmpdir(), 'bmcp-r1-'))); mapper.push(d); return d; };
const tilfaeldigInstans = () => P.hex(P.tilfaeldige(8));

// ── Parringen i sig selv, med falske forbindelser (R1) ────────────────────────────────────────────────────────────────────

function lavUnit({ maks = 3 } = {}) {
  const d = nyMappe();
  const lager = lavLager({ mappe: join(d, '.browser-mcp') });
  const par = lavParring({ lager, maksTilbud: maks });
  return { par, lager };
}
function falskConn() {
  const c = { harHilst: false, parring: null, sendt: [], lukketMed: null, ws: { readyState: 1,
    send(t) { c.sendt.push(JSON.parse(t)); },
    close(kode) { c.lukketMed = kode; c.ws.readyState = 3; } } };
  c.antal = (type) => c.sendt.filter((m) => m.type === type).length;
  return c;
}
const ingenVidere = () => {};
function hils(par, c, instans) {
  par.modtag(c, { type: 'hello', pairing: 1, instance: instans, nonce_e: P.tilB64u(P.lavNonce()) }, 9881, ingenVidere);
}
async function tilbudtUnit(par, instans = tilfaeldigInstans()) {
  const c = falskConn();
  hils(par, c, instans);
  assert.ok(await venteTil(() => c.antal('pair_offer') || c.lukketMed, 3000), 'hverken tilbud eller lukning');
  return c;
}
/** Faar en forbindelse til at have bedt om et bevis (bevis-sendt): den har sendt sin offentlige noegle og sagt, at koden er indsat. */
async function tilBevisSendt(par, c) {
  par.modtag(c, { type: 'pair_pub', pub_e: P.tilB64u((await P.lavNoeglepar()).offentlig) }, 9881, ingenVidere);
  par.kodeTilKald();
  par.modtag(c, { type: 'pair_ready' }, 9881, ingenVidere);
  assert.ok(await venteTil(() => c.antal('pair_proof'), 3000), 'ingen pair_proof');
  assert.equal(c.parring.tilstand, 'bevis-sendt');
}
const aabne = (...cs) => cs.filter((c) => c.ws.readyState === 1);

describe('R1: loftet paa ventende tilbud', () => {
  test('loftet er et loft paa NYE tilbud: en instans med en noegle faar sin udfordring, ogsaa naar loftet er naaet', async () => {
    const { par, lager } = lavUnit();
    const K = P.tilfaeldige(32);
    assert.equal(lager.gemParring(A, K).ok, true);
    const [c1, c2, c3] = [await tilbudtUnit(par), await tilbudtUnit(par), await tilbudtUnit(par)];
    assert.equal(par.uparredeKlare(aabne(c1, c2, c3)).length, 3, 'loftet er naaet');
    const x = falskConn();
    hils(par, x, A);
    assert.ok(await venteTil(() => x.antal('auth') || x.lukketMed, 3000));
    assert.equal(x.lukketMed, null, 'en udvidelse med en gyldig noegle lukkes ikke af, at andre venter paa en kode');
    assert.equal(x.antal('auth'), 1, 'den faar en udfordring');
    assert.equal(x.antal('pair_offer'), 0);
    assert.equal(aabne(c1, c2, c3).length, 3, 'og ingen af de ventende er lukket for dens skyld');
  });

  test('er loftet naaet, lukkes det AELDSTE tilbud (1013), ikke den nye forbindelse; antallet bliver ved loftet', async () => {
    const { par } = lavUnit();
    const cs = [await tilbudtUnit(par), await tilbudtUnit(par), await tilbudtUnit(par)];
    const c4 = await tilbudtUnit(par);
    assert.equal(c4.lukketMed, null, 'den nye forbindelse bliver');
    assert.equal(c4.antal('pair_offer'), 1, 'og faar sit tilbud');
    assert.equal(cs[0].lukketMed, 1013, 'det aeldste tilbud er lukket med «forbind igen»');
    assert.equal(aabne(cs[1], cs[2]).length, 2);
    const c5 = await tilbudtUnit(par);
    assert.equal(cs[1].lukketMed, 1013, 'og saa det naeste aeldste');
    assert.equal(c5.antal('pair_offer'), 1);
    assert.equal(par.uparredeKlare(aabne(...cs, c4, c5)).length, 3, 'aldrig flere end loftet');
    assert.equal(par.ventendeAntal(), 3);
  });

  test('et tilbud, der har bedt om et bevis, lukkes ikke af et nyt; er alle ved at faa et bevis, lukkes den nye', async () => {
    const { par } = lavUnit();
    const cs = [await tilbudtUnit(par), await tilbudtUnit(par), await tilbudtUnit(par)];
    await tilBevisSendt(par, cs[0]);   // den aeldste har bedt om et bevis
    const c4 = await tilbudtUnit(par);
    assert.equal(cs[0].lukketMed, null, 'den aeldste har et bevis undervejs: den lukkes ikke');
    assert.equal(cs[1].lukketMed, 1013, 'den naeste aeldste lukkes i stedet');
    assert.equal(c4.antal('pair_offer'), 1);
    // Nu faar ogsaa de to andre et bevis undervejs: der er intet at lukke, saa den nye forbindelse lukkes.
    await tilBevisSendt(par, cs[2]);
    await tilBevisSendt(par, c4);
    const c5 = falskConn();
    hils(par, c5, tilfaeldigInstans());
    assert.ok(await venteTil(() => c5.lukketMed, 3000));
    assert.equal(c5.lukketMed, 1013);
    assert.equal(c5.antal('pair_offer'), 0);
    assert.equal(aabne(cs[0], cs[2], c4).length, 3, 'de, der har bedt om et bevis, er uroerte');
  });

  test('mange hilsner paa én gang slipper ikke forbi loftet', async () => {
    const { par } = lavUnit();
    const alle = Array.from({ length: 12 }, () => falskConn());
    for (const c of alle) hils(par, c, tilfaeldigInstans());   // ingen venter paa nogen: alle starter i samme oejeblik
    await venteTil(() => alle.every((c) => c.lukketMed || c.antal('pair_offer')), 5000);
    await vent(100);
    const tilbud = alle.filter((c) => c.ws.readyState === 1 && c.antal('pair_offer'));
    assert.equal(tilbud.length, 3, `${tilbud.length} aabne tilbud paa én gang`);
    assert.equal(par.uparredeKlare(aabne(...alle)).length, 3);
    assert.equal(alle.filter((c) => c.lukketMed === 1013).length, 9);
  });
});

describe('R1: en udvidelse med en noegle holdes ikke ude af ventende parringer', { concurrency: 1 }, () => {
  proeve('32 ventende tilbud holder en kendt instans ude (R1): den bliver bevist, kaldene gaar til den, og ingen kode udstedes; det 33. tilbud lukker det aeldste', async () => {
    const m = await bro({}, 400);   // kaldet venter paa A (5 x 400 ms) i stedet for at give op
    const port = await bind(m);
    const x = await laastTil(m, port, A, 'A');
    x.luk();
    await venteTil(() => bevisteAntal(m) === 0);
    // En lokal proces aabner 32 sokler med hver sin tilfaeldige instans; hver sender én gyldig hilsen og derefter intet.
    const angribere = [];
    for (let i = 0; i < 32; i++) {
      const a = await new FalskUdvidelse({ port, auto: false, instans: tilfaeldigInstans() }).forbind();
      a.hilsen();
      angribere.push(a);
    }
    await venteTil(() => angribere.every((a) => a.antal('pair_offer')), 10000);
    assert.equal(angribere.filter((a) => a.antal('pair_offer')).length, 32, 'alle 32 har et tilbud');
    assert.equal(m.parring.uparredeKlare(m.k('aabneForbindelser(standardBane)')).length, 32);
    // Et agentkald, mens den rigtige udvidelse genforbinder: det venter paa den (banen er laast til A), det faar ingen kode...
    const afventer = kald(m);
    await vent(250);
    // ...og den rigtige udvidelse kommer ind, selv om 32 venter paa en kode.
    const x2 = await new FalskUdvidelse({ port, noegler: x.noegler, instans: A, profil: 'A', svar: svarFra('A') }).forbind();
    x2.hilsen();
    await venteTil(() => x2.bevist || x2.lukketMed, 5000);
    assert.equal(x2.lukketMed, null, `den parrede udvidelse blev lukket: ${JSON.stringify(x2.lukketMed)}`);
    assert.equal(x2.bevist, true, 'og den er bevist');
    assert.deepEqual((await afventer).ok, { fra: 'A' }, 'kaldet gik til den parrede udvidelse');
    assert.equal(kode(m), null, 'ingen kode blev udstedt til noget kald');
    // Det 33. tilbud faar sin plads: det aeldste er lukket, og der er stadig 32.
    const nr33 = await new FalskUdvidelse({ port, auto: false, instans: tilfaeldigInstans() }).forbind();
    nr33.hilsen();
    await nr33.ventPaa('pair_offer');
    await venteTil(() => angribere.some((a) => a.lukketMed), 3000);
    const lukkede = angribere.filter((a) => a.lukketMed);
    assert.equal(lukkede.length, 1, 'ét tilbud er lukket for at give plads');
    assert.equal(lukkede[0].lukketMed.kode, 1013, 'med «forbind igen»');
    assert.equal(nr33.lukketMed, null, 'og det nye tilbud er ikke det, der lukkes');
    assert.equal(m.parring.uparredeKlare(m.k('aabneForbindelser(standardBane)')).length, 32, 'stadig 32, ikke flere');
  }, 120000);
});

describe('R2: parringssvarene springer ikke genforsoegene og profile-disconnected over', { concurrency: 1 }, () => {
  proeve('A genforbinder, mens B staar uparret: kaldet lykkes uden en kode', async () => {
    const m = await bro({}, 400);   // kaldet venter paa A (5 x 400 ms) i stedet for at give op
    const port = await bind(m);
    const a = await laastTil(m, port, A, 'A');
    const b = await new FalskUdvidelse({ port, instans: B, profil: 'B' }).forbind();
    b.hilsen();
    await b.ventPaa('pair_offer');
    a.luk();
    await venteTil(() => bevisteAntal(m) === 0);
    const afventer = kald(m);
    await vent(250);
    const a2 = await forbindIgen(port, a, 'A2');
    const r = await afventer;
    assert.deepEqual(r.ok, { fra: 'A2' }, `kaldet lykkedes: ${JSON.stringify(r)}`);
    assert.equal(r.svar, undefined);
    assert.equal(kode(m), null, 'ingen kode blev lavet, mens A var vaek et oejeblik');
    assert.equal(b.kommandoer.length, 0);
    assert.equal(a2.bevist, true);
  });

  proeve('A er vaek, og B staar uparret: kaldet siger profile-disconnected (aldrig en kode til B); naeste kald vaelger forfra', async () => {
    const m = await bro();
    const port = await bind(m);
    const a = await laastTil(m, port, A, 'A');
    const b = await new FalskUdvidelse({ port, instans: B, profil: 'B' }).forbind();
    b.hilsen();
    await b.ventPaa('pair_offer');
    await venteTil(() => b.noeglepar, 3000);
    a.luk();
    await venteTil(() => bevisteAntal(m) === 0);
    const r = await kald(m);
    assert.equal(r.svar?.error, 'profile-disconnected', JSON.stringify(r));
    assert.equal(r.svar.sent, false);
    assert.equal(r.svar.code, undefined, 'ingen kode i svaret');
    assert.equal(kode(m), null, 'og ingen kode lavet');
    // Efter profile-disconnected er laasen sluppet, og et nyt kald vaelger forfra (som foer #188): B staar uparret, saa B faar sin kode.
    const igen = await kald(m);
    assert.equal(igen.svar?.error, 'pairing-needed', JSON.stringify(igen));
    assert.match(igen.svar.code, /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
  });

  proeve('den laaste installation staar uparret og siger sit eget navn (efter «Remove»): koden gives straks', async () => {
    const m = await bro();
    const port = await bind(m);
    const a = await laastTil(m, port, A, 'A');
    a.luk();
    await venteTil(() => bevisteAntal(m) === 0);
    // A har tabt sin noegle (Remove): den hilser med samme instans, siger no_key og faar et tilbud.
    const a2 = await new FalskUdvidelse({ port, noegler: new Map(), instans: A, profil: 'A', svar: svarFra('A2') }).forbind();
    a2.hilsen();
    await a2.ventPaa('pair_offer');
    await venteTil(() => a2.noeglepar, 3000);
    const r = await kald(m);
    assert.equal(r.svar?.error, 'pairing-needed', JSON.stringify(r));
    a2.indsaetKode(r.svar.code);
    await a2.ventPaa('pair_ok');
    await venteTil(() => a2.parret);
    await vent(100);
    assert.deepEqual((await kald(m)).ok, { fra: 'A2' }, 'og banen fortsaetter i samme installation');
  });

  proeve('en gammel udvidelse i en anden profil giver ikke et falsk extension-too-old-to-pair, naar chatten koerer i en parret profil', async () => {
    const m = await bro();
    const port = await bind(m);
    const a = await laastTil(m, port, A, 'A');   // en parring er fuldfoert: flaget er sat
    const oe = await gammel(port, C);            // en gammel udvidelse i en anden profil: afvist af gaten
    await venteTil(() => m.k('aabneForbindelser(standardBane).some((c) => c.harHilst && !c.parring)'));
    a.luk();
    await venteTil(() => bevisteAntal(m) === 0);
    const r = await kald(m);
    assert.equal(r.svar?.error, 'profile-disconnected', `chatten kører i A, ikke i den gamle: ${JSON.stringify(r)}`);
    assert.equal(oe.mod.length, 0);
  });
});

describe('R1/R2: en udvidelse med en gyldig noegle faar aldrig et agentkald til at udstede en kode', { concurrency: 1 }, () => {
  proeve('en vaelger med to bevist-kopier af samme installation og en uparret forbindelse paa banen: profile-ambiguous, ikke en kode', async () => {
    const m = await bro({ BROWSER_MCP_PROFILE: 'A' });
    const port = await bind(m);
    const a = await parr(m, port, { instans: A, profil: 'A', svar: svarFra('A') });
    const kopi = await forbindIgen(port, a, 'A');   // den samme installation to gange: en kopieret profil, begge med noeglen
    const c = await new FalskUdvidelse({ port, instans: C, profil: 'C' }).forbind();
    c.hilsen();
    await c.ventPaa('pair_offer');
    await venteTil(() => m.k('liveConnections(standardBane).filter((c) => c.harHilst && c.instance).length') === 2);
    const r = await kald(m);
    assert.equal(r.svar?.error, 'profile-ambiguous', JSON.stringify(r));
    assert.equal(r.svar.code, undefined);
    assert.equal(kode(m), null, 'ingen kode lavet');
    assert.equal(kopi.bevist && a.bevist, true);
  });
});


// Flyttet fra parring-server («en raa sokkel med forfalsket Origin»), hvor det afhang af et TIDSPUNKT: agentens foerste kald beder om koden i sit naeste genforsoeg
// (hvert 1,5 s), og paa en travl maskine naaede det foer angriberens pair_ready. Her er der ingen agent, saa ingen har bedt om en kode - hver gang.
describe('pair_ready foer nogen har bedt om en kode', () => {
  test('afslaas med no-code uden bevis; en bekraeftelse uden bevis aendrer intet; og en kode, der saa bedes om, gaar til samme forbindelse', async () => {
    const { par } = lavUnit();
    const c = await tilbudtUnit(par);
    par.modtag(c, { type: 'pair_pub', pub_e: P.tilB64u((await P.lavNoeglepar()).offentlig) }, 9881, ingenVidere);
    par.modtag(c, { type: 'pair_ready' }, 9881, ingenVidere);
    await c.parring.koe;
    const afslag = c.sendt.filter((m) => m.type === 'pair_refused');
    assert.equal(afslag.length, 1, 'pair_ready uden en kode skal faa praecis ét afslag');
    assert.equal(afslag[0].reason, 'no-code');
    assert.equal(c.antal('pair_proof'), 0, 'et bevis under en kode, ingen har bedt om');
    assert.equal(c.parring.tilstand, 'pub');
    par.modtag(c, { type: 'pair_confirm', mac_e: P.tilB64u(P.tilfaeldige(32)) }, 9881, ingenVidere);
    await c.parring.koe;
    assert.equal(c.lukketMed, null, 'en bekraeftelse uden et bevis foer lukker ikke forbindelsen (den ignoreres)');
    assert.equal(c.antal('pair_ok'), 0);
    assert.equal(c.parring.tilstand, 'pub');
    // Naar agentens kald saa beder om koden, giver det samme pair_ready et bevis (afslaget lukkede intet).
    par.kodeTilKald();
    par.modtag(c, { type: 'pair_ready' }, 9881, ingenVidere);
    assert.ok(await venteTil(() => c.antal('pair_proof'), 3000), 'ingen pair_proof, efter at koden var bedt om');
    assert.equal(c.parring.tilstand, 'bevis-sendt');
  });
});
