/**
 * 2.5c: the flow has a row for browser_download, and the row is held to the code.
 *
 * The README says «all 51 tools are exercised» and the release gate (spaerre.yml) counts the tools the flow touches (DAEKNING), so the tool needs its row. The row
 * (test/flow/run.mjs) opens a page with ONE button (test/flow/fixture-download.html) that fetches a file the flow's own server sends with
 * Content-Disposition: attachment, clicks it with browser_download, and reads the FILE on the disk, not only the answer. It also saves a plain text file (by
 * address and by a click that opens it in the tab), saves a PDF the same two ways and meets a click that ends in a page (no-download).
 *
 * Nothing here runs the flow or a browser. The row's own logic is run with stand-ins (the way test/flow-hemmelige-raekker.test.mjs does it); the page and the
 * server routes it points at are held to the source of run.mjs; and the answer fields it reads are the fields the real server answers with (that is held by
 * test/download-maaling.test.mjs, which runs the real server).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { TOOLS } from '../mcp-server/tools.js';

const ROD = dirname(dirname(fileURLToPath(import.meta.url)));
const run = readFileSync(join(ROD, 'test/flow/run.mjs'), 'utf8');
const hentSide = readFileSync(join(ROD, 'test/flow/fixture-download.html'), 'utf8');
const antal = (tekst, del) => tekst.split(del).length - 1;
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;

// ── The count: the tool has exactly one row, and it is not required against a published extension that is too old for it ────────────────────────────────────

test('the flow has one row named browser_download, and says «not required» once, for a published extension older than 1.37', () => {
  assert.ok(TOOLS.some((t) => t.name === 'browser_download'));
  assert.equal(antal(run, "proev('browser_download'"), 1, 'the row runs once');
  assert.equal(antal(run, "ikkeKraevet('browser_download'"), 1, '«not required» is said once');
  assert.match(run, /if \(NYE\.has\('browser_download'\)\) ikkeKraevet\('browser_download'[^\n]*\n\s*else await proev\('browser_download'/, 'the row is chosen by NYE, as the secret tools');
});

test('the README line «all N tools are exercised» says the number of tools', () => {
  for (const f of ['README.md', 'mcp-server/README.md']) {
    const linje = readFileSync(join(ROD, f), 'utf8').split('\n').find((l) => l.includes('tools are exercised'));
    assert.equal(Number(/all (\d+) tools are exercised/.exec(linje)?.[1]), TOOLS.length, f);
  }
});

test('the tool needs the tab in front: browser_download is in KRAEVER_FOKUS (a click is real input that Chrome does not give a tab in the background)', () => {
  const sæt = /const KRAEVER_FOKUS = new Set\(\[([^\]]*)\]\)/.exec(run)?.[1] || '';
  assert.match(sæt, /'browser_download'/);
});

// ── The page and the server routes the row points at ───────────────────────────────────────────────────────────────────────────────────────────────────────────

test('the page has one button, #hent, that goes to the file the server sends as an attachment, a link to a plain text file (#vis) and a link to a page (#side)', () => {
  assert.equal(antal(hentSide, '<button '), 1);
  assert.match(hentSide, /<button id="hent"[^>]*onclick="location\.href='\/hent\/flow-fil\.bin'"/);
  assert.match(hentSide, /<a id="vis" href="\/vis\/tekst">/);
  assert.match(hentSide, /<a id="pdf" href="\/pdf\/flow\.pdf">/);
  assert.match(hentSide, /<a id="side" href="\/hent-side\?igen">/);
  assert.doesNotMatch(hentSide, /<script/i, 'the page runs no script of ours: a download is not blocked by one');
});

test('the flow server: /hent/ is an attachment named flow-fil.bin with its length, /vis/ is plain text, /hent-side is the page', () => {
  assert.match(run, /req\.url\.startsWith\('\/hent\/'\)[\s\S]{0,400}'content-type': 'application\/octet-stream', 'content-disposition': 'attachment; filename="flow-fil\.bin"', 'content-length': DOWNLOAD_FIL\.length/);
  assert.match(run, /req\.url\.startsWith\('\/vis\/'\)[\s\S]{0,200}'content-type': 'text\/plain; charset=utf-8'[\s\S]{0,60}res\.end\(VIS_TEKST\)/);
  assert.match(run, /req\.url\.startsWith\('\/pdf\/'\)[\s\S]{0,260}'content-type': 'application\/pdf'[\s\S]{0,60}res\.end\(PDF_FIL\)/);
  assert.match(run, /req\.url\.startsWith\('\/hent-side'\)[\s\S]{0,200}res\.end\(hentHtml\)/);
  // the routes come before the catch-all that answers every other address with the fixture page
  assert.ok(run.indexOf("req.url.startsWith('/hent/')") < run.indexOf("res.end(html);"), 'the routes stand after the catch-all');
  assert.match(run, /const hentHtml = readFileSync\(join\(her, 'fixture-download\.html'\), 'utf8'\);/);
});

// ── The row: its own logic, run with stand-ins (no browser) ────────────────────────────────────────────────────────────────────────────────────────────────────

const a = run.indexOf('// 1.37 (2.5c): browser_download.');
const b = run.indexOf("  await proev('browser_recording'");
const SEKTION = a > 0 && b > a ? run.slice(a, b) : '';
const fa = run.indexOf('const DOWNLOAD_FIL = Buffer.alloc(');
const fb = run.indexOf('\n', run.indexOf('const PDF_FIL = '));
const FILKODE = fa > 0 && fb > fa ? run.slice(fa, fb) : '';
const BASE = 'http://127.0.0.1:4010';

/** The file the flow's server sends, made by the very lines of run.mjs. */
const { DOWNLOAD_FIL, DOWNLOAD_SHA, VIS_TEKST, PDF_FIL } = new Function('createHash', `${FILKODE}\nreturn { DOWNLOAD_FIL, DOWNLOAD_SHA, VIS_TEKST, PDF_FIL };`)(createHash);

test('the file the flow sends is bigger than one 1 MB piece, so a row that is green has crossed a piece boundary', () => {
  assert.ok(SEKTION.length > 600 && SEKTION.length < 9000, 'the row is not between the markers where it should be');
  assert.ok(DOWNLOAD_FIL.length > 1048576 && DOWNLOAD_FIL.length < 100 * 1048576);
  assert.equal(DOWNLOAD_SHA, createHash('sha256').update(DOWNLOAD_FIL).digest('hex'));
});

/**
 * Runs the row with stand-ins for the tool. `svar(navn, args, mappe, log)` answers a browser_download call the way the real server would, and writes the
 * file where it would; it returns { data, tekst, isError }. Gives the log of what the row did and how it ended.
 */
async function koerRaekke({ nye = [], svar }) {
  const mappe = mkdtempSync(join(tmpdir(), 'bmcp-flow-dl-'));
  const log = [];
  try {
    const kald = async (navn, args) => {
      log.push(['kald', navn, args]);
      if (navn === 'browser_download') { const r = await svar(navn, args, mappe, log); if (r.isError || r.data?.ok === false) throw new Error(`the tool answered ok:false - ${r.data?.error}`); return r; }
      return { data: { ok: true }, tekst: '{"ok":true}' };
    };
    const raaKald = async (navn, args) => { log.push(['raaKald', navn, args]); return svar(navn, args, mappe, log); };
    const proev = async (navn, beskrivelse, fn) => {
      assert.ok(String(beskrivelse).length > 40, `${navn}: the row has no description`);
      try { await fn(); log.push(['OK', navn]); } catch (e) { log.push(['FEJL', navn, e.message]); }
    };
    const ikkeKraevet = (navn, grund) => { assert.ok(String(grund).length > 40, 'the reason is empty'); log.push(['IKKE-KRAEVET', navn]); };
    const skalVaere = (betingelse, besked) => { if (!betingelse) throw new Error(besked); };
    const krop = `${SEKTION.replace(/\bawait proev\(/g, 'await proev(')}`;
    await new AsyncFunction('NYE', 'proev', 'ikkeKraevet', 'kald', 'raaKald', 'skalVaere', 'BASE', 'flowMappe', 'DOWNLOAD_FIL', 'DOWNLOAD_SHA', 'VIS_TEKST', 'PDF_FIL', 'readFileSync', 'readdirSync', 'existsSync', 'join', krop)(
      new Set(nye), proev, ikkeKraevet, kald, raaKald, skalVaere, BASE, mappe, DOWNLOAD_FIL, DOWNLOAD_SHA, VIS_TEKST, PDF_FIL, readFileSync, readdirSync, existsSync, join);
    return { log, mappe, filer: readdirSync(mappe) };
  } finally { rmSync(mappe, { recursive: true, force: true }); }
}
const udfald = (log) => log.filter((x) => ['OK', 'FEJL', 'IKKE-KRAEVET'].includes(x[0])).map((x) => `${x[0]} ${x[1]}`);
const ok = (data, isError = false) => ({ data, tekst: JSON.stringify(data), isError });

/** A faithful stand-in for the real tool: writes the file as the server would, refuses what the server refuses. */
function troetjeneste({ filindhold = DOWNLOAD_FIL, sha = null, laegDelFilTilbage = false, beskytIkke = false, sideSomFil = false, tekstAfvist = false, tekstAndet = false, pdfAfvist = false, pdfAndet = false } = {}) {
  // tekstAndet: true = every text file is another text of the same length; 'url' or 'klik' = only the one saved that way
  return async (navn, args, mappe) => {
    if (navn !== 'browser_download') return ok({ ok: true });
    const mål = join(mappe, args.path);
    if (/^\.\.\//.test(args.path)) return ok({ ok: false, error: 'invalid-argument', sent: false, note: `"${args.path}" points outside. Use a relative path without ../.` }, true);
    if (existsSync(mål) && !args.overwrite && !beskytIkke) return ok({ ok: false, error: 'file-exists', sent: false, note: 'A file already exists.' }, true);
    // a plain text file is a file, by address and by click; a click that ends in a page is not
    if ((args.url && args.url.includes('/vis/')) || args.selector === '#vis') {
      if (tekstAfvist) return ok({ ok: false, error: 'no-download', sent: true, note: 'No file started to download within the time given.' }, true);
      const andet = tekstAndet === true || (tekstAndet === 'url' && !!args.url) || (tekstAndet === 'klik' && !!args.selector);
      const tekst = andet ? VIS_TEKST.replace(/.$/, '?') : VIS_TEKST;
      writeFileSync(mål, tekst);
      return ok({ ok: true, path: mål, filename: 'tekst', bytes: Buffer.byteLength(tekst), sha256: createHash('sha256').update(tekst).digest('hex'), content_type: 'text/plain', source: 'response' });
    }
    if ((args.url && args.url.includes('/pdf/')) || args.selector === '#pdf') {
      if (pdfAfvist) return ok({ ok: false, error: 'no-download', sent: true, note: 'No file started to download within the time given.' }, true);
      const andet = pdfAndet === true || (pdfAndet === 'url' && !!args.url) || (pdfAndet === 'klik' && !!args.selector);
      const pdf = Buffer.from(PDF_FIL); if (andet) pdf[pdf.length - 2] ^= 1;
      writeFileSync(mål, pdf);
      return ok({ ok: true, path: mål, filename: 'flow.pdf', bytes: pdf.length, sha256: createHash('sha256').update(pdf).digest('hex'), content_type: 'application/pdf', source: 'response' });
    }
    if (args.selector === '#side' && !sideSomFil) return ok({ ok: false, error: 'no-download', sent: true, note: 'No file started to download within the time given.' }, true);
    writeFileSync(mål, filindhold);
    if (laegDelFilTilbage) writeFileSync(join(mappe, '.bmcp-download-abc123.part'), 'half');
    return ok({ ok: true, path: mål, filename: 'flow-fil.bin', bytes: filindhold.length, sha256: sha ?? createHash('sha256').update(filindhold).digest('hex'), content_type: 'application/octet-stream', source: 'response' });
  };
}

test('the row: a whole file by click and by address, a second call that is refused, a path out of the folder that is refused, a text file saved by address and by click, a click that ends in a page that is no-download, and no half file: OK', async () => {
  const { log } = await koerRaekke({ svar: troetjeneste() });
  assert.deepEqual(udfald(log), ['OK browser_download']);
  const kald = log.filter((x) => x[1] === 'browser_download' || x[1] === 'browser_navigate');
  assert.deepEqual(kald[0].slice(1), ['browser_navigate', { url: `${BASE}/hent-side` }], 'the row starts on the page with the button');
  const dl = kald.filter((x) => x[1] === 'browser_download').map((x) => x[2]);
  assert.equal(dl[0].selector, '#hent', 'the first call clicks the button');
  assert.equal(dl[1].url, `${BASE}/hent/flow-fil.bin`, 'the second goes by address');
  assert.equal(dl[2].selector, '#hent'); assert.equal(dl[2].path, dl[0].path, 'the third asks for the same path again: it must be refused');
  assert.match(dl[3].path, /^\.\./, 'the fourth asks for a path out of the working folder');
  assert.equal(dl[4].url, `${BASE}/vis/tekst`, 'the fifth saves the text file by address');
  assert.equal(dl[5].selector, '#vis', 'the sixth saves the same text file by a click that opens it');
  assert.equal(dl[6].url, `${BASE}/pdf/flow.pdf`, 'the seventh saves the PDF by address');
  assert.equal(dl[7].selector, '#pdf', 'the eighth saves the PDF by a click that opens it');
  assert.equal(dl[8].selector, '#side', 'the ninth clicks the link to a page');
  assert.ok(dl[8].timeout_ms <= 10000, 'a click that ends in a page ends within a short wait, not the default 30 s');
  assert.deepEqual(log.filter((x) => x[0] === 'kald').at(-1).slice(1), ['browser_navigate', { url: BASE }], 'the tab goes back to the fixture page the other rows use');
});

test('the row is FEJL when the answer or the file is not right: another size, another hash, a half file left, a file that was replaced, a page that was taken, a text file that was refused or is not the text', async () => {
  const lille = Buffer.from(DOWNLOAD_FIL.subarray(0, DOWNLOAD_FIL.length - 1));
  const medFilSomEnAnden = Buffer.from(DOWNLOAD_FIL); medFilSomEnAnden[1000] ^= 1;
  for (const [hvad, opsaet] of [
    ['one byte too few, and the answer says so too', { filindhold: lille }],
    ['a file with one byte changed, and a hash that says the right one', { filindhold: medFilSomEnAnden, sha: DOWNLOAD_SHA }],
    ['a hash that is not the file\'s', { sha: 'a'.repeat(64) }],
    ['a half file left next to it', { laegDelFilTilbage: true }],
    ['an existing file that is replaced without overwrite', { beskytIkke: true }],
    ['a click that ends in a page, taken as a download', { sideSomFil: true }],
    ['a text file that is refused as no-download', { tekstAfvist: true }],
    ['a PDF that is refused as no-download', { pdfAfvist: true }],
    ['a PDF saved by address with one byte changed (same length)', { pdfAndet: 'url' }],
    ['a PDF saved by a click with one byte changed (same length)', { pdfAndet: 'klik' }],
    ['a text file saved by address that is not the text the server sent (same length)', { tekstAndet: 'url' }],
    ['a text file saved by a click that is not the text the server sent (same length)', { tekstAndet: 'klik' }],
  ]) {
    const { log } = await koerRaekke({ svar: troetjeneste(opsaet) });
    assert.deepEqual(udfald(log), ['FEJL browser_download'], hvad);
  }
});

test('the row: «Unknown tool», an extension too old for the tool and an answer without a file are FEJL, never a green row', async () => {
  for (const [hvad, svar] of [
    ['Unknown tool', async () => ({ data: null, tekst: 'Unknown tool: browser_download', isError: true })],
    ['an extension older than 1.37', async () => ok({ ok: false, error: 'extension-too-old-for-download', sent: false }, true)],
    ['ok without a file', async () => ok({ ok: true })],
  ]) {
    const { log } = await koerRaekke({ svar });
    assert.deepEqual(udfald(log), ['FEJL browser_download'], hvad);
  }
});

test('the row: against a published extension older than 1.37 the tool is «not required» and is not called', async () => {
  const aldrig = async (navn) => { throw new Error(`${navn} was called against an extension that is too old for it`); };
  const { log } = await koerRaekke({ nye: ['browser_download', 'browser_snapshot'], svar: aldrig });
  assert.deepEqual(udfald(log), ['IKKE-KRAEVET browser_download']);
  assert.deepEqual(log.filter((x) => x[0] === 'kald' || x[0] === 'raaKald'), [], 'a row that is not required opened a page or made a call');
});

test('the row reads the file on the disk (readFileSync of the working folder) and the half-file names the server uses (.bmcp-download-….part)', () => {
  assert.match(SEKTION, /readFileSync\(join\(flowMappe, sti\)\)/);
  assert.match(SEKTION, /\^\\\.bmcp-download-\.\*\\\.part\$/);
  assert.match(run, /\.bmcp-download-/ , 'the name');
  const dl = readFileSync(join(ROD, 'mcp-server/download.js'), 'utf8');
  assert.match(dl, /\.bmcp-download-/, 'the server no longer uses the name the row looks for');
});
