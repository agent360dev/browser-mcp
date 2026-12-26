/**
 * #134 (1.35): browser_network - optag en fanes kald og laes dem, renset.
 * Oensket af arasmileska 27/11-2026. Proeverne koerer de AEGTE funktioner fra background.js i udvidelses-selen:
 * rensningen (adresser, headere, JSON, fri tekst), lytteren (ringbuffer, omdirigering, fejl), laesningen (filtre, svarets krop)
 * og livscyklussen (start, stop, afbrydelse, tomgang, lukket fane, wait_for_network ved siden af).
 * 3. udgave (30/11, efter to sikkerhedsreviews): kaldets egen krop optages ikke, alt afkortes foer det renses, og en
 * vaerdi under et hemmeligt navn vises kun som besked i et fejlsvar.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import v8 from 'node:v8';
import vm from 'node:vm';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';

const bg = readFileSync(new URL('../extension/background.js', import.meta.url), 'utf8');
const { TOOLS: ALLE_VAERKTOEJER } = await import('../mcp-server/tools.js');
const TOOLS_NET = () => ALLE_VAERKTOEJER.find((x) => x.name === 'browser_network');
const ren = (x) => JSON.parse(JSON.stringify(x));   // objekter fra selens VM har en anden prototype
const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';

function sele({ body = { body: '{"ok":true}', base64Encoded: false }, bodyFejl = null, faner = [7, 8, 9, 10, 11] } = {}) {
  const kald = [];
  const u = indlaesUdvidelse({ svar: {
    'debugger.attach': undefined,
    'debugger.getTargets': faner.map((tabId) => ({ tabId, attached: true })),
    'debugger.sendCommand': (_m, metode, p) => {
      kald.push([metode, p]);
      if (metode === 'Network.getResponseBody') { if (bodyFejl) throw new Error(bodyFejl); return body; }
      return {};
    },
  } });
  const send = (metode, p, tabId = 7) => u.hent('netLytter')({ tabId }, metode, p);
  const kaldEt = (rid, url, ekstra = {}, tabId = 7) => {
    send('Network.requestWillBeSent', { requestId: rid, type: ekstra.type || 'XHR', request: { url, method: ekstra.method || 'GET', headers: ekstra.headers || {}, postData: ekstra.postData } }, tabId);
    if (ekstra.status !== null) send('Network.responseReceived', { requestId: rid, response: { status: ekstra.status ?? 200, mimeType: ekstra.mime || 'application/json', headers: ekstra.resHeaders || {} } }, tabId);
    if (ekstra.fejl) send('Network.loadingFailed', { requestId: rid, errorText: ekstra.fejl }, tabId);
    else if (ekstra.status !== null) send('Network.loadingFinished', { requestId: rid, encodedDataLength: 123 }, tabId);
  };
  return { u, kald, send, kaldEt };
}

// ── Rensningen ─────────────────────────────────────────────────────────────────────────────────────────────────────

test('#134: adresser - token-lignende parametre, brugernavn:kode og OAuth-fragmenter skjules, resten staar', () => {
  const { u } = sele();
  const r = u.hent('netRensUrl');
  assert.equal(r('https://api.x.dk/v1/users?page=2&access_token=abc123&sort=name'), 'https://api.x.dk/v1/users?page=2&access_token=REDACTED&sort=name');
  assert.equal(r('https://x.dk/cb?code=4/0Adeu5B&state=xyz'), 'https://x.dk/cb?code=REDACTED&state=xyz');
  assert.equal(r('https://x.dk/a?api_key=K&apikey=K&key=K&client_secret=S&password=P&sig=1&session_id=9'),
    'https://x.dk/a?api_key=REDACTED&apikey=REDACTED&key=REDACTED&client_secret=REDACTED&password=REDACTED&sig=REDACTED&session_id=REDACTED');
  assert.equal(r('https://bruger:hemmelig@x.dk/sti'), 'https://REDACTED@x.dk/sti');
  assert.equal(r('https://bruger:hem@melig@x.dk/sti?a=b@c'), 'https://REDACTED@x.dk/sti?a=b@c', 'en kode med @ i slap halvt igennem');
  assert.equal(r('https://x.dk/cb#access_token=abc&token_type=bearer&expires_in=3600'), 'https://x.dk/cb#access_token=REDACTED&token_type=bearer&expires_in=3600');
  assert.equal(r(`https://x.dk/a?next=${JWT}`), 'https://x.dk/a?next=REDACTED', 'en JWT-formet vaerdi under et uskyldigt navn slap igennem');
  // Uskyldige navne, der ligner: skjules IKKE (ellers kan agenten ikke bruge udtraekket).
  assert.equal(r('https://x.dk/s?keyword=sko&author=ib&monkey=1&passenger=2'), 'https://x.dk/s?keyword=sko&author=ib&monkey=1&passenger=2');
  assert.ok(r('https://x.dk/?' + 'a'.repeat(5000)).length <= 2001, 'en lang adresse blev ikke afkortet');
  assert.match(r('data:image/png;base64,' + 'A'.repeat(500)), /^data:image\/png;base64,A+…$/, 'en data-adresse fylder hele svaret');
});

test('#134: headere - Authorization, Cookie, Set-Cookie og token-navne skjules; uskyldige staar', () => {
  const { u } = sele();
  const h = ren(u.hent('netRensHeaders')({ Authorization: 'Bearer abc.def', cookie: 'sid=1', 'Set-Cookie': 'a=b', 'X-Api-Key': 'k', 'X-CSRF-Token': 't',
    'Proxy-Authorization': 'Basic x', 'Content-Type': 'application/json', Accept: '*/*', 'X-Trace': `id ${JWT}` }));
  assert.deepEqual(h, { Authorization: 'REDACTED', cookie: 'REDACTED', 'Set-Cookie': 'REDACTED', 'X-Api-Key': 'REDACTED', 'X-CSRF-Token': 'REDACTED',
    'Proxy-Authorization': 'REDACTED', 'Content-Type': 'application/json', Accept: '*/*', 'X-Trace': 'id REDACTED' });
});

test('#134: kroppe - JSON-noegler i dybden, formularer og JWT/Bearer i fri tekst skjules, og lange kroppe afkortes', () => {
  const { u } = sele();
  const t = u.hent('netRensTekst');
  const j = JSON.parse(t(JSON.stringify({ user: { name: 'Ib', password: 'p', tokens: [{ access_token: 'a', expires: 3 }] }, note: `se ${JWT}`, error: 'Email taken' }), 'application/json').tekst);
  assert.deepEqual(j, { user: { name: 'Ib', password: 'REDACTED', tokens: [{ access_token: 'REDACTED', expires: 3 }] }, note: 'se REDACTED', error: 'Email taken' });
  assert.equal(ren(t('email=a%40b.dk&password=hunter2&remember=1', 'application/x-www-form-urlencoded')).tekst, 'email=a%40b.dk&password=REDACTED&remember=1');
  assert.equal(ren(t('<p>Authorization: Bearer abcdefgh12345678</p>', 'text/html')).tekst, '<p>Authorization: Bearer REDACTED</p>');
  const lang = ren(t('x'.repeat(25000), 'text/plain'));
  assert.equal(lang.tekst.length, 20000);
  assert.equal(lang.afkortet, 5000);
  assert.equal(ren(t('{ikke json', 'application/json')).tekst, '{ikke json', 'ugyldig JSON maa ikke kaste');
});

// ── Optagelsen ─────────────────────────────────────────────────────────────────────────────────────────────────────

test('#134: start taender Network, og laesningen viser kaldene renset med id, status, type og last_id', async () => {
  const { u, kald, kaldEt } = sele();
  const start = ren(await u.hent('netStart')(7, 9876));
  assert.equal(start.ok, true);
  assert.equal(start.capturing, true);
  assert.ok(kald.some(([m]) => m === 'Network.enable'), 'Network-domaenet blev aldrig taendt');
  kaldEt('r1', 'https://x.dk/api/save?token=abc', { method: 'POST', status: 422, headers: { Authorization: 'Bearer x' }, postData: '{"password":"p"}' });
  kaldEt('r2', 'https://x.dk/app.js', { type: 'Script', mime: 'text/javascript' });
  const l = ren(await u.hent('netLaes')(7, {}));
  assert.equal(l.ok, true);
  assert.deepEqual(l.requests.map((r) => [r.id, r.method, r.url, r.status, r.type, r.finished]),
    [[1, 'POST', 'https://x.dk/api/save?token=REDACTED', 422, 'xhr', true], [2, 'GET', 'https://x.dk/app.js', 200, 'script', true]]);
  assert.equal(l.last_id, 2);
  assert.equal(l.requests[0].has_request_body, true);
  assert.equal(l.requests[0].request_headers, undefined, 'headere kom med uden at vaere bedt om');
  assert.match(l.note, /Redacted before it left the extension/);
  assert.ok(!JSON.stringify(l).includes('abc') && !JSON.stringify(l).includes('Bearer x'), 'en hemmelighed stod i svaret');
  const medH = ren(await u.hent('netLaes')(7, { include_headers: true }));
  assert.deepEqual(medH.requests[0].request_headers, { Authorization: 'REDACTED' });
});

test('#134: filtrene - adresse, metode, status (kode, sammenligning, klasse, failed), type, since_id og limit', async () => {
  const { u, kaldEt } = sele();
  await u.hent('netStart')(7, 9876);
  kaldEt('a', 'https://x.dk/api/users', { status: 200 });
  kaldEt('b', 'https://x.dk/api/save', { method: 'POST', status: 422 });
  kaldEt('c', 'https://x.dk/api/crash', { status: 500 });
  kaldEt('d', 'https://cdn.x.dk/logo.png', { type: 'Image', status: 304, mime: 'image/png' });
  kaldEt('e', 'https://x.dk/api/doed', { status: null, fejl: 'net::ERR_CONNECTION_REFUSED' });
  const ids = async (f) => ren(await u.hent('netLaes')(7, f)).requests.map((r) => r.id);
  assert.deepEqual(await ids({ url_contains: '/API/' }), [1, 2, 3, 5]);
  assert.deepEqual(await ids({ method: 'post' }), [2]);
  assert.deepEqual(await ids({ status: '>=400' }), [2, 3]);
  assert.deepEqual(await ids({ status: 422 }), [2]);
  assert.deepEqual(await ids({ status: '4xx' }), [2]);
  assert.deepEqual(await ids({ status: '<300' }), [1]);
  assert.deepEqual(await ids({ status: 'failed' }), [5]);
  assert.deepEqual(await ids({ resource_type: 'IMAGE' }), [4]);
  assert.deepEqual(await ids({ since_id: 3 }), [4, 5]);
  const beg = ren(await u.hent('netLaes')(7, { limit: 2 }));
  assert.deepEqual(beg.requests.map((r) => r.id), [4, 5], 'limit skal give de NYESTE');
  assert.equal(beg.not_shown, 3);
  const daarlig = ren(await u.hent('netLaes')(7, { status: 'mange' }));
  assert.equal(daarlig.error, 'invalid-filter', 'et ukendt statusfilter gav en tom liste i stedet for en fejl');
  const fejlet = ren(await u.hent('netLaes')(7, { status: 'failed' })).requests[0];
  assert.equal(fejlet.failed, 'net::ERR_CONNECTION_REFUSED');
  assert.equal(fejlet.status, null);
});

test('#134: en omdirigering giver to kald med hver sin status, og ringbufferen smider de aeldste ud og siger det', async () => {
  const { u, send } = sele();
  await u.hent('netStart')(7, 9876);
  send('Network.requestWillBeSent', { requestId: 'x', type: 'Document', request: { url: 'https://x.dk/gammel', method: 'GET', headers: {} } });
  send('Network.requestWillBeSent', { requestId: 'x', type: 'Document', request: { url: 'https://x.dk/ny?token=t', method: 'GET', headers: {} }, redirectResponse: { status: 302, headers: { Location: '/ny' } } });
  send('Network.responseReceived', { requestId: 'x', response: { status: 200, mimeType: 'text/html', headers: {} } });
  send('Network.loadingFinished', { requestId: 'x', encodedDataLength: 10 });
  const l = ren(await u.hent('netLaes')(7, {}));
  assert.deepEqual(l.requests.map((r) => [r.id, r.status, r.redirected_to || null]), [[1, 302, 'https://x.dk/ny?token=REDACTED'], [2, 200, null]]);
  for (let i = 0; i < 520; i++) send('Network.requestWillBeSent', { requestId: 'm' + i, type: 'XHR', request: { url: 'https://x.dk/' + i, method: 'GET', headers: {} } });
  const fuld = ren(await u.hent('netLaes')(7, { limit: 100 }));
  assert.equal(fuld.matched, 500, 'bufferen holder ikke sit loft paa 500');
  assert.equal(fuld.dropped_oldest, 22);
  assert.equal(fuld.last_id, 522);
  assert.match(fuld.note, /22 older ones were dropped/);
});

test('#134: kroppe - kun for de id\'er, der bedes om, renset, og aerligt nul naar Chrome ikke har dem', async () => {
  const s1 = sele({ body: { body: JSON.stringify({ error: 'Email taken', session: 'hemmelig' }), base64Encoded: false } });
  await s1.u.hent('netStart')(7, 9876);
  s1.kaldEt('r1', 'https://x.dk/api/save', { method: 'POST', status: 422, postData: 'email=a%40b.dk&password=hunter2' , headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
  s1.kaldEt('r2', 'https://x.dk/api/venter', { status: null });
  const l = ren(await s1.u.hent('netLaes')(7, { include_body: [1, 2, 99] }));
  assert.equal(l.bodies[0].body, '{"error":"Email taken","session":"REDACTED"}');
  assert.equal(l.bodies[0].request_body, undefined, 'kaldets egen krop kom med i svaret');
  assert.ok(!Object.keys(l.bodies[0]).some((k) => /request/.test(k)), `svaret baerer et felt om kaldets krop: ${Object.keys(l.bodies[0])}`);
  assert.equal(l.bodies[1].body, null);
  assert.match(l.bodies[1].body_note, /not finished yet/);
  assert.match(l.bodies[2].body_note, /No request with this id/);
  assert.ok(!JSON.stringify(l).includes('hunter2') && !JSON.stringify(l).includes('hemmelig'), 'en hemmelighed fra en krop stod i svaret');
  assert.ok(s1.kald.some(([m, p]) => m === 'Network.getResponseBody' && p.requestId === 'r1'), 'kroppen blev ikke hentet paa Chromes eget requestId');

  const s2 = sele({ bodyFejl: 'No resource with given identifier found' });
  await s2.u.hent('netStart')(7, 9876);
  s2.kaldEt('r1', 'https://x.dk/api/a', {});
  const vaek = ren(await s2.u.hent('netLaes')(7, { include_body: [1] }));
  assert.equal(vaek.bodies[0].body, null);
  assert.match(vaek.bodies[0].body_note, /no longer has this body/);

  // Svarets STATUS foelger med til rensningen: i et 400-svar kan valideringsfejlen i roden laeses, i et 200-svar ikke.
  const s4 = sele({ body: { body: '{"password":["This password is too short."]}', base64Encoded: false } });
  await s4.u.hent('netStart')(7, 9876);
  s4.kaldEt('r1', 'https://x.dk/api/signup', { method: 'POST', status: 400 });
  s4.kaldEt('r2', 'https://x.dk/api/me', { status: 200 });
  const fire = ren(await s4.u.hent('netLaes')(7, { include_body: [1, 2] }));
  assert.equal(fire.bodies[0].body, '{"password":["This password is too short."]}', 'valideringsfejlen i et 400-svar blev skjult');
  assert.equal(fire.bodies[1].body, '{"password":["REDACTED"]}');

  const s3 = sele({ body: { body: 'AAAA', base64Encoded: true } });
  await s3.u.hent('netStart')(7, 9876);
  s3.kaldEt('r1', 'https://x.dk/logo.png', { type: 'Image', mime: 'image/png' });
  assert.match(ren(await s3.u.hent('netLaes')(7, { include_body: [1] })).bodies[0].body_note, /Binary content/);
  const mange = ren(await s3.u.hent('netLaes')(7, { include_body: [1, 1, 1, 1, 1, 1, 1] }));
  assert.equal(mange.bodies.length, 5, 'loftet paa 5 kroppe pr. kald holdes ikke');
});

// ── Livscyklussen ──────────────────────────────────────────────────────────────────────────────────────────────────

test('#134: uden start svarer read not-capturing; start igen beholder bufferen; stop smider den vaek og slukker Network', async () => {
  const { u, kald, kaldEt } = sele();
  const uden = ren(await u.hent('netLaes')(7, {}));
  assert.equal(uden.error, 'not-capturing');
  await u.hent('netStart')(7, 9876);
  kaldEt('r1', 'https://x.dk/a', {});
  const igen = ren(await u.hent('netStart')(7, 9876));
  assert.equal(igen.already_capturing, true);
  assert.equal(igen.requests, 1, 'start nr. to toemte bufferen');
  const stop = ren(await u.hent('netStop')(7));
  assert.equal(stop.was_capturing, true);
  assert.ok(kald.some(([m]) => m === 'Network.disable'), 'stop slukkede ikke Network-domaenet');
  assert.equal(ren(await u.hent('netLaes')(7, {})).error, 'not-capturing', 'bufferen overlevede stop');
  assert.equal(ren(await u.hent('netStop')(7)).was_capturing, false);
});

test('#134: mister fanen sin debugger, staar det sete stadig der med interrupted - og en lukket fanes optagelse er vaek', async () => {
  const { u, kaldEt } = sele();
  await u.hent('netStart')(7, 9876);
  kaldEt('r1', 'https://x.dk/a', {});
  await u.fyr('debugger.onDetach', { tabId: 7 }, 'canceled_by_user');
  kaldEt('r2', 'https://x.dk/efter', {});
  const l = ren(await u.hent('netLaes')(7, {}));
  assert.equal(l.capturing, false);
  assert.match(l.interrupted, /debugger was detached/);
  assert.deepEqual(l.requests.map((r) => r.id), [1], 'et kald efter afbrydelsen blev talt med');
  assert.match(l.note, /Call action "start" to capture again/);
  await u.fyr('tabs.onRemoved', 7);
  assert.equal(ren(await u.hent('netLaes')(7, {})).error, 'not-capturing', 'en lukket fanes optagelse blev gemt');
});

test('#134: en anden fanes kald blandes ikke ind, og wait_for_network slukker ikke Network under en optagelse', async () => {
  const { u, send } = sele();
  await u.hent('netStart')(7, 9876);
  send('Network.requestWillBeSent', { requestId: 'z', type: 'XHR', request: { url: 'https://anden.dk/', method: 'GET', headers: {} } }, 8);
  assert.equal(ren(await u.hent('netLaes')(7, {})).requests.length, 0, 'en anden fanes kald stod i denne fanes optagelse');
  const i = bg.indexOf("case 'wait_for_network'");
  const blok = bg.slice(i, bg.indexOf("case 'network'", i));
  assert.match(blok, /if \(!netIBrug\(tab\.id\) && netVenter\.get\(tab\.id\) === 1\) await cdpSend\(tab\.id, 'Network\.disable', \{\}\);/, 'wait_for_network slukker Network-domaenet midt i en optagelse');
});

test('#134: vaerktoejet er sessionens egen fane, kender kun start/read/stop, og serveren kender det', async () => {
  const i = bg.indexOf("case 'network'");
  const blok = bg.slice(i, bg.indexOf("case 'fetch'", i));
  assert.match(blok, /const tab = await getSessionTab\(port\);/, 'optagelsen er ikke bundet til sessionens egen fane');
  assert.equal(blok.split('getSessionTab(').length - 1, 1, 'read eller stop slaar fanen op - det kan oprette en tom fane');
  assert.match(blok, /error: 'invalid-action'/);
  const tools = (await import('../mcp-server/tools.js')).TOOLS;
  const t = tools.find((x) => x.name === 'browser_network');
  assert.ok(t, 'browser_network mangler i tools.js');
  assert.deepEqual(t.inputSchema.properties.action.enum, ['start', 'read', 'stop']);
  assert.match(t.description, /REDACTED/, 'beskrivelsen siger ikke, at svaret er renset');
  assert.match(t.description, /a secret under another name is not caught/, 'beskrivelsen lover mere, end rensningen holder');
  assert.match(t.description, /Request bodies are not captured/, 'beskrivelsen siger ikke, at kaldets egen krop ikke optages');
  assert.ok(!/\(and the request body|request and response bod|multipart/i.test(t.description), 'beskrivelsen lover stadig kaldets krop');
  assert.ok(t.inputSchema.properties.tab_id, 'read og stop kan ikke pege paa en optagelse i en anden fane');
  const srv = readFileSync(new URL('../mcp-server/index.js', import.meta.url), 'utf8');
  assert.match(srv, /browser_network: 'network',/);
});

// ── 2. udgave efter sikkerhedsreviewet 30/11 (Opus): hvert fund som proeve ─────────────────────────────────────────

test('#134 review 1: sammensatte og camelCase-navne fanges i JSON, adresser og GraphQL-variabler', () => {
  const { u } = sele();
  const t = u.hent('netRensTekst'), r = u.hent('netRensUrl');
  const ind = { sessionToken: 'a', authToken: 'b', apiToken: 'c', csrfToken: 'd', privateKey: 'e', secretKey: 'f', apiSecret: 'g', newPassword: 'h',
    currentPassword: 'i', password_confirmation: 'j', SecretAccessKey: 'k', cookie: 'l', 'set-cookie': 'm', accessToken: 'n', apiKey: 'o', clientSecret: 'p' };
  const ud = JSON.parse(t(JSON.stringify(ind), 'application/json').tekst);
  for (const k of Object.keys(ind)) assert.equal(ud[k], 'REDACTED', `JSON-noeglen ${k} slap igennem`);
  assert.equal(r('https://x.dk/a?PHPSESSID=abc123&jsessionid=def456&authToken=t2&token[]=t1&page=3'),
    'https://x.dk/a?PHPSESSID=REDACTED&jsessionid=REDACTED&authToken=REDACTED&token[]=REDACTED&page=3');
  assert.equal(r('https://x.dk/a;jsessionid=ABC123?x=1'), 'https://x.dk/a;jsessionid=REDACTED?x=1');
  assert.equal(r('https://x.dk/a?a=1;token=abc'), 'https://x.dk/a?a=1;token=REDACTED');
  const gql = JSON.parse(t(JSON.stringify({ query: 'mutation($input: I!) { change(input: $input) { ok } }', variables: { input: { newPassword: 'hunter2', email: 'a@b.dk' } } }), 'application/json').tekst);
  assert.deepEqual(ren(gql.variables.input), { newPassword: 'REDACTED', email: 'a@b.dk' });
  // Svage ord taeller kun som navnets SIDSTE ord - det kraever, at camelCase deles i ord.
  const svage = JSON.parse(t(JSON.stringify({ userSession: 's1', apiAuth: 'a1', clientSid: 'c1', sessionsCount: 3, authorName: 'Ib', pinned: 'ja' }), 'application/json').tekst);
  assert.deepEqual(ren(svage), { userSession: 'REDACTED', apiAuth: 'REDACTED', clientSid: 'REDACTED', sessionsCount: 3, authorName: 'Ib', pinned: 'ja' });
  // Vaerdier med kendt form fanges uanset navn.
  assert.equal(JSON.parse(t(JSON.stringify({ note: 'key is sk_live_abcdefghij1234567890 ok' }), 'application/json').tekst).note, 'key is REDACTED ok');
});

test('#134 review 2: Location og Referer renses som adresser', () => {
  const { u } = sele();
  const h = ren(u.hent('netRensHeaders')({ Location: 'https://app.test/cb?code=4/0AXsecretcode&state=s', Referer: 'https://app.test/reset?token=resetSECRET&x=1',
    'Content-Location': '/cb#access_token=ya29.secret&expires_in=3600', Link: '<https://app.test/next?api_key=K1>; rel="next"' }));
  assert.equal(h.Location, 'https://app.test/cb?code=REDACTED&state=s');
  assert.equal(h.Referer, 'https://app.test/reset?token=REDACTED&x=1');
  assert.equal(h['Content-Location'], '/cb#access_token=REDACTED&expires_in=3600');
  assert.equal(h.Link, '<https://app.test/next?api_key=REDACTED>; rel="next"');
});

test('#134 review 3: en stor JSON-krop renses, FOER den afkortes, og en kaempe krop vises slet ikke', async () => {
  // Kun en HEL laesning af JSON'en ved, at «access» ligger under «tokens»: afkortes kroppen foerst, slipper vaerdien igennem.
  const stor = sele({ body: { body: JSON.stringify({ avatar: 'A'.repeat(45000), tokens: { access: 'hunterDYB' } }), base64Encoded: false } });
  await stor.u.hent('netStart')(7, 9876);
  stor.kaldEt('r1', 'https://x.dk/api/profil', {});
  const l = ren(await stor.u.hent('netLaes')(7, { include_body: [1] }));
  assert.equal(l.bodies[0].body.length, 20000);
  assert.ok(l.bodies[0].body_cut > 0, 'den store krop blev ikke afkortet');
  assert.equal(stor.u.hent('netRensTekst')(JSON.stringify({ avatar: 'A'.repeat(45000), tokens: { access: 'hunterDYB' } }), 'application/json').tekst.includes('hunterDYB'), false);
  const kaempe = sele({ body: { body: '{"password":"hunter3","blob":"' + 'B'.repeat(410000) + '"}', base64Encoded: false } });
  await kaempe.u.hent('netStart')(7, 9876);
  kaempe.kaldEt('r1', 'https://x.dk/api/stor', {});
  const k = ren(await kaempe.u.hent('netLaes')(7, { include_body: [1] }));
  assert.equal(k.bodies[0].body, null);
  assert.match(k.bodies[0].body_note, /more than this tool reads/);
  assert.ok(!JSON.stringify(k).includes('hunter'), 'en adgangskode fra en kaempe krop stod i svaret');
});

test('#134 review 4: JSON i en streng, XSSI-praefiks, linjer af JSON og navn: "vaerdi" i tekst, der ikke er JSON', () => {
  const { u } = sele();
  const t = u.hent('netRensTekst');
  assert.equal(ren(t('{"d":"{\\"access_token\\":\\"inner\\",\\"n\\":1}"}', 'application/json')).tekst, '{"d":"{\\"access_token\\":\\"REDACTED\\",\\"n\\":1}"}');
  assert.equal(ren(t(')]}\'\n{"tokens":{"access":"x"},"ok":true}', 'application/json')).tekst, ')]}\'\n{"tokens":{"access":"REDACTED"},"ok":true}');
  assert.equal(ren(t('{"token":"a"}\n{"n":2}\n', 'application/x-ndjson')).tekst, '{"token":"REDACTED"}\n{"n":2}');
  assert.equal(ren(t('mutation { login(email: "a@b.dk", password: "hunter2") { ok } }', 'application/graphql')).tekst, 'mutation { login(email: "a@b.dk", password: "REDACTED") { ok } }');
  assert.equal(ren(t('{"password":"hunter2", ikke-json', 'application/json')).tekst, '{"password":"REDACTED", ikke-json', 'JSON, der ikke kan laeses, mistede navne-rensningen');
});

test('#134 review 5: valideringsfejl, fejlkoder og CORS-headere kan stadig LAESES', () => {
  const { u } = sele();
  const ind = { errors: { password: ['is too short'], postal_code: ['is invalid'], otp: ['has expired'] },
    error: { code: 'VALIDATION_ERROR', decline_code: 'insufficient_funds', status_code: 422, key: 'errors.email.taken', message: 'Email taken' },
    extensions: { code: 'BAD_USER_INPUT' }, usage: { prompt_tokens: 12, total_tokens: 46 }, code: 'OK', key: 'k1' };
  assert.deepEqual(JSON.parse(u.hent('netRensTekst')(JSON.stringify(ind), 'application/json').tekst), ind, 'en fejlbesked blev skjult - vaerktoejet kan ikke bruges til sit formaal');
  const h = ren(u.hent('netRensHeaders')({ 'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Headers': 'authorization, x-api-key', 'X-Request-Id': 'r1' }));
  assert.deepEqual(h, { 'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Headers': 'authorization, x-api-key', 'X-Request-Id': 'r1' });
  // Django REST svarer med feltnavnet i roden: det er svarets status (400), der goer det til en fejl.
  const drf = { password: ['This password is too short.'], non_field_errors: ['Unable to log in with provided credentials.'] };
  assert.deepEqual(JSON.parse(u.hent('netRensTekst')(JSON.stringify(drf), 'application/json', 400).tekst), drf, 'en valideringsfejl i roden af et 400-svar blev skjult');
  assert.deepEqual(JSON.parse(u.hent('netRensTekst')(JSON.stringify(drf), 'application/json', 200).tekst).password, ['REDACTED'], 'uden for et fejlsvar blev en vaerdi under «password» vist');
  // Navne, der BESKRIVER en hemmelighed, og ord, der kun ligner: skjules ikke.
  const besk = { passwordPolicy: { minLength: 8 }, tokenType: 'bearer', tokenizer: 'bpe', secretary: 'Ib', primaryKey: 'id', sortKey: 'navn', keyboard: 'dk', cookieConsent: 'given', signatureAlgorithm: 'RS256' };
  assert.deepEqual(JSON.parse(u.hent('netRensTekst')(JSON.stringify(besk), 'application/json').tekst), besk, 'et beskrivende navn blev skjult');
  // Men en hemmelighed UDEN FOR en fejl skjules stadig, ogsaa naar den er et tal eller ligger i en liste.
  const hem = JSON.parse(u.hent('netRensTekst')(JSON.stringify({ pin: 1234, otp: 987654, tokens: { access: 'a', refresh: 'b' }, passwords: ['x', 'y'], total_tokens: 46 }), 'application/json').tekst);
  assert.deepEqual(hem, { pin: 'REDACTED', otp: 'REDACTED', tokens: { access: 'REDACTED', refresh: 'REDACTED' }, passwords: ['REDACTED', 'REDACTED'], total_tokens: 46 });
});

test('#134 review 6: vores egen frakobling afbryder optagelsen, og start bagefter taender Network igen', async () => {
  const { u, kald, kaldEt } = sele();
  await u.hent('netStart')(7, 9876);
  kaldEt('r1', 'https://x.dk/a', {});
  u.hent('debuggerAttached').add(7);
  u.hent('debuggerForceDetach')(7);
  const l = ren(await u.hent('netLaes')(7, {}, 9876));
  assert.equal(l.capturing, false, 'optagelsen siger stadig capturing efter vores egen frakobling');
  assert.match(l.interrupted, /debugger was detached/);
  const foer = kald.filter(([m]) => m === 'Network.enable').length;
  const igen = ren(await u.hent('netStart')(7, 9876));
  assert.equal(igen.already_capturing, undefined, 'start efter en afbrydelse svarede already_capturing uden at taende Network');
  assert.equal(kald.filter(([m]) => m === 'Network.enable').length, foer + 1);
});

test('#134 review 7: optagelsen tilhoerer sin session - en anden kan hverken laese eller stoppe den, og den slutter med forbindelsen', async () => {
  const { u, kaldEt } = sele();
  const A = { navn: 'A' }, B = { navn: 'B' };
  await u.hent('netStart')(7, A);
  kaldEt('r1', 'https://x.dk/hemmelig-side', {});
  const fremmed = ren(await u.hent('netLaes')(7, {}, B));
  assert.equal(fremmed.error, 'not-capturing', 'en anden session laeste optagelsen');
  assert.ok(!/tab 7/.test(fremmed.note), 'svaret roebede, at en anden session optager paa fanen');
  assert.equal(ren(await u.hent('netStop')(7, B)).was_capturing, false, 'en anden session stoppede optagelsen');
  assert.equal(ren(await u.hent('netLaes')(7, {}, A)).requests.length, 1, 'ejeren mistede sin optagelse');
  u.hent('netRydSession')(A);
  assert.equal(ren(await u.hent('netLaes')(7, {}, A)).error, 'not-capturing', 'optagelsen overlevede, at sessionens forbindelse sluttede');
  const i = bg.indexOf('async function releaseSession');
  assert.match(bg.slice(i, i + 4000), /netRydSession\(session\);/, 'releaseSession rydder ikke sessionens optagelser');
});

test('#134 review 8: loft paa headere, paa laesning med headere og paa samtidige optagelser', async () => {
  const { u, kaldEt } = sele();
  const mange = Object.fromEntries(Array.from({ length: 90 }, (_v, i) => ['X-H' + i, 'v']));
  assert.equal(Object.keys(ren(u.hent('netRensHeaders')(mange))).length, 61, 'antallet af headere har intet loft');
  await u.hent('netStart')(7, 9876);
  for (let i = 0; i < 40; i++) kaldEt('h' + i, 'https://x.dk/' + i, {});
  const medH = ren(await u.hent('netLaes')(7, { include_headers: true, limit: 100 }, 9876));
  assert.equal(medH.requests.length, 25, 'laesning med headere har intet lavere loft');
  assert.equal(medH.not_shown, 15);
  // Samlet loft paa tegn: 500 kald med 60 lange headere hver maa ikke fylde udvidelsens hukommelse.
  const lange = ren(u.hent('netRensHeaders')(Object.fromEntries(Array.from({ length: 50 }, (_v, i) => ['X-Lang-' + i, 'v'.repeat(400)]))));
  assert.ok(JSON.stringify(lange).length < 10500, `headerne fylder ${JSON.stringify(lange).length} tegn`);
  assert.match(lange['(more headers)'], /^\d+ not shown$/);
  assert.equal(Object.keys(ren(u.hent('netRensHeaders')({ ['a-'.repeat(40000)]: 'x' })))[0].length, 100, 'et headernavn har intet loft');
  // Hoejst 2 optagelser pr. session - ogsaa en AFBRUDT taeller, til den er stoppet - og 8 i hele browseren.
  await u.hent('netStart')(8, 9876);
  u.hent('netAfbryd')(8, 'proeve');
  const tredje = ren(await u.hent('netStart')(9, 9876));
  assert.equal(tredje.error, 'too-many-captures', 'en afbrudt optagelse taeller ikke med i loftet');
  assert.deepEqual(tredje.capturing_tabs, [7, 8]);
  assert.match(tredje.note, /tab_id 7 or 8/);
  await u.hent('netStop')(8, 9876);
  assert.equal(ren(await u.hent('netStart')(9, 9876)).ok, true, 'efter stop var der stadig ikke plads');
  // To start paa samme tid kommer ikke begge under loftet: pladsen tages, foer der ventes paa Chrome.
  const samtidig = sele();
  await samtidig.u.hent('netStart')(7, 'S');
  const to = (await Promise.all([samtidig.u.hent('netStart')(8, 'S'), samtidig.u.hent('netStart')(9, 'S')])).map(ren);
  assert.deepEqual(to.map((x) => x.ok), [true, false], 'to samtidige start kom begge under loftet paa 2');
  // Fejler tilkoblingen, er pladsen fri igen.
  const fejler = sele({ faner: [7] });
  await assert.rejects(fejler.u.hent('netStart')(8, 'S'));
  assert.equal(fejler.u.hent('netOptagelser').size, 0, 'en start, der fejlede, beholdt sin plads');
  // «Stop all agents» trykket, mens start ventede paa Chrome: optagelsen begynder ikke (den ville optage brugerens egne klik under pausen).
  let slip;
  const pause = indlaesUdvidelse({ svar: { 'debugger.attach': undefined, 'debugger.getTargets': [{ tabId: 7, attached: true }],
    'debugger.sendCommand': (_m, metode) => (metode === 'Network.enable' ? new Promise((ok) => { slip = ok; }) : {}) } });
  const iGang = pause.hent('netStart')(7, 'S');
  for (let i = 0; i < 50 && !slip; i++) await new Promise((r) => setTimeout(r, 10));
  await pause.fyr('storage.onChanged', { bmcpPauset: { newValue: { siden: Date.now() } } }, 'local');
  slip({});
  const stoppet = ren(await iGang);
  assert.equal(stoppet.error, 'paused-by-user', `en optagelse begyndte under «Stop all agents»: ${JSON.stringify(stoppet).slice(0, 160)}`);
  assert.equal(pause.hent('netOptagelser').size, 0, 'optagelsen blev liggende efter stoppet');
  const alle = sele({ faner: [20, 21, 22, 23, 24, 25, 26, 27, 40] });
  for (const [i, ejer] of ['A', 'B', 'C', 'D'].entries()) { await alle.u.hent('netStart')(20 + i * 2, ejer); await alle.u.hent('netStart')(21 + i * 2, ejer); }
  const niende = ren(await alle.u.hent('netStart')(40, 'E'));
  assert.equal(niende.error, 'too-many-captures', 'der er intet loft paa optagelser i hele browseren');
  assert.deepEqual(niende.capturing_tabs, [], 'svaret roebede de andre sessioners faner');
});

test('#134 review 9: filtret ser kun den rensede adresse', async () => {
  const { u, kaldEt } = sele();
  await u.hent('netStart')(7, 9876);
  kaldEt('r1', 'https://x.dk/api?token=abcHEMMELIG', {});
  assert.equal(ren(await u.hent('netLaes')(7, { url_contains: 'token=abc' }, 9876)).matched, 0, 'filtret kan bruges til at gaette en skjult vaerdi');
  assert.equal(ren(await u.hent('netLaes')(7, { url_contains: 'token=REDACTED' }, 9876)).matched, 1);
});

test('#134 review 10: read og stop finder OPTAGELSEN, ogsaa naar fanen er endt paa chrome:// - og opretter ingen fane', async () => {
  const kald = [];
  const u = indlaesUdvidelse({ svar: {
    'debugger.attach': undefined, 'debugger.getTargets': [{ tabId: 7, attached: true }],
    'debugger.sendCommand': (_m, metode) => { kald.push(metode); return {}; },
    'tabs.get': (id) => ({ id, url: 'chrome://settings/', windowId: 1, active: true }),
    'tabs.query': [], 'tabs.create': () => { throw new Error('read/stop oprettede en fane'); },
  } });
  const session = { tabIds: new Set([7]), activeTabId: 7, groupId: 1, label: 't', color: 'blue' };
  u.hent('sessions').set(9876, session);
  await u.hent('netStart')(7, session);
  u.hent('netLytter')({ tabId: 7 }, 'Network.requestWillBeSent', { requestId: 'a', type: 'XHR', request: { url: 'https://x.dk/foer', method: 'GET', headers: {} } });
  const l = ren(await u.hent('dispatch')(9876, 'network', { action: 'read' }));
  assert.equal(l.ok, true, `read paa en chrome://-fane: ${JSON.stringify(l).slice(0, 200)}`);
  assert.deepEqual(l.requests.map((r) => r.url), ['https://x.dk/foer']);
  // Den aktive fane er en anden: sessionens ENESTE optagelse findes alligevel, og tab_id peger paa en bestemt.
  session.tabIds.add(8); session.activeTabId = 8;
  assert.equal(ren(await u.hent('dispatch')(9876, 'network', { action: 'read' })).tab_id, 7);
  assert.equal(ren(await u.hent('dispatch')(9876, 'network', { action: 'read', tab_id: 8 })).error, 'not-capturing');
  assert.match(ren(await u.hent('dispatch')(9876, 'network', { action: 'read', tab_id: 8 })).note, /Your captures are on tab 7/);
  assert.equal(ren(await u.hent('dispatch')(9876, 'network', { action: 'read', tab_id: 'x' })).error, 'invalid-tab-id');
  // En anden session ser hverken optagelsen eller dens fane-nummer.
  u.hent('sessions').set(9877, { tabIds: new Set([9]), activeTabId: 9, groupId: 2, label: 'b', color: 'red' });
  for (const p of [{ action: 'read' }, { action: 'read', tab_id: 7 }, { action: 'read', tab_id: 8 }, { action: 'stop', tab_id: 7 }, { action: 'stop', tab_id: 8 }]) {
    const fremmed = ren(await u.hent('dispatch')(9877, 'network', p));
    assert.ok(fremmed.requests === undefined && fremmed.was_capturing !== true && !/tab 7|captures are on/.test(fremmed.note), `en anden session: ${JSON.stringify(p)} -> ${JSON.stringify(fremmed).slice(0, 200)}`);
  }
  assert.equal(ren(await u.hent('dispatch')(9876, 'network', { action: 'read' })).ok, true, 'ejeren mistede sin optagelse til en anden sessions stop');
  assert.equal(ren(await u.hent('dispatch')(9876, 'network', { action: 'slet' })).error, 'invalid-action');
  const stop = ren(await u.hent('dispatch')(9876, 'network', { action: 'stop', tab_id: 7 }));
  assert.equal(stop.was_capturing, true);
  assert.equal(ren(await u.hent('dispatch')(9876, 'network', { action: 'stop' })).was_capturing, false);
  assert.equal(u.optager.til('tabs.create').length, 0, 'read eller stop oprettede en fane');
});

test('#134 review: intet raat ligger i hukommelsen, og reserven peger ikke paa et urenset vaerktoej', async () => {
  const { u, send } = sele();
  await u.hent('netStart')(7, 9876);
  send('Network.requestWillBeSent', { requestId: 'r', type: 'XHR', request: { url: 'https://x.dk/a?token=RAAHEMMELIG', method: 'POST',
    headers: { Authorization: 'Bearer RAAHEMMELIG2', 'Content-Type': 'application/json' }, postData: '{"password":"RAAHEMMELIG3"}' } });
  const raa = JSON.stringify([...u.hent('netOptagelser')].map(([, o]) => o.poster));
  assert.ok(!/RAAHEMMELIG/.test(raa), `en raa hemmelighed ligger i optagelsens hukommelse: ${raa.slice(0, 200)}`);
  assert.ok(!/postData|reqBody|"password"/.test(raa), 'kaldets egen krop ligger i optagelsens hukommelse');
  const srv = readFileSync(new URL('../mcp-server/index.js', import.meta.url), 'utf8');
  assert.ok(!/network: 'use `browser_wait_for_network`/.test(srv), 'reserven sender brugere med en aeldre udvidelse til et vaerktoej, der ikke renser');
});

// ── 3. udgave efter det andet sikkerhedsreview 30/11 (Opus): hvert fund som proeve ─────────────────────────────────

test('#134 r3 A1: en side kan ikke fryse udvidelsen - reviewerens tre input og fire til, hver under 2 s', () => {
  const { u } = sele();
  // CPU-tid, ikke vaegur: under last tog 0,2 s arbejde 3,5 s paa vaeguret (maalt i tredje review).
  const cpu = () => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; };
  const tid = (navn, f) => { const t = cpu(); f(); const ms = cpu() - t; assert.ok(ms < 2000, `${navn} tog ${Math.round(ms)} ms CPU`); };
  // Foer: formular-moenstret var eksponentielt (n=40 blev aldrig faerdigt), JWT-moenstret kvadratisk (200k: 25 s).
  tid('formular n=40', () => u.hent('netRensTekst')('a=' + '&a='.repeat(40) + '<', 'text/plain'));
  tid('formular n=5000', () => u.hent('netRensTekst')('a=' + '&a='.repeat(5000) + '<', 'text/plain'));
  tid('eyJ x 200k', () => u.hent('netRensVaerdi')('eyJaaaaaaaa-'.repeat(16666)));
  tid('header 96k', () => u.hent('netRensHeaders')({ 'X-A': 'eyJaaaaaaaa-'.repeat(8000), Location: 'http://a?b=1 '.repeat(7400) }));
  tid('adresse 200k', () => u.hent('netRensUrl')('https://x.dk/?' + 'a=1&'.repeat(50000)));
  tid('fri tekst 400k', () => u.hent('netRensTekst')(('a'.repeat(61) + '=<ab>' + 'b'.repeat(60) + ' ab:"').repeat(3000), 'text/html'));
  tid('dyb JSON', () => u.hent('netRensTekst')('['.repeat(5000) + ']'.repeat(5000), 'application/json'));
  // 79.000 linjer, der ikke er JSON: foer kostede hver et fejlet parse-forsoeg.
  tid('linjer, der ikke er JSON', () => u.hent('netRensTekst')('a=[[&\n'.repeat(66000), 'application/json'));
  tid('en formular af a=[[&', () => u.hent('netRensTekst')('a=[[&'.repeat(79000), 'text/plain'));
  // Og intet bliver laengere end sit loft.
  assert.ok(u.hent('netRensUrl')('https://x.dk/?' + 'a'.repeat(200000)).length <= 2001);
  assert.ok(ren(u.hent('netRensHeaders')({ 'X-A': 'v'.repeat(96000) }))['X-A'].length <= 501);
});

test('#134 r3 A2: et ekko af det indtastede skjules - ogsaa under error/detail, ogsaa naar det er flere ord', () => {
  const { u } = sele();
  const J = (o, status) => u.hent('netRensTekst')(JSON.stringify(o), 'application/json', status).tekst;
  const H = 'HEMMELIG9x7Kq2';
  for (const [navn, ind, status] of [
    ['FastAPI input', { detail: [{ type: 'string_too_short', loc: ['body', 'password'], msg: 'String should have at least 8 characters', input: H }] }, 422],
    ['FastAPI input, en adgangsfrase', { detail: [{ loc: ['body', 'password'], msg: 'too weak', input: 'HEMMELIG9x7Kq2 horse battery staple' }] }, 422],
    ['Spring rejectedValue', { errors: [{ field: 'password', rejectedValue: H, defaultMessage: 'size must be between 8 and 64' }] }, 400],
    ['error.token', { error: { token: H } }, 401],
    ['error.config.headers', { error: { config: { headers: { Authorization: 'Bearer ' + H + 'abc' } } } }, 500],
    ['GraphQL extensions', { errors: [{ message: 'bad', extensions: { token: H } }] }, 200],
    ['navn/vaerdi-par', { cookies: [{ name: 'sid', value: H }], headers: [{ name: 'X-Api-Key', value: H }] }, 200],
    ['par som liste', { headers: [['Authorization', H], ['X-Auth-Token', H]] }, 200],
    ['en adgangsfrase uden for en fejl', { user: { password: 'HEMMELIG9x7Kq2 horse battery staple' } }, 200],
  ]) assert.ok(!J(ind, status).includes('HEMMELIG'), `${navn}: ${J(ind, status)}`);
  // Beskederne ved siden af kan stadig laeses, og et uskyldigt felts vaerdi vises.
  assert.match(J({ detail: [{ loc: ['body', 'password'], msg: 'String should have at least 8 characters', input: H }] }, 422), /String should have at least 8 characters/);
  assert.match(J({ errors: [{ field: 'email', rejectedValue: 'ib@x.dk', defaultMessage: 'must be unique' }] }, 400), /ib@x\.dk/);
  assert.match(J({ errors: { token: 'The token has expired' } }, 200), /The token has expired/, 'en fejlbesked under errors blev skjult');
  assert.match(J({ errors: { password: ['Adgangskoden er for kort', 'Пароль слишком короткий'] } }, 422), /Adgangskoden er for kort.*Пароль слишком короткий/, 'en fejlbesked paa et andet sprog blev skjult');
  // En «besked», der selv baerer en hemmelighed, vises ikke raat.
  assert.equal(J({ errors: { token: `Bad token ${JWT}` } }, 400), '{"errors":{"token":"Bad token REDACTED"}}', 'en JWT i en besked under et hemmeligt navn blev vist');
  assert.ok(!J({ errors: { token: `Use the link https://a.dk/reset?token=${H} again` } }, 400).includes(H), 'en adresse med en token i en besked blev vist');
});

test('#134 r3 A3: adresser i JSON og i headere, koder, -Key-headere og tekst, der ikke er JSON', () => {
  const { u } = sele();
  const t = (tekst, mime, status) => u.hent('netRensTekst')(tekst, mime, status).tekst;
  const J = (o) => t(JSON.stringify(o), 'application/json');
  const H = 'HEMMELIG9x7Kq2';
  assert.equal(J({ next: `https://a.dk/cb?access_token=${H}`, redirect: `https://a.dk/cb?code=${H}&state=1` }), '{"next":"https://a.dk/cb?access_token=REDACTED","redirect":"https://a.dk/cb?code=REDACTED&state=1"}');
  assert.equal(J({ dsn: `postgres://bruger:${H}@db.dk/x` }), '{"dsn":"postgres://REDACTED@db.dk/x"}');
  assert.equal(J({ access: H, refresh: H, user: 'ib' }), '{"access":"REDACTED","refresh":"REDACTED","user":"ib"}', 'et token-par under access/refresh slap igennem');
  for (const o of [{ verification_code: H }, { mfaCode: H }, { otp_code: 123456 }, { seed_phrase: H }, { csrf: H }, { code_verifier: H }, { idToken: H }, { refreshTokens: [H] }, { apiKeys: { prod: H } }]) {
    assert.ok(!/HEMMELIG|123456/.test(J(o)), `navnet slap igennem: ${J(o)}`);
  }
  const h = ren(u.hent('netRensHeaders')({ 'x-functions-key': H, 'Ocp-Apim-Subscription-Key': H, 'X-Amz-Security-Token': H, Location: `/cb?code=${H}`, Refresh: `0; URL=/cb?code=${H}`,
    'X-Next': `https://a.dk/x?sig=${H}`, 'X-Debug': `user=5; token=${H}`, 'X-Auth': `Token ${H}abc`, 'X-Cache-Key': 'forside', 'Idempotency-Key': 'i-1' }));
  assert.ok(!JSON.stringify(h).includes('HEMMELIG'), `en header slap igennem: ${JSON.stringify(h)}`);
  assert.equal(h.Location, '/cb?code=REDACTED');
  assert.equal(h.Refresh, '0; URL=/cb?code=REDACTED');
  assert.equal(h['X-Debug'], 'user=5; token=REDACTED');
  assert.deepEqual([h['X-Cache-Key'], h['Idempotency-Key']], ['forside', 'i-1'], 'en uskyldig -Key-header blev skjult');
  const r = u.hent('netRensUrl');
  assert.equal(r(`https://a.dk/reset/${H}abcdef`), 'https://a.dk/reset/REDACTED');
  assert.equal(r(`https://a.dk/auth/verify/${H}abcdef/done`), 'https://a.dk/auth/verify/REDACTED/done');
  assert.equal(r(`https://a.dk/#/reset/${H}abcdef`), 'https://a.dk/#/reset/REDACTED');
  assert.equal(r('https://a.dk/verify/min-side.html'), 'https://a.dk/verify/min-side.html');
  assert.equal(r('https://a.dk/users/42/orders?page=2'), 'https://a.dk/users/42/orders?page=2');
  assert.equal(r(`https://a.dk/s?filter=${encodeURIComponent(JSON.stringify({ token: H }))}&n=1`), 'https://a.dk/s?filter=REDACTED&n=1');
  assert.equal(r(`https://a.dk/s?next=${encodeURIComponent('https://b.dk/cb?token=' + H)}`), 'https://a.dk/s?next=REDACTED');
  assert.equal(t(`<r><password>${H}</password><n>1</n></r>`, 'application/xml'), '<r><password>REDACTED</password><n>1</n></r>');
  assert.equal(t(`<input type="hidden" name="csrf_token" value="${H}"><input value="${H}" name="authenticity_token"><input name="q" value="sko">`, 'text/html'),
    '<input type="hidden" name="csrf_token" value="REDACTED"><input value="REDACTED" name="authenticity_token"><input name="q" value="sko">');
  assert.equal(t(`<meta name="csrf-token" content="${H}">`, 'text/html'), '<meta name="csrf-token" content="REDACTED">');
  assert.equal(t(`user: bo\napi_key: ${H}\n`, 'text/yaml'), 'user: bo\napi_key: REDACTED\n');
  assert.equal(t(`window.cfg = { apiKey: "${H}", lang: "da" };`, 'text/javascript'), 'window.cfg = { apiKey: "REDACTED", lang: "da" };');
  assert.equal(t(`access_token=${H}&token_type=bearer`, 'text/plain'), 'access_token=REDACTED&token_type=bearer');
  assert.equal(t('<p>Your password must be at least 8 characters</p>', 'text/html', 400), '<p>Your password must be at least 8 characters</p>');
  assert.equal(u.hent('netRensVaerdi')(`ya29.${H}abcdefghijklmnop`), 'REDACTED');
});

test('#134 r3 livscyklus: reattach afbryder, 10 minutters tomgang standser og rydder, og en kendt optagelse laeses stadig', async () => {
  const { u, kaldEt } = sele();
  await u.hent('netStart')(7, 9876);
  kaldEt('r1', 'https://x.dk/a', {});
  // Tomgang: ingen laesning i 10 minutter - naeste kald optages ikke, og optagelsen siger hvorfor.
  u.hent('netOptagelser').get(7).brugt = Date.now() - 11 * 60 * 1000;
  kaldEt('r2', 'https://x.dk/efter-tomgang', {});
  const l = ren(await u.hent('netLaes')(7, {}, 9876));
  assert.equal(l.capturing, false);
  assert.match(l.interrupted, /not read for 10 minutes/);
  assert.deepEqual(l.requests.map((r) => r.url), ['https://x.dk/a'], 'et kald efter tomgangen blev optaget');
  // … og 10 minutter efter standsningen er bufferen vaek.
  u.hent('netOptagelser').get(7).afbrudtVed = Date.now() - 11 * 60 * 1000;
  u.hent('netRydGamle')();
  assert.equal(u.hent('netOptagelser').has(7), false, 'en standset optagelse blev liggende');
  // En optagelse, der bliver laest, lever videre.
  await u.hent('netStart')(8, 9876);
  u.hent('netOptagelser').get(8).brugt = Date.now() - 9 * 60 * 1000;
  kaldEt('r3', 'https://x.dk/i-live', {}, 8);
  assert.equal(ren(await u.hent('netLaes')(8, {}, 9876)).capturing, true);
  // Alle steder, hvor vi selv kobler debuggeren fra, afbryder optagelsen (Chrome sender intet onDetach for vores egen frakobling).
  const steder = bg.split('chrome.debugger.detach(').length - 1;
  assert.equal(steder, 3, 'et nyt sted kobler debuggeren fra: afbryder det optagelsen?');
  for (const m of bg.matchAll(/chrome\.debugger\.detach\(/g)) {
    // From the start of the function the detach stands in, not a fixed number of characters: #159 added two lines above
    // it and pushed netAfbryd out of a 400-character window, although it was still called.
    const fra = Math.max(...['\nfunction ', '\nasync function ', '\n  async '].map((s) => bg.lastIndexOf(s, m.index)));
    const omkring = bg.slice(Math.max(fra, m.index - 1500), m.index + 500);
    assert.match(omkring, /netAfbryd\(/, `frakoblingen ved tegn ${m.index} afbryder ikke optagelsen`);
  }
  const start = ren(await u.hent('netStart')(9, 'ny'));
  assert.match(start.note, /not been read for 10 minutes/, 'start siger ikke, at optagelsen udloeber');
  assert.match(start.note, /Request bodies are not captured/);
});

// ── 4. udgave efter det tredje sikkerhedsreview 30/11 (Opus): hvert fund som proeve ────────────────────────────────

test('#134 r4 F1+F3: cookies, Digest-felter og en adgangsfrase i et ekkoet objekt vises ikke - heller ikke i et fejlsvar', () => {
  const { u } = sele();
  const t = (tekst, mime, status) => u.hent('netRensTekst')(tekst, mime, status).tekst;
  const J = (o, status) => t(JSON.stringify(o), 'application/json', status);
  const FRASE = 'correct horse battery staple';
  for (const [navn, ind, status, hemmelige] of [
    ['axios-fejl med kaldets Cookie', { error: { config: { headers: { Cookie: 'sessionid=abc123def456; csrftoken=xyz789ghi' } } } }, 500, ['abc123def456', 'xyz789ghi']],
    ['cookie i roden af et fejlsvar', { cookie: '__Secure-3PSID=AAA111bbb; SAPISID=BBB222ccc' }, 500, ['AAA111bbb', 'BBB222ccc']],
    ['set-cookie som liste', { 'set-cookie': ['sid=S3CR3Tsid; Path=/; HttpOnly'] }, 500, ['S3CR3Tsid']],
    ['GraphQL med kaldets headere', { errors: [{ message: 'boom', extensions: { request: { headers: { cookie: 'a=S3CR3Ta; b=S3CR3Tb' } } } }] }, 200, ['S3CR3Ta', 'S3CR3Tb']],
    ['Digest-felter', { error: { authorization: 'Digest username="bob", response="deadbeefcafe1234"' } }, 401, ['deadbeefcafe1234', 'bob']],
    ['FastAPI missing: hele formularen som input', { detail: [{ type: 'missing', loc: ['body', 'terms'], msg: 'Field required', input: { email: 'a@b.c', password: FRASE } }] }, 422, [FRASE]],
    ['Rails values', { errors: { email: ['is taken'] }, values: { email: 'a@b.c', password: FRASE } }, 422, [FRASE]],
    ['axios config.data som JSON-tekst', { error: { message: 'Request failed', config: { data: JSON.stringify({ email: 'a@b.c', password: FRASE }) } } }, 400, [FRASE]],
    ['class-validator target', [{ target: { email: 'a@b.c', password: FRASE }, property: 'email', constraints: { isEmail: 'email must be an email' } }], 400, [FRASE]],
    ['Yup: path ved siden af params', { errors: [{ path: 'password', message: 'too short', params: { originalValue: 'hunter2', value: 'hunter2' } }] }, 400, ['hunter2']],
    ['fieldName/value', { errors: [{ fieldName: 'password', value: 'hunter2' }] }, 400, ['hunter2']],
    ['label/value', { errors: [{ label: 'password', value: 'hunter2' }] }, 400, ['hunter2']],
    ['Djangos password1', { errors: [{ field: 'password1', value: 'hunter2' }] }, 400, ['hunter2']],
  ]) {
    const ud = J(ind, status);
    for (const h of hemmelige) assert.ok(!ud.includes(h), `${navn}: «${h}» staar i ${ud}`);
  }
  // Fejlsider som tekst: en cookie-linje er ikke en besked.
  assert.ok(!t('Request headers:\ncookie: a=S3CR3T1; b=S3CR3T2\nhost: x.dk\n', 'text/plain', 500).includes('S3CR3T'), 'en cookie-linje i en fejlside blev vist');
  // Det, der SKAL kunne laeses, kan stadig laeses.
  assert.match(J({ detail: [{ type: 'missing', loc: ['body', 'terms'], msg: 'Field required', input: { email: 'a@b.c', password: FRASE } }] }, 422), /Field required.*a@b\.c/);
  assert.match(J({ data: { errors: { password: ['is too short (minimum is 8 characters)'] } } }, 200), /is too short \(minimum is 8 characters\)/, 'data.errors.password blev skjult');
  assert.match(J({ message: 'The given data was invalid.', errors: { password: ['The password must be at least 8 characters.'] } }, 422), /must be at least 8 characters/);
  assert.match(J({ password: ['This password is too short.', 'This password is too common.'] }, 400), /too short.*too common/);
  // Fejl-navne i flertal og sammensat giver ogsaa fejl-sammenhaeng ved status 200 (navnene sammenlignes uden flertals-s).
  for (const navn of ['violations', 'fieldErrors', 'validationErrors', 'issues', 'problems', 'failures', 'details', 'non_field_errors']) {
    assert.match(J({ [navn]: { password: 'must be at least 8 characters' } }, 200), /must be at least 8 characters/, `under «${navn}» blev beskeden skjult`);
  }
  // … og et navn, der ender paa s uden at vaere et flertal, laeses rigtigt: tokenStatus beskriver, det er ikke en token.
  assert.deepEqual(JSON.parse(J({ tokenStatus: 'active', passwordStatus: 'expired', sessionAlias: 'ib' }, 200)), { tokenStatus: 'active', passwordStatus: 'expired', sessionAlias: 'ib' });
});

test('#134 r4 F2: det, der gemmes, holder ikke den raa streng i live (V8 gemmer et udsnit som en henvisning til det hele)', async () => {
  v8.setFlagsFromString('--expose-gc');
  const gc = vm.runInNewContext('gc');
  const { u, send } = sele();
  await u.hent('netStart')(7, 9876);
  gc();
  gc(); gc();
  const foer = process.memoryUsage().heapUsed;
  for (let i = 0; i < 120; i++) {
    // 120 kald med hver en adresse, en header og en fejltekst paa 200.000 tegn: 72 MB raat. Gemt: nogle faa tusinde tegn pr. kald.
    send('Network.requestWillBeSent', { requestId: 'r' + i, type: 'XHR', request: { url: 'https://x.dk/?q=' + 'u'.repeat(200000) + i, method: 'GET',
      headers: { 'X-Stor': 'h'.repeat(200000) + i } } });
    send('Network.loadingFailed', { requestId: 'r' + i, errorText: 'e'.repeat(200000) + i });
  }
  for (let i = 0; i < 160; i++) {
    // … og de mindre felter: metode, type, headernavn, mime og en data:-adresse - hver 100.000 tegn. 160 kald, saa ét felt,
    // der ikke kopieres, alene holder 16 MB og kan ses.
    send('Network.requestWillBeSent', { requestId: 's' + i, type: 't'.repeat(100000) + i, request: { url: 'data:text/plain,' + 'd'.repeat(100000) + i, method: 'M'.repeat(100000) + i,
      headers: { ['X-' + 'n'.repeat(100000) + i]: 'v' } } });
    send('Network.responseReceived', { requestId: 's' + i, response: { status: 200, mimeType: 'm'.repeat(100000) + i, headers: {} } });
  }
  gc(); gc(); gc();   // én opsamling er ikke nok til at frigive alt (maalt: 15 MB efter én, 0,1 MB efter tre)
  const mb = (process.memoryUsage().heapUsed - foer) / 1048576;
  assert.ok(mb < 12, `280 kald holder ${Math.round(mb)} MB i live - de raa strenge er ikke sluppet (uden kopien: over 100 MB)`);
  assert.equal(u.hent('netOptagelser').get(7).poster.length, 280);
});

test('#134 r4 F4-F8: navne med akronymer og tal, koder, tal under hemmelige navne, tekstformer og adresser i fragmenter', () => {
  const { u } = sele();
  const t = (tekst, mime, status) => u.hent('netRensTekst')(tekst, mime, status).tekst;
  const J = (o, status) => t(JSON.stringify(o), 'application/json', status);
  const H = 'HEMMELIG9x7Kq2';
  // (AWSKey, SSHKey og SMSOtp fanges kun, naar et akronym deles fra det naeste ord.)
  for (const navn of ['OTPCode', 'otpcode', 'smscode', 'authcode', 'oneTimeCode', 'emailCode', 'device_code', 'token2', 'secret1', 'apiKey2', 'APIKey', 'password1', 'x-api-key-v2',
    'AWSKey', 'SSHKey', 'SMSOtp']) {
    assert.ok(!J({ [navn]: H }).includes(H), `JSON-navnet ${navn} slap igennem`);
  }
  const r = u.hent('netRensUrl');
  assert.equal(r(`https://a.dk/cb?authcode=${H}&OTPCode=${H}&page=2`), 'https://a.dk/cb?authcode=REDACTED&OTPCode=REDACTED&page=2');
  assert.equal(ren(u.hent('netRensHeaders')({ 'x-api-key-v2': H }))['x-api-key-v2'], 'REDACTED');
  // Navne, der kun ligner, staar: et antal, en version, et kundenummer.
  const uskyldige = { sha256: 'abc', oauth2: 'on', address1: 'Vej 1', userCode: 'U-17', timeCode: '00:01', error_code: 'E42', phone_code: '+45' };
  assert.deepEqual(JSON.parse(J(uskyldige)), uskyldige);
  // Tal under hemmelige navne skjules; et ANTAL goer ikke.
  assert.deepEqual(JSON.parse(J({ cardNumber: 4111111111111111, ssn: 123456789, token: 829104, secret: 42, total_tokens: 46, prompt_tokens: 12 })),
    { cardNumber: 'REDACTED', ssn: 'REDACTED', token: 'REDACTED', secret: 'REDACTED', total_tokens: 46, prompt_tokens: 12 });
  // Et objekt under «authorization» eller «session» gennemgaas navn for navn i stedet for at blive skjult helt.
  assert.deepEqual(JSON.parse(J({ authorization: { status: 'declined', reason: 'insufficient_funds', id: 'auth_1Hx' }, session: { user: { name: 'Ib' }, id: H, expires: '2026-12-01' }, auth: { provider: 'github', token: H } })),
    { authorization: { status: 'declined', reason: 'insufficient_funds', id: 'REDACTED' }, session: { user: { name: 'Ib' }, id: 'REDACTED', expires: '2026-12-01' }, auth: { provider: 'github', token: 'REDACTED' } });
  assert.equal(J({ session: H, auth: H, authorization: 'Bearer ' + H }), '{"session":"REDACTED","auth":"REDACTED","authorization":"REDACTED"}');
  // Tekst, der ikke er JSON.
  assert.equal(t(`<input type=hidden name=_token value=${H}><meta name=csrf-token content=${H}><input name=q value=sko>`, 'text/html'),
    '<input type=hidden name=_token value=REDACTED><meta name=csrf-token content=REDACTED><input name=q value=sko>');
  assert.equal(t(`<script>self.__next_f.push([1,"{\\"accessToken\\":\\"${H}\\",\\"lang\\":\\"da\\"}"])</script>`, 'text/html'),
    '<script>self.__next_f.push([1,"{\\"accessToken\\":\\"REDACTED\\",\\"lang\\":\\"da\\"}"])</script>');
  assert.equal(t(`<AccessToken expires="3600">${H}</AccessToken><wsse:Password Type="x">${H}</wsse:Password><Name id="1">Ib</Name>`, 'text/xml'),
    '<AccessToken expires="3600">REDACTED</AccessToken><wsse:Password Type="x">REDACTED</wsse:Password><Name id="1">Ib</Name>');
  assert.equal(t(`array('password' => '${H}', 'name' => 'Ib') {"password"=>"${H}"}`, 'text/plain'), `array('password' => 'REDACTED', 'name' => 'Ib') {"password"=>"REDACTED"}`);
  // Et fragment med en rute og dens egne parametre, og relative adresser i Link.
  assert.equal(r(`https://app.x.dk/#/callback?code=${H}&state=1`), 'https://app.x.dk/#/callback?code=REDACTED&state=1');
  assert.equal(r(`https://app.x.dk/#/reset/${H}abcdef?lang=en`), 'https://app.x.dk/#/reset/REDACTED?lang=en');
  const h = ren(u.hent('netRensHeaders')({ Location: `/#/cb?code=${H}`, Link: `</cb?code=${H}>; rel="next", <https://a.dk/p?page=2>; rel="last"` }));
  assert.equal(h.Location, '/#/cb?code=REDACTED');
  assert.equal(h.Link, '</cb?code=REDACTED>; rel="next", <https://a.dk/p?page=2>; rel="last"');
});

test('#134 r4 F9-F10: headernes raa loft, og Network slukkes, naar ingen bruger det - men ikke under et wait_for_network', async () => {
  const { u, kald, kaldEt } = sele();
  // Raat loft: 60 headere paa 4.000 tegn renses ikke alle - arbejdet standser efter ca. 16.000 raa tegn.
  const mange = ren(u.hent('netRensHeaders')(Object.fromEntries(Array.from({ length: 60 }, (_v, i) => ['X-' + i, 'v '.repeat(2000)]))));
  assert.ok(Object.keys(mange).length <= 7, `der blev renset ${Object.keys(mange).length} headere paa 4.000 tegn`);
  assert.match(mange['(more headers)'], /^\d+ not shown$/);
  const slukket = () => kald.filter(([m]) => m === 'Network.disable').length;
  // Tomgang standser optagelsen OG slukker Network.
  await u.hent('netStart')(7, 9876);
  u.hent('netOptagelser').get(7).brugt = Date.now() - 11 * 60 * 1000;
  kaldEt('r1', 'https://x.dk/efter-tomgang', {});
  assert.equal(slukket(), 1, 'Network blev staaende taendt efter tomgang');
  // … men ikke, mens et wait_for_network paa samme fane er i gang.
  await u.hent('netStart')(8, 9876);
  u.hent('netVenter').set(8, 1);
  u.hent('netOptagelser').get(8).brugt = Date.now() - 11 * 60 * 1000;
  kaldEt('r2', 'https://x.dk/efter-tomgang', {}, 8);
  assert.equal(slukket(), 1, 'Network blev slukket under et wait_for_network');
  u.hent('netVenter').delete(8);
  await u.hent('netStop')(8, 9876);
  assert.equal(slukket(), 2, 'stop paa en standset optagelse lod Network staa taendt');
  // Forbindelsen slutter: Network slukkes paa sessionens faner.
  await u.hent('netStart')(9, 'S');
  u.hent('netRydSession')('S');
  assert.equal(slukket(), 3, 'Network blev staaende taendt, da sessionens forbindelse sluttede');
  // wait_for_network taeller sig selv op og ned (kildekontrakt: taelleren sidder om hele ventetiden).
  const i = bg.indexOf("case 'wait_for_network'");
  const blok = bg.slice(i, bg.indexOf("case 'network'", i));
  assert.match(blok, /netVenter\.set\(tab\.id, \(netVenter\.get\(tab\.id\) \|\| 0\) \+ 1\);[\s\S]*finally \{[\s\S]*netVenter\.delete\(tab\.id\);/);
  const tools = (await import('../mcp-server/tools.js')).TOOLS.find((x) => x.name === 'browser_network');
  assert.match(tools.description, /not a wall: browser_get_cookies, browser_get_local_storage and browser_execute_script return what they are asked for/);
  assert.ok(!/websocket/i.test(JSON.stringify(tools.inputSchema)), 'resource_type lover websocket, som ikke optages');
});

// 1.36.1 round 2 (Codex, fund/6-1361-gennemgang-codex-r2.md): the short description had lost the warning that masking rewrites a JSON
// body, so a client that reads only tools/list was never told that big numbers and duplicate keys can come back different.
test('browser_network says in its description that masking can change very large JSON numbers and duplicate keys, as the answer note does', () => {
  const d = TOOLS_NET().description;
  assert.match(d, /duplicate keys/, 'the description does not warn about duplicate keys');
  assert.match(d, /very large numbers/, 'the description does not warn about very large numbers');
  assert.ok(bg.includes('duplicate keys and very large numbers can differ'), 'the extension note the description follows is gone');
});

// ── 5. udgave efter det fjerde sikkerhedsreview 30/11 (Opus, delta): tre tilbagefald i 4. udgave og resten af fundene ──

test('#134 r5 N1-N3: SAMLResponse, objekter under session/auth/authorization, og et fragment med ?-tegn i en vaerdi', () => {
  const { u } = sele();
  const t = (tekst, mime, status) => u.hent('netRensTekst')(tekst, mime, status).tekst;
  const J = (o, status) => t(JSON.stringify(o), 'application/json', status);
  const S = 'OPAKvaerdi20tegnXYZ12';
  // N1: akronym-delingen gjorde SAMLResponse til saml + response.
  assert.equal(t(`<input type="hidden" name="SAMLResponse" value="${S}">`, 'text/html'), '<input type="hidden" name="SAMLResponse" value="REDACTED">');
  assert.equal(u.hent('netRensUrl')(`https://sp.x/acs?SAMLResponse=${S}&RelayState=abc`), 'https://sp.x/acs?SAMLResponse=REDACTED&RelayState=abc');
  assert.equal(J({ SAMLResponse: S, SAMLRequest: S }), '{"SAMLResponse":"REDACTED","SAMLRequest":"REDACTED"}');
  // N2: inde i et gennemgaaet objekt vises kun det, der beskriver.
  for (const [navn, o] of [
    ['session', { session: { code: S, ticket: S, state: S, nonce: S, uuid: S, identifier: S, data: { id: S, value: S } } }],
    ['auth', { auth: { code: S, basic: S, digest: S, hmac: S, mac: S, p: S, private: S } }],
    ['authorization', { authorization: { code: S, encoded: S, string: S, basic: S, 0: S, header: 'Negotiate ' + S } }],
    ['.NET headers.authorization', { headers: { authorization: { scheme: 'Bearer', parameter: S } } }],
    ['pass og assertion skjules helt', { pass: { code: S, number: '4111111111111111', phrase: S }, assertion: { saml: S, response: S, xml: S } }],
    ['et staerkt ord i navnet: skjules helt', { tokenAuth: { header: S }, secretSession: { blob: S }, jwtSession: { encoded: S } }],
    // … ogsaa det, der i et gennemgaaet objekt ville vaere blevet vist (name, type, status):
    ['tokenAuth gennemgaas ikke', { tokenAuth: { name: S, type: S }, secretSession: { status: S } }],
    ['pass og assertion gennemgaas ikke', { pass: { name: S, type: S }, assertion: { status: S, description: S } }],
  ]) for (const status of [200, 400]) assert.ok(!/OPAK|4111/.test(J(o, status)), `${navn} (${status}): ${J(o, status)}`);
  assert.deepEqual(JSON.parse(J({ authorization: { status: 'declined', reason: 'insufficient_funds', scheme: 'Bearer', expires_at: '2026-12-01', active: false },
    session: { user: { name: 'Ib', id: 7 }, expires: '2026-12-01', provider: 'github' } })),
  { authorization: { status: 'declined', reason: 'insufficient_funds', scheme: 'Bearer', expires_at: '2026-12-01', active: false },
    session: { user: { name: 'Ib', id: 7 }, expires: '2026-12-01', provider: 'github' } }, 'det, der beskriver, blev skjult');
  // N3: #access_token=…&state=/dash?tab=2 er parametre hele vejen.
  const r = u.hent('netRensUrl');
  assert.equal(r(`https://app.x/cb#access_token=${S}&token_type=Bearer&state=/dash?tab=2`), 'https://app.x/cb#access_token=REDACTED&token_type=Bearer&state=/dash?tab=2');
  assert.ok(!r(`https://app.x/cb#id_token=${S}&return=/a?b=c`).includes(S));
  assert.ok(!J({ next: `https://app.x/cb#access_token=${S}&state=/dash?tab=2` }).includes(S));
  assert.equal(r(`https://app.x/#/callback?code=${S}`), 'https://app.x/#/callback?code=REDACTED', 'ruten med parametre holdt op med at virke');
  assert.equal(r(`https://app.x/login?next=${encodeURIComponent('/cb?code=' + S)}&lang=da`), 'https://app.x/login?next=REDACTED&lang=da', 'en relativ adresse i en parameter slap igennem');
  assert.equal(r(`https://app.x/login?next=${encodeURIComponent('/dashboard?tab=2')}`), `https://app.x/login?next=${encodeURIComponent('/dashboard?tab=2')}`, 'en uskyldig relativ adresse blev skjult');
});

test('#134 r5 N4+F3: det indtastede inde i en besked, en adgangsfrase direkte under navnet, og bibliotekernes ekko-former', () => {
  const { u } = sele();
  const J = (o, status) => u.hent('netRensTekst')(JSON.stringify(o), 'application/json', status).tekst;
  const FRASE = 'correct horse battery staple';
  // graphql-js skriver det indtastede ind i sin egen besked.
  const gql = J({ errors: [{ message: 'Variable "$input" got invalid value { password: "hunter2", name: "Ib" }; Field "x" is required.' }] }, 400);
  assert.ok(!gql.includes('hunter2') && gql.includes('name: \\"Ib\\"') && gql.includes('is required'), gql);
  assert.equal(J({ message: 'retry with token=abcdef123456 later', redirect: '/auth/callback?code=S3CR3Tkode&next=1' }), '{"message":"retry with token=REDACTED later","redirect":"/auth/callback?code=REDACTED&next=1"}');
  // Efter status alene vises en besked kun som element i en liste: en tekst direkte under navnet kan vaere en adgangsfrase.
  assert.equal(J({ password: FRASE }, 422), '{"password":"REDACTED"}');
  assert.equal(J({ user: { password: FRASE }, data: { password: FRASE } }, 400), '{"user":{"password":"REDACTED"},"data":{"password":"REDACTED"}}');
  assert.equal(J({ password: ['This password is too short.'] }, 400), '{"password":["This password is too short."]}');
  assert.equal(J({ errors: { token: 'The token has expired' } }, 200), '{"errors":{"token":"The token has expired"}}');
  for (const [navn, o] of [
    ['Mongoose', { errors: { password: { message: 'Path `password` is shorter than the minimum', kind: 'minlength', value: FRASE } } }],
    ['Joi _original', { statusCode: 400, error: 'Bad Request', message: 'invalid', _original: { email: 'a@b.c', password: FRASE } }],
    ['Sequelize instance', { errors: [{ message: 'Validation len failed', path: 'email', instance: { email: 'a@b.c', password: FRASE } }] }],
    ['ajv instancePath + data', { errors: [{ instancePath: '/password', message: 'must NOT have fewer than 8 characters', data: FRASE }] }],
    ['valibot', { issues: [{ message: 'Invalid length', input: FRASE, path: [{ key: 'password', value: FRASE }] }] }],
    ['JSON:API', { errors: [{ title: 'Invalid', source: { pointer: '/data/attributes/password' }, meta: { value: FRASE } }] }],
    ['cookies som beholder i en fejl', { error: { cookies: { sid: 'abc def ghi' } } }],
    ['GraphQL variables', { errors: [{ message: 'bad', extensions: { variables: { password: FRASE } } }] }],
  ]) {
    const ud = J(o, 400);
    assert.ok(!ud.includes(FRASE) && !ud.includes('abc def ghi'), `${navn}: ${ud}`);
  }
  assert.match(J({ errors: { password: { message: 'Path `password` is shorter than the minimum', value: FRASE } } }, 400), /shorter than the minimum/, 'Mongooses besked blev skjult');
  // Tal: et nummer til sidst i navnet aendrer intet; et tal inde i et skjult objekt foelger sit eget navn; fejlkoder staar.
  assert.deepEqual(JSON.parse(J({ cvv2: 123, pin1: 1234, token2: 829104, otp_2: 123456, cpr: 1234567890, iban: 12345678, token: { expires_in: 3600 }, email_status_code: 550, device_error_code: 7,
    errors: [{ path: 'password', params: { originalValue: 'hunter2', min: 8 } }] }, 400)),
  { cvv2: 'REDACTED', pin1: 'REDACTED', token2: 'REDACTED', otp_2: 'REDACTED', cpr: 'REDACTED', iban: 'REDACTED', token: { expires_in: 3600 }, email_status_code: 550, device_error_code: 7,
    errors: [{ path: 'password', params: { originalValue: 'REDACTED', min: 8 } }] });
  for (const navn of ['onetime_code', 'two_factor_code', 'pairing_code', 'oneTimeCode']) assert.ok(!J({ [navn]: 'HEMMELIG9x7' }).includes('HEMMELIG'), `${navn} slap igennem`);
});

test('#134 r5 N7+F1+F6: cookie-linjer, Negotiate/NTLM, JSON i en HTML-attribut, print_r, og anfoerselstegn bliver staaende', () => {
  const { u } = sele();
  const t = (tekst, mime, status) => u.hent('netRensTekst')(tekst, mime, status).tekst;
  assert.equal(t('<pre>cookie: a=S3CR3T1; b=S3CR3T2</pre><p>Cookie: _gh_sess=S3CR3T3 was sent</p>', 'text/html', 500), '<pre>cookie: REDACTED</pre><p>Cookie: REDACTED</p>');
  const h = ren(u.hent('netRensHeaders')({ 'X-Debug': '.AspNetCore.Cookies=CfDJ8S3CR3T; path=/', 'X-Upstream-Auth': 'x', 'WWW-Authenticate': 'Negotiate YIIS3CR3Ttoken1234', 'X-Note': 'NTLM TlRMTVNTUAABS3CR3T' }));
  assert.ok(!JSON.stringify(h).includes('S3CR3T'), JSON.stringify(h));
  assert.equal(h['X-Debug'], '.AspNetCore.Cookies=REDACTED; path=/');
  assert.equal(t('<div id="app" data-page="{&quot;props&quot;:{&quot;csrf_token&quot;:&quot;S3CR3Ttok&quot;,&quot;locale&quot;:&quot;da&quot;}}"></div>', 'text/html'),
    '<div id="app" data-page="{&quot;props&quot;:{&quot;csrf_token&quot;:&quot;REDACTED&quot;,&quot;locale&quot;:&quot;da&quot;}}"></div>');
  assert.equal(t('Array\n(\n    [email] => a@b.c\n    [password] => hunter2\n)\n', 'text/plain'), 'Array\n(\n    [email] => a@b.c\n    [password] => REDACTED\n)\n');
  assert.equal(t('<user name="ib" password="hunter2"/>', 'text/xml'), '<user name="ib" password="REDACTED"/>');
  const lang = 'x'.repeat(120);
  assert.equal(t(`<AccessToken note="${lang}">S3CR3Ttok</AccessToken>`, 'text/xml'), `<AccessToken note="${lang}">REDACTED</AccessToken>`, 'et element med en lang attribut slap igennem');
});

test('#134 r5 F13+N5: wait_for_network renser sit svar, taeller sig selv op og ned, og en optagelse under start er i brug', async () => {
  const kald = [];
  const u = indlaesUdvidelse({ svar: {
    'debugger.attach': undefined, 'debugger.getTargets': [{ tabId: 1, attached: true }],
    'tabs.get': { id: 1, url: 'https://x.dk/', title: 'x', windowId: 1, active: true }, 'tabs.query': [{ id: 1, url: 'https://x.dk/', windowId: 1, active: true }],
    'debugger.sendCommand': (_m, metode) => { kald.push(metode); return metode === 'Network.getResponseBody' ? { body: '{"access_token":"S3CR3Ttok","user":"ib"}', base64Encoded: false } : {}; },
  } });
  u.hent('sessions').set(9876, { tabIds: new Set([1]), activeTabId: 1, groupId: 1, label: 't', color: 'blue' });
  const venter = u.hent('dispatch')(9876, 'wait_for_network', { url_pattern: '/api/login', timeout: 3000 });
  for (let i = 0; i < 100 && !kald.includes('Network.enable'); i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(u.hent('netVenter').get(1), 1, 'ventetiden taeller ikke sig selv');
  u.hent('netSluk')(1);
  assert.ok(!kald.includes('Network.disable'), 'Network blev slukket under et wait_for_network');
  await u.fyr('debugger.onEvent', { tabId: 1 }, 'Network.responseReceived', { requestId: 'r1', response: { url: 'https://x.dk/api/login?token=S3CR3Turl&v=2', status: 200, mimeType: 'application/json' } });
  const svar = ren(await venter);
  assert.equal(svar.ok, true);
  assert.equal(svar.url, 'https://x.dk/api/login?token=REDACTED&v=2');
  assert.equal(svar.body, '{"access_token":"REDACTED","user":"ib"}');
  assert.match(svar.note, /REDACTED/);
  assert.equal(u.hent('netVenter').has(1), false, 'taelleren blev ikke talt ned igen');
  assert.equal(kald.filter((m) => m === 'Network.disable').length, 1, 'Network blev ikke slukket praecis én gang efter ventetiden');
  // Udloeber ventetiden, tælles der ogsaa ned.
  const ud = ren(await u.hent('dispatch')(9876, 'wait_for_network', { url_pattern: '/findes-ikke', timeout: 60 }));
  assert.equal(ud.ok, false);
  assert.equal(u.hent('netVenter').has(1), false);
  const beskrivelse = (await import('../mcp-server/tools.js')).TOOLS.find((x) => x.name === 'browser_wait_for_network').description;
  assert.match(beskrivelse, /shown as REDACTED, by the same name-and-shape rules as browser_network/);
  // N5: mens start venter paa Chrome, er optagelsen «i brug» - ingen slukker Network under den.
  let slip;
  const v = indlaesUdvidelse({ svar: { 'debugger.attach': undefined, 'debugger.getTargets': [{ tabId: 7, attached: true }],
    'debugger.sendCommand': (_m, metode) => (metode === 'Network.enable' ? new Promise((ok) => { slip = ok; }) : (kald.push('v:' + metode), {})) } });
  const start = v.hent('netStart')(7, 'S');
  for (let i = 0; i < 100 && !slip; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(v.hent('netIBrug')(7), true, 'en optagelse under start taeller ikke som i brug');
  v.hent('netSluk')(7);
  assert.ok(!kald.includes('v:Network.disable'), 'Network blev slukket under en optagelse, der var ved at starte');
  slip({});
  assert.equal(ren(await start).capturing, true);
  // Tomgang i oprydningen (ikke kun i lytteren) slukker ogsaa Network.
  v.hent('netOptagelser').get(7).brugt = Date.now() - 11 * 60 * 1000;
  v.hent('netRydGamle')();
  assert.ok(kald.includes('v:Network.disable'), 'oprydningen standsede optagelsen uden at slukke Network');
});

// ── 6. udgave efter det femte sikkerhedsreview 30/11 (Opus, delta): hvert fund og hver overlevende mutant som proeve ──

test('#134 r6 R1-R4: lister og tal under skjulte objekter, fragmenter med = foer ?, og kode-navne med kodeordet laengere fremme', () => {
  const { u } = sele();
  const t = (tekst, mime, status) => u.hent('netRensTekst')(tekst, mime, status).tekst;
  const J = (o, status) => t(JSON.stringify(o), 'application/json', status);
  const S = 'Zx9QmL2vR7tK4wP8nB3c';
  for (const o of [{ auth: { keys: [S] } }, { session: { handles: [S, S] } }, { auth: { values: [S] } }, { session: { data: [S] } }]) assert.ok(!J(o).includes(S), `en liste under et gennemgaaet objekt: ${J(o)}`);
  assert.deepEqual(JSON.parse(J({ session: { roles: ['admin'], user: { name: 'Ib' }, items: [{ sku: 'A1', quantity: 2 }] } })), { session: { roles: ['admin'], user: { name: 'Ib' }, items: [{ sku: 'A1', quantity: 2 }] } });
  assert.deepEqual(JSON.parse(J({ pin: { new: 482910 }, cardNumber: { pan: 4111111111111111 }, otp: { current: 482910 }, cvv: { check: 482910 }, token: { expires_in: 3600, value: 829104 } })),
    { pin: { new: 'REDACTED' }, cardNumber: { pan: 'REDACTED' }, otp: { current: 'REDACTED' }, cvv: { check: 'REDACTED' }, token: { expires_in: 3600, value: 'REDACTED' } });
  const r = u.hent('netRensUrl');
  for (const url of [`https://a.dk/#/products;id=3?code=${S}`, `https://a.dk/#returnTo=dashboard?invite_token=${S}`, `https://a.dk/#/oauth/provider=google?code=${S}`,
    `https://a.dk/?next=dash?token=${S}`, `https://a.dk/?next=%3Fcode%3D${S}`, `https://a.dk/?next=%2Fcb%23access_token%3D${S}`]) assert.ok(!r(url).includes(S), `${url} -> ${r(url)}`);
  for (const navn of ['magic_link_code', 'invite_link_code', 'reset_link_code', 'mfa_setup_code', 'auth_qr_code', 'login_link_code', 'recovery_key_code', 'auth_grant_code']) {
    assert.ok(!J({ [navn]: S }).includes(S) && !r(`https://a.dk/?${navn}=${S}`).includes(S), `${navn} slap igennem`);
  }
  assert.deepEqual(JSON.parse(J({ email_status_code: 550, device_error_code: 'E7', auth_error_code: 'MFA_REQUIRED', country_code: 'DK' })), { email_status_code: 550, device_error_code: 'E7', auth_error_code: 'MFA_REQUIRED', country_code: 'DK' });
  // Tal under flertal og versionsled af kode-navne - men et antal tokens er et antal.
  assert.deepEqual(JSON.parse(J({ backup_codes: [48291023], recovery_codes: [11112222], otps: [482910], ssn_v2: 123456789, total_tokens: 46, prompt_tokens: 12 })),
    { backup_codes: ['REDACTED'], recovery_codes: ['REDACTED'], otps: ['REDACTED'], ssn_v2: 'REDACTED', total_tokens: 46, prompt_tokens: 12 });
});

test('#134 r6 H1-H5: det, der skal kunne laeses, kan laeses', () => {
  const { u } = sele();
  const J = (o, status) => u.hent('netRensTekst')(JSON.stringify(o), 'application/json', status).tekst;
  // H1: Djangos form.errors.get_json_data() og DRF's get_full_details() - et objekt i en liste.
  assert.match(J({ password: [{ message: 'This password is too common.', code: 'password_too_common' }] }, 400), /This password is too common\./);
  assert.ok(!J({ password: [{ input: 'correct horse battery staple', message: 'too weak' }] }, 400).includes('correct horse'), 'et ekko i et listeobjekt blev vist');
  // H2: en tekst direkte under navnet, der naevner navnets eget ord - men ikke en adgangsfrase.
  assert.equal(J({ password: "Password fields didn't match." }, 400), '{"password":"Password fields didn\'t match."}');
  assert.equal(J({ token: 'Token has expired' }, 401), '{"token":"Token has expired"}');
  assert.equal(J({ password: 'correct horse battery staple' }, 422), '{"password":"REDACTED"}');
  assert.equal(J({ password: 'Password fields didn\'t match.' }, 200), '{"password":"REDACTED"}', 'uden fejlstatus blev en tekst under password vist');
  // H3: et gennemgaaet objekt viser grunden til fejlen og betalingens udfald.
  assert.deepEqual(JSON.parse(J({ auth: { error: 'invalid_grant', error_description: 'The refresh token is invalid or expired.', error_uri: 'https://x.dk/help', error_code: 'MFA_REQUIRED', attempts_left: 2 } }, 400)),
    { auth: { error: 'invalid_grant', error_description: 'The refresh token is invalid or expired.', error_uri: 'https://x.dk/help', error_code: 'MFA_REQUIRED', attempts_left: 2 } });
  assert.deepEqual(JSON.parse(J({ authorization: { status: 'declined', decline_code: 'insufficient_funds', amount: 1000, currency: 'dkk', network_status: 'declined_by_network', bin: '424242', exp_month: 12, exp_year: 2030, brand: 'visa', bank: 'TEST BANK', last4: '4242' } })),
    { authorization: { status: 'declined', decline_code: 'insufficient_funds', amount: 1000, currency: 'dkk', network_status: 'declined_by_network', bin: '424242', exp_month: 12, exp_year: 2030, brand: 'visa', bank: 'TEST BANK', last4: '4242' } });
  assert.deepEqual(JSON.parse(J({ session: { locale: 'da', idle_minutes: 30, redirect_url: 'https://x.dk/start?code=S3CR3T', cart: { count: 2, price: 99 } } })),
    { session: { locale: 'da', idle_minutes: 30, redirect_url: 'https://x.dk/start?code=REDACTED', cart: { count: 2, price: 99 } } });
  assert.equal(J({ auth: { header: 'opak-vaerdi-123456' } }), '{"auth":{"header":"REDACTED"}}', 'et header-felt i et gennemgaaet objekt blev vist');
  // H4: diagrammer - en overskrift er ikke et felt-navn.
  assert.deepEqual(JSON.parse(J({ series: [{ name: 'Sessions', data: [120, 340] }], datasets: [{ label: 'Tokens used', data: [1200, 3400] }] })),
    { series: [{ name: 'Sessions', data: [120, 340] }], datasets: [{ label: 'Tokens used', data: [1200, 3400] }] });
  assert.ok(!J({ errors: [{ instancePath: '/password', message: 'too short', data: 'hunter2' }] }, 400).includes('hunter2'), 'ajv-ekkoet slap igennem');
  // H5: GitHub-issues med labels.
  assert.match(J({ labels: [{ name: 'auth' }], body: 'Clicking Sign in does nothing since v2.' }), /Clicking Sign in does nothing/);
  // P2: Stripe's felt-navn og Springs koder kan laeses.
  assert.match(J({ error: { type: 'card_error', code: 'incorrect_cvc', param: 'cvc', message: 'Your card\'s security code is incorrect.' } }, 402), /"param":"cvc"/);
  assert.deepEqual(JSON.parse(J({ errors: [{ codes: ['Size.userDto.password', 'Size'], field: 'password', rejectedValue: 'hunter2' }] }, 400)), { errors: [{ codes: ['Size.userDto.password', 'Size'], field: 'password', rejectedValue: 'REDACTED' }] });
});

test('#134 r6 H6-H7+W2+P4: tekst i JSON, uaendrede kroppe gives som de var, og relative adresser', () => {
  const { u } = sele();
  const t = (tekst, mime, status) => u.hent('netRensTekst')(tekst, mime, status).tekst;
  const J = (o, status) => t(JSON.stringify(o), 'application/json', status);
  assert.deepEqual(JSON.parse(J({ a: 'Fortune Cookie: chocolate chip, 12 pcs', b: 'Cookie: we use small text files to remember you', c: 'Use `API_KEY=your-key` in .env' })),
    { a: 'Fortune Cookie: chocolate chip, 12 pcs', b: 'Cookie: we use small text files to remember you', c: 'Use `API_KEY=REDACTED` in .env' });
  assert.equal(J({ q: '/search?q=' + 'x'.repeat(2500) }).length, JSON.stringify({ q: '/search?q=' + 'x'.repeat(2500) }).length, 'en relativ adresse i en krop blev afkortet');
  // W2: intet skjult -> den oprindelige tekst, med store tal og formatering.
  const raa = '{\n  "id": 1234567890123456789,\n  "navn": "Ib",\n  "navn": "Bo"\n}';
  assert.equal(t(raa, 'application/json'), raa, 'en krop uden hemmeligheder blev skrevet om');
  assert.equal(t('{"id":1}\n{"id":2}', 'application/x-ndjson'), '{"id":1}\n{"id":2}');
  assert.equal(t('{"id": 1234567890123456789, "token": "S3CR3T"}', 'application/json'), '{"id":1234567890123456800,"token":"REDACTED"}', 'en renset krop skal skrives om');
  // P4: relative adresser uden skraastreg og «/cb?code=» i fri tekst.
  for (const s of ['cb?code=S3CR3Tkode', './cb?code=S3CR3Tkode', 'auth/callback?code=S3CR3Tkode', '?code=S3CR3Tkode']) assert.ok(!J({ next: s }).includes('S3CR3T'), `${s} -> ${J({ next: s })}`);
  assert.equal(t('Redirecting to /cb?code=S3CR3Tkode&x=1', 'text/plain'), 'Redirecting to /cb?code=REDACTED&x=1');
  assert.equal(t('error code=E42 in module', 'text/plain'), 'error code=E42 in module', 'code= uden for en adresse blev skjult');
});

test('#134 r6: de overlevende mutanter fra femte review - hver med det input, der skiller dem ud', () => {
  const { u } = sele();
  const t = (tekst, mime, status) => u.hent('netRensTekst')(tekst, mime, status).tekst;
  const J = (o, status) => t(JSON.stringify(o), 'application/json', status);
  const H = 'S3CR3Tvaerdi9';
  for (const [navn, ud] of [
    ['V5 et ekko i et skjult objekt', J({ error: { password: { old: 'correct horse battery staple' } } }, 400)],
    ['V6 value-tal', J({ token: { value: 482910 } })],
    ['V7 en kort tekst', J({ note: 'pwd=hunter2' })],
    ['V8 cookie midt i en tekst', J({ note: `got Cookie: a=${H}; b=${H}` })],
    ['V9 &quot; uden anfoerselstegn', t(`<div data-page={&quot;token&quot;:&quot;${H}&quot;}>`, 'text/html')],
    ['V10 relativ adresse med ?', J({ next: `?code=${H}` })],
    ['V12 cookie=', t(`<pre>cookie=a=${H}; b=${H}</pre>`, 'text/html', 500)],
    ['V14 JSON:API source.parameter', J({ errors: [{ source: { parameter: 'password' }, meta: { value: 'correct horse battery staple' } }] }, 400)],
    ['V15 valibot path med name', J({ issues: [{ input: 'correct horse battery staple', path: [{ name: 'password' }] }] }, 400)],
    ['V18 pass_word som ét ord', J({ pass_word: H })],
  ]) assert.ok(!ud.includes(H) && !ud.includes('hunter2') && !ud.includes('correct horse'), `${navn}: ${ud}`);
  // Og det, der skal blive staaende: rolle og omfang, issued/last-tider, user/profile, beskeder i et gennemgaaet objekt.
  assert.deepEqual(JSON.parse(J({ session: { role: 'admin', scope: 'read', issued_at: 1, last_seen: 2, message: 'Session expired', profile: { name: 'Ib' }, account: { plan: 'pro' } } })),
    { session: { role: 'admin', scope: 'read', issued_at: 1, last_seen: 2, message: 'Session expired', profile: { name: 'Ib' }, account: { plan: 'pro' } } });
});

test('#134 r6 W1+W3+V21-V24: wait_for_network - binaert, for stort, status med, 5000 tegn EFTER rensningen, og fejlvejen renser adressen', async () => {
  const kald = (svar) => {
    const u = indlaesUdvidelse({ svar: {
      'debugger.attach': undefined, 'debugger.getTargets': [{ tabId: 1, attached: true }],
      'tabs.get': { id: 1, url: 'https://x.dk/', title: 'x', windowId: 1, active: true }, 'tabs.query': [{ id: 1, url: 'https://x.dk/', windowId: 1, active: true }],
      'debugger.sendCommand': (_m, metode) => { if (metode === 'Network.getResponseBody') { if (svar instanceof Error) throw svar; return svar; } return {}; },
    } });
    u.hent('sessions').set(9876, { tabIds: new Set([1]), activeTabId: 1, groupId: 1, label: 't', color: 'blue' });
    return u;
  };
  const vent = async (u, status = 200, url = 'https://x.dk/api/login?token=S3CR3Turl') => {
    const p = u.hent('dispatch')(9876, 'wait_for_network', { url_pattern: '/api/login', timeout: 3000 });
    for (let i = 0; i < 100 && !u.hent('netVenter').has(1); i++) await new Promise((r) => setTimeout(r, 10));
    await u.fyr('debugger.onEvent', { tabId: 1 }, 'Network.responseReceived', { requestId: 'r1', response: { url, status, mimeType: 'application/json' } });
    return ren(await p);
  };
  const bin = await vent(kald({ body: Buffer.from('{"access_token":"S3CR3T"}').toString('base64'), base64Encoded: true }));
  assert.equal(bin.body, null, 'et binaert svar kom raat ud');
  assert.match(bin.body_note, /Binary content \(\d+ base64 characters\), not shown/);
  const stor = await vent(kald({ body: '{"a":"' + 'x'.repeat(400001) + '"}', base64Encoded: false }));
  assert.equal(stor.body, null);
  assert.match(stor.body_note, /more than this tool reads \(400000\)/);
  const fejl = await vent(kald({ body: '{"password":["This password is too short."],"x":"' + 'y'.repeat(6000) + '"}', base64Encoded: false }), 400);
  assert.match(fejl.body, /This password is too short\./, 'statussen fulgte ikke med til rensningen');
  assert.equal(fejl.body.length, 5000, 'svaret blev ikke afkortet til 5000 tegn');
  const langToken = await vent(kald({ body: '{"x":"' + 'y'.repeat(4990) + '","token":"S3CR3Tsent"}', base64Encoded: false }));
  assert.ok(!langToken.body.includes('S3CR3T'), 'der blev afkortet FOER rensningen');
  const ingenKrop = await vent(kald(new Error('No resource with given identifier found')));
  assert.equal(ingenKrop.url, 'https://x.dk/api/login?token=REDACTED', 'fejlvejen gav den raa adresse');
  const beskrivelse = (await import('../mcp-server/tools.js')).TOOLS.find((x) => x.name === 'browser_wait_for_network').description;
  assert.match(beskrivelse, /a binary body or one over 400,000 characters is not shown/);
});

test('#134 r6 mutanter: indlejrede, kodede adresser i Location, Link og JSON; en overskrift ved siden af en vaerdi; stop under start', async () => {
  const { u } = sele();
  const S = 'S3CR3Tindlejret';
  const indlejret = '/cb?next=' + encodeURIComponent('/x?token=' + S);   // kun adresse-reglen afkoder parametrene
  const h = ren(u.hent('netRensHeaders')({ Location: indlejret, Link: `<${indlejret}>; rel="next"` }));
  assert.ok(!h.Location.includes(S), `Location: ${h.Location}`);
  assert.ok(!h.Link.includes(S), `Link: ${h.Link}`);
  const J = (o) => u.hent('netRensTekst')(JSON.stringify(o), 'application/json').tekst;
  assert.ok(!J({ next: indlejret }).includes(S), J({ next: indlejret }));
  // En overskrift med mellemrum er ikke et felt-navn: vaerdien ved siden af vises.
  assert.equal(J({ label: 'Tokens used', value: 1200 }), '{"label":"Tokens used","value":1200}');
  // Stoppes optagelsen, mens den venter paa Chrome, slukkes Network igen.
  // Stoppet kommer, mens start venter paa DEBUGGEREN (femte review, maalt): stoppets slukning sendes foer startens taending, saa
  // kun startens egen slukning bagefter efterlader Network slukket.
  const kald = [];
  let slip, koblet = false;
  const v = indlaesUdvidelse({ svar: { 'debugger.attach': () => new Promise((ok) => { slip = () => { koblet = true; ok(); }; }),
    'debugger.getTargets': () => [{ tabId: 7, attached: koblet }],
    'debugger.sendCommand': (_m, metode) => { if (metode.startsWith('Network.')) kald.push(metode); return {}; } } });
  const start = v.hent('netStart')(7, 'S');
  for (let i = 0; i < 100 && !slip; i++) await new Promise((r) => setTimeout(r, 10));
  await v.hent('netStop')(7, 'S');
  slip();
  assert.equal(ren(await start).error, 'not-capturing');
  assert.equal(kald.at(-1), 'Network.disable', `Network blev staaende taendt, da optagelsen blev stoppet under start: ${kald.join(' → ')}`);
});
