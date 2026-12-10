/**
 * #188 (raekke 188, 1.35): gaten i parring.js og en forbindelse, der er aabnet, men ikke har hilst endnu.
 *
 * MAALT 2/12: `conn.parring` er null baade for en gammel udvidelse (den siger aldrig `pairing: 1`) og for en ny forbindelse, hvis hilsen
 * ikke er laest endnu. Gaten (filtrer) regnede begge for gamle, saa foerste kald efter en ny sokkel kunne gaa til en 1.35-udvidelse, foer
 * dens hilsen var behandlet: den svarer «server-too-old» paa alt foer et bevis (offscreen.js), og under load saa parringsproeverne
 * «ventede forgaeves paa pair_offer; modtaget: cmd:list_tabs». Hilsen 3 s efter aabningen gav «Command timed out» og derefter
 * «profile-disconnected». Spejlet: med flaget sat meldte `afviste` den samme sokkel som en gammel udvidelse (extension-too-old-to-pair),
 * foer den havde naaet at hilse.
 *
 * Reglen: en forbindelse uden `parring` er foerst gammel, naar den HAR hilst uden `pairing` (1.28-1.34 hilser straks i onopen), eller naar
 * 3 s er gaaet uden en hilsen (en udvidelse fra foer 1.28 hilser aldrig) - samme 3 s som serverens R117-regel. Indtil da faar den intet,
 * og kaldet venter i sine genforsoeg.
 *
 * Oprydning: kun mapper, filen selv har lavet med mkdtemp, og kun efter et tjek af mappens praefiks.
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
import { A, C, bro, bind, kald, svarFra, bevisteAntal, parr, gammel } from './hjaelp/parring-review.mjs';

const mapper = [];
after(() => { for (const d of mapper) if (/\/bmcp-hilsen-[A-Za-z0-9]+$/.test(d)) { try { rmSync(d, { recursive: true, force: true }); } catch {} } });
const nyMappe = () => { const d = realpathSync.native(mkdtempSync(join(tmpdir(), 'bmcp-hilsen-'))); mapper.push(d); return d; };

// Serverens frist for en hilsen (index.js R117: «efter 3 s uden hilsen (foer 1.28)»). Proeven bruger tallet, ikke en konstant fra koden:
// den skal kunne koere mod en kilde, der ikke har den.
const FRIST = 3000;

// ── Gaten alene, med falske forbindelser og et ur, proeven styrer ──────────────────────────────────────────────────────────────

function lavUnit({ parret = false } = {}) {
  const lager = lavLager({ mappe: join(nyMappe(), '.browser-mcp') });
  if (parret) assert.equal(lager.gemParring(A, P.tilfaeldige(32)).ok, true, 'flaget blev ikke sat');
  const ur = { t: 1_800_000_000_000 };
  const par = lavParring({ lager, nu: () => ur.t });
  return { par, ur };
}
// Som index.js' conn: harHilst saettes af den gamle hilsen, parring af en hilsen med `pairing`, since ved aabningen.
const sokkel = (ur, felter = {}) => ({ ws: { readyState: 1 }, harHilst: false, parring: null, since: ur.t, instance: null, ...felter });
const uparretKlar = (ur) => sokkel(ur, { harHilst: false, parring: { tilstand: 'tilbudt' } });

describe('gaten (enhed): en sokkel, der ikke har hilst endnu, er hverken gammel eller ny', () => {
  test('en sokkel, der lige er aabnet og ikke har hilst, slipper ikke gennem gaten - heller ikke lige foer fristen', () => {
    const { par, ur } = lavUnit();
    const c = sokkel(ur);
    assert.deepEqual(par.filtrer([c]), [], 'en sokkel uden hilsen blev regnet for en gammel udvidelse og kan faa en kommando');
    ur.t += FRIST - 1;
    assert.deepEqual(par.filtrer([c]), [], 'ogsaa lige foer fristen er den ukendt');
  });

  test('en sokkel, der har hilst uden pairing (1.28-1.34), er gammel med det samme', () => {
    const { par, ur } = lavUnit();
    const c = sokkel(ur, { harHilst: true });
    assert.deepEqual(par.filtrer([c]), [c], 'en gammel udvidelse, der har hilst, skal ikke vente paa fristen');
    const parret = lavUnit({ parret: true });
    const d = sokkel(parret.ur, { harHilst: true });
    assert.deepEqual(parret.par.filtrer([d]), [], 'efter en parring holdes den ude');
    assert.deepEqual(parret.par.afviste([d]), [d], 'og meldes som en udvidelse, der ikke kan parre');
  });

  test('ingen hilsen inden for fristen (foer 1.28 hilser den aldrig): saa er den gammel', () => {
    const { par, ur } = lavUnit();
    const c = sokkel(ur);
    ur.t += FRIST + 1;
    assert.deepEqual(par.filtrer([c]), [c], 'en udvidelse, der aldrig hilser, blev aldrig godtaget');
    const parret = lavUnit({ parret: true });
    const d = sokkel(parret.ur);
    parret.ur.t += FRIST + 1;
    assert.deepEqual(parret.par.afviste([d]), [d], 'efter fristen meldes den som en udvidelse, der ikke kan parre');
  });

  test('afviste melder ikke en sokkel, der ikke har hilst, som en afvist gammel udvidelse - hverken efter en parring eller foran en uparret', () => {
    const parret = lavUnit({ parret: true });
    const c = sokkel(parret.ur);
    assert.deepEqual(parret.par.afviste([c]), [], 'flaget er sat: en sokkel, der ikke har hilst endnu, blev meldt som for gammel');
    const { par, ur } = lavUnit();
    const d = sokkel(ur), u = uparretKlar(ur);
    assert.deepEqual(par.afviste([d, u]), [], 'en uparret staar paa banen: en sokkel, der ikke har hilst endnu, blev meldt som for gammel');
    assert.deepEqual(par.filtrer([d, u]), [], 'og ingen af dem faar en kommando');
  });
});

// ── Broen (index.js i en VM) med falske udvidelser paa rigtige porte ──────────────────────────────────────────────────────────

const kommandoTid = (u) => {
  // Hvornaar den foerste kommando kom (en raa sokkel, der ogsaa svarer som en gammel udvidelse).
  u.ws.on('message', (d) => {
    const m = JSON.parse(String(d));
    if (!m.method) return;
    if (u.foersteKommando === undefined) u.foersteKommando = Date.now();
    u.send({ id: m.id, result: { fra: 'foer-1.28' } });
  });
  return u;
};

describe('broen: et kald, mens en sokkel ikke har hilst endnu', { concurrency: 1 }, () => {
  proeve('ingen parring endnu: kaldet sendes ikke til en 1.35-udvidelse, foer den har hilst; det venter og faar koden, naar hilsenen kommer', async () => {
    const m = await bro({}, 400);   // kaldet venter 5 x 400 ms (+ 5 x 400 ms, porten er lige aabnet) i stedet for at give op
    const port = await bind(m);
    const u = await new FalskUdvidelse({ port, instans: A, profil: 'A', svar: svarFra('A') }).forbind();   // hilser foerst om lidt
    assert.ok(await venteTil(() => m.k('aabneForbindelser(standardBane).length') === 1, 5000));
    const afventer = kald(m);
    await vent(1000);
    assert.equal(u.kommandoer.length, 0, `kaldet gik til en sokkel, der ikke har hilst endnu: ${u.kommandoer.map((k) => k.method).join(', ')}`);
    u.hilsen();
    const r = await afventer;
    assert.equal(r.svar?.error, 'pairing-needed', `kaldet skulle vente paa hilsenen og saa bede om koden: ${JSON.stringify(r)}`);
    assert.equal(u.kommandoer.length, 0, 'intet blev sendt til den uparrede');
    // Og naar koden er indsat, gaar naeste kald til den.
    await venteTil(() => u.noeglepar, 5000);
    u.indsaetKode(r.svar.code);
    await u.ventPaa('pair_ok');
    await venteTil(() => u.parret, 5000);
    await vent(100);
    assert.deepEqual((await kald(m)).ok, { fra: 'A' });
  });

  proeve('efter en parring: en parret udvidelse, der hilser sent, faar kaldet (ikke extension-too-old-to-pair, foer den har hilst)', async () => {
    const m = await bro({}, 400);
    const port = await bind(m);
    const a = await parr(m, port, { instans: A, profil: 'A', svar: svarFra('A') });   // flaget er sat, banen er ikke laast endnu
    a.luk();
    await venteTil(() => bevisteAntal(m) === 0 && m.k('aabneForbindelser(standardBane).length') === 0, 5000);
    const a2 = await new FalskUdvidelse({ port, noegler: a.noegler, instans: A, profil: 'A2', svar: svarFra('A2') }).forbind();
    assert.ok(await venteTil(() => m.k('aabneForbindelser(standardBane).length') === 1, 5000));
    const afventer = kald(m);
    await vent(1000);
    assert.equal(a2.kommandoer.length, 0, 'kaldet gik til en sokkel, der ikke har hilst endnu');
    a2.hilsen();
    const r = await afventer;
    assert.deepEqual(r.ok, { fra: 'A2' }, `kaldet skulle vente paa hilsenen og gaa til den parrede udvidelse: ${JSON.stringify(r)}`);
    assert.equal(m.k('standardBane.laas?.instans'), A, 'banen er laast til installationen');
  });

  proeve('en udvidelse fra foer 1.28 (hilser aldrig) faar kaldet, naar 3 s er gaaet - ikke foer', async () => {
    const m = await bro({}, 700);   // budget 5 x 700 ms (+ 5 x 700 ms): mere end fristen
    const port = await bind(m);
    const u = kommandoTid(await new FalskUdvidelse({ port, auto: false }).forbind());
    const t0 = Date.now();
    const afventer = kald(m);
    await vent(2000);
    assert.equal(u.kommandoer.length, 0, 'en sokkel, der ikke har hilst, fik en kommando inden for fristen');
    const r = await afventer;
    assert.deepEqual(r.ok, { fra: 'foer-1.28' }, `en udvidelse, der aldrig hilser, fik aldrig kaldet: ${JSON.stringify(r)}`);
    assert.ok(u.foersteKommando - t0 >= FRIST - 500, `kommandoen kom ${u.foersteKommando - t0} ms efter aabningen`);
    assert.equal(m.k('standardBane.laas?.instans'), null, 'en udvidelse uden hilsen har ingen installation');
  });

  proeve('en udvidelse fra 1.28-1.34 (hilser uden pairing) er gammel med det samme: kaldet venter ikke paa fristen', async () => {
    const m = await bro();   // budget 5 x 100 ms (+ 5 x 100 ms): mindre end fristen
    const port = await bind(m);
    const t0 = Date.now();
    const o = await gammel(port, C);
    const r = await kald(m);
    assert.deepEqual(r.ok, { ok: true, fra: 'gammel' }, `en gammel udvidelse, der har hilst, fik ikke kaldet: ${JSON.stringify(r)}`);
    assert.ok(Date.now() - t0 < FRIST, `kaldet ventede ${Date.now() - t0} ms`);
    assert.equal(o.mod.filter((x) => x.method).length, 1);
  });
});
