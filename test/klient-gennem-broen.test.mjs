/**
 * 1.36 (uafhaengigt Opus-review 7/12, F1 + F6): programmets navn skal naa baggrunden GENNEM broen.
 *
 * Serveren laeser programmets navn i MCP-haandtrykket og sender ét ord (`klient`) med hver kommando; baggrunden laeser `msg.klient` og
 * navngiver gruppen efter det («Codex 1»). Men broen (extension/offscreen.js) tog kun id, method, params, pid og keepTabs ud af
 * kommandoen og skrev dem i beskeden til baggrunden - `klient` blev smidt vaek. Alle grupper hed derfor stadig «Claude N», selv om 1.36
 * lovede «Codex 1», «Agent 2» osv. Alle prøverne i gruppenavn.test.mjs kaldte getSession() direkte og sprang broen over; den eneste
 * prøve af serveren laeste kildeteksten. Her er hele vejen med: server -> bro (den aegte offscreen.js) -> baggrund (den aegte background.js).
 *
 * To prøver:
 *   1. broen alene, med den aegte baggrund efter sig og serverens haandtryk (parring.js) foran - hurtig, og viser ogsaa en server foer 1.36.
 *   2. HELE vejen: den aegte server (mcp-server/index.js som en proces), en aegte WebSocket, den aegte bro, den aegte baggrund.
 *
 * Mutation (FORVENTET UDFALD, IKKE KOERT ENDNU): `klient` fjernes fra beskeden i offscreen.js -> de to «Codex 1»-proever (F1 og F6) skal blive
 * roede, og «en server foer 1.36» skal forblive groen; gendannet -> groenne. Husets koersel delta136b
 * (~/.claude/plans/browsermcp-133/136-integration/delta136b.log, fase MK) skal maale det. Foer den har koert,
 * er udfaldet en forventning ud fra koden, ikke en maling. Naar den har koert, skrives dato og udfald her.
 *
 * Chrome er en attrap i begge proever: udvidelses-sele.mjs optager kaldene til chrome.tabGroups.update, men aabner ingen gruppe. Proeverne
 * viser titlen, baggrunden giver Chrome - ikke en gruppe i ægte Chrome. Beviset i ægte Chrome er flowets gruppenavn-proeve (test/flow/run.mjs).
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { runInContext } from 'node:vm';
import { lavBro, parretBro, venteTil, vent, INSTANS } from './hjaelp/bro-i-vm.mjs';
import { startServer } from './hjaelp/aegte-server.mjs';
import { indlaesUdvidelse, OFFSCREEN_AFSENDER } from './hjaelp/udvidelses-sele.mjs';

const lukkes = [];
after(() => { for (const f of lukkes) { try { f(); } catch {} } lukkes.length = 0; });

/** Den aegte baggrund, og en vej fra broen til den: som chrome.runtime.sendMessage, der sender JSON (et felt, der er undefined, er der ikke). */
function baggrund() {
  const u = indlaesUdvidelse({ svar: {
    'tabs.get': (id) => ({ id, url: `https://fane${id}.example`, windowId: 1 }),
    'tabs.query': [], 'tabs.group': 77, 'tabGroups.update': {}, 'tabGroups.get': { id: 77 },
  } });
  const tilBaggrund = (m) => new Promise((ok) => u.fyr('runtime.onMessage', JSON.parse(JSON.stringify(m)), OFFSCREEN_AFSENDER, ok));
  return { u, tilBaggrund };
}

/** Titlen, baggrunden giver Chrome for den gruppe, sessionens foerste fane kommer i (samme kode som en navigering bruger). Chrome er en attrap: titlen optages, ingen gruppe aabnes. */
async function gruppetitel(u, port) {
  await u.hent('addTabToSession')(port, 41);
  return u.optager.sidste('tabGroups.update')?.args?.[1]?.title;
}

// ── 1. Broen alene ────────────────────────────────────────────────────────────────────────────────────────────────────────────

const PORT = 19001;
async function gennemBroen(klient) {
  const { u, tilBaggrund } = baggrund();
  const b = lavBro({ kommandoSvar: tilBaggrund });
  const { proces, conn } = await parretBro({ port: PORT, bro: b });
  const kommando = { id: 1, method: 'list_tabs', params: {}, pid: 4242, keepTabs: false };
  if (klient !== undefined) kommando.klient = klient;   // en server foer 1.36 har intet felt
  proces.sendKommando(conn, kommando);
  assert.ok(await venteTil(() => conn.svar.length, 30000), 'kommandoen blev aldrig besvaret');
  return { u, b, svar: conn.svar[0] };
}

test('1.36 (F1): broen sender programmets ord videre til baggrunden - gruppen hedder «Codex 1»', async () => {
  const { u, b } = await gennemBroen('Codex');
  const sendt = b.sendt('mcp_command');
  assert.equal(sendt.length, 1);
  assert.equal(sendt[0].klient, 'Codex', `broen skrev ikke programmets ord i beskeden til baggrunden: ${JSON.stringify(sendt[0])}`);
  const s = u.hent('sessions').get(PORT);
  assert.equal(s?.klient, 'Codex', 'baggrunden fik ikke programmets ord');
  assert.equal(s?.label, 'Codex 1', 'en Codex-session hedder ikke «Codex 1»');
  assert.equal(await gruppetitel(u, PORT), 'Codex 1', 'titlen, baggrunden giver Chrome for gruppen, er ikke «Codex 1»');
});

test('1.36 (F1): en server foer 1.36 sender intet ord, og saa hedder gruppen «Claude 1» som foer', async () => {
  const { u, b } = await gennemBroen(undefined);
  assert.equal('klient' in b.sendt('mcp_command')[0], false, 'broen opfandt et ord, serveren ikke sendte');
  assert.equal(u.hent('sessions').get(PORT)?.label, 'Claude 1');
  assert.equal(await gruppetitel(u, PORT), 'Claude 1');
});

// ── 2. Hele vejen: den aegte server, den aegte bro, den aegte baggrund ────────────────────────────────────────────────────────

const FRIST = 90000;
async function ventPaa(b, hvad, f, frist = FRIST) {
  const t0 = Date.now();
  for (;;) {
    if (f()) return;
    if (Date.now() - t0 > frist) assert.fail(`${hvad}: skete ikke inden for ${frist} ms (tilstande: ${[...b.kort()].map(([p, w]) => `${p}=${b.forb(w)?.tilstand}`).join(', ') || 'ingen forbindelser'})`);
    await b.ctx.scanPorts().catch(() => {});
    await vent(50);
  }
}
async function scanHeltIgennem(b) {
  for (let i = 0; i < 2; i++) {
    await venteTil(() => !runInContext('skanner', b.ctx), 60000, 20);
    await b.ctx.scanPorts();
  }
}
const tilstandPaa = (b, port) => { const w = b.kort().get(port); return w ? b.forb(w)?.tilstand : undefined; };

test('1.36 (F6): den aegte server -> den aegte bro -> baggrunden: en chat fra Codex faar gruppen «Codex 1»', { timeout: 300000 }, async () => {
  // Programmet siger «codex-mcp-client» i haandtrykket (LAEST 7/12 i Codex' eget program); serveren goer det til ordet «Codex».
  const s = await startServer({ bredde: 5, klientNavn: 'codex-mcp-client' });
  lukkes.push(() => s.proces.kill('SIGKILL'));
  const { u, tilBaggrund } = baggrund();
  // Broen bygges FOER portens binding (se parring-udvidelse-aegte.test.mjs: ellers kommer forbindelsen midt i serverens genforsoeg).
  const b = lavBro({ aegte: true, kommandoSvar: tilBaggrund, search: `?v=1.35.0&i=${INSTANS}&p=arbejde&porte=${s.base}-${s.base + 4}` });
  lukkes.push(() => { b.stop(); for (const w of b.kort().values()) { try { w.terminate(); } catch {} } });
  const { port, foerste } = await s.bind();
  await scanHeltIgennem(b);
  await b.ctx.scanPorts();
  // Parring som i brugerens flow: agentens foerste kald svarer pairing-needed med koden, som indsaettes i popuppen.
  const krav = await foerste;
  assert.equal(krav.json?.error, 'pairing-needed', krav.tekst);
  await ventPaa(b, 'udvidelsen behandlede serverens tilbud', () => tilstandPaa(b, port) === 'tilbud');
  assert.deepEqual(await b.op('kode', { kode: krav.json.code, port }), { ok: true, sendt: [port] });
  await ventPaa(b, 'forbindelsen blev bevist', () => tilstandPaa(b, port) === 'bevist');

  // Nu gaar agentens kald hele vejen: serveren sender ordet, broen skal baere det, og baggrunden navngiver gruppen.
  const r = await s.kald('browser_list_tabs');
  const sendt = b.sendt('mcp_command');
  assert.equal(sendt.length, 1, `der blev sendt ${sendt.length} kommandoer til baggrunden (svaret: ${r.tekst})`);
  assert.equal(sendt[0].klient, 'Codex', `kommandoen naaede baggrunden uden programmets ord: ${JSON.stringify(sendt[0])}`);
  const session = u.hent('sessions').get(port);
  assert.equal(session?.label, 'Codex 1', 'en Codex-chat hedder ikke «Codex 1» i baggrunden');
  assert.equal(await gruppetitel(u, port), 'Codex 1', 'titlen, baggrunden giver Chrome for gruppen, er ikke «Codex 1»');
});
