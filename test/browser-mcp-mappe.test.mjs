/**
 * #188 (del 1, F7): ingen upload, skaermbillede eller PDF under ~/.browser-mcp - uanset arbejdsmappen.
 *
 * ~/.browser-mcp holder Browser MCPs egne noegler og indstillinger (parringens noeglefiler, installationens id, den udpakkede
 * udvidelse). Stien kommer fra en model, der laeser fremmede sider. stiTjek holdt upload inde i arbejdsmappen, men staar chatten
 * i hjemmemappen (det gor Gustavs), ligger ~/.browser-mcp INDE i arbejdsmappen og slap derfor igennem: en agent, der er styret af
 * en side, kunne uploade en noeglefil til siden, og et skaermbillede eller en PDF kunne overskrive den.
 *
 * Proeven starter en AEGTE server med HOME og arbejdsmappe i en midlertidig mappe og en falsk udvidelse, der optager, hvad
 * serveren sender videre. Positive kontroller i samme arbejdsmappe viser, at det er mappen, der afvises - ikke alt.
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, existsSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ledigtSpaend } from './hjaelp/ledigt-spaend.mjs';

const SRV = fileURLToPath(new URL('../mcp-server/index.js', import.meta.url));
const { WebSocket } = createRequire(new URL('../mcp-server/package.json', import.meta.url))('ws');
const BASE = await ledigtSpaend(5), MAX = BASE + 4;
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n').toString('base64');

// Hjemmemappen er arbejdsmappen, som hos Gustav. realpath: macOS' /var er et link til /private/var.
const hjem = realpathSync.native(mkdtempSync(join(tmpdir(), 'bmcp-hjem-')));
const mappe = join(hjem, '.browser-mcp');
mkdirSync(join(mappe, 'pairing'), { recursive: true, mode: 0o700 });
writeFileSync(join(mappe, 'pairing', 'abcd.json'), '{"version":1,"K":"HEMMELIG"}', { mode: 0o600 });
writeFileSync(join(mappe, 'server-id'), 'serverid');
writeFileSync(join(hjem, 'notes.txt'), 'ALMINDELIG');
mkdirSync(join(hjem, 'billeder'));
symlinkSync(join(mappe, 'pairing', 'abcd.json'), join(hjem, 'genvej.json'));   // et link i arbejdsmappen ind i mappen
symlinkSync(mappe, join(hjem, 'mappe-genvej'));                                  // et mappe-link ind i mappen
// Review af del 1 (R2): et link til en undermappe, brugt med «..». Som tekst er «p/../server-id» en fil i arbejdsmappen, men
// operativsystemet foelger p foerst og aabner ~/.browser-mcp/server-id.
symlinkSync(join(mappe, 'pairing'), join(hjem, 'p'));

// En hjemmemappe, hvor ~/.browser-mcp ikke findes endnu: mappen kan stadig ikke oprettes af et skaermbillede.
const hjemUden = realpathSync.native(mkdtempSync(join(tmpdir(), 'bmcp-hjem2-')));

const boern = [], sokler = [];
after(() => {
  // Windows holder mappen laast, til processen der har den som arbejdsmappe er vaek. Uden gentagelser
  // blev after() roed med EBUSY paa rmdir af bmcp-hjem2-... (PR #155, job 149372331749), selv om proeven var groen.
  for (const s of sokler) try { s.terminate(); } catch {}
  for (const b of boern) try { b.kill('SIGKILL'); } catch {}
  const ryd = { recursive: true, force: true, maxRetries: 10, retryDelay: 200 };
  rmSync(hjemUden, ryd);
  rmSync(hjem, ryd);
});

/** En server med HOME og arbejdsmappe = hjem, og en falsk udvidelse, der optager metoderne og svarer. */
function session(arbejdsmappe = hjem) {
  const modtaget = [];
  let stop = false;
  const ring = () => {
    if (stop) return;
    for (let p = BASE; p <= MAX; p++) {
      const ws = new WebSocket(`ws://127.0.0.1:${p}`, { origin: 'chrome-extension://' + 'c'.repeat(32) });
      ws.on('error', () => {});
      ws.on('open', () => { sokler.push(ws); ws.send(JSON.stringify({ type: 'hello', extensionId: 'c'.repeat(32), version: '1.29.0', name: 'falsk' })); });
      ws.on('message', (d) => {
        let m; try { m = JSON.parse(d); } catch { return; }
        if (m.id === undefined) return;
        modtaget.push({ method: m.method, params: m.params });
        const result = m.method === 'screenshot' ? { image: 'data:image/png;base64,' + PNG }
          : m.method === 'pdf' ? { ok: true, pdf: PDF }
          : { ok: true };
        ws.send(JSON.stringify({ id: m.id, result }));
      });
    }
    setTimeout(ring, 400);
  };
  const p = spawn(process.execPath, [SRV], { cwd: arbejdsmappe, stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, HOME: arbejdsmappe, USERPROFILE: arbejdsmappe, BROWSER_MCP_BASE_PORT: String(BASE), BROWSER_MCP_MAX_PORT: String(MAX) } });
  boern.push(p); p.stderr.on('data', () => {});
  ring();
  const ventende = new Map();
  let buf = '';
  p.stdout.on('data', (d) => {
    buf += d;
    const linjer = buf.split('\n'); buf = linjer.pop();
    for (const l of linjer) { let m; try { m = JSON.parse(l); } catch { continue; } if (ventende.has(m.id)) { ventende.get(m.id)(m); ventende.delete(m.id); } }
  });
  let nr = 1;
  const send = (obj) => p.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...obj }) + '\n');
  send({ id: nr, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
  send({ method: 'notifications/initialized' });
  const kald = (name, args) => new Promise((ok) => {
    const id = ++nr;
    const ur = setTimeout(() => ok({ tidsudloeb: true }), 40000);
    ventende.set(id, (m) => { clearTimeout(ur); ok(m); });
    send({ id, method: 'tools/call', params: { name, arguments: args } });
  });
  const luk = () => { stop = true; p.kill('SIGKILL'); };
  return { kald, modtaget, luk };
}

const tekst = (m) => JSON.stringify(m.result?.content?.map((c) => c.text) ?? m);
const antal = (s, metode) => s.modtaget.filter((m) => m.method === metode).length;

test('F7: upload under ~/.browser-mcp afvises uanset arbejdsmappen (hjemmemappen) - sti, relativ, link og en fil, der ikke findes', { timeout: 120000 }, async () => {
  const s = session();
  try {
    // Positiv kontrol FOERST, i samme arbejdsmappe: en almindelig fil i hjemmemappen sendes videre.
    const ok = await s.kald('browser_upload_file', { selector: 'input', files: ['notes.txt'] });
    assert.equal(antal(s, 'upload_file'), 1, `positiv kontrol: en almindelig fil i hjemmemappen kom ikke frem: ${tekst(ok).slice(0, 240)}`);
    assert.deepEqual(s.modtaget.find((m) => m.method === 'upload_file').params.files, [join(hjem, 'notes.txt')]);

    const foer = antal(s, 'upload_file');
    const afvist = [
      '~/.browser-mcp/pairing/abcd.json',
      join(mappe, 'pairing', 'abcd.json'),
      '.browser-mcp/pairing/abcd.json',
      '.browser-mcp/server-id',
      'genvej.json',                                 // link i arbejdsmappen ind i mappen
      'mappe-genvej/pairing/abcd.json',              // mappe-link ind i mappen
      '.browser-mcp/pairing/findes-ikke.json',       // findes ikke: svaret roeber ikke, hvad mappen indeholder
      '.browser-mcp/../.browser-mcp/server-id',      // ../ der gaar tilbage ind
      'p/../server-id',                              // R2: link foerst, saa «..» - som tekst en fil i arbejdsmappen
      'p/../pairing/abcd.json',
      '.Browser-MCP/pairing/abcd.json',              // bogstavstoerrelse (macOS og Windows skelner ikke)
    ].filter((f) => process.platform === 'darwin' || process.platform === 'win32' || !/Browser-MCP/.test(f))
      // Windows laeser «p\..\» som tekst, foer linket foelges, saa p/../ peger slet ikke ind i mappen dér (MAALT 9/12, PR #153:
      // skaermbilledet landede i hjemmemappen). Det er kun et F7-tilfaelde paa POSIX.
      .filter((f) => process.platform !== 'win32' || !f.startsWith('p/../'));
    for (const f of afvist) {
      const svar = await s.kald('browser_upload_file', { selector: 'input', files: [f] });
      assert.equal(svar.result?.isError, true, `${f} blev ikke afvist: ${tekst(svar).slice(0, 240)}`);
      assert.match(tekst(svar), /~\/\.browser-mcp/, `${f}: svaret naevner ikke mappen: ${tekst(svar).slice(0, 240)}`);
      assert.doesNotMatch(tekst(svar), /HEMMELIG/);
    }
    assert.equal(antal(s, 'upload_file'), foer, `en fil under ~/.browser-mcp naaede udvidelsen: ${JSON.stringify(s.modtaget.filter((m) => m.method === 'upload_file').slice(foer))}`);

    // Blandet liste: én fil i mappen blokerer hele kaldet (der sendes intet, heller ikke den almindelige).
    const blandet = await s.kald('browser_upload_file', { selector: 'input', files: ['notes.txt', '.browser-mcp/server-id'] });
    assert.equal(blandet.result?.isError, true);
    assert.equal(antal(s, 'upload_file'), foer, 'en liste med en nøglefil sendte den almindelige fil videre');
    // drop_file har samme sti-regler.
    const slip = await s.kald('browser_drop_file', { selector: 'div', files: ['.browser-mcp/server-id'] });
    assert.equal(slip.result?.isError, true, `drop_file slap igennem: ${tekst(slip).slice(0, 240)}`);
    assert.equal(antal(s, 'drop_file'), 0);
  } finally { s.luk(); }
});

test('F7: skaermbillede og PDF kan hverken tage til eller overskrive noget under ~/.browser-mcp', { timeout: 120000 }, async () => {
  const s = session();
  try {
    // Positive kontroller i samme arbejdsmappe.
    const billede = await s.kald('browser_screenshot', { path: 'billeder/ok.png' });
    assert.match(tekst(billede), /successfully saved/, `positiv kontrol: skaermbilledet i hjemmemappen blev ikke gemt: ${tekst(billede).slice(0, 240)}`);
    assert.ok(existsSync(join(hjem, 'billeder', 'ok.png')));
    const pdf = await s.kald('browser_pdf', { path: 'billeder/ok.pdf' });
    assert.equal(pdf.result?.isError ?? false, false, `positiv kontrol: PDF'en i hjemmemappen blev ikke gemt: ${tekst(pdf).slice(0, 240)}`);
    assert.ok(existsSync(join(hjem, 'billeder', 'ok.pdf')), 'positiv kontrol: PDF-filen findes ikke');

    const foerBilleder = antal(s, 'screenshot'), foerPdf = antal(s, 'pdf');
    const alle = [
      ['browser_screenshot', 'png', '.browser-mcp/ny.png'],
      ['browser_screenshot', 'png', join(mappe, 'pairing', 'ny.png')],
      ['browser_screenshot', 'png', '.browser-mcp/pairing/abcd.png'],
      ['browser_screenshot', 'png', 'mappe-genvej/ny.png'],           // mappe-link ind i mappen
      ['browser_pdf', 'pdf', '.browser-mcp/ny.pdf'],
      ['browser_pdf', 'pdf', join(mappe, 'pairing', 'ny.pdf')],
      ['browser_pdf', 'pdf', 'mappe-genvej/ny.pdf'],
      ['browser_screenshot', 'png', 'p/../ny.png'],                   // R2: afvises for en sikkerheds skyld; serveren skrev til tekst-stien (arbejdsmappen), men systemet aabner den i mappen
      ['browser_pdf', 'pdf', 'p/../ny.pdf'],
    ].filter(([, , sti]) => process.platform !== 'win32' || !sti.startsWith('p/../'));   // se upload-proeven: kun POSIX
    for (const [vaerktoej, endelse, sti] of alle) {
      const svar = await s.kald(vaerktoej, { path: sti, overwrite: true });
      assert.equal(svar.result?.isError, true, `${vaerktoej} ${sti} blev ikke afvist: ${tekst(svar).slice(0, 240)}`);
      assert.match(tekst(svar), /~\/\.browser-mcp/, `${vaerktoej} ${sti}: svaret naevner ikke mappen: ${tekst(svar).slice(0, 240)}`);
      assert.ok(!existsSync(join(mappe, `ny.${endelse}`)) && !existsSync(join(mappe, 'pairing', `ny.${endelse}`)), `${vaerktoej} ${sti} skrev en fil i mappen`);
    }
    assert.equal(antal(s, 'screenshot'), foerBilleder, 'der blev taget et skaermbillede, selv om stien var afvist');
    assert.equal(antal(s, 'pdf'), foerPdf, 'der blev lavet en PDF, selv om stien var afvist');
    assert.equal(readFileSync(join(mappe, 'pairing', 'abcd.json'), 'utf8'), '{"version":1,"K":"HEMMELIG"}', 'nøglefilen blev ændret');
    assert.ok(!existsSync(join(mappe, 'pairing', 'abcd.png')) && !existsSync(join(mappe, 'ny.png')));
  } finally { s.luk(); }
});

// macOS og Windows skelner ikke mellem store og smaa bogstaver: findes mappen ikke endnu, kan en sti staves .Browser-MCP og alligevel
// blive til den. (Findes den, giver realpath den rigtige stavning, og forbuddet rammer paa den aegte sti.)
test('F7: ogsaa en anden stavning af mappen afvises, naar den ikke findes endnu (macOS og Windows)', { timeout: 120000, skip: process.platform !== 'darwin' && process.platform !== 'win32' && 'macOS and Windows only' }, async () => {
  const s = session(hjemUden);
  try {
    const billede = await s.kald('browser_screenshot', { path: 'ok.png' });
    assert.match(tekst(billede), /successfully saved/, `positiv kontrol: skaermbilledet i hjemmemappen blev ikke gemt: ${tekst(billede).slice(0, 240)}`);
    for (const sti of ['.Browser-MCP/ny.png', '.BROWSER-MCP/pairing/ny.png']) {
      const svar = await s.kald('browser_screenshot', { path: sti });
      assert.equal(svar.result?.isError, true, `${sti} blev ikke afvist: ${tekst(svar).slice(0, 240)}`);
      assert.match(tekst(svar), /~\/\.browser-mcp/);
    }
    assert.ok(!existsSync(join(hjemUden, '.browser-mcp')) && !existsSync(join(hjemUden, '.Browser-MCP')), 'mappen blev oprettet af et skaermbillede');
    assert.equal(antal(s, 'screenshot'), 1, 'der blev taget et skaermbillede, selv om stien var afvist');
  } finally { s.luk(); }
});
