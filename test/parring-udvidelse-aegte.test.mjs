/**
 * #188 (del 2b): den AEGTE offscreen.js taler med den AEGTE server (mcp-server/index.js i en proces med en midlertidig HOME) over en AEGTE
 * WebSocket. Det er flowet fra design 7 nr. 14, saa langt det kan proeves uden Chrome:
 *   - parring med koden (agentens pairing-needed -> koden indsaettes som i popuppen -> kommandoer), og en ny forbindelse UDEN en ny kode
 *   - forskerens proeve (nr. 1), nu fra udvidelsens side: en falsk 426-tjeneste paa en anden port i spaendet afvises, og intet udfoeres
 *   - forskerens proeve (nr. 3, review 2b): en falsk 426-tjeneste, der TILBYDER parring, mens brugeren indsaetter den aegte kode, bliver ikke parret
 *   - «Remove» og en ny parring
 * Det, der IKKE proeves her, er Chrome selv: popuppens knapper, den rigtige IndexedDB, service workerens afsender-adresse og ikonet.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { lavBro, venteTil, vent, INSTANS } from './hjaelp/bro-i-vm.mjs';
import { startServer } from './hjaelp/aegte-server.mjs';
import { WebSocketServer, WebSocket } from './hjaelp/falsk-udvidelse.mjs';
import * as P from '../extension/parring-protokol.js';

const KODEFORM = /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;
const lukkes = [];
after(() => { for (const f of lukkes) { try { f(); } catch {} } lukkes.length = 0; });

/** Én server, bundet til sin port (det foerste vaerktoejskald goer det), og en bro, der scanner serverens spaend med aegte forbindelser. */
async function opsaetning({ kommandoSvar = (m) => ({ ok: true, fra: 'broen', method: m.method, port: m.port }) } = {}) {
  const s = await startServer({ bredde: 5 });
  const { port, foerste } = await s.bind();
  const b = lavBro({ aegte: true, kommandoSvar, search: `?v=1.35.0&i=${INSTANS}&p=arbejde&porte=${s.base}-${s.base + 4}` });
  lukkes.push(() => {
    b.stop();
    for (const w of b.kort().values()) { try { w.terminate(); } catch {} }
  });
  lukkes.push(() => s.proces.kill('SIGKILL'));
  return { s, port, foerste, b };
}
const tilstandPaa = (b, port) => { const w = b.kort().get(port); return w ? b.forb(w)?.tilstand : undefined; };
const paaPorten = (b, port) => b.kort().get(port);

/** Det, brugeren goer: indsaetter koden fra agentens svar i popuppen (popup -> baggrund -> bro). */
async function indsaet(b, krav, port = null) {
  assert.equal(krav.json?.error, 'pairing-needed', krav.tekst);
  assert.match(krav.json.code, KODEFORM);
  return b.op('kode', { kode: krav.json.code, port });
}

test('nr. 14 (uden Chrome) parring med koden, kommandoer, og en ny chat paa maskinen uden en ny kode', async () => {
  const { s, port, foerste, b } = await opsaetning();
  await b.ctx.scanPorts();
  // Foer koden: agentens kald svarer pairing-needed, og intet naar baggrunden.
  const krav = await foerste;
  assert.equal(krav.json?.error, 'pairing-needed', krav.tekst);
  assert.equal(krav.json.sent, false);
  assert.equal(b.sendt('mcp_command').length, 0, 'en kommando blev udfoert, foer parringen var gennemfoert');
  assert.equal(tilstandPaa(b, port), 'tilbud');
  assert.equal((await b.status()).venter[0].port, port);
  assert.deepEqual(b.sendt('ws_status').at(-1).venter, 1);
  // Brugeren indsaetter koden.
  assert.deepEqual(await indsaet(b, krav), { ok: true, sendt: [port] });
  await venteTil(() => tilstandPaa(b, port) === 'bevist', 8000);
  assert.deepEqual((await b.status()).parret, { port });
  // Nu gaar agentens kald igennem til baggrunden og tilbage.
  const r = await s.kald('browser_list_tabs');
  assert.equal(r.isError, false, r.tekst);
  assert.deepEqual(r.json, { ok: true, fra: 'broen', method: 'list_tabs', port });
  assert.equal(b.sendt('mcp_command').length, 1);
  // Serveren har fuld hilsen med profilnavn, version og aftryk - fra efter beviset.
  const om = await s.kald('browser_about');
  assert.equal(om.json.installations.length, 1);
  assert.equal(om.json.installations[0].profile, 'arbejde');
  assert.equal(om.json.installations[0].version, '1.35.0');
  const fb = await s.kald('browser_provide_feedback', { what_happened: 'the pairing test checks the code fingerprint' });
  assert.match(fb.json?.environment?.extensions_connected?.[0]?.code ?? '', /^[0-9a-f]{12}$/, 'serveren har intet aftryk fra den bevisste forbindelse');
  assert.equal(om.json.pairing.unpaired_connections, 0);
  // Noeglen er gemt: serverens fil (0600) og udvidelsens lager (ikke udtraekkelig).
  const rec = b.idb.alle('bmcp-parring', 'noegler');
  assert.equal(rec.length, 1);
  assert.equal(rec[0].k.extractable, false);
  const serverId = readFileSync(join(s.hjem, '.browser-mcp', 'pairing', 'server-id'), 'utf8').trim();
  assert.equal(rec[0].serverId, serverId);

  // En NY chat paa maskinen: en anden server-proces med samme HOME. Udvidelsen bevises med udfordring og svar - ingen ny kode, intet tilbud.
  const s2 = await startServer({ hjem: s.hjem, env: { BROWSER_MCP_BASE_PORT: String(s.base), BROWSER_MCP_MAX_PORT: String(s.base + 4) } });
  lukkes.push(() => s2.proces.kill('SIGKILL'));
  const { port: port2, foerste: foerste2 } = await s2.bind();
  assert.notEqual(port2, port);
  await b.ctx.scanPorts();
  await venteTil(() => tilstandPaa(b, port2) === 'bevist', 8000);
  const r2 = await foerste2;
  assert.notEqual(r2.json?.error, 'pairing-needed', `en ny chat fik en ny kode: ${r2.tekst}`);
  assert.equal(r2.isError, false, r2.tekst);
  assert.equal(r2.json.port, port2, 'kommandoen fra den nye chat kom ikke ind paa dens egen forbindelse');
  assert.equal(b.sendt('ws_status').at(-1).count, 2);
  // Den anden chat har sin egen forbindelse og sit eget svar.
  const r3 = await s.kald('browser_list_tabs');
  assert.equal(r3.json.port, port);
});

test('nr. 1 forskerens proeve, fra udvidelsens side: en falsk 426-tjeneste paa en anden port i spaendet faar intet udfoert, mens den rigtige server virker', async () => {
  const { s, port, foerste, b } = await opsaetning();
  await b.ctx.scanPorts();
  await indsaet(b, await foerste);
  await venteTil(() => tilstandPaa(b, port) === 'bevist', 8000);
  const serverId = readFileSync(join(s.hjem, '.browser-mcp', 'pairing', 'server-id'), 'utf8').trim();

  // Den falske tjeneste: en WebSocket-server paa en anden port i spaendet. Den kender serverens id (det staar i hvert svar), ikke noeglen, og
  // bruger det, den kan: en forfalsket udfordring, en kommando med det samme, og senere et tilbud om en ny parring.
  const falskPort = [s.base, s.base + 1, s.base + 2, s.base + 3, s.base + 4].find((p) => p !== port);
  const wss = new WebSocketServer({ host: '127.0.0.1', port: falskPort });
  lukkes.push(() => { for (const c of wss.clients) c.terminate(); wss.close(); });
  await new Promise((ok, fejl) => { wss.once('listening', ok); wss.once('error', fejl); });
  const fik = [];
  wss.on('connection', (ws, req) => {
    const forbindelse = { beskeder: [], lukket: false, origin: req.headers.origin };
    fik.push(forbindelse);
    ws.on('close', () => { forbindelse.lukket = true; });
    ws.on('error', () => {});
    ws.on('message', (d) => {
      const m = JSON.parse(String(d));
      forbindelse.beskeder.push(m);
      if (m.type !== 'hello') return;
      ws.send(JSON.stringify({ type: 'auth', v: 1, server_id: serverId, nonce_s: P.tilB64u(P.lavNonce()), mac_s: P.tilB64u(P.tilfaeldige(32)) }));
      ws.send(JSON.stringify({ id: 77, method: 'get_cookies', params: { domain: 'example.com' } }));
    });
  });
  await b.ctx.scanPorts();
  await venteTil(() => fik.length === 1 && fik[0].lukket, 8000);
  assert.deepEqual(fik[0].beskeder.filter((m) => m.type).map((m) => m.type), ['hello'], 'udvidelsen sagde mere til den falske tjeneste end sin foerste hilsen (og et fejlsvar paa en kommando)');
  const hilsen = fik[0].beskeder[0];
  assert.deepEqual(Object.keys(hilsen).sort(), ['instance', 'nonce_e', 'pairing', 'type'], 'den falske tjeneste fik andet end nonce-hilsenen');
  for (const ord of ['arbejde', '1.35.0', 'batch_safe', 'kode']) assert.ok(!JSON.stringify(fik[0].beskeder).includes(ord), `den falske tjeneste fik «${ord}»`);
  assert.equal(b.sendt('mcp_command').filter((m) => m.port === falskPort).length, 0, 'en kommando fra den falske tjeneste blev udfoert');
  assert.equal(b.sendt('mcp_command').filter((m) => m.method === 'get_cookies').length, 0);
  assert.deepEqual((await b.status()).alarmer, [{ port: falskPort }]);
  assert.equal(b.sendt('ws_status').at(-1).count, 1, 'den falske forbindelse blev talt');
  // Den rigtige server virker stadig, og scanneren holder pause med den falske port.
  const r = await s.kald('browser_list_tabs');
  assert.equal(r.isError, false, r.tekst);
  assert.equal(r.json.port, port);
  await b.ctx.scanPorts();
  await vent(300);
  assert.equal(fik.length, 1, 'scanneren forbandt til den falske tjeneste igen med det samme');
  assert.equal((await b.status()).alarmer.length, 1, 'alarmen blev sagt flere gange');
});

test('nr. 3 forskerens proeve (review 2b): en falsk 426-tjeneste, der TILBYDER parring, mens brugeren indsaetter den aegte kode, parres ikke, intet udfoeres, og den aegte parring lykkes', async () => {
  // To varianter af den falske tjeneste: den bruger den aegte servers id (det staar i hvert svar, og er det, der goer «Remove» farligt), eller et opfundet.
  for (const variant of ['den aegte servers id', 'et opfundet id']) {
    const { s, port, foerste, b } = await opsaetning();
    await b.ctx.scanPorts();
    const krav = await foerste;
    assert.equal(krav.json?.error, 'pairing-needed', krav.tekst);
    const aegteId = b.forb(paaPorten(b, port)).serverId;
    assert.match(aegteId, /^[0-9a-f]{32}$/, 'udvidelsen kender ikke den aegte servers id, foer koden er indsat');
    const falskId = variant === 'den aegte servers id' ? aegteId : 'f'.repeat(32);

    // Den falske tjeneste: tilbyder en parring med en ægte offentlig noegle (saa udvidelsen kan regne), og naar den hoerer pair_ready, goer den, hvad den kan,
    // uden koden: et bevis, en kvittering, et auth_ok og en kommando.
    const falskPort = [s.base, s.base + 1, s.base + 2, s.base + 3, s.base + 4].find((p) => p !== port);
    const wss = new WebSocketServer({ host: '127.0.0.1', port: falskPort });
    lukkes.push(() => { for (const c of wss.clients) c.terminate(); wss.close(); });
    await new Promise((ok, fejl) => { wss.once('listening', ok); wss.once('error', fejl); });
    const fik = [];
    wss.on('connection', (ws) => {
      const f = { beskeder: [], lukket: false };
      fik.push(f);
      ws.on('close', () => { f.lukket = true; });
      ws.on('error', () => {});
      ws.on('message', async (d) => {
        const m = JSON.parse(String(d));
        f.beskeder.push(m);
        if (m.type === 'hello') {
          const par = await P.lavNoeglepar();
          ws.send(JSON.stringify({ type: 'pair_offer', v: 1, server_id: falskId, nonce_s: P.tilB64u(P.lavNonce()), pub_s: P.tilB64u(par.offentlig) }));
        } else if (m.type === 'pair_ready') {
          ws.send(JSON.stringify({ type: 'pair_proof', mac_s: P.tilB64u(P.tilfaeldige(32)) }));
          ws.send(JSON.stringify({ type: 'pair_ok', mac_ok: P.tilB64u(P.tilfaeldige(32)) }));
          ws.send(JSON.stringify({ type: 'auth_ok' }));
          ws.send(JSON.stringify({ id: 99, method: 'get_cookies', params: { domain: 'example.com' } }));
        }
      });
    });
    await b.ctx.scanPorts();
    await venteTil(() => tilstandPaa(b, falskPort) === 'tilbud' && tilstandPaa(b, port) === 'tilbud', 8000);
    assert.equal((await b.status()).venter.length, 2, `${variant}: begge forbindelser venter paa en kode`);

    // Brugeren indsaetter den aegte kode (port: null, som popuppen goer): den naar BEGGE forbindelser.
    const r = await indsaet(b, krav, null);
    assert.deepEqual(r.sendt.sort(), [port, falskPort].sort(), `${variant}: koden naaede ikke begge ventende forbindelser`);
    await venteTil(() => tilstandPaa(b, port) === 'bevist', 8000);
    await vent(300);

    // Den falske tjeneste fik hilsen, pair_pub og pair_ready - og ingen bekraeftelse, ingen fuld hilsen, ingen noegle.
    const typer = fik.flatMap((f) => f.beskeder).filter((m) => m.type).map((m) => m.type);
    assert.ok(typer.includes('pair_ready'), `${variant}: proeven maaler ikke noget: den falske tjeneste fik aldrig koden at vide (${typer})`);
    assert.ok(!typer.includes('pair_confirm'), `${variant}: udvidelsen bekraeftede en parring, som den falske tjeneste ikke kunne bevise (${typer})`);
    assert.deepEqual(typer.filter((t, i) => typer.indexOf(t) === i).sort(), ['hello', 'pair_pub', 'pair_ready'], `${variant}: den falske tjeneste fik mere end de tre beskeder (${typer})`);
    for (const ord of ['arbejde', '1.35.0', 'batch_safe', 'kode']) assert.ok(!JSON.stringify(fik.flatMap((f) => f.beskeder)).includes(ord), `${variant}: den falske tjeneste fik «${ord}»`);
    assert.equal(b.sendt('mcp_command').filter((m) => m.port === falskPort || m.method === 'get_cookies').length, 0, `${variant}: en kommando fra den falske tjeneste blev udfoert`);
    assert.notEqual(tilstandPaa(b, falskPort), 'bevist', `${variant}: den falske forbindelse blev bevist`);
    // Kun den aegte servers noegle er gemt (aldrig en under det falske id), og kun den aegte forbindelse er parret og tæller.
    assert.deepEqual(b.idb.alle('bmcp-parring', 'noegler').map((n) => n.serverId), [aegteId], `${variant}: der blev gemt en noegle for den falske tjeneste`);
    const st = await b.status();
    assert.deepEqual(st.parret, { port });
    assert.equal(b.sendt('ws_status').at(-1).count, 1, `${variant}: den falske forbindelse blev talt`);
    // Den aegte parring virker: agentens kald gaar igennem paa den aegte port.
    const k = await s.kald('browser_list_tabs');
    assert.equal(k.isError, false, k.tekst);
    assert.equal(k.json.port, port);
    if (variant === 'den aegte servers id') {
      // Bruger den falske tjeneste den aegte servers id, lukkes den af den nye noegle og forsoeger igen: nu er det en afvist parring, og popuppen faar
      // at vide, at den aegte server er forbundet (R1a) - saa den ikke raader til «Remove».
      await b.ctx.scanPorts();
      await venteTil(() => tilstandPaa(b, falskPort) === 'tilbud-afvist', 8000);
      assert.deepEqual((await b.status()).afviste, [{ port: falskPort, server: aegteId.slice(0, 8), bevistPaa: port }]);
    } else {
      assert.ok(['tilbud', 'kode-sendt'].includes(tilstandPaa(b, falskPort)), `${variant}: tilstanden er ${tilstandPaa(b, falskPort)}`);
    }
  }
});

test('nr. 14 (uden Chrome) «Remove» og en ny parring: serveren giver en ny kode, og begge chats bevises igen', async () => {
  const { s, port, foerste, b } = await opsaetning();
  await b.ctx.scanPorts();
  await indsaet(b, await foerste);
  await venteTil(() => tilstandPaa(b, port) === 'bevist', 8000);
  const s2 = await startServer({ hjem: s.hjem, env: { BROWSER_MCP_BASE_PORT: String(s.base), BROWSER_MCP_MAX_PORT: String(s.base + 4) } });
  lukkes.push(() => s2.proces.kill('SIGKILL'));
  const { port: port2 } = await s2.bind();
  await b.ctx.scanPorts();
  await venteTil(() => tilstandPaa(b, port2) === 'bevist', 8000);
  const id8 = (await b.status()).servere[0].server;

  // «Remove»: noeglen i udvidelsen er vaek, og begge forbindelser er lukket.
  assert.deepEqual(await b.op('fjern', { server: id8 }), { ok: true });
  assert.equal(b.idb.alle('bmcp-parring', 'noegler').length, 0);
  await venteTil(() => b.sendt('session_disconnect').length === 2, 5000);
  // Serverne har stadig noeglen og stiller en udfordring; udvidelsen har ingen noegle og svarer no_key uden alarm. Naeste kald faar en NY kode.
  await b.ctx.scanPorts();
  await venteTil(() => tilstandPaa(b, port) === 'tilbud' && tilstandPaa(b, port2) === 'tilbud', 8000);
  assert.deepEqual((await b.status()).alarmer, [], 'et manglende noegle blev meldt som en falsk server');
  const krav = await s.kald('browser_list_tabs');
  assert.equal(krav.json?.error, 'pairing-needed', krav.tekst);
  assert.match(krav.json.code, KODEFORM);
  // Den nye kode parrer; den anden chat bevises bagefter af den nye noegle, uden en kode.
  assert.equal((await indsaet(b, krav, port)).ok, true);
  await venteTil(() => tilstandPaa(b, port) === 'bevist', 8000);
  await b.ctx.scanPorts();
  await venteTil(() => tilstandPaa(b, port2) === 'bevist', 8000);
  const r = await s2.kald('browser_list_tabs');
  assert.equal(r.isError, false, r.tekst);
  assert.equal(r.json.port, port2);
  assert.equal(b.idb.alle('bmcp-parring', 'noegler').length, 1);
});
