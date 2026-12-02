/**
 * #188 (del 2a), rettelserne R3 og R4 efter det uafhaengige sikkerhedsreview (REVIEW-DEL2A-OPUS.md), og koden, der skal bruges i samme trin
 * som den tjekkes.
 *
 *  R3  code_used goer ikke et tilbud uden offentlig noegle til 'pub'
 *  R4  genindlaesningen efter en opdatering udsteder aldrig en kode, og flaget bevares, til en bevist forbindelse kan tage den
 *  +   to forbindelser med samme kode, der bekraefter samtidig: kun én faar den
 *
 * Hver proeve er roed uden sin egen rettelse (plantede fejl, se commit-beskeden). Oprydning: kun mapper, denne fil selv har lavet med
 * mkdtemp, og kun efter et tjek af mappens eget praefiks.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import * as P from '../extension/parring-protokol.js';
import { proeve } from './hjaelp/bro-model.mjs';
import { startServer } from './hjaelp/aegte-server.mjs';
import { FalskUdvidelse, vent, venteTil } from './hjaelp/falsk-udvidelse.mjs';
import { A, B, bro, bind, kald, svarFra, kode, forbindIgen } from './hjaelp/parring-review.mjs';

// ── R3 (den aegte server) ─────────────────────────────────────────────────────────────────────────────────────────────────────────

async function serverMedPort(opts) {
  const s = await startServer(opts);
  const { port, foerste } = await s.bind();
  return Object.assign(s, { port, foerste });
}
async function tilbudt(s, opts = {}) {
  const u = await new FalskUdvidelse({ port: s.port, ...opts }).forbind();
  u.hilsen();
  const tilbud = await u.ventPaa('pair_offer');
  await venteTil(() => u.noeglepar, 3000);
  return Object.assign(u, { tilbudsbesked: tilbud });
}

describe('R3 og koden, der bruges én gang (den aegte server)', { concurrency: 1 }, () => {
  test('R3: et tilbud, der endnu ingen offentlig noegle har, bliver et tilbud, naar en anden parring fuldfoeres; dets naeste indsaetning virker', { timeout: 60000 }, async () => {
    const s = await serverMedPort();
    const y = await tilbudt(s, { instans: A });
    // X har faaet sit tilbud, men sender endnu ingen offentlig noegle (profil B faar sit tilbud i samme oejeblik, som A's parring fuldfoeres).
    const x = await new FalskUdvidelse({ port: s.port, auto: false, instans: B }).forbind();
    x.hilsen();
    await x.ventPaa('pair_offer');
    const krav = await s.kald('browser_list_tabs');
    assert.equal(krav.json?.error, 'pairing-needed', krav.tekst);
    y.indsaetKode(krav.json.code);
    await y.ventPaa('pair_ok');
    await venteTil(() => y.parret);
    await x.ventPaa('code_used');
    // Koden er brugt. Y gaar af, saa et nyt kald faar en ny kode, og X sender nu sin offentlige noegle og siger, at den har koden.
    y.luk();
    await venteTil(() => s.log().includes('Chrome extension disconnected'));
    x.send({ type: 'pair_pub', pub_e: P.tilB64u((await P.lavNoeglepar()).offentlig) });
    const krav2 = await s.kald('browser_list_tabs');
    assert.equal(krav2.json?.error, 'pairing-needed', krav2.tekst);
    assert.notEqual(krav2.json.code, krav.json.code, 'en ny kode: den foerste er brugt');
    x.send({ type: 'pair_ready' });
    const bevis = await x.ventPaa('pair_proof');
    assert.ok(P.fraB64u(bevis.mac_s, 32), 'X faar sit bevis');
    assert.equal(x.lukketMed, null, 'og forbindelsen er ikke lukket med «internal error»');
    assert.doesNotMatch(s.log(), /internal error in the pairing handshake/);
  });

  test('koden bruges i samme trin som den tjekkes: to forbindelser med samme kode, der bekraefter samtidig, giver ÉN parring', { timeout: 60000 }, async () => {
    class Holdt extends FalskUdvidelse {
      send(o) {
        const m = typeof o === 'string' ? JSON.parse(o) : o;
        if (this.hold && m.type === 'pair_confirm') { this.holdt = m; return; }
        super.send(o);
      }
    }
    const s = await serverMedPort();
    const [a, b] = [new Holdt({ port: s.port, instans: A, hold: true }), new Holdt({ port: s.port, instans: B })];
    for (const u of [a, b]) { u.hold = true; await u.forbind(); u.hilsen(); await u.ventPaa('pair_offer'); await venteTil(() => u.noeglepar, 3000); }
    const krav = await s.kald('browser_list_tabs');
    for (const u of [a, b]) u.indsaetKode(krav.json.code);
    assert.ok(await venteTil(() => a.holdt && b.holdt, 5000), 'begge har faaet deres bevis og er klar til at bekraefte');
    for (const u of [a, b]) u.hold = false;
    a.send(a.holdt); b.send(b.holdt);   // i samme oejeblik
    await vent(1200);
    const ok = [a, b].filter((u) => u.antal('pair_ok'));
    assert.equal(ok.length, 1, `præcis én parring: ${[a, b].map((u) => u.mod.map((m) => m.type).join('>')).join(' | ')}`);
    const filer = readdirSync(join(s.hjem, '.browser-mcp', 'pairing')).filter((n) => /^[0-9a-f]{16}\.json$/.test(n));
    assert.equal(filer.length, 1, `én nøglefil: ${filer}`);
    const taber = ok[0] === a ? b : a;
    assert.equal(taber.noegler.size, 0, 'den anden gemte ingen noegle');
    assert.ok(taber.antal('pair_refused') + taber.antal('code_used') >= 1, 'og den fik besked om, at koden var brugt');
  });
});

// ── R4 ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('R4: genindlaesningen efter en opdatering', { concurrency: 1 }, () => {
  proeve('uden en bevist forbindelse sendes den ikke, ingen kode udstedes, og flaget venter paa naeste forbindelse; en bevist forbindelse faar den', async () => {
    const m = await bro({ BROWSER_MCP_EXTENSION_UPDATED: '1' });
    const port = await bind(m);
    const u = await new FalskUdvidelse({ port, instans: A, profil: 'A', svar: svarFra('A') }).forbind();
    u.hilsen();
    await u.ventPaa('pair_offer');
    await venteTil(() => u.noeglepar, 3000);
    await vent(1500);   // genindlaesningen er sat til 1 s efter forbindelsen
    assert.equal(kode(m), null, 'serverens eget arbejde udstedte en parringskode');
    assert.equal(m.k('process.env.BROWSER_MCP_EXTENSION_UPDATED'), '1', 'opdateringen er ikke tabt: flaget venter paa naeste forbindelse');
    assert.equal(u.kommandoer.length, 0);
    // Brugeren parrer (et agentkald giver koden). Naeste forbindelse er bevist, og saa faar den genindlaesningen.
    const r = await kald(m);
    assert.equal(r.svar?.error, 'pairing-needed', JSON.stringify(r));
    u.indsaetKode(r.svar.code);
    await u.ventPaa('pair_ok');
    await venteTil(() => u.parret);
    u.luk();
    await venteTil(() => m.k('aabneForbindelser(standardBane).length') === 0);
    const bevist = await forbindIgen(port, u, 'A');
    await venteTil(() => bevist.kommandoer.some((c) => c.method === 'reload_extension'), 4000);
    assert.ok(bevist.kommandoer.some((c) => c.method === 'reload_extension'), 'en bevist forbindelse faar genindlaesningen');
    assert.equal(m.k('process.env.BROWSER_MCP_EXTENSION_UPDATED'), '', 'og saa er opdateringen brugt');
  }, 60000);

  // Review af deltaet (2/12, fund 2): portrettelsen goer en forbindelse, der ikke har hilst, brugbar foerst efter HILSEN_FRIST_MS. Timeren
  // spurgte efter 1 s og gav opdateringen videre til «naeste forbindelse», som aldrig kommer med én udvidelse fra foer 1.28.
  proeve('en udvidelse, der aldrig hilser (foer 1.28), faar genindlaesningen lige efter hilsefristen', async () => {
    const m = await bro({ BROWSER_MCP_EXTENSION_UPDATED: '1' });
    const port = await bind(m);
    const u = await new FalskUdvidelse({ port, instans: A }).forbind();   // ingen hilsen
    await vent(1500);
    assert.equal(u.kommandoer.length, 0, 'foer fristen faar en tavs forbindelse intet');
    await venteTil(() => u.kommandoer.some((c) => c.method === 'reload_extension'), 6000);
    assert.ok(u.kommandoer.some((c) => c.method === 'reload_extension'), 'den tavse udvidelse fik aldrig genindlaesningen');
    assert.equal(m.k('process.env.BROWSER_MCP_EXTENSION_UPDATED'), '', 'og saa er opdateringen brugt');
    assert.equal(kode(m), null, 'genindlaesningen udstedte ingen parringskode');
  }, 30000);

  proeve('serverens interne kald (udenKode) udsteder aldrig en kode, heller ikke naar noget andet end auto-genindlaesningen sender dem', async () => {
    const m = await bro();
    const port = await bind(m);
    const u = await new FalskUdvidelse({ port, instans: A }).forbind();
    u.hilsen();
    await u.ventPaa('pair_offer');
    const fejl = await new Promise((ok) => {
      m.ctx.__r4 = (e) => ok(e);
      m.k("sendToExtension('reload_extension', {}, 1000, standardBane, true).then(() => __r4(null), (e) => __r4({ message: e.message, svar: e.svar || null }))");
    });
    assert.ok(fejl, 'kaldet fejlede (der er ingen bevist forbindelse)');
    assert.equal(fejl.svar?.error, undefined, `intet pairing-needed-svar: ${JSON.stringify(fejl)}`);
    assert.equal(kode(m), null, 'ingen kode udstedt');
    assert.equal(u.kommandoer.length, 0);
  });
});
