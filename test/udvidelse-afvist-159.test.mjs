/**
 * #159 (finding 4, external tester, Windows, 1.35.0): the server could not tell "no extension" from "an extension that was refused".
 *
 * MEASURED by the tester: after they switched the unpacked folder, the popup showed 1.35 while the service worker still ran the
 * old code. The server answered only "Chrome extension not connected after 5 retries", and on its port connections opened and
 * closed in a loop. Reloading the extension fixed it; "an extension connected but was refused: reload it" would have saved time.
 *
 * The server already closes a refused connection with a reason and a close code (parring.js luk(), and the pin in index.js). The
 * tests run the REAL server with a fake extension that connects over and over and is refused the way a connection that cannot
 * pair is refused, and check what the agent is told when no connection is usable.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './hjaelp/aegte-server.mjs';
import { FalskUdvidelse, vent, venteTil } from './hjaelp/falsk-udvidelse.mjs';

const NONCE = 'AAAAAAAAAAAAAAAAAAAAAA';   // 16 bytes, base64url

// Som en rigtig udvidelse, der bliver afvist: forbinder igen og igen. «pairing: 2» er en hilsen, serveren ikke kan tage imod
// (parring.js: 'this pairing version is not supported', lukket med 1008).
function afvistLoekke(port) {
  let stop = false;
  const loekke = (async () => {
    while (!stop) {
      const x = await new FalskUdvidelse({ port, auto: false }).forbind();
      x.send({ type: 'hello', pairing: 2, instance: '0123456789abcdef', nonce_e: NONCE, version: '1.33.0' });
      await venteTil(() => x.lukketMed, 5000);
      await vent(150);
    }
  })();
  return async () => { stop = true; await loekke.catch(() => {}); };
}

describe('en afvist udvidelse faar ikke svaret «not connected»', { concurrency: 4 }, () => {
  test('#159: en udvidelse, der forbinder og afvises, nævnes i svaret - med serverens egen grund og raadet om at genindlaese den', { timeout: 120000 }, async () => {
    const s = await startServer();
    const { port, foerste } = await s.bind();
    const stopLoekke = afvistLoekke(port);
    try {
      const svar = await foerste;
      assert.equal(svar.isError, true, svar.tekst);
      assert.equal(svar.json?.error, 'extension-refused', svar.tekst);
      assert.equal(svar.json.sent, false);
      assert.equal(svar.json.reason, 'this pairing version is not supported', 'the reason is the one the server closed the connection with');
      assert.equal(svar.json.close_code, 1008);
      assert.equal(svar.json.port, port);
      assert.match(svar.json.note, /connected .* refused/s);
      assert.match(svar.json.note, /Reload the extension/);
      assert.match(svar.json.note, /chrome:\/\/extensions/);
      assert.doesNotMatch(svar.tekst, /not connected after 5 retries|has not connected yet/, 'the old answers say no extension is there');
      // Et senere kald (porten er ikke ny laengere, saa det er den almindelige vej) faar samme svar, saa laenge udvidelsen afvises.
      const senere = await s.kald('browser_list_tabs');
      assert.equal(senere.json?.error, 'extension-refused', senere.tekst);
      assert.ok(senere.json.refused_seconds_ago >= 0 && senere.json.refused_seconds_ago < 30, senere.tekst);
    } finally { await stopLoekke(); await s.stop(); }
  });

  test('#159: en udvidelse, som BROWSER_MCP_EXTENSION_ID holder ude, nævnes ogsaa - med raadet om at rette bindingen, ikke at genindlaese', { timeout: 120000 }, async () => {
    const s = await startServer({ env: { BROWSER_MCP_EXTENSION_ID: 'b'.repeat(32) } });
    const { port, foerste } = await s.bind();
    let stop = false;
    const loekke = (async () => {
      while (!stop) {
        const x = await new FalskUdvidelse({ port, auto: false }).forbind();   // id 'a' x 32: en anden end den, serveren er bundet til
        x.send({ type: 'hello', extensionId: x.id, version: '1.35.0', name: null, instance: '0123456789abcdef', profile: null });
        await venteTil(() => x.lukketMed, 5000);
        await vent(150);
      }
    })();
    try {
      const svar = await foerste;
      assert.equal(svar.json?.error, 'extension-refused', svar.tekst);
      assert.equal(svar.json.reason, 'not the pinned extension');
      assert.equal(svar.json.close_code, 1008);
      assert.match(svar.json.note, /BROWSER_MCP_EXTENSION_ID/);
      assert.doesNotMatch(svar.json.note, /Reload the extension/, 'reloading cannot help a pin');
    } finally { stop = true; await loekke.catch(() => {}); await s.stop(); }
  });

  test('#159: uden nogen udvidelse er svaret uaendret: «not connected after 5 retries»', { timeout: 120000 }, async () => {
    const s = await startServer();
    const { foerste } = await s.bind();
    try {
      await foerste;   // porten er ny: det kald svarer «the extension has not connected yet». Det naeste er den almindelige vej.
      const svar = await s.kald('browser_list_tabs');
      assert.equal(svar.isError, true);
      assert.match(svar.tekst, /Chrome extension not connected after 5 retries/, svar.tekst);
      assert.doesNotMatch(svar.tekst, /refused/i, 'nothing was refused, so nothing may be said about a refusal');
    } finally { await s.stop(); }
  });

  test('#159: en afvisning, der er aeldre end vinduet, bruges ikke - en udvidelse, der er forsvundet siden, er «not connected»', { timeout: 120000 }, async () => {
    const s = await startServer({ env: { BROWSER_MCP_TEST_REFUSED_WINDOW_MS: '1500' } });
    const { port, foerste } = await s.bind();
    // Afvist én gang, nu. Kaldet slutter først efter ca. 7-15 s, og da er afvisningen langt ældre end 1,5 s.
    const x = await new FalskUdvidelse({ port, auto: false }).forbind();
    x.send({ type: 'hello', pairing: 2, instance: '0123456789abcdef', nonce_e: NONCE });
    await venteTil(() => x.lukketMed, 10000);
    assert.equal(x.lukketMed?.kode, 1008);
    try {
      const ny = await foerste;
      assert.doesNotMatch(ny.tekst, /refused/i, 'the refusal was older than the window when the call ended: ' + ny.tekst);
      const svar = await s.kald('browser_list_tabs');
      assert.match(svar.tekst, /Chrome extension not connected after 5 retries/, svar.tekst);
      assert.equal(svar.json?.error, undefined, svar.tekst);
    } finally { await s.stop(); }
  });

  test('#159: en afvist udvidelse, der kommer igen og tages imod, faar sit kald besvaret - afvisningen staar ikke i vejen', { timeout: 120000 }, async () => {
    const s = await startServer();
    const { port, foerste } = await s.bind();
    const x = await new FalskUdvidelse({ port, auto: false }).forbind();
    x.send({ type: 'hello', pairing: 2, instance: '0123456789abcdef', nonce_e: NONCE });
    await venteTil(() => x.lukketMed, 10000);
    // Samme udvidelse, nu som en gammel en uden parring (hilser uden `pairing`): maskinen har ikke parret, saa den tages imod.
    const y = await new FalskUdvidelse({ port, auto: false }).forbind();
    y.ws.on('message', (d) => { const m = JSON.parse(String(d)); if (m.method) y.send({ id: m.id, result: { ok: true, fra: 'gammel' } }); });
    y.send({ type: 'hello', extensionId: y.id, version: '1.34.0', name: null, instance: '0123456789abcdef', profile: null });
    try {
      const svar = await foerste;
      assert.equal(svar.isError, false, svar.tekst);
      assert.equal(svar.json?.fra, 'gammel', svar.tekst);
    } finally { await s.stop(); }
  });
});
