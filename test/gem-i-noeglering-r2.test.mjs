/**
 * 1.37 (row 9.5), round 2: the findings of the security review (fund/6-9.5-gennemgang-opus.md) and of the measurement of the real `security -i`
 * (fund/6-9.5-security-maaling.md). Next to test/gem-i-noeglering.test.mjs, which holds the first round. Every test runs the real code, and none starts
 * `security`: the keychain is the stand-in of test/hjaelp/noeglering-attrap.mjs, which is CALIBRATED against the measurement in this round (`-c` does not
 * select, `-U` overwrites a foreign item and takes its creator code, a line is cut at 4095 characters, an odd hex is accepted).
 *
 *  F1/F1b/F2  the label (`field`) never carries a part of the key: not from the extension, not from the server (any 8 characters in a row, spaces left out).
 *  K1/K2/M2   one command is one line of at most 4095 characters with its break; the longest value always fits; an answer never says «saved» for a value the
 *             keychain does not hold; the program's own «returned N» and «unable to convert» are failures.
 *  M1         «ours» is read from `"crtr"<uint32>="BMCP"` in a plain find; an item of another program is never replaced, whatever `-c` does.
 *  R1         the agent's own JavaScript is looked for again after the value is read and at the person's tap - for the keychain card and for the fill card.
 * The values are made-up markers; nothing here is a real key.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync, writeFileSync, realpathSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROD } from './hjaelp/udvidelses-sele.mjs';
import { startServer, nytHjem } from './hjaelp/aegte-server.mjs';
import { FalskUdvidelse, vent, venteTil } from './hjaelp/falsk-udvidelse.mjs';
import { P as PROTOKOL } from './hjaelp/bro-i-vm.mjs';
import { lavAttrap, noegle, gemtVaerdi, READ_MAKS } from './hjaelp/noeglering-attrap.mjs';
import { TAB, SECRET, KALD, lavFelt, lavHarness, somChrome } from './hjaelp/hemmelig-sele.mjs';

const N = await import(pathToFileURL(join(ROD, 'mcp-server/noeglering.js')).href);
const bytes = (s) => new TextEncoder().encode(s);
const hexAf = (s) => Buffer.from(s).toString('hex');
const ORIGIN = 'https://login.example';
const KAL = { selector: '#key', service: 'stripe', account: 'main', exists: 'none' };

const K107 = 'sk_live_' + '51Hq7MarkerZ'.repeat(8) + 'Ab3';                              // 107 characters, the size of a Stripe key
const K164 = ('sk-proj-' + 'Zq3rLmMarkerQ7'.repeat(12)).slice(0, 164);                    // 164, the size of an OpenAI key
const K93 = ('github_pat_' + '11MarkerAbCd0'.repeat(8)).slice(0, 93);                     // 93, the size of a GitHub token
const KEY = 'notakey_000000000000000000000077Yt';                                         // 34, as in the first round

/** Do the label and the value share a run of 8 characters, spaces left out? (Written again here, apart from the code under test.) */
function delerOtte(label, v) {
  const rens = (t) => String(t ?? '').replace(/\s+/g, '');
  const a = rens(label), b = rens(v);
  for (let i = 0; i + 8 <= b.length; i++) if (a.includes(b.slice(i, i + 8))) return true;
  return false;
}

function tekstEl(tekst, label) {
  const el = lavFelt({ tag: 'CODE', label });
  el.textContent = tekst; el.innerText = tekst;
  return el;
}
const lavNoegle = (tekst = KEY, label = 'Secret key', ekstra = {}) => lavHarness({ felter: { '#pw': lavFelt(), '#key': tekstEl(tekst, label) }, ...ekstra });
/** The call, the card, the tap: what the extension answers (the sealed value left in, as the bridge would seal it). */
async function gemViaKort(h, kald = KAL) {
  const svar = h.send('secret_to_keychain', kald);
  const k = await h.kort();
  assert.deepEqual(await h.popup({ op: 'gem', id: k.id }), { ok: true });
  return { k, svar: await svar };
}

/**
 * The call and the card, whichever comes first. A card that was made is tapped (op `gem`, or `udfyld` with the value) so that the call ends and no timer is
 * left behind; a call that ends without a card gives its answer. { svar } when it ended without a card, { kort, svar } when there was one.
 */
async function medEllerUdenKort(h, kald, tryk = { op: 'gem' }) {
  const utfald = await Promise.race([kald.then((r) => ({ svar: r })), h.kort().then((k) => ({ kort: k }), () => ({ intet: true }))]);
  if (!utfald.kort) return utfald.svar ? utfald : { svar: await kald };
  await h.popup({ ...tryk, id: utfald.kort.id });
  return { kort: utfald.kort, svar: await kald };
}

// ── The stand-in is what the measurement says ─────────────────────────────────────────────────────────────────────────────────

test('r2 the stand-in keychain does what the measured `security -i` does (rows 1-4 of the measurement)', async () => {
  const a = lavAttrap({ items: new Map([[noegle('browser-mcp.t', 'x'), { creator: 'ABCD', hex: hexAf('old') }]]) });
  // Row 3: -c does not select. An item of another program answers `find -c BMCP`, and its creator code is in the answer.
  let r = await a.koerer(bytes('find-generic-password -c BMCP -s browser-mcp.t -a x\n'));
  assert.equal(r.status, 0);
  assert.match(r.ud, /^\s*"crtr"<uint32>="ABCD"$/m);
  // Row 3, not found: exit 44 and «could not be found».
  r = await a.koerer(bytes('find-generic-password -s browser-mcp.t -a nobody\n'));
  assert.equal(r.status, 44);
  assert.match(r.tekst, /could not be found in the keychain/);
  // Row 4: without -U an item that is there is refused; with -U it is overwritten WHATEVER its creator, and the creator becomes ours.
  r = await a.koerer(bytes(`add-generic-password -s browser-mcp.t -a x -c BMCP -X ${hexAf('new')}\n`));
  assert.notEqual(r.status, 0);
  assert.equal(gemtVaerdi(a, 'browser-mcp.t', 'x'), 'old');
  r = await a.koerer(bytes(`add-generic-password -s browser-mcp.t -a x -c BMCP -U -X ${hexAf('new')}\n`));
  assert.equal(r.status, 0);
  assert.deepEqual(a.items.get(noegle('browser-mcp.t', 'x')), { creator: 'BMCP', hex: hexAf('new') });
  // Row 2b: an odd hex is NOT refused: exit 0, nothing said, and the item holds another value.
  r = await a.koerer(bytes('add-generic-password -s browser-mcp.t -a odd -c BMCP -X abc\n'));
  assert.deepEqual({ status: r.status, tekst: r.tekst }, { status: 0, tekst: '' });
  assert.notEqual(a.items.get(noegle('browser-mcp.t', 'odd')).hex, 'abc');
  // Row 1: a line of 4094 characters (and its break) is read whole; one of 4095 is run whole and its break is an EMPTY command, so the exit is 0 although
  // the command failed (the find answers 44); a line of 4096 is cut, the first part is run, and the rest is a command of its own.
  const find = (n) => { const p = 'find-generic-password -s browser-mcp.t -a '; return p + 'a'.repeat(n - p.length); };
  const b = lavAttrap();
  assert.equal((await b.koerer(bytes(find(4094) + '\n'))).status, 44);
  assert.deepEqual(b.kommandoer.map((x) => x.length), [4094]);
  const c = lavAttrap();
  assert.equal((await c.koerer(bytes(find(4095) + '\n'))).status, 0, 'the exit code of an empty command after the line');
  assert.deepEqual(c.kommandoer.map((x) => x.length), [4095, 0]);
  const d = lavAttrap();
  const rd = await d.koerer(bytes(find(4096) + '\n'));
  assert.deepEqual(d.kommandoer.map((x) => x.length), [READ_MAKS, 1]);
  assert.equal(rd.status, 1, 'the exit code of the last command, which is the rest of the line');
  assert.match(rd.tekst, /unknown command/);
});

// ── K1 / K2 / M2 · one command, one read ──────────────────────────────────────────────────────────────────────────────────────

test('r2 K1 the longest value the tool takes is ONE read of the program (at most 4095 characters with its break), with the longest names and -U as well', async () => {
  const lang = 'n'.repeat(64);
  for (const [service, account, erstat] of [['a', 'b', false], ['a', 'b', true], [lang, lang, false], [lang, lang, true]]) {
    const items = new Map(erstat ? [[noegle('browser-mcp.' + service, account), { creator: 'BMCP', hex: hexAf('old') }]] : []);
    const a = lavAttrap({ items });
    N.saetKoerer(a.koerer, 'darwin');
    try {
      const v = 'v'.repeat(N.VAERDI_MAKS_BYTES);
      const g = await N.gem({ service, account, vaerdi: bytes(v), erstat });
      const tilfoej = a.tilfoej();
      assert.deepEqual(g, erstat ? { ok: false, error: 'keychain-write-unverified' } : { ok: true, erstattet: false }, `${service.length}+${account.length} erstat=${erstat}: ${JSON.stringify(g)} (add line: ${tilfoej[0]?.length} characters)`);
      assert.ok(tilfoej[0].length <= READ_MAKS, `the add line is ${tilfoej[0].length} characters with its break`);
      assert.equal(a.kommandoer.length, a.linjer.length, 'the program cut a line and ran the rest as another command');
      assert.equal(gemtVaerdi(a, 'browser-mcp.' + service, account), v, 'the keychain holds another value than the one given');
    } finally { N.saetKoerer(null); }
  }
});

test('r2 K1 a value over the ceiling is refused before the program is started: value-too-long, and nothing was run', async () => {
  const a = lavAttrap();
  N.saetKoerer(a.koerer, 'darwin');
  try {
    for (const n of [N.VAERDI_MAKS_BYTES + 1, 2048, 5000]) {
      const g = await N.gem({ service: 'stripe', account: 'main', vaerdi: bytes('v'.repeat(n)), erstat: false });
      assert.deepEqual(g, { ok: false, error: 'value-too-long' }, `${n} bytes`);
    }
    assert.deepEqual(a.linjer, [], 'the program was run for a value that cannot be on one line');
    assert.equal(a.items.size, 0);
  } finally { N.saetKoerer(null); }
});

test('r2 K1/M2 linjeFejl: a command of more than 4095 characters with its break, or an -X with an odd or empty hex, is never given to the program', () => {
  assert.equal(typeof N.linjeFejl, 'function', 'mcp-server/noeglering.js has no linjeFejl');
  const add = (hex) => bytes(`add-generic-password -s browser-mcp.s -a a -c BMCP -X ${hex}\n`);
  const fyld = (n) => { const p = bytes('add-generic-password -s browser-mcp.s -a a -c BMCP -X '); return new Uint8Array([...p, ...bytes('a'.repeat(n - p.length - 1)), 0x0a]); };
  assert.equal(N.linjeFejl(fyld(4095)), null, '4094 characters and the break');
  assert.equal(N.linjeFejl(fyld(4096)), 'value-too-long', '4095 characters and the break');
  assert.equal(N.linjeFejl(fyld(5000)), 'value-too-long');
  assert.equal(N.linjeFejl(add('abcd')), null);
  assert.equal(N.linjeFejl(add('abc')), 'secret-failed', 'an odd hex is accepted by the program and stores another value');
  assert.equal(N.linjeFejl(add('')), 'secret-failed');
  assert.equal(N.linjeFejl(bytes('find-generic-password -s browser-mcp.s -a main\n')), null);
});

test('r2 K2 whatever the length, the answer and the keychain agree: «saved» means the keychain holds exactly the value, a refusal means it is unchanged', async () => {
  const MAKS = N.VAERDI_MAKS_BYTES;
  const laengder = [...new Set([1, 500, 1500, MAKS - 1, MAKS, MAKS + 1, 2019, 2020, 2021, 2022, 2047, 2048, 2049])];
  for (const erstat of [false, true]) {
    for (const n of laengder) {
      const items = new Map(erstat ? [[noegle('browser-mcp.stripe', 'mainx'), { creator: 'BMCP', hex: hexAf('OLD-VALUE') }]] : []);
      const a = lavAttrap({ items });
      N.saetKoerer(a.koerer, 'darwin');
      try {
        const v = 'y'.repeat(n - 1) + '-';   // the last byte is 0x2d: the last hex character is «d», the start of a command name
        const g = await N.gem({ service: 'stripe', account: 'mainx', vaerdi: bytes(v), erstat });
        const gemt = gemtVaerdi(a, 'browser-mcp.stripe', 'mainx');
        const hvad = `${n} bytes, erstat=${erstat}: ${JSON.stringify(g)}, the keychain holds ${gemt === null ? 'nothing' : gemt.length + ' characters'}`;
        // Part 10.11: Replace is written, but never called «saved»: «unverified» is its answer when the program ran.
        const skrevet = g.ok || g.error === 'keychain-write-unverified';
        if (skrevet) {
          assert.equal(gemt, v, hvad);
          assert.equal(g.ok, !erstat, hvad);
        } else assert.equal(gemt, erstat ? 'OLD-VALUE' : null, `a refusal that left the keychain changed: ${hvad}`);
        assert.equal(skrevet, n <= MAKS, hvad);   // a value up to the ceiling is written, one above it is refused
      } finally { N.saetKoerer(null); }
    }
  }
});

test('r2 K2 the program\'s own words for a failure count: «<command>: returned N» and «unable to convert» are not «saved»; «returned 0» is no failure', async () => {
  const gammel = () => new Map([[noegle('browser-mcp.stripe', 'main'), { creator: 'BMCP', hex: hexAf('OLD-VALUE') }]]);
  const fejltekster = ['add-generic-password: returned 45\n', 'add-generic-password: returned -25299\n',
    'security: Unable to convert password data (-X must specify valid hex digits)\n', 'unable to convert\nadd-generic-password: returned 2\n'];
  for (const tekst of fejltekster) {
    // The program answers exit 0 (as `-i` does when the last command was an empty one), says this on standard error, and the item stays as it was.
    const a = lavAttrap({ items: gammel() });
    N.saetKoerer(async (stdin) => (Buffer.from(stdin).toString('utf8').startsWith('add-generic-password') ? { status: 0, ud: '', tekst, fejl: '' } : a.koerer(stdin)), 'darwin');
    try {
      const g = await N.gem({ service: 'stripe', account: 'main', vaerdi: bytes(KEY), erstat: true });
      assert.equal(g.ok, false, `${JSON.stringify(tekst)} was taken for a replaced item: ${JSON.stringify(g)}`);
      assert.equal(gemtVaerdi(a, 'browser-mcp.stripe', 'main'), 'OLD-VALUE');
    } finally { N.saetKoerer(null); }
  }
  for (const tekst of ['', 'add-generic-password: returned 0\n']) {
    const a = lavAttrap();
    N.saetKoerer(async (stdin) => { const r = await a.koerer(stdin); return Buffer.from(stdin).toString('utf8').startsWith('add-generic-password') ? { ...r, tekst } : r; }, 'darwin');
    try {
      assert.deepEqual(await N.gem({ service: 'stripe', account: 'main', vaerdi: bytes(KEY), erstat: false }), { ok: true, erstattet: false }, JSON.stringify(tekst));
    } finally { N.saetKoerer(null); }
  }
});

// ── M1 · «ours» is read from the creator code in the answer, never from -c ────────────────────────────────────────────────────

test('r2 M1 an item of another program, or one without a creator code, is foreign: find never uses -c, and Replace never writes over it', async () => {
  const items = new Map([
    [noegle('browser-mcp.taget', 'main'), { creator: 'ABCD', hex: hexAf('theirs') }],
    [noegle('browser-mcp.uden', 'main'), { creator: '', hex: hexAf('nocreator') }],
    [noegle('browser-mcp.vores', 'main'), { creator: 'BMCP', hex: hexAf('ours') }]]);
  const a = lavAttrap({ items });
  N.saetKoerer(a.koerer, 'darwin');
  try {
    assert.equal(await N.undersoeg('taget', 'main'), 'foreign');
    assert.equal(await N.undersoeg('uden', 'main'), 'foreign');
    assert.equal(await N.undersoeg('vores', 'main'), 'ours');
    assert.equal(await N.undersoeg('ny', 'main'), 'none');
    assert.ok(a.kald.filter((k) => k.cmd === 'find-generic-password').every((k) => !k.c), '-c was sent to find, which does not select on the creator code');
    for (const service of ['taget', 'uden']) for (const erstat of [true, false]) {
      assert.deepEqual(await N.gem({ service, account: 'main', vaerdi: bytes(KEY), erstat }), { ok: false, error: 'exists-not-ours' }, `${service} erstat=${erstat}`);
    }
    assert.equal(a.tilfoej().length, 0, 'something was written over an item that is not ours');
    assert.deepEqual(a.items.get(noegle('browser-mcp.taget', 'main')), { creator: 'ABCD', hex: hexAf('theirs') });
    assert.deepEqual(a.items.get(noegle('browser-mcp.uden', 'main')), { creator: '', hex: hexAf('nocreator') });
    // Ours is still replaced, and the creator code stays ours.
    assert.deepEqual(await N.gem({ service: 'vores', account: 'main', vaerdi: bytes(KEY), erstat: true }), { ok: false, error: 'keychain-write-unverified' });
    assert.deepEqual(a.items.get(noegle('browser-mcp.vores', 'main')), { creator: 'BMCP', hex: hexAf(KEY) });
  } finally { N.saetKoerer(null); }
});

test('r2 M1 an item that the program does not say who made is unclear: it is never taken for ours, and nothing is written', async () => {
  const uden = { status: 0, ud: 'keychain: "x"\nversion: 512\nclass: "genp"\nattributes:\n    "acct"<blob>="main"\n    "svce"<blob>="browser-mcp.x"\n', tekst: '' };
  const linjer = [];
  N.saetKoerer(async (stdin) => { linjer.push(Buffer.from(stdin).toString('utf8')); return uden; }, 'darwin');
  try {
    assert.equal(await N.undersoeg('x', 'main'), 'unclear');
    for (const erstat of [true, false]) assert.deepEqual(await N.gem({ service: 'x', account: 'main', vaerdi: bytes(KEY), erstat }), { ok: false, error: 'keychain-unreadable' });
    assert.ok(!linjer.some((l) => l.startsWith('add-generic-password')), 'something was written');
  } finally { N.saetKoerer(null); }
});

// ── F1 / F1b · the extension: the label never carries a part of the key ──────────────────────────────────────────────────────

test('r2 F1/F1b the extension: a label that is the key, or holds a part of it after other words, is not shown and not answered - for keys of 93, 107 and 164 characters', async () => {
  const fund = [];
  for (const noegleTekst of [K93, K107, K164]) {
    for (const label of [noegleTekst, 'Secret key ' + noegleTekst, 'Key: ' + noegleTekst.slice(0, 40), noegleTekst.slice(20) + ' (copy)']) {
      const h = lavNoegle(noegleTekst, label);
      const { k, svar } = await gemViaKort(h);
      const { __forsegl, ...tilServer } = svar;
      assert.equal(__forsegl.vaerdi, noegleTekst);
      if (delerOtte(tilServer.field, noegleTekst)) fund.push(`${noegleTekst.length} chars, label ${JSON.stringify(label.slice(0, 30))}...: field carries ${JSON.stringify(tilServer.field)}`);
      if (delerOtte(JSON.stringify(k), noegleTekst.slice(4, -4))) fund.push(`${noegleTekst.length} chars: the card carries the label ${JSON.stringify(k.felt)}`);
      assert.equal(tilServer.field, 'code', 'the card names the kind of element instead');
    }
  }
  assert.deepEqual(fund, [], fund.join('\n'));
});

test('r2 F1 the extension: the label was folded (line breaks and spaces) and the value was not, and it is still found; a label that is only a name stays', async () => {
  // Words of 5 characters, so that no run of 8 characters is free of a line break: only leaving the breaks and spaces out of both finds the value in the label.
  const flerLinjer = 'ab12c\ncd34e\nef56g\ngh78i';   // the element's text with line breaks; the label below is the same words in one line
  const h = lavNoegle(flerLinjer, 'Key ab12c cd34e ef56g gh78i');
  const { svar } = await gemViaKort(h);
  assert.equal(svar.field, 'code', `the label that holds the value in one line was answered: ${JSON.stringify(svar.field)}`);
  assert.equal(svar.__forsegl.vaerdi, flerLinjer);
  for (const label of ['Secret key', 'API key (live)', 'Stripe']) {
    const { svar: s2 } = await gemViaKort(lavNoegle(K107, label));
    assert.equal(s2.field, label, 'a label that has nothing of the value was dropped');
  }
});

test('r2 K1 the extension reads at most 1950 bytes: 1950 is sealed, 1951 is refused with no card (also in bytes of æ)', async () => {
  const MAKS = 1950;
  const { svar } = await gemViaKort(lavNoegle('x'.repeat(MAKS), 'Secret key'));
  assert.equal(svar.__forsegl.vaerdi.length, MAKS);
  const { svar: s2 } = await gemViaKort(lavNoegle('æ'.repeat(MAKS / 2), 'Secret key'));
  assert.equal(new TextEncoder().encode(s2.__forsegl.vaerdi).length, MAKS);
  for (const tekst of ['x'.repeat(MAKS + 1), 'æ'.repeat(MAKS / 2 + 1)]) {
    const h = lavNoegle(tekst, 'Secret key');
    const u = await medEllerUdenKort(h, h.send('secret_to_keychain', KAL));
    assert.equal(u.kort ? 'a card was shown for a text that cannot be saved' : 'no card', 'no card');
    assert.equal(u.svar.error, 'value-too-long', JSON.stringify(u.svar).slice(0, 200));
    assert.match(u.svar.note, /1950 bytes/);
  }
});

// ── R1 · the agent's own JavaScript, looked for again ─────────────────────────────────────────────────────────────────────────

const AEGTE = 'notakey_51GENUINEgenuineGENUINE00WXYZ';
const AGENTENS = 'notakey_51AGENTSagentsAGENTSA00WXYZ';   // the same first and last four characters

/**
 * A harness whose page runs ONE extra action at the moment the extension asks the page for `handling` with the function `funk`: the agent sends
 * browser_execute_script as a second call at the same time (it marks the document at once, before the code is sent). `paaLaes` is what the code does to the page.
 */
function medSamtidigtScript({ felter, funk, handling, paaLaes }) {
  let h = null, scriptKald = null;
  const hvad = { scriptMaerket: false };
  h = lavHarness({ felter, svar: {
    'scripting.executeScript': async (o) => {
      const navn = o.func?.name, arg0 = o.args?.[0];
      h.side.exec.push({ tabId: o.target?.tabId, frameIds: o.target?.frameIds, world: o.world, handling: arg0, func: navn });
      if (navn === funk && arg0 === 'find') {
        scriptKald = h.send('execute_script', { code: '1' });
      }
      if (navn === funk && arg0 === handling) {
        await vent(60);   // the two calls run side by side; the second has marked the document before its code is sent
        hvad.scriptMaerket = true;
        paaLaes?.();
      }
      return [{ frameId: 0, result: o.func(...somChrome(o.args)) }];
    },
  } });
  return { h, hvad, scriptSvar: () => scriptKald };
}

test('r2 R1 a script that the agent sends while the key is looked up and read marks the document, and the card is refused - the agent\'s text is never shown or sealed', async () => {
  const el = tekstEl(AEGTE, 'Secret key');
  const { h, hvad, scriptSvar } = medSamtidigtScript({ felter: { '#pw': lavFelt(), '#key': el }, funk: 'noegleriFelt', handling: 'laes',
    paaLaes: () => { el.textContent = AGENTENS; el.innerText = AGENTENS; } });   // what the script does to the page
  const utfald = await medEllerUdenKort(h, h.send('secret_to_keychain', KAL));   // a card that was made is tapped, as a person would, so that the call ends
  const gemt = utfald.kort ? utfald.svar.__forsegl?.vaerdi ?? null : null;
  await scriptSvar();
  assert.equal(hvad.scriptMaerket, true, 'the parallel script was not placed before the read: the test proves nothing');
  assert.equal(utfald.kort ? `a card was shown: ${utfald.kort.visning}, sealed ${gemt}` : 'no card', 'no card');
  assert.equal(utfald.svar.error, 'document-not-clean');
  assert.equal(utfald.svar.__forsegl, undefined);
  assert.ok(!JSON.stringify(utfald.svar).includes(AGENTENS) && !JSON.stringify(utfald.svar).includes(AEGTE));
  assert.equal((await h.popup({ op: 'status' })).kort, null);
});

test('r2 R1 a script sent after the card was made (it passed the lock just before it) is looked for at the tap: nothing is sealed', async () => {
  const h = lavNoegle(KEY);
  const kald = h.send('secret_to_keychain', KAL);
  const k = await h.kort();
  await h.u.hent('markerAgentKode')(TAB);   // the mark of a script that was sent while the lock was placed
  const tryk = await h.popup({ op: 'gem', id: k.id });
  const svar = await kald;
  assert.deepEqual(tryk, { ok: false, fejl: 'page-changed' });
  assert.equal(svar.error, 'document-not-clean');
  assert.equal(svar.__forsegl, undefined);
  assert.ok(!JSON.stringify(svar).includes(KEY.slice(0, 12)), 'the value is in the answer');
  assert.match(svar.note, /Nothing was saved/);
  assert.equal((await h.popup({ op: 'status' })).kort, null);
});

test('r2 R1 a script that the lock refuses while the card is open never ran, so it is not a mark: the tap still saves', async () => {
  for (const [metode, params] of [['execute_script', { code: '1' }], ['select_frame', { frame_index: 0, code: '1' }]]) {
    const h = lavNoegle(KEY);
    const kald = h.send('secret_to_keychain', KAL);
    const k = await h.kort();
    assert.equal((await h.send(metode, params)).error, 'tab-locked-for-secret', metode);
    assert.deepEqual(await h.popup({ op: 'gem', id: k.id }), { ok: true }, `${metode}: the tap was refused because of a script that never ran`);
    assert.deepEqual((await kald).__forsegl, { vaerdi: KEY });
  }
});

test('r2 R1 a script that a dialog on the page holds back (#159) never ran, so it is not a mark; the same script after the dialog is one', async () => {
  for (const [metode, params] of [['execute_script', { code: '1' }], ['select_frame', { frame_index: 0, code: '1' }]]) {
    const h = lavNoegle(KEY);
    const sendt = () => h.optager.til('debugger.sendCommand').filter((c) => c.args[1] === 'Runtime.evaluate').length;
    h.u.hent('dialogFaner').set(TAB, { boks: { type: 'confirm', message: 'x' } });
    const holdt = await h.send(metode, params);
    assert.equal(holdt.error, 'dialog-open', `${metode}: ${JSON.stringify(holdt)}`);
    assert.equal(holdt.sent, false, metode);
    assert.equal(sendt(), 0, `${metode}: code went to a page that a dialog holds`);
    assert.equal(h.u.hent('agentKodeDok').has(TAB), false, `${metode}: a script that never ran marked the document`);
    h.u.hent('dialogFaner').delete(TAB);
    await h.send(metode, params);
    assert.equal(h.u.hent('agentKodeDok').has(TAB), true, `${metode}: the script ran and left no mark`);
    assert.equal((await h.send('secret_to_keychain', KAL)).error, 'document-not-clean', metode);
  }
});

test('r2 R1 in browser_fill_secret (2.5b): a script sent while the field is looked up refuses the card', async () => {
  const { h, hvad, scriptSvar } = medSamtidigtScript({ felter: { '#pw': lavFelt() }, funk: 'hemmeligtFelt', handling: 'find' });
  // For the fill tool the page is only asked once (find): the script is sent in that very call, and the answer must see its mark.
  const utfald = await medEllerUdenKort(h, h.send('fill_secret', KALD), { op: 'udfyld', vaerdi: SECRET });
  await scriptSvar();
  assert.equal(hvad.scriptMaerket, true, 'the parallel script was not placed during the look: the test proves nothing');
  assert.equal(utfald.kort ? 'a card was shown' : 'no card', 'no card');
  assert.equal(utfald.svar.error, 'document-not-clean');
  assert.equal(h.felt._v, undefined, 'something was typed into the field');
});

test('r2 R1 in browser_fill_secret (2.5b): a script sent after the card was made is looked for at «Fill»: nothing is typed into the page', async () => {
  const h = lavHarness();
  const kald = h.send('fill_secret', KALD);
  const k = await h.kort();
  await h.u.hent('markerAgentKode')(TAB);
  const tryk = await h.popup({ op: 'udfyld', id: k.id, vaerdi: SECRET });
  const svar = await kald;
  assert.deepEqual(tryk, { ok: false, fejl: 'page-changed' });
  assert.equal(svar.error, 'document-not-clean');
  assert.equal(svar.filled, false);
  assert.match(svar.note, /Nothing was filled/);
  assert.equal(h.felt._v, undefined, 'the value was typed into the page');
  assert.ok(!JSON.stringify(svar).includes(SECRET));
});

// ── The real server ───────────────────────────────────────────────────────────────────────────────────────────────────────────

const PRELOAD = pathToFileURL(join(ROD, 'test/hjaelp/noeglering-attrap-forlaesning.mjs')).href;
function attrapMappe() {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), 'bmcp-95r2-')));
  return { d, tilstand: join(d, 'noeglering.json'), log: join(d, 'security.log'),
    linjer() { return existsSync(this.log) ? readFileSync(this.log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).t) : []; },
    items() { return new Map(existsSync(this.tilstand) ? JSON.parse(readFileSync(this.tilstand, 'utf8')) : []); },
    saet(items) { writeFileSync(this.tilstand, JSON.stringify([...items])); },
    ryd() { if (/\/bmcp-95r2-[A-Za-z0-9]+$/.test(this.d)) rmSync(this.d, { recursive: true, force: true }); } };
}
async function parretServer({ svar, items = null } = {}) {
  const m = attrapMappe();
  if (items) m.saet(items);
  const s = await startServer({ hjem: nytHjem(), env: { NODE_OPTIONS: `--import=${PRELOAD}`, SV_ATTRAP_STATE: m.tilstand, SV_ATTRAP_LOG: m.log } });
  const { port, foerste } = await s.bind();
  const u = await new FalskUdvidelse({ port, svar }).forbind();
  u.hilsen();
  await u.ventPaa('pair_offer');
  await venteTil(() => u.noeglepar, 30000);
  const krav = await foerste;
  assert.equal(krav.json.error, 'pairing-needed');
  u.indsaetKode(krav.json.code);
  await u.ventPaa('pair_ok');
  await venteTil(() => u.parret);
  await vent(80);
  const K = [...u.noegler.values()][0];
  const sess = await PROTOKOL.afledSessionsnoegle(await PROTOKOL.importerK(K));
  const send0 = u.ws.send.bind(u.ws);
  u.ws.send = (d, ...r) => {
    let msg = null; try { msg = JSON.parse(String(d)); } catch { /* not ours */ }
    if (!(msg && msg.result && msg.result.__forsegl)) return send0(d, ...r);
    const { __forsegl: f, ...rest } = msg.result;
    PROTOKOL.krypterVaerdi(sess, PROTOKOL.ROLLE_VAERDI_UDVIDELSE, 'keychain:' + msg.id, f.vaerdi)
      .then((sealed) => send0(JSON.stringify({ id: msg.id, result: { ...rest, sealed } })),
        (e) => send0(JSON.stringify({ id: msg.id, error: 'the test could not seal: ' + e.message })));
  };
  return { s, u, m };
}
const svarMed = (v, felt) => (c) => (c.method === 'secret_to_keychain' ? { ok: true, approved: true, field: felt, origin: ORIGIN, __forsegl: { vaerdi: v } } : { ok: true });

test('r2 F2/K1 at the real server: a field that holds a part of the value never reaches the agent, a plain name does, and a value over the ceiling is refused before the program', { timeout: 240000 }, async () => {
  const { s, u, m } = await parretServer({ svar: svarMed(K107, 'Secret key') });
  try {
    let n = 0;
    const kald = async (v, felt) => { u.svarKommando = svarMed(v, felt); return s.kald('browser_secret_to_keychain', { selector: '#key', service: 'stripe', account: 'konto' + (++n) }); };
    // A field that holds 67 characters of the key after other words, the shortened key itself, and the key's tail: none of it is passed on.
    for (const felt of ['Secret key ' + K107.slice(0, 67) + '…', K107.slice(0, 79) + '…', 'Copy ' + K107.slice(60, 107)]) {
      const r = await kald(K107, felt);
      assert.equal(r.json.saved, true, r.tekst);
      assert.ok(!('field' in r.json), `field was passed on: ${JSON.stringify(r.json.field)}`);
      assert.ok(!r.tekst.includes(felt.slice(12, 28)), 'a part of the key is in the answer');
    }
    // The folded label of a value with line breaks (the extension does it first; this is the server's own look).
    const lin = await kald('ab12c\ncd34e\nef56g\ngh78i', 'Key ab12c cd34e ef56g gh78i');
    assert.equal(lin.json.saved, true, lin.tekst);
    assert.ok(!('field' in lin.json), `field was passed on: ${JSON.stringify(lin.json.field)}`);
    // A name that has nothing of the value is passed on, with the origin.
    const navn = await kald(K107, 'Secret key');
    assert.equal(navn.json.field, 'Secret key');
    assert.equal(navn.json.origin, ORIGIN);
    // 2040 bytes sealed by an extension that does not hold the ceiling: refused before the program, nothing written for it.
    const foer = m.linjer().filter((l) => l.startsWith('add-generic-password')).length;
    const lang = await kald('z'.repeat(2040), 'Secret key');
    assert.equal(lang.json.saved, false);
    assert.equal(lang.json.error, 'value-too-long', lang.tekst);
    assert.equal(m.linjer().filter((l) => l.startsWith('add-generic-password')).length, foer, 'the program was told to add a value that cannot be on one line');
    assert.ok(!lang.tekst.includes('zzzzzzzz'));
  } finally { await s.stop(); m.ryd(); }
});

test('r2 M1 at the real server: an item of another program is refused before any card, also when the program\'s find answers it for -c', { timeout: 240000 }, async () => {
  const items = new Map([[noegle('browser-mcp.stripe', 'main'), { creator: 'ABCD', hex: hexAf('theirs') }]]);
  const { s, u, m } = await parretServer({ svar: svarMed(KEY, 'Secret key'), items });
  try {
    const r = await s.kald('browser_secret_to_keychain', { selector: '#key', service: 'stripe', account: 'main' });
    assert.equal(r.json.error, 'exists-not-ours', r.tekst);
    assert.ok(!u.kommandoer.some((c) => c.method === 'secret_to_keychain'), 'the extension was asked to show a card for an item that is not ours');
    assert.equal(m.linjer().filter((l) => l.startsWith('add-generic-password')).length, 0);
    assert.ok(m.linjer().every((l) => !/ -c /.test(l)), 'find was told -c');
    assert.deepEqual(m.items().get(noegle('browser-mcp.stripe', 'main')), { creator: 'ABCD', hex: hexAf('theirs') });
  } finally { await s.stop(); m.ryd(); }
});
