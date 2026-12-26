/**
 * 1.37 (row 2.5a), round 4: browser_snapshot hands out nothing that the extension's network reader hides - by construction, not by a list of shapes.
 *
 * Round 3 gave the map the reader's five SHAPES (a key, a JWT, a Bearer header, user:password@, a reset token in a path). The reader also hides by NAME
 * (SECRET_KEY=…, password: …, "access_token":"…", Cookie: …, ?token= in an address, ;jsessionid=, Token …), and the map handed those out. Round 4 hands every
 * value, name, address and selector the map keeps to the reader itself (snapshotEfterpas in background.js), so the class cannot open again without the
 * reader being blind too. What is held here (each can go red; test/browser-snapshot.test.mjs holds the rest of the tool):
 *  - P1 parity: the 16 strings the review (Opus, round 3) found, and a ;jsessionid link, put where the map hands out text (a field with a neutral label, a
 *    textarea, a button, an aria-label, a link text, an address): the answer carries no trace of what the reader hides;
 *  - what the reader leaves alone is still shown, with its name (the ordinary pages of the review's brug3 probe): «Basic subscription (49 kr/md)», the two
 *    «Remove Basic …» buttons of a cart, a quantity, a bio, a message, a room (P2);
 *  - P2: the Bearer/Basic/Negotiate/NTLM shape needs a token (a digit or one of + / = _ ~, or 16 characters or more) after the word, in the reader and in the map;
 *  - P3: a password in an address with an empty user (redis://:kode@host) is found by the shape, also when the @ stands beyond the cut of a name or a value;
 *  - the lines of a value: a YAML or .env editor is read line by line, as the reader reads it;
 *  - cost: a text the second look cannot afford is not handed out, and the whole second look costs a fraction of a second for 200 elements.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { ROD, indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';
import { lavHarness } from './hjaelp/hemmelig-sele.mjs';
import { lavSide } from './hjaelp/snapshot-dom.mjs';

const KILDE = readFileSync(join(ROD, 'extension/background.js'), 'utf8');

function lav(side) {
  const h = lavHarness({ rig: true });
  Object.assign(h.u.ctx, side.globaler());
  return h;
}
const kort = async (side, params = {}) => { const h = lav(side); return { svar: await h.send('snapshot', params), h }; };
const dyb = (side, s) => {   // the lookup browser_click makes for a CSS selector
  const find = (r) => { const e = r.querySelector(s); if (e) return e; for (const n of r.querySelectorAll('*')) if (n.shadowRoot) { const f = find(n.shadowRoot); if (f) return f; } return null; };
  return find(side.document);
};
const huset = () => indlaesUdvidelse().hent('netRensFritekst');   // the network reader (background.js): the measure of what must not be handed out
const ADRESSE = /^[a-z][a-z0-9+.-]*:\/\//i;
const cpu = (f) => { const c0 = process.cpuUsage(); const x = f(); const c = process.cpuUsage(c0); return [x, (c.user + c.system) / 1000]; };

// ── P1: parity ────────────────────────────────────────────────────────────────────────────────────────────────────────────

// [what it is, the text, the part of it that must not come out]: the 16 strings of the round 3 review (probe-paritet), each of which the network reader hides.
const SAGER = [
  ['DRF «Token …» (an Authorization header shown after «show»)', 'Token 9944b09199c62bcf9418ad846dd0e4bbdfc6ee4b', '9944b09199c62bcf9418'],
  ['webhook address with ?token=', 'https://hooks.example.com/notify?token=8f14e45fceea167a5a36', '8f14e45fceea167a5a36'],
  ['calendar feed with ?key= (an iCal subscription)', 'https://calendar.example.com/feed.ics?key=a1b2c3d4e5f6g7h8i9', 'a1b2c3d4e5f6g7h8i9'],
  ['OAuth callback with ?code=', 'https://app.example.com/callback?code=4%2F0AY0eg7abcdEFGH1234&state=xyz', '0AY0eg7abcdEFGH1234'],
  ['implicit flow #access_token=', 'https://app.example.com/cb#access_token=abcdEFGH12345678xyz&token_type=bearer', 'abcdEFGH12345678xyz'],
  ['GCS signed download (X-Goog-Signature)', 'https://storage.googleapis.com/b/report.pdf?X-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Signature=5f2a9c0e1b7d3e8f', '5f2a9c0e1b7d3e8f'],
  ['redis with an empty user (redis://:kode@)', 'redis://:R3disPw88xyz@cache.internal:6379', 'R3disPw88xyz'],
  ['postgres with ?password=', 'postgresql://app@db.internal/app?password=Hunter2SecretPw', 'Hunter2SecretPw'],
  ['.env: SECRET_KEY= (Django)', 'SECRET_KEY=django-insecure-8f14e45fceea167a5a36', '8f14e45fceea167a5a36'],
  ['.env: JWT_SECRET= first, DATABASE_URL without a password', 'JWT_SECRET=supersecretvalue123\nDATABASE_URL=postgresql://db.internal/app', 'supersecretvalue123'],
  ['YAML: password: …', 'password: Hunter2isMyPw', 'Hunter2isMyPw'],
  ['JSON answer with access_token', '{"access_token":"abc123def456ghi789","token_type":"bearer","expires_in":3600}', 'abc123def456ghi789'],
  ['cookie line (an HTTP client in the browser)', 'Cookie: sessionid=abc123def456ghi; csrftoken=xyz987', 'abc123def456ghi'],
  ['api_key = "…" in code', 'api_key = "a1b2c3d4e5f6g7h8"', 'a1b2c3d4e5f6g7h8'],
  ['link text in a mail: /reset?token=', 'https://app.example.com/reset?token=8f14e45fceea167a5a36', '8f14e45fceea167a5a36'],
  ['a user in an address with no password', 'https://anna@example.com/profile', 'anna@'],
  // beyond the 16: a path parameter, a header, a YAML that has the secret on a later line (the reader reads line by line)
  ['a path parameter (;jsessionid=) in an address', 'https://shop.example.com/cart;jsessionid=8F14E45FCEEA167A5A36DEDD4BEA2543', '8F14E45FCEEA167A5A36'],
  ['YAML with the password on the second line (a value only: no name is made of several lines)', 'username: anna\npassword: Hunter2isMyPw', 'Hunter2isMyPw', true],
];

test('P1 parity: what the network reader hides, the map does not hand out - in a field, a textarea, a button, an aria-label (name and selector), a link text and an address', async () => {
  const net = huset();
  const m = lavSide();
  const rakke = [];   // the order the elements are made in is the order of the answer
  for (const [hvad, streng, spor, kunVaerdi] of SAGER) {
    const ren = net(streng);
    assert.ok(ren !== streng && !ren.includes(spor), `${hvad}: the network reader does not hide it, so the case proves nothing: ${ren}`);
    const felt = m.el('input', { attrs: { type: 'text', readonly: '' }, readOnly: true, vaerdi: streng });
    m.label(felt, 'Reference'); rakke.push([hvad, 'felt', spor]);
    const omraade = m.el('textarea', { vaerdi: streng, tekst: streng });
    m.label(omraade, 'Notes'); rakke.push([hvad, 'omraade', spor]);
    if (kunVaerdi) continue;
    m.el('button', { tekst: streng }); rakke.push([hvad, 'knap', spor]);
    m.el('button', { attrs: { 'aria-label': streng }, tekst: '⧉' }); rakke.push([hvad, 'arialabel', spor]);
    m.el('a', { attrs: { href: '/x' }, tekst: streng }); rakke.push([hvad, 'linktekst', spor]);
    if (ADRESSE.test(streng)) { m.el('a', { attrs: { href: streng }, tekst: 'Open' }); rakke.push([hvad, 'adresse', spor]); }
  }
  const { svar } = await kort(m);
  assert.equal(svar.elements.length, rakke.length, 'every place is listed once');
  const laek = [];
  svar.elements.forEach((e, i) => {
    const [hvad, sted, spor] = rakke[i];
    if (JSON.stringify(e).includes(spor)) laek.push(`${hvad} · ${sted}: ${JSON.stringify(e).slice(0, 240)}`);
    if ((sted === 'felt' || sted === 'omraade') && !(e.sensitive === true && !('value' in e))) laek.push(`${hvad} · ${sted}: the value is not marked sensitive`);
  });
  assert.deepEqual(laek, [], 'the answer carries what the network reader hides');
  assert.ok(!JSON.stringify(svar).includes('"raa"'), 'the text with line breaks is never part of the answer');
  assert.ok(svar.elements.every((e) => !('raa' in e)));
});

test('S3: the isolated name pass masks sensitive assignments in link and button text', () => {
  const page = lavSide();
  page.el('a', { attrs: { href: '/details' }, tekst: 'SECRET_KEY=sample-value' });
  page.el('button', { tekst: 'SECRET_KEY=sample-value' });
  page.el('button', { tekst: 'ORDER_STATUS=ready' });
  const h = lav(page);
  const { elementer } = vm.runInContext(
    'snapshotSide(200, null, NOEGLERI_FOELSOM.source, NOEGLERI_AUTOCOMPLETE.source, SNAPSHOT_FOELSOM_EKSTRA.source, SNAPSHOT_NOEGLEFORMER)', h.u.ctx);
  assert.deepEqual(Array.from(elementer, (element) => element.name), [
    'SECRET_KEY=REDACTED', 'SECRET_KEY=REDACTED', 'ORDER_STATUS=ready',
  ]);
});

test('P1 parts: a value becomes sensitive, a name gets the reader\'s own text, an address is dropped and a selector is null and counted - the others are left alone', async () => {
  const m = lavSide();
  const felt = m.el('input', { attrs: { type: 'text', readonly: '' }, readOnly: true, vaerdi: 'SECRET_KEY=django-insecure-8f14e45fceea167a5a36' });
  m.label(felt, 'Reference');
  m.el('button', { attrs: { 'aria-label': 'SECRET_KEY=django-insecure-8f14e45fceea167a5a36' }, tekst: 'Copy', k: 'kopi' });
  m.el('a', { attrs: { href: '/cart;jsessionid=8F14E45FCEEA167A5A36DEDD4BEA2543' }, tekst: 'Cart', k: 'kurv' });
  m.el('a', { attrs: { href: '/pricing' }, tekst: 'Pricing', k: 'pris' });
  m.el('button', { attrs: { 'data-testid': 'Token 9944b09199c62bcf9418ad846dd0e4bbdfc6ee4b' }, tekst: 'Show', k: 'vis' });
  const { svar } = await kort(m);
  const [fe, kopi, kurv, pris, vis] = svar.elements;
  assert.equal(fe.sensitive, true); assert.ok(!('value' in fe));
  assert.equal(kopi.name, 'SECRET_KEY=REDACTED', 'the name is what the reader makes of it');   // an aria-label is the name, whatever else is on the button
  assert.equal(kopi.selector, null, 'a selector with a value the reader hides in its quotes is not handed out');
  assert.ok(!('href' in kurv), 'an address the reader changes is dropped');
  assert.match(kurv.selector, / > /, 'a link with a path parameter in its address has the path of the element as its selector, not null');
  assert.equal(dyb(m, kurv.selector).k, 'kurv');
  assert.equal(pris.href, 'https://x.example/pricing'); assert.equal(pris.selector, 'a[href="/pricing"]');
  // 9.5b round 2 (F4): the page function itself no longer builds a selector from an attribute that holds a word with the shape of a key («Token <40 characters>»), so the second
  // look has nothing to null here: the selector is the path of the element, it carries none of the token, and it still reaches the button.
  assert.ok(vis.selector && / > /.test(vis.selector) && !vis.selector.includes('9944b09199'), 'Token … in a test id: the selector is not the test id');
  assert.equal(dyb(m, vis.selector).k, 'vis');
  assert.equal(vis.name, 'Show');
  assert.equal(svar.no_selector, 1, 'the nulled selector (the one the reader hides in its quotes) is counted');
});

test('P1 selector: a text in quotes is tried by itself, and a selector the page function could not single out stays what it was', async () => {
  const m = lavSide();
  m.el('input', { attrs: { type: 'text', 'aria-label': 'api_key = "a1b2c3d4e5f6g7h8"' }, vaerdi: 'x', k: 'a' });
  m.el('input', { attrs: { type: 'text', name: 'password: Hunter2isMyPw' }, vaerdi: 'y', k: 'b' });
  m.el('input', { attrs: { type: 'text', name: 'q', 'aria-label': 'Search' }, vaerdi: 'z', k: 'c' });
  const { svar } = await kort(m);
  const [a, b, c] = svar.elements;
  assert.equal(a.selector, null); assert.equal(b.selector, null);
  assert.equal(c.selector, 'input[name="q"]', 'an ordinary selector is left alone');
  assert.ok(!JSON.stringify(svar).includes('Hunter2isMyPw') && !JSON.stringify(svar).includes('a1b2c3d4e5f6g7h8'), JSON.stringify(svar));
});

// ── the lines of a value ──────────────────────────────────────────────────────────────────────────────────────────────────

test('lines: a YAML or .env editor is read line by line, as the reader reads it; a text with line breaks that holds nothing is shown on one line', async () => {
  const m = lavSide();
  const yaml = m.el('textarea', { vaerdi: 'host: db.internal\nuser: anna\npassword: Hunter2isMyPw\nport: 5432', k: 'yaml' }); m.label(yaml, 'Configuration');
  const env = m.el('textarea', { vaerdi: 'APP_NAME=shop\nSECRET_KEY=django-insecure-8f14e45fceea167a5a36', k: 'env' }); m.label(env, 'Settings');
  const json = m.el('textarea', { vaerdi: '{\n  "user": "anna",\n  "password": "Hunter2isMyPw"\n}', k: 'json' }); m.label(json, 'Payload');
  const adresse = m.el('textarea', { vaerdi: 'Vesterbrogade 1\n1620 København V\nDenmark', k: 'adresse' }); m.label(adresse, 'Delivery address');
  const { svar } = await kort(m);
  const tekst = JSON.stringify(svar);
  for (const spor of ['Hunter2isMyPw', '8f14e45fceea167a5a36']) assert.ok(!tekst.includes(spor), `«${spor}» stands in the answer: ${tekst}`);
  const [y, e, j, a] = svar.elements;
  for (const x of [y, e, j]) { assert.equal(x.sensitive, true, JSON.stringify(x)); assert.ok(!('value' in x)); }
  assert.equal(a.value, 'Vesterbrogade 1 1620 København V Denmark');
  assert.ok(!('sensitive' in a));
  assert.ok(svar.elements.every((x) => !('raa' in x)), 'the text with line breaks is not part of the answer');
});

// ── P2: the Bearer shape ──────────────────────────────────────────────────────────────────────────────────────────────────

test('P2: Bearer, Basic, Negotiate and NTLM are hidden when a token follows (a digit or one of + / = _ ~, or 16 characters or more) - and a word of text after them is not a header', () => {
  const net = huset();
  const skjult = ['Authorization: Bearer 8f14e45fceea167a5a36dedd4bea2543c0ffee', 'Basic dXNlcjpwYXNzd29yZDEyMw==', 'Bearer abcdefgh12345678', 'Negotiate YIIB9gYGKwYBBQUCoIIB6jCCAeagDTALBgkqhkiG9w0BCQE=',
    'NTLM TlRMTVNTUAABAAAAB4IIAAAAAAAAAAAAAAAAAAAAAAA=', 'Bearer onlylettersinthistokenabcdefghij', 'Bearer abc_defghij', 'Basic Zm9vOmJhcg~~', 'bearer ABCDEFGH1', 'BASIC dXNlcjpwYXNzd29yZDEyMw'];
  for (const s of skjult) { const r = net(s); assert.ok(r !== s && /REDACTED/.test(r), `not hidden: ${s} -> ${r}`); }
  // «Basic internationalization» (20 letters) is hidden on purpose: a token of 16 or more letters cannot be told from a base64 string without digits
  const synlige = ['Basic subscription (49 kr/md)', 'Remove Basic headphones, black', 'Remove Basic membership (12 months)', 'Basic information', 'Edit basic information', 'Basic accommodation, shared bathroom',
    'Basic breakfast included', 'I run a small bakery and want basic bookkeeping automation.', 'Bearer of bad news', 'Negotiate terms and conditions', 'Hi, I want to cancel my basic membership before it renews.',
    'Quantity for Basic membership (12 months)', 'NTLM authentication', 'Basic T-shirt'];
  for (const s of synlige) assert.equal(net(s), s, `hidden: ${s}`);
});

test('P2: the shape is in the source of the network reader, so the map shares it: the same word gives the same answer in the page function\'s list', () => {
  const u = indlaesUdvidelse();
  const liste = vm.runInContext('SNAPSHOT_NOEGLEFORMER', u.ctx);
  const bearer = liste.map(([k, f]) => new RegExp(k, f)).find((re) => re.test('Bearer 8f14e45fceea167a5a36'));
  assert.ok(bearer, 'the list of shapes has no Bearer shape');
  assert.ok(!bearer.test('Basic subscription (49 kr/md)') && !bearer.test('Remove Basic headphones, black'));
  assert.equal(bearer.source, vm.runInContext('NET_BEARER.source', u.ctx), 'the map\'s Bearer shape is the reader\'s own');
});

// ── P3: a password in an address with an empty user ───────────────────────────────────────────────────────────────────────

test('P3: redis://:kode@host is a password in an address - found by the shape, also when the @ stands beyond the cut of a name (80) or a value (100)', async () => {
  const u = indlaesUdvidelse();
  const form = vm.runInContext('NET_BRUGER_KODE', u.ctx);
  assert.ok(form.test('redis://:R3disPw88xyz@cache.internal:6379'), 'an empty user');
  assert.ok(form.test('postgresql://postgres:Hunter2SecretPw@db.abc.internal:5432/railway'));
  assert.ok(!form.test('https://example.com:8080/path') && !form.test('see https://example.com: it is down') && !form.test('http://localhost:3000/a@b'));
  const lang = 'redis://:' + 'R3disPwXyz'.repeat(12) + '@cache.internal:6379';   // the @ stands after character 100
  const m = lavSide();
  const felt = m.el('input', { attrs: { type: 'text', readonly: '' }, readOnly: true, vaerdi: lang, k: 'felt' }); m.label(felt, 'Reference');
  m.el('button', { attrs: { 'aria-label': lang }, tekst: 'Copy', k: 'knap' });
  const { svar } = await kort(m);
  assert.ok(!JSON.stringify(svar).includes('R3disPwXyz'), JSON.stringify(svar));
  assert.equal(svar.elements[0].sensitive, true);
  assert.equal(svar.elements[1].name, 'Copy', 'the name of a button whose aria-label holds the address is its text');
});

// ── what the reader leaves alone is shown, with its name ──────────────────────────────────────────────────────────────────

test('P2 controls: ordinary pages keep their names and values - a price choice, the two «Remove Basic …» buttons of a cart, a quantity, a bio, a message, a room, a search', async () => {
  const m = lavSide();
  const lst = [];   // [element, role, name, value | undefined, href | undefined]
  let n = 0;
  const ny = (forae, tag, o, [rolle, navn, v, href], etiket) => {
    const e = m.el(tag, { ...o, k: 'c' + (n += 1) }, forae);
    if (etiket) m.label(e, etiket, {}, forae);
    lst.push([e, rolle, navn, v, href]);
    return e;
  };
  const valg = (s, tekst) => { m.el('option', { tekst }, s).selected = true; };
  const pris = m.el('div', { id: 'pris' });
  ny(pris, 'button', { attrs: { role: 'tab', 'aria-selected': 'true' }, tekst: 'Monthly' }, ['tab', 'Monthly']);
  ny(pris, 'a', { attrs: { href: '/signup?plan=basic' }, tekst: 'Choose Basic' }, ['link', 'Choose Basic', undefined, 'https://x.example/signup']);
  ny(pris, 'a', { attrs: { href: '/pricing/basic' }, tekst: 'Compare Basic features' }, ['link', 'Compare Basic features', undefined, 'https://x.example/pricing/basic']);
  ny(pris, 'input', { attrs: { type: 'radio', name: 'plan' }, checked: true }, ['radio', 'Basic membership – 49 kr/md'], 'Basic membership – 49 kr/md');
  valg(ny(pris, 'select', { attrs: { name: 'plan_select' } }, ['combobox', 'Plan', 'Basic subscription (49 kr/md)'], 'Plan'), 'Basic subscription (49 kr/md)');
  ny(pris, 'summary', { tekst: 'What is included in Basic membership?' }, ['button', 'What is included in Basic membership?']);
  ny(pris, 'summary', { tekst: 'Can I upgrade from Basic subscription later?' }, ['button', 'Can I upgrade from Basic subscription later?']);
  ny(pris, 'button', { tekst: 'Start Basic subscription' }, ['button', 'Start Basic subscription']);
  const profil = m.el('div', { id: 'profil' });
  ny(profil, 'button', { id: 't1', attrs: { role: 'tab' }, tekst: 'Basic information' }, ['tab', 'Basic information']);
  ny(profil, 'input', { attrs: { type: 'text', name: 'first_name' }, vaerdi: 'Anna' }, ['textbox', 'First name', 'Anna'], 'First name');
  ny(profil, 'input', { attrs: { type: 'email', name: 'email' }, vaerdi: 'anna@example.com' }, ['textbox', 'Email', 'anna@example.com'], 'Email');
  ny(profil, 'textarea', { attrs: { name: 'bio' }, vaerdi: 'I run a small bakery and want basic bookkeeping automation.' }, ['textbox', 'Bio', 'I run a small bakery and want basic bookkeeping automation.'], 'Bio');
  ny(profil, 'input', { attrs: { type: 'text', name: 'website' }, vaerdi: 'https://annasbageri.dk' }, ['textbox', 'Website', 'https://annasbageri.dk'], 'Website');
  ny(profil, 'button', { tekst: 'Edit basic information' }, ['button', 'Edit basic information']);
  ny(profil, 'a', { attrs: { href: '/settings/basic' }, tekst: 'Basic settings' }, ['link', 'Basic settings', undefined, 'https://x.example/settings/basic']);
  const form = m.el('div', { id: 'form' });
  valg(ny(form, 'select', { attrs: { name: 'subject' } }, ['combobox', 'Subject', 'Basic subscription question'], 'Subject'), 'Basic subscription question');
  ny(form, 'textarea', { attrs: { name: 'message' }, vaerdi: 'Hi, I want to cancel my basic membership before it renews.' }, ['textbox', 'Message', 'Hi, I want to cancel my basic membership before it renews.'], 'Message');
  ny(form, 'input', { attrs: { type: 'text', name: 'keywords' }, vaerdi: 'cancel, refund' }, ['textbox', 'Keywords', 'cancel, refund'], 'Keywords');
  const bestil = m.el('div', { id: 'booking' });
  valg(ny(bestil, 'select', { attrs: { name: 'room' } }, ['combobox', 'Room', 'Basic accommodation, shared bathroom'], 'Room'), 'Basic accommodation, shared bathroom');
  ny(bestil, 'input', { attrs: { type: 'radio', name: 'bf' }, checked: true }, ['radio', 'Basic breakfast included'], 'Basic breakfast included');
  ny(bestil, 'textarea', { attrs: { name: 'requests' }, vaerdi: 'Late arrival around 23:00, basic amenities are fine.' }, ['textbox', 'Special requests', 'Late arrival around 23:00, basic amenities are fine.'], 'Special requests');
  const kurv = m.el('div', { id: 'kurv' });
  ny(kurv, 'a', { attrs: { href: '/p/basic-headphones' }, tekst: 'Basic headphones, black' }, ['link', 'Basic headphones, black', undefined, 'https://x.example/p/basic-headphones']);
  ny(kurv, 'input', { attrs: { type: 'number', name: 'qty[2]', 'aria-label': 'Quantity for Basic membership (12 months)' }, vaerdi: '1' }, ['spinbutton', 'Quantity for Basic membership (12 months)', '1']);
  ny(kurv, 'input', { attrs: { type: 'number', name: 'qty[3]', 'aria-label': 'Quantity for Basic headphones, black' }, vaerdi: '1' }, ['spinbutton', 'Quantity for Basic headphones, black', '1']);
  ny(kurv, 'button', { attrs: { 'aria-label': 'Remove Basic membership (12 months)' }, tekst: '✕' }, ['button', 'Remove Basic membership (12 months)']);
  ny(kurv, 'button', { attrs: { 'aria-label': 'Remove Basic headphones, black' }, tekst: '✕' }, ['button', 'Remove Basic headphones, black']);
  const soeg = m.el('div', { id: 'soeg' });
  ny(soeg, 'input', { attrs: { type: 'search', name: 'q', 'aria-label': 'Search' }, vaerdi: 'running shoes' }, ['searchbox', 'Search', 'running shoes']);
  valg(ny(soeg, 'select', { attrs: { name: 'sort', 'aria-label': 'Sort by' } }, ['combobox', 'Sort by', 'Price: low to high']), 'Price: low to high');
  ny(soeg, 'a', { attrs: { href: '/p/101?ref=search&pos=1' }, tekst: 'Nike Pegasus 41' }, ['link', 'Nike Pegasus 41', undefined, 'https://x.example/p/101']);
  ny(soeg, 'input', { attrs: { type: 'text', name: 'location' }, vaerdi: 'Copenhagen' }, ['textbox', 'Location', 'Copenhagen'], 'Location');
  ny(soeg, 'input', { attrs: { type: 'text', name: 'address1', autocomplete: 'address-line1' }, vaerdi: 'Vesterbrogade 1' }, ['textbox', 'Address', 'Vesterbrogade 1'], 'Address');
  ny(soeg, 'input', { attrs: { type: 'tel', name: 'phone', autocomplete: 'tel' }, vaerdi: '+45 12 34 56 78' }, ['textbox', 'Phone', '+45 12 34 56 78'], 'Phone');
  ny(soeg, 'textarea', { attrs: { name: 'gift_message' }, vaerdi: 'Glædelig jul!' }, ['textbox', 'Gift message', 'Glædelig jul!'], 'Gift message');
  const { svar } = await kort(m);
  assert.equal(svar.elements.length, lst.length);
  assert.ok(!('no_selector' in svar), 'every selector is kept: ' + JSON.stringify(svar.no_selector));
  svar.elements.forEach((e, i) => {
    const [el, rolle, navn, v, href] = lst[i];
    assert.equal(e.name, navn, `${el.k}: the name`);
    assert.equal(e.role, rolle, `${el.k}: ${navn}`);
    assert.equal(e.value, v, `${el.k}: the value of «${navn}»`);
    assert.ok(!('sensitive' in e), `${el.k}: «${navn}» is hidden`);
    assert.equal(e.href, href, `${el.k}: the address of «${navn}»`);
    assert.equal(dyb(m, e.selector)?.k, el.k, `${el.k}: the selector of «${navn}»`);
  });
});

// ── cost ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('cost (K4): an id or an address as long as the page likes is not looked at and not handed out; the lines of values are paid for to 20000 characters', async () => {
  const efterpas = indlaesUdvidelse().hent('snapshotEfterpas');
  const lang = 'eyJaaaaa-'.repeat(4500);
  const ud = [
    { role: 'button', name: 'Go', selector: '#' + lang },
    { role: 'link', name: 'Long', selector: 'html > a', href: 'https://x.example/' + lang },
    { role: 'link', name: 'Fine', selector: '#fine', href: 'https://x.example/pricing' },
  ];
  const [nulstillet, ms] = cpu(() => efterpas(ud));
  assert.equal(nulstillet, 1);
  assert.equal(ud[0].selector, null, 'a selector of 40,000 characters is not handed out');
  assert.ok(!('href' in ud[1]), 'an address of 40,000 characters is not handed out');
  assert.equal(ud[1].selector, 'html > a');
  assert.equal(ud[2].href, 'https://x.example/pricing'); assert.equal(ud[2].selector, '#fine');
  assert.ok(ms < 1000, `${ms} ms of cpu`);
  // twelve text areas of 2000 characters of plain lines: the first ten are paid for (20000), the rest are not looked at and not handed out
  const linjer = Array.from({ length: 12 }, () => ({ role: 'textbox', name: 'Notes', value: 'Dear all, plain text', raa: ('Dear all, plain text on a line\n').repeat(66).slice(0, 2000) }));
  efterpas(linjer);
  assert.deepEqual(linjer.map((e) => e.sensitive === true), [...Array(10).fill(false), true, true]);
  assert.ok(linjer.every((e) => !('raa' in e)));
});

test('cost: the second look for 200 elements (a name of 80, a value of 100, a selector and an address each) takes a fraction of a second of cpu', () => {
  const efterpas = indlaesUdvidelse().hent('snapshotEfterpas');
  const lav200 = () => Array.from({ length: 200 }, (_, i) => ({
    role: 'textbox', name: ('Quantity for the Basic membership item number ' + i + ', with a few more words in it').slice(0, 80),
    value: ('Hi, I want to cancel my membership before it renews, number ' + i + '. Thanks a lot, and have a good day all of you!').slice(0, 100),
    selector: `input[aria-label="Quantity for item ${i}"]`, href: 'https://shop.example.com/products/item-' + i + '/details' }));
  const ud = lav200();
  const [, ms] = cpu(() => efterpas(ud));
  console.log(`# the second look: 200 elements x 4 texts = ${ms.toFixed(1)} ms of cpu`);
  assert.ok(ms < 1000, `${ms} ms of cpu`);
  assert.ok(ud.every((e, i) => e.selector === `input[aria-label="Quantity for item ${i}"]` && e.href && e.value && !e.sensitive), 'an ordinary map is left as it was');
});

test('cost: a whole map of 200 ordinary elements goes through the extension in well under a second of cpu', async () => {
  const m = lavSide();
  for (let i = 0; i < 200; i += 1) {
    if (i % 3 === 0) m.el('a', { attrs: { href: `/products/item-${i}?ref=list` }, tekst: `Item number ${i} in the list of products`, k: 'a' + i });
    else if (i % 3 === 1) { const f = m.el('input', { attrs: { type: 'text', name: 'f' + i }, vaerdi: `Value ${i}`, k: 'f' + i }); m.label(f, `Field ${i}`); }
    else m.el('button', { tekst: `Button ${i}`, k: 'b' + i });
  }
  const h = lav(m);
  const [svar, ms] = await (async () => { const c0 = process.cpuUsage(); const x = await h.send('snapshot', {}); const c = process.cpuUsage(c0); return [x, (c.user + c.system) / 1000]; })();
  console.log(`# a map of ${svar.count} elements: ${ms.toFixed(0)} ms of cpu in all (page model included)`);
  assert.equal(svar.count, 200);
  assert.ok(!('no_selector' in svar));
  assert.ok(ms < 4000, `${ms} ms of cpu`);
});

test('an ordinary file name on a link is shown, so the agent can pick the right file - a key with a file ending is not', async () => {
  const vises = ['faktura_2026_12_24_kunde.pdf', 'faktura-2026-12-24-endelig.pdf', 'Invoice_2026-12-24_v2.xlsx', 'Download faktura 2026'];
  const skjules = ['sk_live_' + '4eC39HqLyjWDarjtT1zdp7dc.pdf', '3f2504e0-4f89-41d3-9a0c-0305e82c3301.pdf', 'a8f3k2j4h5g6d7s8a9f0.pdf', 'faktura_a8f3k2j4h5g6d7s8.pdf'];
  const m = lavSide();
  [...vises, ...skjules].forEach((tekst, i) => m.el('a', { attrs: { href: '/f/' + i }, tekst, k: 'f' + i }));
  const { svar } = await kort(m);
  const navne = svar.elements.map((e) => e.name);
  assert.equal(navne.length, vises.length + skjules.length);
  assert.deepEqual(navne.slice(0, vises.length), vises);
  for (const [i, n] of skjules.entries()) assert.ok(!String(navne[vises.length + i] ?? '').includes(n.slice(0, 12)), `${n} was shown: ${navne[vises.length + i]}`);
});
