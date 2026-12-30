/**
 * 1.37 (row 9.5), round 3: the findings of the second security review (fund/6-9.5-gennemgang-opus-r2.md, probes in fund/6-9.5-bevis-r2/proeve/) and of the
 * third measurement of the real `security -i` (fund/6-9.5-security-maaling-3.md). Next to test/gem-i-noeglering.test.mjs (round 1) and
 * test/gem-i-noeglering-r2.test.mjs (round 2). Every test runs the real code; none starts `security` (the keychain is the stand-in of
 * test/hjaelp/noeglering-attrap.mjs) and none uses a browser. The values are made-up markers; nothing here is a real key.
 *
 *  R1x   the «not clean» mark follows the opener link between tabs: agent code in a tab can write into the tab it opened (window.open) or the tab that opened
 *        it, so a tab joined to a marked tab is not clean either - for the keychain card AND for browser_fill_secret (2.5b). A new-tab page is left out.
 *  F1k   the label is compared with the key on letters and digits in lower case: capitals (a hex key), hyphen groups, NBSP and ZWSP do not hide it - in the
 *        extension and, alone, on the server.
 *  M1    «ours» needs exactly ONE creator-code line in the answer of find.
 *  A     the stand-in says what the real program says: a cut command gives «<command>: returned 1», an add without -U against an item that is there gives
 *        exit 45 with the keychain's name and -25299, an item without -c lists <NULL>.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROD } from './hjaelp/udvidelses-sele.mjs';
import { lavAttrap, noegle, gemtVaerdi, KEDEL_STI } from './hjaelp/noeglering-attrap.mjs';
import { TAB, SECRET, KALD, lavFelt, lavHarness, LAGER_NOEGLE, ventPaa, somChrome } from './hjaelp/hemmelig-sele.mjs';
import { vent } from './hjaelp/falsk-udvidelse.mjs';

const N = await import(pathToFileURL(join(ROD, 'mcp-server/noeglering.js')).href);
const bytes = (s) => new TextEncoder().encode(s);
const hexAf = (s) => Buffer.from(s).toString('hex');
const KAL = { selector: '#key', service: 'stripe', account: 'main', exists: 'none' };

const HEX64 = '3f9a1c7e5b2d4086a1f3c9e7b5d20486' + 'c1e3a5f7092b4d6e8f0a1c3e5b7d9f21';   // 64 hex characters, as a hex API key
const K107 = 'sk_live_' + '51Hq7MarkerZ'.repeat(8) + 'Ab3';
const KEY = 'notakey_000000000000000000000077Yt';
const AEGTE = 'notakey_51GENUINEgenuineGENUINE00WXYZ';
const AGENTENS = 'notakey_51AGENTSagentsAGENTSA00WXYZ';

function tekstEl(tekst, label) {
  const el = lavFelt({ tag: 'CODE', label });
  el.textContent = tekst; el.innerText = tekst;
  return el;
}
/** The call, the card, the tap «Save»: { kort, field, forsegl } (field is what the extension sends on, and what the server tests too). */
async function kortOgField(h) {
  const kald = h.send('secret_to_keychain', KAL);
  const k = await h.kort();
  await vent(20);
  await h.popup({ op: 'gem', id: k.id });
  const svar = await kald;
  return { kort: k, field: svar.field, forsegl: svar.__forsegl };
}
/** The call and the card, whichever comes first; a card that was made is tapped so that the call ends. */
async function medEllerUdenKort(h, kald, tryk = { op: 'gem' }) {
  const utfald = await Promise.race([kald.then((r) => ({ svar: r })), h.kort().then((k) => ({ kort: k }), () => ({ intet: true }))]);
  if (!utfald.kort) return utfald.svar ? utfald : { svar: await kald };
  await h.popup({ ...tryk, id: utfald.kort.id });
  return { kort: utfald.kort, svar: await kald };
}

// ── F1k · the label in another form of the key ────────────────────────────────────────────────────────────────────────────────

test('r3 F1k-a the extension: a hex key written in capitals in the label is not passed on (field is the kind of element, not the label)', async () => {
  const h = lavHarness({ felter: { '#pw': lavFelt(), '#key': tekstEl(HEX64, 'API key ' + HEX64.toUpperCase()) } });
  const { kort, field } = await kortOgField(h);
  assert.ok(!String(field).toLowerCase().includes(HEX64.slice(0, 16)), `field carries the key in capitals: ${JSON.stringify(field)}`);
  assert.ok(!JSON.stringify(kort).toLowerCase().includes(HEX64.slice(0, 16)), 'the card carries the key in capitals');
  assert.equal(field, 'code');
});

test('r3 F1k-b the extension: groups with a space, NBSP, a narrow NBSP or a zero-width space between them hide nothing', async () => {
  for (const [navn, sep] of [['space', ' '], ['NBSP', '\u00a0'], ['narrow NBSP', '\u202f'], ['ZWSP', '\u200b']]) {
    const label = K107.match(/.{1,4}/g).join(sep);
    const h = lavHarness({ felter: { '#pw': lavFelt(), '#key': tekstEl(K107, label) } });
    const { field } = await kortOgField(h);
    assert.equal(field, 'code', `${navn}: field carries the key: ${JSON.stringify(field)}`);
  }
});

test('r3 F1k-d the extension: a key written in groups with a hyphen, or in groups with capitals and a dot, is not passed on', async () => {
  for (const [navn, label] of [['hyphen every 4', K107.match(/.{1,4}/g).join('-')], ['dots and capitals', 'Key ' + K107.toUpperCase().match(/.{1,5}/g).join('.')]]) {
    const h = lavHarness({ felter: { '#pw': lavFelt(), '#key': tekstEl(K107, label) } });
    const { field } = await kortOgField(h);
    const n = String(field).replace(/[^A-Za-z0-9]/g, '').toLowerCase();
    const k = K107.replace(/[^A-Za-z0-9]/g, '').toLowerCase();
    const tegn = [...Array(k.length).keys()].filter((i) => n.includes(k.slice(0, i + 1))).length;
    assert.ok(tegn < 12, `${navn}: ${tegn} characters of the key can be read out of field ${JSON.stringify(field)}`);
    assert.equal(field, 'code', navn);
  }
});

test('r3 F1k the server alone (an extension that does not test): capitals, hyphen groups, NBSP, ZWSP and dots do not hide the key from etiketDelerVaerdi', () => {
  const v = bytes(K107), hex = bytes(HEX64);
  const former = [
    ['capitals hex', 'API key ' + HEX64.toUpperCase(), hex],
    ['hyphen groups', K107.match(/.{1,4}/g).join('-'), v],
    ['NBSP groups', K107.match(/.{1,4}/g).join('\u00a0'), v],
    ['ZWSP groups', K107.match(/.{1,4}/g).join('\u200b'), v],
    ['narrow NBSP groups', K107.match(/.{1,4}/g).join('\u202f'), v],
    ['dots and capitals', 'Key ' + K107.toUpperCase().match(/.{1,5}/g).join('.'), v],
    ['plain, as before', 'Secret key ' + K107.slice(0, 40), v],
    ['spaces, as before', K107.slice(0, 30).match(/.{1,3}/g).join(' '), v],
  ];
  for (const [navn, label, vaerdi] of former) assert.equal(N.etiketDelerVaerdi(label.slice(0, 80), vaerdi), true, `${navn}: the label was passed on`);
});

test('r3 F1k a plain name of the field is never dropped, by the extension or the server: the check is not wider than it has to be', async () => {
  for (const navn of ['Secret key', 'API key', 'Live key', 'Stripe secret key (live)', 'Token', 'Client secret']) {
    assert.equal(N.etiketDelerVaerdi(navn, bytes(K107)), false, `${navn}: dropped by the server`);
    assert.equal(N.etiketDelerVaerdi(navn, bytes(HEX64)), false, `${navn}: dropped by the server (hex)`);
    const h = lavHarness({ felter: { '#pw': lavFelt(), '#key': tekstEl(K107, navn) } });
    const { field } = await kortOgField(h);
    assert.equal(field, navn, `${navn}: dropped by the extension`);
  }
});

// ── M1 · «ours» needs exactly one creator-code line ───────────────────────────────────────────────────────────────────────────

const SV = 'browser-mcp.stripe';
const fund = (crtrLinjer, foer = '') => `keychain: "/Users/test/Library/Keychains/login.keychain-db"\nversion: 512\nclass: "genp"\nattributes:\n    0x00000007 <blob>="${SV}"${foer}\n    "acct"<blob>="main"\n${crtrLinjer}    "svce"<blob>="${SV}"\n`;
const UNDERSOEG_TILFAELDE = [
  ['no creator code (<NULL>)', fund('    "crtr"<uint32>=<NULL>\n'), 'foreign'],
  ['no creator line', fund(''), 'unclear'],
  ['hex form 0x424D4350', fund('    "crtr"<uint32>=0x424D4350\n'), 'foreign'],
  ['hex form and text', fund('    "crtr"<uint32>=0x424D4350  "BMCP"\n'), 'foreign'],
  ['lower case "bmcp"', fund('    "crtr"<uint32>="bmcp"\n'), 'foreign'],
  ['"XBMC"', fund('    "crtr"<uint32>="XBMC"\n'), 'foreign'],
  ['BMCP in type, ABCD in crtr', fund('    "crtr"<uint32>="ABCD"\n    "type"<uint32>="BMCP"\n'), 'foreign'],
  ['BMCP in the label on the same line', fund('    "crtr"<uint32>="ABCD"\n', ' "crtr"<uint32>="BMCP"'), 'foreign'],
  ['ours, spaces after', fund('    "crtr"<uint32>="BMCP"  \n'), 'ours'],
  ['ours, once', fund('    "crtr"<uint32>="BMCP"\n'), 'ours'],
  // Round 3: two creator lines are not read. Before, the first one counted, and a field of a foreign item that holds a line break could put BMCP in front.
  ['two creator lines, ABCD then BMCP', fund('    "crtr"<uint32>="ABCD"\n    "crtr"<uint32>="BMCP"\n'), 'unclear'],
  ['two creator lines, BMCP then ABCD', fund('    "crtr"<uint32>="BMCP"\n    "crtr"<uint32>="ABCD"\n'), 'unclear'],
  ['two creator lines, both BMCP', fund('    "crtr"<uint32>="BMCP"\n    "crtr"<uint32>="BMCP"\n'), 'unclear'],
  ['a raw line break in the label that makes a first line of BMCP', fund('    "crtr"<uint32>="ABCD"\n', '\n    "crtr"<uint32>="BMCP"'), 'unclear'],
];
test('r3 M1 «ours» is read from exactly one creator line: none or several is unclear, and BMCP in front of a foreign code never wins', async () => {
  const fejl = [];
  for (const [navn, tekst, forventet] of UNDERSOEG_TILFAELDE) {
    N.saetKoerer(async () => ({ status: 0, ud: tekst, tekst: '', fejl: '' }), 'darwin');
    try { const r = await N.undersoeg('stripe', 'main'); if (r !== forventet) fejl.push(`${navn}: ${r}, expected ${forventet}`); } finally { N.saetKoerer(null); }
  }
  assert.deepEqual(fejl, []);
});

test('r3 M1 two creator lines: Replace and Save both stop with keychain-unreadable, and nothing is written', async () => {
  const to = fund('    "crtr"<uint32>="BMCP"\n    "crtr"<uint32>="ABCD"\n');
  for (const erstat of [true, false]) {
    const linjer = [];
    N.saetKoerer(async (stdin) => { linjer.push(Buffer.from(stdin).toString('utf8')); return { status: 0, ud: to, tekst: '', fejl: '' }; }, 'darwin');
    try {
      assert.deepEqual(await N.gem({ service: 'stripe', account: 'main', vaerdi: bytes(KEY), erstat }), { ok: false, error: 'keychain-unreadable' }, `erstat=${erstat}`);
      assert.ok(!linjer.some((l) => l.startsWith('add-generic-password')), `erstat=${erstat}: something was written`);
    } finally { N.saetKoerer(null); }
  }
});

// ── A · the stand-in says what the real program says ──────────────────────────────────────────────────────────────────────────

test('r3 A the stand-in: a cut command ends with «<command>: returned 1» as well as «unknown command» (measured: `unknown command "b"` and `b: returned 1`)', async () => {
  const a = lavAttrap();
  const foer = 'find-generic-password -s browser-mcp.t -a x -l ';
  const linje = foer + 'q'.repeat(4095 - foer.length) + 'b';
  const r = await a.koerer(bytes(linje + '\n'));
  assert.equal(r.status, 1);
  assert.match(r.tekst, /^security: unknown command "b"$/m);
  assert.match(r.tekst, /^b: returned 1$/m, 'the program\'s own last line of a command it did not know is missing');
  // A text with a space: the program names the first word.
  const b = lavAttrap();
  const rb = await b.koerer(bytes('frobnicate -x 1\n'));
  assert.match(rb.tekst, /unknown command "frobnicate -x 1"/);
  assert.match(rb.tekst, /^frobnicate: returned 1$/m);
  // The module takes «returned 1» for a failure whatever else the text says.
  N.saetKoerer(async () => ({ status: 0, ud: '', tekst: 'b: returned 1\n', fejl: '' }), 'darwin');
  try { assert.deepEqual(await N.gem({ service: 'stripe', account: 'x', vaerdi: bytes(KEY), erstat: false }), { ok: false, error: 'keychain-unreadable' }); } finally { N.saetKoerer(null); }
});

test('r3 A the stand-in: add without -U against an item that is there gives exit 45 and the program\'s own words (measurement 3, row 3)', async () => {
  const a = lavAttrap({ items: new Map([[noegle('browser-mcp.t', 'x'), { creator: 'BMCP', hex: hexAf('v2') }]]) });
  const r = await a.koerer(bytes(`add-generic-password -s browser-mcp.t -a x -c BMCP -X ${hexAf('v3')}\n`));
  assert.equal(r.status, 45);
  assert.equal(r.ud, '');
  assert.equal(r.tekst, `security: SecKeychainItemCreateFromContent (${KEDEL_STI}): The specified item already exists in the keychain.\nadd-generic-password: returned -25299\n`);
  assert.equal(gemtVaerdi(a, 'browser-mcp.t', 'x'), 'v2', 'the value was changed');
});

test('r3 A an item made without -c is listed as <NULL> (row 4), and an item that turns up between the look and the write is keychain-changed, with nothing changed', async () => {
  const a = lavAttrap();
  await a.koerer(bytes(`add-generic-password -s browser-mcp.n -a x -X ${hexAf('v')}\n`));
  const f = await a.koerer(bytes('find-generic-password -s browser-mcp.n -a x\n'));
  assert.match(f.ud, /^\s*"crtr"<uint32>=<NULL>$/m);
  // The race: the first find says «not there»; before the add, another program makes the item.
  const b = lavAttrap();
  let nr = 0;
  N.saetKoerer(async (stdin) => {
    const r = await b.koerer(stdin);
    if (++nr === 1) b.items.set(noegle('browser-mcp.stripe', 'main'), { creator: 'ABCD', hex: hexAf('theirs') });
    return r;
  }, 'darwin');
  try {
    assert.deepEqual(await N.gem({ service: 'stripe', account: 'main', vaerdi: bytes(KEY), erstat: false }), { ok: false, error: 'keychain-changed' });
    assert.equal(gemtVaerdi(b, 'browser-mcp.stripe', 'main'), 'theirs', 'the other program\'s value was changed');
  } finally { N.saetKoerer(null); }
});

// ── R1x · the mark follows the opener link ────────────────────────────────────────────────────────────────────────────────────

/** Tabs as Chrome lists them: { id: { opener, url } }. tabs.get and tabs.query answer from it (a test may change it between two calls). */
function fane(id, x) {
  return { id, url: x.url || (id === TAB ? 'https://login.example/keys' : 'https://login.example/other'), windowId: 1, active: id === TAB, status: 'complete', title: 'T',
    ...(x.opener != null ? { openerTabId: x.opener } : {}) };
}
function faner(t) {
  return {
    'tabs.get': (id) => { if (!t[id]) throw new Error('No tab with id ' + id); return fane(id, t[id]); },
    'tabs.query': () => Object.entries(t).map(([id, x]) => fane(Number(id), x)),
  };
}
const renNote = (h, tab, dok = 'doc-1') => h.u.hent('hemmeligAgentKodeBrugt')(tab, dok);
const maerket = (h, tab) => !!renNote(h, tab, 'doc-x');

test('r3 R1x (Opus\' probe) agent code in tab 9, which opened the keychain tab with window.open, writes the key in it: the tab is not clean, nothing is shown or sealed', async () => {
  const el = tekstEl(AEGTE, 'Secret key');
  // Chrome says that the tab is opened by tab 9 (openerTabId), and tab 9 is a tab of the session where the agent's code ran. Only tabs.get says so here.
  const h = lavHarness({ felter: { '#pw': lavFelt(), '#key': el }, svar: {
    'tabs.get': (id) => { if (id === TAB) return { id: TAB, url: 'https://login.example/keys', windowId: 1, active: true, status: 'complete', title: 'Keys', openerTabId: 9 };
      if (id === 9) return { id: 9, url: 'https://login.example/other', windowId: 1, active: false, status: 'complete', title: 'Other' };
      throw new Error('No tab with id ' + id); },
  } });
  await h.u.hent('markerAgentKode')(9);   // browser_execute_script in tab 9: the mark is put in before the code is sent
  el.textContent = AGENTENS; el.innerText = AGENTENS;   // what the code does through its window handle
  const u = await medEllerUdenKort(h, h.send('secret_to_keychain', KAL));
  assert.equal(u.kort ? `a card was shown: ${u.kort.visning}, sealed ${u.svar.__forsegl?.vaerdi}` : 'no card', 'no card');
  assert.equal(u.svar.error, 'document-not-clean');
  assert.equal(u.svar.__forsegl, undefined);
  assert.ok(!JSON.stringify(u.svar).includes(AGENTENS) && !JSON.stringify(u.svar).includes(AEGTE));
  assert.equal(h.side.exec.length, 0, 'the page was asked for its field');
  assert.equal(maerket(h, 9), true, 'the mark in tab 9 did not land: the test proves nothing');
});

test('r3 R1x the same in browser_fill_secret (2.5b): a tab joined to a marked tab is refused, and nothing is typed', async () => {
  const h = lavHarness({ svar: faner({ [TAB]: { opener: 9 }, 9: {} }) });
  await h.u.hent('markerAgentKode')(9);
  const u = await medEllerUdenKort(h, h.send('fill_secret', KALD), { op: 'udfyld', vaerdi: SECRET });
  assert.equal(u.kort ? 'a card was shown' : 'no card', 'no card');
  assert.equal(u.svar.error, 'document-not-clean');
  assert.equal(u.svar.filled, false);
  assert.equal(h.felt._v, undefined, 'the value was typed into the page');
  assert.equal(h.side.exec.length, 0);
});

test('r3 R1x the mark is put on the linked tabs when the script is sent: the opener chain up, the tabs it opened, and what hangs on the same links - not unrelated tabs', async () => {
  const t = { [TAB]: {}, 9: { opener: TAB }, 11: { opener: 9 }, 13: { opener: TAB }, 20: {}, 21: { opener: 20 } };
  const h = lavHarness({ svar: faner(t) });
  await h.u.hent('markerAgentKode')(9);
  for (const id of [TAB, 11, 13]) assert.equal(maerket(h, id), true, `tab ${id} (joined to tab 9 by an opener link) is not marked`);
  for (const id of [20, 21]) assert.equal(maerket(h, id), false, `tab ${id} (no link to tab 9) is marked`);
  assert.match(renNote(h, 11).at(1).note, /linked/, 'the answer names the link');
});

test('r3 R1x the keychain tab itself has the opener chain marked when the script runs in it: tab 7 -> 9 -> 11', async () => {
  const h = lavHarness({ svar: faner({ [TAB]: { opener: 9 }, 9: { opener: 11 }, 11: {}, 30: {} }) });
  await h.u.hent('markerAgentKode')(TAB);
  for (const id of [9, 11]) assert.equal(maerket(h, id), true, `tab ${id} of the opener chain is not marked`);
  assert.equal(maerket(h, 30), false);
});

test('r3 R1x an empty new tab (Cmd+T, a new-tab page) is left out, and so is what hangs on it only', async () => {
  const h = lavHarness({ svar: faner({ 9: {}, 11: { opener: 9, url: 'chrome://newtab/' }, 12: { opener: 11 }, 13: { opener: 9, url: 'https://login.example/x' } }) });
  await h.u.hent('markerAgentKode')(9);
  assert.equal(maerket(h, 13), true, 'a real page opened from tab 9 is not marked');
  assert.equal(maerket(h, 11), false, 'the new-tab page was marked');
  assert.equal(maerket(h, 12), false, 'a tab that only hangs on the new-tab page was marked');
});

test('r3 R1x tabs.onCreated: a new tab opened by a marked tab is marked at once; a new-tab page, a tab with an unmarked opener and a tab with no opener are not', async () => {
  const h = lavHarness();
  await h.u.hent('markerAgentKode')(9);
  const ny = (id, extra) => h.u.fyr('tabs.onCreated', { id, windowId: 1, active: false, index: 3, ...extra });
  await ny(12, { openerTabId: 9, pendingUrl: 'https://login.example/keys' });
  await ny(13, { openerTabId: 9, pendingUrl: 'chrome://newtab/' });
  await ny(14, { openerTabId: 5, pendingUrl: 'https://login.example/keys' });
  await ny(15, { pendingUrl: 'https://login.example/keys' });
  await ny(16, { openerTabId: 12, url: 'https://login.example/deeper' });   // opened by a tab that was marked a moment ago: the chain goes on
  assert.equal(maerket(h, 12), true, 'a tab opened by a marked tab is not marked');
  assert.equal(maerket(h, 16), true, 'the grandchild is not marked');
  for (const id of [13, 14, 15]) assert.equal(maerket(h, id), false, `tab ${id} was marked`);
});

test('r3 R1x tabs.onCreated: when the store cannot be read, a tab with an opener is marked anyway (the safe direction)', async () => {
  const lager = new Map(), haenger = { pa: true };
  const h = lavHarness({ lager, lagerHaenger: haenger });
  await h.u.fyr('tabs.onCreated', { id: 12, openerTabId: 5, windowId: 1, pendingUrl: 'https://login.example/keys' });
  assert.equal(maerket(h, 12), true, 'with an unreadable store the new tab was taken for clean');
  assert.equal(lager.has(LAGER_NOEGLE), false, 'something was written while the state was unknown');
});

test('r3 R1x the mark stays on a linked tab when the marked tab closes, and a refusal needs no opener to be there any more', async () => {
  const t = { [TAB]: { opener: 9 }, 9: {} };
  const h = lavHarness({ svar: faner(t) });
  await h.u.hent('markerAgentKode')(9);   // the code in tab 9 writes in tab 7 and tab 9 closes
  delete t[9];
  await h.u.fyr('tabs.onRemoved', 9);
  assert.equal(maerket(h, 9), false, 'the closed tab keeps its mark');
  assert.equal(maerket(h, TAB), true, 'tab 7 lost its mark with the opener');
  const u = await medEllerUdenKort(h, h.send('secret_to_keychain', KAL));
  assert.equal(u.kort ? 'a card was shown' : 'no card', 'no card');
  assert.equal(u.svar.error, 'document-not-clean');
  assert.match(u.svar.note, /linked/);
  assert.equal(u.svar.__forsegl, undefined);
});

test('r3 R1x a page that is loaded again in the linked tab does not make it clean (the handle outlives a navigation)', async () => {
  const h = lavHarness({ svar: faner({ [TAB]: { opener: 9 }, 9: {} }) });
  await h.u.hent('markerAgentKode')(9);
  h.nytDokument('doc-2');
  const u = await medEllerUdenKort(h, h.send('secret_to_keychain', KAL));
  assert.equal(u.svar.error, 'document-not-clean');
  assert.equal(u.kort, undefined);
});

test('r3 R1x agent code that is sent after the card was made, in a tab joined to the card\'s tab, is looked for at the tap: nothing is sealed (keychain card)', async () => {
  const h = lavHarness({ felter: { '#pw': lavFelt(), '#key': tekstEl(KEY, 'Secret key') }, svar: faner({ [TAB]: { opener: 9 }, 9: {} }) });
  const kald = h.send('secret_to_keychain', KAL);
  const k = await h.kort();
  await h.u.hent('markerAgentKode')(9);
  const tryk = await h.popup({ op: 'gem', id: k.id });
  const svar = await kald;
  assert.deepEqual(tryk, { ok: false, fejl: 'page-changed' });
  assert.equal(svar.error, 'document-not-clean');
  assert.equal(svar.__forsegl, undefined);
  assert.match(svar.note, /Nothing was saved/);
  assert.match(svar.note, /linked/);
  assert.ok(!JSON.stringify(svar).includes(KEY.slice(0, 12)));
  assert.equal((await h.popup({ op: 'status' })).kort, null);
});

test('r3 R1x the same at «Fill» of browser_fill_secret (2.5b): nothing is typed into the page', async () => {
  const h = lavHarness({ svar: faner({ [TAB]: { opener: 9 }, 9: {} }) });
  const kald = h.send('fill_secret', KALD);
  const k = await h.kort();
  await h.u.hent('markerAgentKode')(9);
  const tryk = await h.popup({ op: 'udfyld', id: k.id, vaerdi: SECRET });
  const svar = await kald;
  assert.deepEqual(tryk, { ok: false, fejl: 'page-changed' });
  assert.equal(svar.error, 'document-not-clean');
  assert.match(svar.note, /Nothing was filled/);
  assert.equal(h.felt._v, undefined, 'the value was typed into the page');
  assert.ok(!JSON.stringify(svar).includes(SECRET));
});

test('r3 R1x tab 7 that has an opener nobody has run code in is clean: the card is shown and the tap saves (the opener alone is no mark)', async () => {
  const h = lavHarness({ felter: { '#pw': lavFelt(), '#key': tekstEl(KEY, 'Secret key') }, svar: faner({ [TAB]: { opener: 9 }, 9: { opener: 3 }, 3: {} }) });
  const u = await medEllerUdenKort(h, h.send('secret_to_keychain', KAL));
  assert.ok(u.kort, 'no card for a tab whose opener chain is clean');
  assert.deepEqual(u.svar.__forsegl, { vaerdi: KEY });
  const g = lavHarness({ svar: faner({ [TAB]: { opener: 9 }, 9: {} }) });
  const f = await medEllerUdenKort(g, g.send('fill_secret', KALD), { op: 'udfyld', vaerdi: SECRET });
  assert.ok(f.kort && f.svar.filled === true, 'no card for the fill tool on a tab whose opener is clean');
});

test('r3 R1x a query that never answers does not stop the script call, and the opener chain is still marked through tabs.get', async () => {
  const t = { [TAB]: { opener: 9 }, 9: {} };
  const h = lavHarness({ svar: { ...faner(t), 'tabs.query': () => new Promise(() => {}) } });
  const t0 = Date.now();
  await h.u.hent('markerAgentKode')(TAB);
  assert.ok(Date.now() - t0 < 3000, `the mark waited ${Date.now() - t0} ms`);
  assert.equal(maerket(h, 9), true, 'the opener was not marked');
  assert.ok(renNote(h, TAB, 'doc-1'), 'the tab itself was not marked');
});

test('r3 R1x the linked mark is stored (ids only) and survives a restart of the worker', async () => {
  const lager = new Map();
  const t = { [TAB]: { opener: 9 }, 9: {} };
  const h = lavHarness({ lager, svar: faner(t) });
  await h.u.hent('markerAgentKode')(9);
  await ventPaa(() => lager.has(LAGER_NOEGLE) && JSON.stringify(lager.get(LAGER_NOEGLE)).includes('linked'));
  assert.deepEqual(JSON.parse(JSON.stringify(lager.get(LAGER_NOEGLE))), { laas: {}, kode: { 9: ['unknown'], [TAB]: ['linked'] } }, 'the stored state is more than tab ids and marks');
  const efter = lavHarness({ side: h.side, lager, svar: faner(t) });
  const u = await medEllerUdenKort(efter, efter.send('secret_to_keychain', KAL));
  assert.equal(u.svar.error, 'document-not-clean', 'a restarted worker forgot the linked mark');
  assert.equal(efter.side.exec.length, 0);
});

test('r3 R1x at the tap the opener chain is looked at again through tabs.get, also when the query that would find the tabs a tab opened does not answer (keychain card and fill)', async () => {
  for (const [art, tryk, vent_] of [['keychain', { op: 'gem' }, /Nothing was saved/], ['fill', { op: 'udfyld', vaerdi: SECRET }, /Nothing was filled/]]) {
    const t = { [TAB]: { opener: 9 }, 9: {} };
    const status = { haenger: false };
    const svar = { ...faner(t) };
    const forespoerg = svar['tabs.query'];
    svar['tabs.query'] = () => (status.haenger ? new Promise(() => {}) : forespoerg());
    const h = lavHarness({ felter: { '#pw': lavFelt(), '#key': tekstEl(KEY, 'Secret key') }, svar });
    const kald = art === 'keychain' ? h.send('secret_to_keychain', KAL) : h.send('fill_secret', KALD);
    const k = await h.kort();
    status.haenger = true;   // from now on only tabs.get says how the tabs hang together
    await h.u.hent('markerAgentKode')(9);   // code in tab 9; tab 7 (opened by 9) is not found by the query, so the mark does not reach it at once
    assert.equal(maerket(h, TAB), false, `${art}: the test did not leave tab 7 unmarked, so it does not test the look at the tap`);
    const r = await h.popup({ ...tryk, id: k.id });
    const svarKald = await kald;
    assert.deepEqual(r, { ok: false, fejl: 'page-changed' }, art);
    assert.equal(svarKald.error, 'document-not-clean', art);
    assert.match(svarKald.note, vent_, art);
    assert.equal(svarKald.__forsegl, undefined, art);
    assert.equal(h.felt._v, undefined, `${art}: something was typed into the page`);
  }
});

test('r3 R1x a script sent in the opener tab while the value is read is looked for before the last look, also when the query that finds the tabs it opened does not answer', async () => {
  const t = { [TAB]: { opener: 9 }, 9: {} };
  const status = { haenger: false };
  const svar = faner(t);
  const forespoerg = svar['tabs.query'];
  svar['tabs.query'] = () => (status.haenger ? new Promise(() => {}) : forespoerg());
  let h = null;
  let scriptMaerket = false;
  svar['scripting.executeScript'] = async (o) => {
    h.side.exec.push({ tabId: o.target?.tabId, frameIds: o.target?.frameIds, world: o.world, handling: o.args?.[0], func: o.func?.name });
    if (o.func?.name === 'noegleriFelt' && o.args?.[0] === 'laes') {
      status.haenger = true;
      await h.u.hent('markerAgentKode')(9);   // the agent's code is sent in tab 9 now; the query is silent, so only tabs.get can tell how tab 7 hangs on it
      scriptMaerket = true;
    }
    return [{ frameId: 0, result: o.func(...somChrome(o.args)) }];
  };
  h = lavHarness({ felter: { '#pw': lavFelt(), '#key': tekstEl(KEY, 'Secret key') }, svar });
  const u = await medEllerUdenKort(h, h.send('secret_to_keychain', KAL));
  assert.equal(scriptMaerket, true, 'the script was not placed during the read: the test proves nothing');
  assert.equal(u.kort ? 'a card was shown' : 'no card', 'no card');
  assert.equal(u.svar.error, 'document-not-clean');
  assert.equal(u.svar.__forsegl, undefined);
});

test('r3 R1x a tabs.get that does not answer is waited for once, not once per step of the chain, and the query still gives the opener chain', async () => {
  const kaede = [20, 21, 22, 23, 24, 25, 26, 27];   // a long chain: 7 -> 20 -> 21 -> ... -> 27
  const t = { [TAB]: { opener: 20 }, ...Object.fromEntries(kaede.map((id, i) => [id, i + 1 < kaede.length ? { opener: kaede[i + 1] } : {}])) };
  const faelles = faner(t);
  const h_ = { haenger: false };
  const h = lavHarness({ svar: { ...faelles, 'tabs.get': (id) => (id === TAB && !h_.haenger ? faelles['tabs.get'](id) : new Promise(() => {})) } });
  await vent(30);
  h_.haenger = true;   // the start of the worker has looked at tab 7; from now on no tabs.get answers
  const t0 = Date.now();
  await h.u.hent('markerAgentKode')(TAB);
  const brugt = Date.now() - t0;
  assert.ok(brugt < 1500, `the script call waited ${brugt} ms for tabs.get`);
  for (const id of kaede) assert.equal(maerket(h, id), true, `tab ${id} of the chain was not marked from the query's answer`);
});
