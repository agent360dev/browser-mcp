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
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, symlinkSync, existsSync, rmSync, writeFileSync, linkSync, readFileSync } from 'node:fs';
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

function sele({ url = 'https://x.dk/faktura', print = () => ({ data: PDF64 }) } = {}) {
  const kald = [];
  const u = indlaesUdvidelse({ svar: {
    'debugger.attach': undefined, 'debugger.detach': undefined,
    'debugger.getTargets': [{ tabId: 1, attached: true }],
    'tabs.get': { id: 1, url, title: 'Faktura 42', windowId: 1, active: true },
    'tabs.query': [{ id: 1, url, title: 'Faktura 42', windowId: 1, active: true }],
    'debugger.sendCommand': (_m, metode, p) => {
      kald.push([metode, p]);
      return metode === 'Page.printToPDF' ? print(p) : {};
    },
  } });
  u.hent('sessions').set(9876, { tabIds: new Set([1]), activeTabId: 1, groupId: 1, label: 't', color: 'blue' });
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
  for (const [params, kode] of [[{ format: 'A9' }, 'invalid-format'], [{ scale: 3 }, 'invalid-scale'], [{ scale: 0 }, 'invalid-scale'], [{ scale: 'x' }, 'invalid-scale'],
    [{ page_ranges: '1-' }, 'invalid-page-ranges'], [{ page_ranges: 'alle' }, 'invalid-page-ranges'], [{ page_ranges: '1;2' }, 'invalid-page-ranges'],
    [{ page_ranges: Array.from({ length: 21 }, (_v, i) => i + 1).join(',') }, 'invalid-page-ranges']]) {
    const r = ren(await s.pdf(params));
    assert.equal(r.error, kode, `${JSON.stringify(params)} -> ${JSON.stringify(r).slice(0, 160)}`);
    assert.equal(r.pdf, undefined);
  }
  assert.equal(s.print().length, 0, 'Chrome blev bedt om en PDF med parametre, der var afvist');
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
  assert.equal(r2.error, 'pdf-timeout');
  assert.ok(Date.now() - t < 3000, 'fristen blev ikke brugt');
  assert.match(r2.note, /nothing was saved/);
});

test('pdf: Page.printToPDF har den tunge frist og gentages efter en frakobling (den laeser kun siden)', () => {
  const { u } = sele();
  assert.equal(u.hent('cdpFrist')('Page.printToPDF', {}), u.hent('cdpFrist')('Page.captureScreenshot', {}));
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

function gemPdf(args, svarPaaPdf = godtSvar) {
  const p = spawn(process.execPath, [SRV], { cwd: arbejd, stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, BROWSER_MCP_BASE_PORT: String(BASE), BROWSER_MCP_MAX_PORT: String(MAX) } });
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
  assert.match(await gemPdf({}), /path is required/);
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

test('pdf: vaerktoejet staar i tools.js med path som krav, og serveren kender det', async () => {
  const t = (await import('../mcp-server/tools.js')).TOOLS.find((x) => x.name === 'browser_pdf');
  assert.ok(t, 'browser_pdf mangler i tools.js');
  assert.deepEqual(t.inputSchema.required, ['path']);
  assert.deepEqual(t.inputSchema.properties.format.enum, ['A4', 'Letter', 'Legal', 'A3']);
  for (const ord of ['inside the working directory', 'overwrite is true', 'pdf-timeout', 'pdf-too-large', 'Needs extension 1.35']) {
    assert.ok(t.description.includes(ord), `beskrivelsen naevner ikke «${ord}»`);
  }
  assert.match(readFileSync(SRV, 'utf8'), /browser_pdf: 'pdf',/);
});
