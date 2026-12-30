/**
 * 1.35: browser_pdf - gem den aktive fane som PDF (Chromes «Print → Save as PDF» uden dialogen).
 *
 * To halvdele, proevet hver for sig med den AEGTE kode:
 *  - udvidelsen (background.js i selen): Page.printToPDF med de rigtige parametre, afviste parametre sender intet til
 *    Chrome, og fejl bliver til fejlkoder (pdf-timeout, pdf-too-large, invalid-page-ranges, pdf-failed);
 *  - serveren (en aegte server + en falsk udvidelse over WebSocket, som i skaermbillede-sti): stien afgoeres FOER
 *    Chrome laver noget, filen skrives kun i arbejdsmappen, kun som .pdf, kun PDF-data, og intet overskrives uden overwrite.
 * Stien kommer fra en model, der laeser fremmede sider - derfor samme regler som skaermbilledets sti.
 */
import { test, after } from 'node:test';
import { tomtHjem } from './hjaelp/tomt-hjem.mjs';   // 1.35 (#188): serveren faar et tomt hjem, ikke brugerens
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, symlinkSync, existsSync, rmSync, writeFileSync, linkSync, readFileSync, renameSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';
import { ledigtSpaend } from './hjaelp/ledigt-spaend.mjs';

const ren = (x) => JSON.parse(JSON.stringify(x));   // objekter fra selens VM har en anden prototype
// 49 bytes med vilje: ikke deleligt med 3, saa base64 slutter paa «==», og stoerrelsen kun er rigtig, hvis fyldet traekkes fra.
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n\n', 'latin1');
const PDF64 = PDF.toString('base64');

// ── Udvidelsen ─────────────────────────────────────────────────────────────────────────────────────────────────────

function sele({ url = 'https://x.dk/faktura', print = () => ({ data: PDF64 }), boks = null } = {}) {
  const kald = [];
  const u = indlaesUdvidelse({ svar: {
    'debugger.attach': undefined, 'debugger.detach': undefined,
    'debugger.getTargets': [{ tabId: 1, attached: true }],
    'tabs.get': { id: 1, url, title: 'Faktura 42', windowId: 1, active: true },
    'tabs.query': [{ id: 1, url, title: 'Faktura 42', windowId: 1, active: true }],
    'tabs.create': (o) => ({ id: 5, url: (o && o.url) || 'about:blank', windowId: 1, active: false }),
    'debugger.sendCommand': (_m, metode, p) => {
      kald.push([metode, p]);
      return metode === 'Page.printToPDF' ? print(p) : {};
    },
  } });
  u.hent('sessions').set(9876, { tabIds: new Set([1]), activeTabId: 1, groupId: 1, label: 't', color: 'blue' });
  if (boks) u.hent('dialogFaner').set(1, { boks });
  return { u, kald, pdf: (params = {}) => u.hent('dispatch')(9876, 'pdf', params), print: () => kald.filter(([m]) => m === 'Page.printToPDF') };
}

test('pdf: standardkaldet beder Chrome om A4 med baggrund og faar dataene hjem med stoerrelse, adresse og titel', async () => {
  const s = sele();
  const r = ren(await s.pdf());
  assert.equal(r.ok, true);
  assert.equal(r.pdf, PDF64);
  assert.equal(r.bytes, PDF.length, 'stoerrelsen er ikke filens antal bytes');
  assert.deepEqual([r.url, r.title, r.format, r.landscape], ['https://x.dk/faktura', 'Faktura 42', 'A4', false]);
  assert.equal(s.print().length, 1);
  assert.deepEqual(ren(s.print()[0][1]), { printBackground: true, landscape: false, scale: 1, paperWidth: 8.27, paperHeight: 11.69,
    preferCSSPageSize: false, transferMode: 'ReturnAsBase64' });
});

test('pdf: format, liggende, skala, sider og baggrund gaar med til Chrome', async () => {
  const s = sele();
  const r = ren(await s.pdf({ format: 'letter', landscape: true, scale: 0.5, page_ranges: '1, 4-6', print_background: false, prefer_css_page_size: true }));
  assert.equal(r.ok, true);
  assert.deepEqual(ren(s.print()[0][1]), { printBackground: false, landscape: true, scale: 0.5, paperWidth: 8.5, paperHeight: 11,
    preferCSSPageSize: true, transferMode: 'ReturnAsBase64', pageRanges: '1,4-6' });
});

test('pdf: ugyldigt format, skala eller sider afvises med en fejlkode - og Chrome bliver ikke bedt om noget', async () => {
  const s = sele();
  for (const [params, kode] of [[{ format: 'A9' }, 'invalid-format'], [{ format: 'constructor' }, 'invalid-format'], [{ format: '__proto__' }, 'invalid-format'], [{ format: ['letter'] }, 'invalid-format'],
    [{ scale: 3 }, 'invalid-scale'], [{ scale: 0 }, 'invalid-scale'], [{ scale: 'x' }, 'invalid-scale'], [{ scale: '0x1' }, 'invalid-scale'], [{ scale: true }, 'invalid-scale'], [{ scale: [1] }, 'invalid-scale'],
    [{ page_ranges: 'alle' }, 'invalid-page-ranges'], [{ page_ranges: '1;2' }, 'invalid-page-ranges'], [{ page_ranges: '1--3' }, 'invalid-page-ranges'], [{ page_ranges: '-' }, 'invalid-page-ranges'],
    [{ page_ranges: Array.from({ length: 21 }, (_v, i) => i + 1).join(',') }, 'invalid-page-ranges']]) {
    const r = ren(await s.pdf(params));
    assert.equal(r.error, kode, `${JSON.stringify(params)} -> ${JSON.stringify(r).slice(0, 160)}`);
    assert.equal(r.pdf, undefined);
  }
  assert.equal(s.print().length, 0, 'Chrome blev bedt om en PDF med parametre, der var afvist');
  // De aabne omraader, Chrome selv tager, gaar igennem - uden mellemrum.
  for (const [ind, ud] of [['2-', '2-'], ['-3', '-3'], ['1 - 3', '1-3'], ['1, 4-', '1,4-']]) {
    const t = sele();
    assert.equal(ren(await t.pdf({ page_ranges: ind })).ok, true, `page_ranges ${JSON.stringify(ind)} blev afvist`);
    assert.equal(t.print()[0][1].pageRanges, ud);
  }
});

test('pdf: en aaben JavaScript-boks, udvidelsers sider og kildevisning afvises, foer Chrome bliver bedt om noget', async () => {
  const boks = sele({ boks: { type: 'alert', message: 'Hej' } });
  const r = ren(await boks.pdf());
  assert.equal(r.error, 'dialog-open');
  assert.match(r.note, /browser_handle_dialog/);
  assert.equal(boks.print().length, 0, 'Chrome blev bedt om en PDF, mens en boks stod aaben');
  for (const url of ['chrome-extension://abcdefghijklmnopabcdefghijklmnop/popup.html', 'view-source:https://x.dk/', 'devtools://devtools/bundled/inspector.html']) {
    const s = sele({ url });
    await assert.rejects(s.pdf(), /as PDF/, url);
    assert.equal(s.print().length, 0, `${url}: Chrome blev bedt om en PDF`);
  }
  for (const url of ['http://localhost:3000/', 'file:///Users/x/side.html', 'data:text/html,<h1>x</h1>', 'blob:https://x.dk/8c1e']) assert.equal(ren(await sele({ url }).pdf()).ok, true, `${url} blev afvist`);
  // Uden en aktiv fane giver fane-opslaget sessionens tomme fane: den afvises ogsaa (mutant E13: den sene kontrol bar alene dette).
  const ingen = sele({ url: 'about:blank' });
  Object.assign(ingen.u.hent('sessions').get(9876), { activeTabId: null, tabIds: new Set() });
  await assert.rejects(ingen.pdf(), /Cannot save about: pages as PDF/);
  assert.equal(ingen.print().length, 0, 'Chrome blev bedt om en PDF af en tom fane');
  // P5: en aktiv fane paa chrome:// afvises med sin egen adresse, og der oprettes ingen tom fane.
  const krom = sele({ url: 'chrome://settings/' });
  await assert.rejects(krom.pdf(), /Cannot save chrome: pages as PDF/);
  assert.equal(krom.u.optager.til('tabs.create').length, 0, 'en tom fane blev oprettet');
});

test('pdf: en tom fane afvises, foer Chrome bliver bedt om en PDF', async () => {
  // (En chrome://-fane naar aldrig hertil: sessionens fane-opslag giver sessionens egen tomme fane i stedet - som for skaermbilledet.)
  const s = sele({ url: 'about:blank' });
  await assert.rejects(s.pdf(), /Cannot save about: pages as PDF/);
  assert.equal(s.print().length, 0, 'Chrome blev bedt om en PDF af en tom fane');
});

test('pdf: Chromes fejl bliver til fejlkoder, og et svar uden data er en fejl', async () => {
  const sider = sele({ print: () => { throw new Error(JSON.stringify({ code: -32000, message: 'Page range exceeds page count' })); } });
  const r1 = ren(await sider.pdf({ page_ranges: '90-99' }));
  assert.equal(r1.error, 'invalid-page-ranges');
  assert.match(r1.note, /nothing was saved/);
  const andet = sele({ print: () => { throw new Error('Printing failed'); } });
  const r2 = ren(await andet.pdf());
  assert.equal(r2.error, 'pdf-failed');
  assert.match(r2.detail, /Printing failed/);
  const tom = sele({ print: () => ({}) });
  assert.equal(ren(await tom.pdf()).error, 'pdf-failed', 'et svar uden data blev godtaget');
});

test('pdf: en PDF over loftet baeres ikke hjem, og en Chrome, der aldrig svarer, giver pdf-timeout', async () => {
  const stor = sele();
  stor.u.hent('PDF_LOFT').maksBase64 = PDF64.length - 1;
  const r = ren(await stor.pdf());
  assert.equal(r.error, 'pdf-too-large');
  assert.equal(r.pdf, undefined, 'dataene fulgte med, selv om de var over loftet');
  assert.match(r.note, /page_ranges/);
  stor.u.hent('PDF_LOFT').maksBase64 = PDF64.length;
  assert.equal(ren(await stor.pdf()).ok, true, 'en PDF praecis paa loftet blev afvist');

  const haenger = sele({ print: () => new Promise(() => {}) });
  haenger.u.hent('PDF_LOFT').fristMs = 60;
  const t = Date.now();
  const r2 = ren(await haenger.pdf());
  assert.equal(r2.error, 'pdf-timeout', `en haengende udskrift svarede ${JSON.stringify(r2).slice(0, 160)}`);
  // Ingen stram vaegur-graense (delta-review 30/11: < 400 ms fejlede 3 af 4 gange under load 58). At det er KALDETS egen frist,
  // der falder, bevises af naeste proeve (cdpFrist = PDF-fristen) - og af svaret: Chromes egen frist var pdf-failed foer.
  assert.ok(Date.now() - t < 10000, `svaret kom foerst efter ${Date.now() - t} ms`);
  assert.match(r2.note, /nothing was saved/);
});

test('pdf: Page.printToPDF har PDF-fristen (25 s, under serverens 30) og gentages efter en frakobling (den laeser kun siden)', () => {
  const { u } = sele();
  assert.equal(u.hent('PDF_LOFT').fristMs, 25000, 'beskrivelsen lover 25 s');
  assert.equal(u.hent('cdpFrist')('Page.printToPDF', {}), 25000);
  assert.ok(u.hent('RETRYABLE_CDP_METHODS').has('Page.printToPDF'));
});

// ── Serveren ───────────────────────────────────────────────────────────────────────────────────────────────────────

const SRV = fileURLToPath(new URL('../mcp-server/index.js', import.meta.url));
const { WebSocket } = createRequire(new URL('../mcp-server/package.json', import.meta.url))('ws');
const BASE = await ledigtSpaend(5), MAX = BASE + 4;

const arbejd = mkdtempSync(join(tmpdir(), 'bmcp-pdf-'));
const udenfor = mkdtempSync(join(tmpdir(), 'bmcp-pdf-ude-'));
symlinkSync(udenfor, join(arbejd, 'ud'));
mkdirSync(join(arbejd, 'inde'));
mkdirSync(join(arbejd, 'mappe.pdf'));
writeFileSync(join(udenfor, 'vigtig.pdf'), 'BRUGERENS-FIL');
linkSync(join(udenfor, 'vigtig.pdf'), join(arbejd, 'haard.pdf'));
writeFileSync(join(arbejd, 'findes.pdf'), 'GAMMEL');

const boern = [];
const sokler = [];
after(async () => {
  for (const s of sokler) try { s.terminate(); } catch {}
  await Promise.all(boern.map((b) => new Promise((ok) => {
    if (b.exitCode !== null || b.signalCode !== null) return ok();
    b.once('exit', ok); setTimeout(ok, 5000);
    try { b.kill('SIGKILL'); } catch { ok(); }
  })));
  for (const d of [arbejd, udenfor]) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

let pdfKald = 0;   // hvor mange gange den falske udvidelse blev bedt om en PDF
function falskUdvidelse(svarPaaPdf) {
  let stop = false;
  const proev = () => {
    if (stop) return;
    for (let p = BASE; p <= MAX; p++) {
      const ws = new WebSocket(`ws://127.0.0.1:${p}`, { origin: 'chrome-extension://' + 'a'.repeat(32) });
      ws.on('error', () => {});
      ws.on('open', () => { sokler.push(ws); ws.send(JSON.stringify({ type: 'hello', extensionId: 'a'.repeat(32), version: '1.35.0', name: 'falsk' })); });
      ws.on('message', (d) => {
        let m; try { m = JSON.parse(d); } catch { return; }
        if (m.id === undefined) return;
        if (m.method === 'pdf') pdfKald++;
        ws.send(JSON.stringify({ id: m.id, result: m.method === 'pdf' ? svarPaaPdf(m.params) : {} }));
      });
    }
    setTimeout(proev, 400);
  };
  proev();
  return () => { stop = true; };
}
// bytes er med vilje forkert her: serveren skal selv maale filen, ikke tro paa udvidelsens tal.
const godtSvar = () => ({ ok: true, pdf: PDF64, bytes: 1, url: 'https://x.dk/faktura', title: 'Faktura 42', format: 'A4', landscape: false });

function gemPdf(args, svarPaaPdf = godtSvar, env = {}) {
  const p = spawn(process.execPath, [SRV], { cwd: arbejd, stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, ...tomtHjem(), BROWSER_MCP_BASE_PORT: String(BASE), BROWSER_MCP_MAX_PORT: String(MAX), ...env } });
  boern.push(p); p.stderr.on('data', () => {});
  const stopUdvidelse = falskUdvidelse(svarPaaPdf);
  let buf = '';
  return new Promise((res) => {
    const ur = setTimeout(() => { stopUdvidelse(); p.kill('SIGKILL'); res('TIMEOUT'); }, 40000);
    p.stdout.on('data', (d) => {
      buf += d;
      for (const l of buf.split('\n')) {
        let m; try { m = JSON.parse(l); } catch { continue; }
        if (m.id === 2) { clearTimeout(ur); stopUdvidelse(); p.kill('SIGKILL'); res(JSON.stringify(m)); }
      }
    });
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '1' } } }) + '\n');
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'browser_pdf', arguments: args } }) + '\n');
  });
}

// Positiv kontrol FOERST: uden den ville en vagt, der afviser alt, bestaa alle afvisningerne nedenfor.
test('pdf-serveren: en almindelig sti i arbejdsmappen gemmes, og svaret siger hvor og hvor stor', { timeout: 45000 }, async () => {
  const svar = await gemPdf({ path: 'inde/faktura.pdf' });
  const fil = join(arbejd, 'inde', 'faktura.pdf');
  assert.ok(existsSync(fil), `filen blev ikke skrevet: ${svar.slice(0, 300)}`);
  assert.deepEqual(readFileSync(fil), PDF, 'filens indhold er ikke PDF-dataene');
  const tekst = JSON.parse(JSON.parse(svar).result.content[0].text);
  assert.equal(tekst.ok, true);
  assert.equal(tekst.bytes, PDF.length);
  assert.match(tekst.saved, /inde[\\/]faktura\.pdf$/);
  assert.equal(tekst.pdf, undefined, 'PDF-dataene fulgte med ud til modellen');
  assert.ok(!svar.includes(PDF64), 'PDF-dataene staar i svaret');
});

test('pdf-serveren: uden path, med en anden endelse eller en mappe som maal laves ingen PDF', { timeout: 120000 }, async () => {
  const foer = pdfKald;
  const missing = JSON.parse(await gemPdf({})).result;
  assert.equal(missing.isError, true);
  const refusal = JSON.parse(missing.content[0].text);
  assert.equal(refusal.error, 'invalid-argument');
  assert.equal(refusal.sent, false);
  assert.deepEqual(refusal.problems, ['"path" is required']);
  assert.match(await gemPdf({ path: 'inde/side.txt' }), /must end in \.pdf/);
  assert.match(await gemPdf({ path: 'package.json' }), /must end in \.pdf/);
  assert.match(await gemPdf({ path: 'mappe.pdf' }), /is a folder/);
  assert.equal(pdfKald, foer, 'udvidelsen blev bedt om en PDF, selv om stien var afvist');
});

test('pdf-serveren: ud af arbejdsmappen (../, mappe-link, hardlink) afvises, foer der laves noget, og intet skrives udenfor', { timeout: 120000 }, async () => {
  const foer = pdfKald;
  assert.match(await gemPdf({ path: '../ude.pdf' }), /points outside/);
  assert.match(await gemPdf({ path: 'ud/x.pdf' }), /points outside/);
  assert.match(await gemPdf({ path: 'haard.pdf', overwrite: true }), /points outside/);
  assert.equal(pdfKald, foer, 'udvidelsen blev bedt om en PDF, selv om stien pegede ud');
  assert.ok(!existsSync(join(udenfor, 'x.pdf')), 'der blev skrevet uden for arbejdsmappen');
  assert.equal(readFileSync(join(udenfor, 'vigtig.pdf'), 'utf8'), 'BRUGERENS-FIL', 'filen udenfor blev overskrevet');
});

test('pdf-serveren: en fil, der findes, erstattes kun med overwrite: true', { timeout: 90000 }, async () => {
  const foer = pdfKald;
  assert.match(await gemPdf({ path: 'findes.pdf' }), /already exists/);
  assert.equal(pdfKald, foer, 'udvidelsen blev bedt om en PDF, selv om filen fandtes');
  assert.equal(readFileSync(join(arbejd, 'findes.pdf'), 'utf8'), 'GAMMEL');
  const svar = await gemPdf({ path: 'findes.pdf', overwrite: true });
  assert.deepEqual(readFileSync(join(arbejd, 'findes.pdf')), PDF, `overwrite: true erstattede ikke filen: ${svar.slice(0, 200)}`);
});

// Mellem tjekket og skrivningen gaar der et helt Chrome-kald. Det, stien peger paa, kan vaere skiftet imens.
test('pdf-serveren: bliver stien til et link eller en fil, MENS Chrome arbejder, skrives der hverken udenfor eller ovenpaa', { timeout: 90000 }, async () => {
  const link = await gemPdf({ path: 'inde/kaploeb.pdf', overwrite: true }, () => {
    symlinkSync(join(udenfor, 'kaploeb.pdf'), join(arbejd, 'inde', 'kaploeb.pdf'));   // et link ud af arbejdsmappen, plantet under kaldet
    return godtSvar();
  });
  assert.match(link, /points outside/, `skrev gennem et link, der kom til under kaldet: ${link.slice(0, 200)}`);
  assert.ok(!existsSync(join(udenfor, 'kaploeb.pdf')), 'PDF-data blev skrevet uden for arbejdsmappen');
  const fil = await gemPdf({ path: 'inde/kaploeb2.pdf' }, () => { writeFileSync(join(arbejd, 'inde', 'kaploeb2.pdf'), 'NY-FIL'); return godtSvar(); });
  assert.match(fil, /already exists/, `overskrev en fil, der kom til under kaldet: ${fil.slice(0, 200)}`);
  assert.equal(readFileSync(join(arbejd, 'inde', 'kaploeb2.pdf'), 'utf8'), 'NY-FIL');
});

test('pdf-serveren: data, der ikke er en PDF, skrives ikke, og udvidelsens fejlkode gaar uaendret videre', { timeout: 90000 }, async () => {
  const ikkePdf = await gemPdf({ path: 'inde/falsk.pdf' }, () => ({ ok: true, pdf: Buffer.from('#!/bin/sh\nrm -rf ~\n').toString('base64'), bytes: 19 }));
  assert.match(ikkePdf, /not a PDF/);
  assert.ok(!existsSync(join(arbejd, 'inde', 'falsk.pdf')), 'data, der ikke er en PDF, blev skrevet til disken');
  const fejl = await gemPdf({ path: 'inde/timeout.pdf' }, () => ({ ok: false, error: 'pdf-timeout', note: 'Chrome did not finish the PDF within 25 s, and nothing was saved.' }));
  assert.match(fejl, /pdf-timeout/);
  assert.ok(!existsSync(join(arbejd, 'inde', 'timeout.pdf')));
});

test('pdf-serveren: en mappe, der ikke findes endnu, oprettes - men NUL, ~/, en Windows-sti, et for langt navn og en fil som forfader afvises foer kaldet', { timeout: 200000 }, async () => {
  const svar = await gemPdf({ path: 'ny/mappe/x.pdf' });
  assert.deepEqual(readFileSync(join(arbejd, 'ny', 'mappe', 'x.pdf')), PDF, `en ny undermappe blev ikke oprettet: ${svar.slice(0, 200)}`);
  const foer = pdfKald;
  assert.match(await gemPdf({ path: 'nul\0.pdf' }), /NUL character/);
  assert.match(await gemPdf({ path: '~/x.pdf' }), /is not expanded/);
  if (process.platform !== 'win32') assert.match(await gemPdf({ path: 'C:\\Users\\x\\drev.pdf' }), /is a Windows path/);
  assert.match(await gemPdf({ path: 'a'.repeat(300) + '/x.pdf' }), /longer than 255/);
  assert.match(await gemPdf({ path: 'findes.pdf/x.pdf' }), /is a file, not a folder/);
  assert.equal(pdfKald, foer, 'udvidelsen blev bedt om en PDF, selv om stien kunne afvises paa forhaand');
  assert.ok(!existsSync(join(arbejd, '~')) && !existsSync(join(arbejd, 'a'.repeat(300))), 'en afvist sti efterlod en mappe');
  // … og lovlige navne, der ligner: «~kladde.pdf», og et navn paa 128 «æ» (260 bytes, men lovligt paa macOS og Windows).
  const tilde = await gemPdf({ path: '~kladde.pdf' });
  assert.ok(existsSync(join(arbejd, '~kladde.pdf')), `~kladde.pdf blev afvist: ${tilde.slice(0, 160)}`);
  if (process.platform !== 'linux') {
    const langt = 'æ'.repeat(128) + '.pdf';
    const r = await gemPdf({ path: langt });
    assert.ok(existsSync(join(arbejd, langt)), `et lovligt navn paa 128 tegn blev afvist: ${r.slice(0, 160)}`);
  }
});

// Review 30/11: de to vagter herunder havde ingen proeve (en mutant, der oprettede mappen foer det andet tjek, og en, der kun
// saa paa filen og ikke paa dens mapper, bestod alle proever).
test('pdf-serveren: bliver en MAPPE i stien til et link ud, mens Chrome arbejder, oprettes og skrives intet udenfor', { timeout: 90000 }, async () => {
  mkdirSync(join(arbejd, 'dangvej'));
  const medNy = await gemPdf({ path: 'dangvej/ny/x.pdf' }, () => {
    renameSync(join(arbejd, 'dangvej'), join(arbejd, 'dangvej-vaek'));
    symlinkSync(udenfor, join(arbejd, 'dangvej'));
    return godtSvar();
  });
  assert.match(medNy, /points outside/, `skrev gennem en mappe, der blev til et link: ${medNy.slice(0, 200)}`);
  assert.ok(!existsSync(join(udenfor, 'ny')), 'en mappe blev oprettet uden for arbejdsmappen');
  mkdirSync(join(arbejd, 'inde2'));
  const uden = await gemPdf({ path: 'inde2/x.pdf', overwrite: true }, () => {
    renameSync(join(arbejd, 'inde2'), join(arbejd, 'inde2-vaek'));
    symlinkSync(udenfor, join(arbejd, 'inde2'));
    return godtSvar();
  });
  assert.match(uden, /points outside/, `skrev gennem en mappe, der blev til et link: ${uden.slice(0, 200)}`);
  assert.ok(!existsSync(join(udenfor, 'x.pdf')), 'PDF-data blev skrevet uden for arbejdsmappen');
});

test('pdf-serveren: en navngiven pipe skrives der aldrig til (det ville fryse serveren), heller ikke med overwrite', { timeout: 90000, skip: process.platform === 'win32' }, async () => {
  execFileSync('mkfifo', [join(arbejd, 'roer.pdf')]);
  const foer = pdfKald;
  const t = Date.now();
  assert.match(await gemPdf({ path: 'roer.pdf', overwrite: true }), /not a regular file/);
  assert.equal(pdfKald, foer, 'udvidelsen blev bedt om en PDF, selv om maalet var en pipe');
  assert.ok(Date.now() - t < 20000, 'serveren hang paa pipen');
  // … og en pipe, der kommer til, mens Chrome arbejder.
  const under = await gemPdf({ path: 'inde/roer2.pdf', overwrite: true }, () => { execFileSync('mkfifo', [join(arbejd, 'inde', 'roer2.pdf')]); return godtSvar(); });
  assert.match(under, /not a regular file/, `skrev til en pipe, der kom til under kaldet: ${under.slice(0, 200)}`);
});

test('pdf-serveren: serveren har sit eget loft og sin egen PDF-dom, og PDF-data gaar aldrig ud til modellen', { timeout: 150000 }, async () => {
  // Loftet saenkes i proeven (som kaldets frist), saa den ikke skal flytte 32 MB.
  const forStor = await gemPdf({ path: 'inde/stor.pdf' }, godtSvar, { BROWSER_MCP_TEST_PDF_MAX_BASE64: String(PDF64.length - 1) });
  assert.match(forStor, /more than this tool carries/);
  assert.ok(!existsSync(join(arbejd, 'inde', 'stor.pdf')), 'en PDF over serverens loft blev skrevet');
  const paaLoftet = await gemPdf({ path: 'inde/paa-loftet.pdf' }, godtSvar, { BROWSER_MCP_TEST_PDF_MAX_BASE64: String(PDF64.length) });
  assert.ok(existsSync(join(arbejd, 'inde', 'paa-loftet.pdf')), `en PDF praecis paa loftet blev afvist: ${paaLoftet.slice(0, 160)}`);
  // Begynder som en PDF, men slutter ikke som en - ogsaa naar %%EOF staar laengere fremme i filen, og naar den er for kort.
  for (const [navn, data] of [['uden-slut', '%PDF-1.4\n#!/bin/sh\necho owned\n'], ['eof-tidligt', '%PDF-1.4\n%%EOF\n' + 'x'.repeat(2000)], ['for-kort', '%PDF-%%EOF']]) {
    const r = await gemPdf({ path: `inde/${navn}.pdf` }, () => ({ ok: true, pdf: Buffer.from(data).toString('base64') }));
    assert.match(r, /not a PDF/, `${navn}: ${r.slice(0, 160)}`);
    assert.ok(!existsSync(join(arbejd, 'inde', `${navn}.pdf`)), `${navn} blev skrevet`);
  }
  // Et fejlsvar, der alligevel baerer data, og et ok-svar uden data.
  const fejlMedData = await gemPdf({ path: 'inde/fejl.pdf' }, () => ({ ok: false, error: 'pdf-failed', pdf: PDF64 }));
  assert.ok(!fejlMedData.includes(PDF64), 'PDF-data fra et fejlsvar gik ud til modellen');
  assert.equal(JSON.parse(fejlMedData).result.isError, true, 'udvidelsens fejlkode blev ikke flaget som fejl');
  assert.match(await gemPdf({ path: 'inde/tom.pdf' }, () => ({ ok: true })), /without PDF data/);
  assert.ok(!existsSync(join(arbejd, 'inde', 'fejl.pdf')) && !existsSync(join(arbejd, 'inde', 'tom.pdf')));
});

test('pdf: vaerktoejet staar i tools.js med path som krav, og serveren kender det', async () => {
  const t = (await import('../mcp-server/tools.js')).TOOLS.find((x) => x.name === 'browser_pdf');
  assert.ok(t, 'browser_pdf mangler i tools.js');
  assert.deepEqual(t.inputSchema.required, ['path']);
  assert.deepEqual(t.inputSchema.properties.format.enum, ['A4', 'Letter', 'Legal', 'A3']);
  for (const ord of ['inside the working directory', 'overwrite is true', 'pdf-timeout', 'within 25 s', 'pdf-too-large', 'invalid-format', 'invalid-scale', 'dialog-open', 'no headers or footers', 'begins and ends as a PDF', 'Needs extension 1.35']) {
    assert.ok(t.description.includes(ord), `beskrivelsen naevner ikke «${ord}»`);
  }
  assert.match(readFileSync(SRV, 'utf8'), /browser_pdf: 'pdf',/);
});
