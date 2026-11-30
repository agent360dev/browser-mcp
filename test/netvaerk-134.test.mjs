/**
 * #134 (1.35): browser_network - optag en fanes kald og laes dem, renset.
 * Oensket af arasmileska 27/11-2026. Proeverne koerer de AEGTE funktioner fra background.js i udvidelses-selen:
 * rensningen (adresser, headere, JSON, formularer), lytteren (ringbuffer, omdirigering, fejl), laesningen (filtre, kroppe)
 * og livscyklussen (start, stop, afbrydelse, lukket fane, wait_for_network ved siden af).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';

const bg = readFileSync(new URL('../extension/background.js', import.meta.url), 'utf8');
const ren = (x) => JSON.parse(JSON.stringify(x));   // objekter fra selens VM har en anden prototype
const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';

function sele({ body = { body: '{"ok":true}', base64Encoded: false }, bodyFejl = null } = {}) {
  const kald = [];
  const u = indlaesUdvidelse({ svar: {
    'debugger.attach': undefined,
    'debugger.getTargets': [7, 8, 9, 10, 11].map((tabId) => ({ tabId, attached: true })),
    'debugger.sendCommand': (_m, metode, p) => {
      kald.push([metode, p]);
      if (metode === 'Network.getResponseBody') { if (bodyFejl) throw new Error(bodyFejl); return body; }
      return {};
    },
  } });
  const send = (metode, p, tabId = 7) => u.hent('netLytter')({ tabId }, metode, p);
  const kaldEt = (rid, url, ekstra = {}) => {
    send('Network.requestWillBeSent', { requestId: rid, type: ekstra.type || 'XHR', request: { url, method: ekstra.method || 'GET', headers: ekstra.headers || {}, postData: ekstra.postData } });
    if (ekstra.status !== null) send('Network.responseReceived', { requestId: rid, response: { status: ekstra.status ?? 200, mimeType: ekstra.mime || 'application/json', headers: ekstra.resHeaders || {} } });
    if (ekstra.fejl) send('Network.loadingFailed', { requestId: rid, errorText: ekstra.fejl });
    else if (ekstra.status !== null) send('Network.loadingFinished', { requestId: rid, encodedDataLength: 123 });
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
  assert.equal(l.bodies[0].request_body, 'email=a%40b.dk&password=REDACTED');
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
  assert.match(blok, /if \(!netAktiv\(tab\.id\)\) await cdpSend\(tab\.id, 'Network\.disable', \{\}\);/, 'wait_for_network slukker Network-domaenet midt i en optagelse');
});

test('#134: vaerktoejet er sessionens egen fane, kender kun start/read/stop, og serveren kender det', async () => {
  const i = bg.indexOf("case 'network'");
  const blok = bg.slice(i, bg.indexOf("case 'fetch'", i));
  assert.match(blok, /const tab = await getSessionTab\(port\);/, 'optagelsen er ikke bundet til sessionens egen fane');
  assert.match(blok, /error: 'invalid-action'/);
  const tools = (await import('../mcp-server/tools.js')).TOOLS;
  const t = tools.find((x) => x.name === 'browser_network');
  assert.ok(t, 'browser_network mangler i tools.js');
  assert.deepEqual(t.inputSchema.properties.action.enum, ['start', 'read', 'stop']);
  assert.match(t.description, /REDACTED/, 'beskrivelsen siger ikke, at svaret er renset');
  assert.match(t.description, /a secret under another name is not caught/, 'beskrivelsen lover mere, end rensningen holder');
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

test('#134 review 3: en stor JSON-krop beholder navne-rensningen, og en kaempe krop gemmes slet ikke', async () => {
  const { u, kaldEt } = sele();
  await u.hent('netStart')(7, 9876);
  kaldEt('r1', 'https://x.dk/api/profil', { method: 'POST', postData: JSON.stringify({ password: 'hunter2', avatar: 'A'.repeat(45000) }), headers: { 'Content-Type': 'application/json' } });
  kaldEt('r2', 'https://x.dk/api/stor', { method: 'POST', postData: JSON.stringify({ password: 'hunter3', blob: 'B'.repeat(210000) }) });
  // Kun en HEL laesning af JSON'en ved, at «access» ligger under «tokens»: afkortes kroppen foerst, slipper vaerdien igennem.
  kaldEt('r3', 'https://x.dk/api/noegler', { method: 'POST', postData: JSON.stringify({ tokens: { access: 'hunterDYB' }, avatar: 'A'.repeat(45000) }), headers: { 'Content-Type': 'application/json' } });
  assert.match(ren(await u.hent('netLaes')(7, { include_body: [3] })).bodies[0].request_body, /^\{"tokens":\{"access":"REDACTED"\}/, 'kroppen blev afkortet foer rensningen');
  const l = ren(await u.hent('netLaes')(7, { include_body: [1, 2] }));
  assert.match(l.bodies[0].request_body, /^\{"password":"REDACTED","avatar":"A+/, 'en stor krop mistede navne-rensningen');
  assert.ok(l.bodies[0].request_body_cut > 0, 'den store krop blev ikke afkortet');
  assert.equal(l.bodies[1].request_body, undefined);
  assert.match(l.bodies[1].request_body_note, /was not kept/);
  assert.ok(!JSON.stringify(l).includes('hunter'), 'en adgangskode fra en stor krop stod i svaret');
});

test('#134 review 4: multipart pr. felt, JSON i en streng, XSSI-praefiks, linjer af JSON og GraphQL-literaler', () => {
  const { u } = sele();
  const t = u.hent('netRensTekst');
  const mp = '--X\r\nContent-Disposition: form-data; name="email"\r\n\r\na@b.dk\r\n--X\r\nContent-Disposition: form-data; name="password"\r\n\r\nhunter2\r\n--X\r\n' +
    'Content-Disposition: form-data; name="foto"; filename="a.png"\r\nContent-Type: image/png\r\n\r\nPNGDATA1234\r\n--X--\r\n';
  const ud = ren(t(mp, 'multipart/form-data; boundary=X')).tekst;
  assert.ok(ud.includes('a@b.dk') && ud.includes('name="password"\r\n\r\nREDACTED') && !ud.includes('hunter2'), `multipart-feltet slap igennem: ${ud}`);
  assert.ok(ud.includes('[file content not shown, 11 characters]') && !ud.includes('PNGDATA'), 'en fils indhold blev vist');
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
  for (const id of [8, 9, 10]) await u.hent('netStart')(id, 9876);
  const femte = ren(await u.hent('netStart')(11, 9876));
  assert.equal(femte.error, 'too-many-captures', 'der er intet loft paa samtidige optagelser');
});

test('#134 review 9-10: filtret ser kun den rensede adresse, og read/stop virker paa en chrome://-fane', async () => {
  const { u, kaldEt } = sele();
  await u.hent('netStart')(7, 9876);
  kaldEt('r1', 'https://x.dk/api?token=abcHEMMELIG', {});
  assert.equal(ren(await u.hent('netLaes')(7, { url_contains: 'token=abc' }, 9876)).matched, 0, 'filtret kan bruges til at gaette en skjult vaerdi');
  assert.equal(ren(await u.hent('netLaes')(7, { url_contains: 'token=REDACTED' }, 9876)).matched, 1);
  const i = bg.indexOf("case 'network'");
  const blok = bg.slice(i, bg.indexOf("case 'fetch'", i));
  assert.ok(blok.indexOf("throw new Error('Cannot interact with chrome:// pages')") > blok.indexOf("if (handling === 'start') {"), 'chrome://-tjekket staar foran start og rammer saa ogsaa read og stop');
  assert.ok(blok.indexOf("if (handling === 'read')") > blok.indexOf("throw new Error('Cannot interact with chrome:// pages')"));
});

test('#134 review: intet raat ligger i hukommelsen, og reserven peger ikke paa et urenset vaerktoej', async () => {
  const { u, send } = sele();
  await u.hent('netStart')(7, 9876);
  send('Network.requestWillBeSent', { requestId: 'r', type: 'XHR', request: { url: 'https://x.dk/a?token=RAAHEMMELIG', method: 'POST',
    headers: { Authorization: 'Bearer RAAHEMMELIG2', 'Content-Type': 'application/json' }, postData: '{"password":"RAAHEMMELIG3"}' } });
  const raa = JSON.stringify([...u.hent('netOptagelser')].map(([, o]) => o.poster));
  assert.ok(!/RAAHEMMELIG/.test(raa), `en raa hemmelighed ligger i optagelsens hukommelse: ${raa.slice(0, 200)}`);
  const srv = readFileSync(new URL('../mcp-server/index.js', import.meta.url), 'utf8');
  assert.ok(!/network: 'use `browser_wait_for_network`/.test(srv), 'reserven sender brugere med en aeldre udvidelse til et vaerktoej, der ikke renser');
});
