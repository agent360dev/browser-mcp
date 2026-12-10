/**
 * #188 (del 2a): hjaelp til de proever, der kontrollerer review-rettelserne (parring-review-*.test.mjs): en AEGTE bro i en VM
 * (test/hjaelp/bro-model.mjs) med falske udvidelser, der taler parringens protokol, paa rigtige porte. Broen faar sin egen midlertidige
 * noeglemappe (bro-model.mjs rydder den, efter at have tjekket mappens praefiks), og genforsoeget er kortet fra 1500 ms.
 */
import assert from 'node:assert/strict';
import { broModel } from './bro-model.mjs';
import { FalskUdvidelse, bevistUdvidelse, vent, venteTil } from './falsk-udvidelse.mjs';
import { ledigtSpaend } from './ledigt-spaend.mjs';

export const A = '0123456789abcdef', B = 'fedcba9876543210', C = '1111222233334444';

export async function bro(env = {}, genforsoegMs = 100) {
  const base = await ledigtSpaend(5);
  const m = broModel({ BROWSER_MCP_BASE_PORT: String(base), BROWSER_MCP_MAX_PORT: String(base + 4), ...env }, { genforsoegMs });
  return m;
}
export async function bind(m) {
  assert.equal(await m.k('sikrePort(standardBane)'), true);
  return m.k('standardBane.activePort');
}
let tael = 0;
/** Et vaerktoejskald paa standardbanen. Giver { ok } eller { fejl, svar }. */
export function kald(m) {
  const id = '__r' + (++tael);
  return new Promise((ok) => {
    m.ctx[id] = (r) => ok(JSON.parse(JSON.stringify(r)));
    m.k(`sendToExtension('list_tabs', {}, 5000).then((r) => ${id}({ ok: r }), (e) => ${id}({ fejl: e.message, svar: e.svar || null }))`);
  });
}
export const svarFra = (navn) => () => ({ fra: navn });
export const bevisteAntal = (m) => m.k('aabneForbindelser(standardBane).filter((c) => c.parring?.tilstand === "bevist").length');
export const kode = (m) => m.parring.kodeudsteder.aktuel();

/** Parrer en udvidelse hos broen: kaldet giver koden, brugeren indsaetter den, og udvidelsen er bevist med sin fulde hilsen. */
export async function parr(m, port, opts) {
  const u = await new FalskUdvidelse({ port, ...opts }).forbind();
  u.hilsen();
  await u.ventPaa('pair_offer');
  await venteTil(() => u.noeglepar, 3000);
  const r = await kald(m);
  assert.equal(r.svar?.error, 'pairing-needed', JSON.stringify(r));
  u.indsaetKode(r.svar.code);
  await u.ventPaa('pair_ok');
  await venteTil(() => u.parret);
  await vent(100);
  return u;
}
/** En udvidelse, der er parret og laaser banen til sig: parring og et kald, der gaar til den. */
export async function laastTil(m, port, instans, navn) {
  const u = await parr(m, port, { instans, profil: navn, svar: svarFra(navn) });
  assert.deepEqual((await kald(m)).ok, { fra: navn });
  assert.equal(m.k('standardBane.laas?.instans'), instans, 'banen er laast til installationen');
  return u;
}
export const forbindIgen = async (port, ex, navn, extra = {}) => bevistUdvidelse({ port, noegler: ex.noegler, instans: ex.instans, profil: navn, svar: svarFra(navn), ...extra });
export const gammel = async (port, instans) => {
  const u = await new FalskUdvidelse({ port, auto: false, instans }).forbind();
  u.ws.on('message', (d) => { const m = JSON.parse(String(d)); if (m.method) u.send({ id: m.id, result: { ok: true, fra: 'gammel' } }); });
  u.send({ type: 'hello', extensionId: u.id, version: '1.34.0', name: null, instance: instans, profile: null });
  return u;
};

