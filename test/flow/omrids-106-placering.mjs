#!/usr/bin/env node
/**
 * Flowproeve for #106 («Show what the agent touches»): LIGGER fremhaevningen paa elementet, i en rigtig Chrome?
 *
 * Hvorfor den findes (review 10/12-2026, S6): omridset blev tegnet med Overlay.highlightRect, som tager enhedspixels. En mock i
 * enhedsproeverne kan ikke se, om Chrome tegner det rigtige sted, og den forkerte placering (dobbelt saa langt nede og til hoejre ved
 * devicePixelRatio 2, tre gange ved telefonvisningen) blev kun set i en isoleret Chrome. Her proeves det med det aegte vaerktoej:
 * kontakten saettes i udvidelsens lager, browser_click klikker paa et kendt element, og MENS PAUSEN staar (1 s), tages et
 * skaermbillede (Page.captureScreenshot) og fremhaevningens placering maales mod elementets egen pixelboks.
 *
 * Maalingen (ingen af delene roerer siden):
 *  - elementet er en ensfarvet magenta firkant (#ff00ff, 200 x 50 CSS-pixels): dens pixelboks i et skaermbillede UDEN fremhaevning er
 *    sandheden, uafhaengigt af skala (devicePixelRatio, telefonvisning);
 *  - fremhaevningen er de pixels, der er aendret mellem skaermbilledet UNDER pausen og et UDEN (samme rulning); dens boks maales;
 *  - det staar, hvis hver kant ligger inden for +-4 pixels af elementets.
 * Billederne tages gennem udvidelsens EGEN debugger-session (chrome.debugger.sendCommand i dens service worker), den samme, som
 * tegner fremhaevningen og saetter telefonvisningen - ikke en anden klient, der ikke kender emuleringen.
 *
 * Seks maalinger, hver med tal i loggen:
 *   1 placering       - efter browser_click, under pausen
 *   2 rulning         - siden rulles 40 px, mens fremhaevningen staar: den skal foelge elementet (highlightRect stod fast i vinduet)
 *   3 emulering       - browser_emulate preset phone (devicePixelRatio 3, mobil), derefter som 1
 *   4 efter svaret    - et skaermbillede lige efter svaret er uden fremhaevning
 *   5 dialog          - et klik, der aabner en confirm: naar dialogen er besvaret, er fremhaevningen vaek
 * Devicepixelratio vaelges af den, der starter browseren: BMCP_ISOLERET_DSF=2 node scripts/flow-isoleret.mjs --koer ... (se
 * flow-isoleret.mjs). Uden variablen er den 1. Proeven kraever samme tal som browseren har (kalibrering).
 *
 * Koeres KUN isoleret:   node scripts/flow-isoleret.mjs --koer test/flow/omrids-106-placering.mjs
 *                        BMCP_ISOLERET_DSF=2 node scripts/flow-isoleret.mjs --koer test/flow/omrids-106-placering.mjs
 * (egen profil, porte 19900-19904, headless Chrome for Testing med --use-mock-keychain - aldrig menneskets Chrome.)
 *
 * Exitkoder: 0 = alt staar, 1 = mindst en maaling afviger (fremhaevningen staar forkert, eller staar tilbage), 2 = ikke isoleret,
 * 3 = ingen forbindelse / CDP-fejl, 7 = KALIBRERINGEN FEJLEDE (instrumentet kan ikke se fremhaevningen, eller devicePixelRatio er ikke
 * det, browseren skulle have), 8 = ikke parret (#188).
 */
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { inflateSync } from 'node:zlib';
import { ikkeParret, IKKE_PARRET_BESKED, EXIT_IKKE_PARRET, lavChromeSele, startMcpServer } from './parring-chrome.mjs';

const rod = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const UDVIDELSES_ID = process.env.BROWSER_MCP_EXTENSION_ID;
const CDP_PORT = Number(process.env.FLOW_CDP_PORT);
if (!UDVIDELSES_ID || !CDP_PORT) { console.error('Koer via scripts/flow-isoleret.mjs --koer (isoleret).'); process.exit(2); }
const DSF = Number(process.env.BMCP_ISOLERET_DSF || 1);
const TOLERANCE = 4;      // pixels, paa hver kant
const PAUSE_MS = 1000;    // popuppens laengste valg
const MAL = { w: 200, h: 50 };   // CSS-pixels
const vent = (ms) => new Promise((r) => setTimeout(r, ms));

// ── siden: to ensfarvede firkanter langt nede, saa klikket ruller til dem (en div uden fokus, saa der ikke kommer en fokusring) ──────────────
const SIDE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>omrids-106-placering</title>
<style>html,body{margin:0;background:#fff}body{height:3400px}
.kasse{position:absolute;left:40px;width:${MAL.w}px;height:${MAL.h}px;background:#ff00ff;cursor:pointer}</style>
<div id="mal" class="kasse" style="top:900px" role="button"></div>
<div id="slet" class="kasse" style="top:1900px" role="button"></div>
<script>document.getElementById('slet').addEventListener('click', () => { window.__svar = confirm('Slet?'); });</script>`;
const web = createServer((q, s) => { s.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); s.end(SIDE); });
await new Promise((r) => web.listen(0, '127.0.0.1', r));
const URL_ = `http://127.0.0.1:${web.address().port}/`;

const srv = startMcpServer({ index: join(rod, 'mcp-server/index.js'), cwd: mkdtempSync(join(tmpdir(), 'o106-')), env: process.env });
const kald = (navn, args = {}, ms = 40000) => srv.kald(navn, args, ms).catch((e) => ({ data: null, tekst: '<' + e.message + '>', isError: true }));
const kort = (r) => (r.tekst || '').replace(/\s+/g, ' ').slice(0, 170);
const sele = lavChromeSele({ cdpPort: CDP_PORT, udvidelsesId: UDVIDELSES_ID, WebSocket: createRequire(join(rod, 'mcp-server', 'index.js'))('ws') });

class Kalibrering extends Error { constructor(besked) { super(besked); this.kode = 7; } }

// ── udvidelsens egen debugger-session: skaermbillede og en udtryk i siden ─────────────────────────────────────────────────────────────
let fane = null;
const skaerm = () => sele.medTjenesten((s) => s.evaluer(`chrome.debugger.sendCommand({ tabId: ${fane} }, 'Page.captureScreenshot', { format: 'png', fromSurface: true }).then((r) => r.data)`, 20000));
const iSiden = (udtryk) => sele.medTjenesten((s) => s.evaluer(`chrome.debugger.sendCommand({ tabId: ${fane} }, 'Runtime.evaluate', { expression: ${JSON.stringify(udtryk)}, returnByValue: true }).then((r) => JSON.stringify(r.result.value === undefined ? null : r.result.value))`, 20000)).then(JSON.parse);
const saetKontakt = (paa, pause) => sele.medTjenesten((s) => s.evaluer(`chrome.storage.local.set({ bmcpOmrids: ${JSON.stringify({ paa, pause })} }).then(() => chrome.storage.local.get({ bmcpOmrids: null })).then((r) => JSON.stringify(r.bmcpOmrids))`)).then(JSON.parse);
const midtstil = (id) => iSiden(`(() => { const e = document.getElementById(${JSON.stringify(id)}); e.scrollIntoView({ block: 'center', behavior: 'instant' }); return window.scrollY; })()`);

// ── PNG (8 bit, RGB eller RGBA, uden interlace - det, Chrome giver) og to maal paa billeder ───────────────────────────────────────────────
function png(b64) {
  const b = Buffer.from(b64, 'base64');
  let o = 8, w = 0, h = 0, ct = 0; const idat = [];
  while (o < b.length) {
    const len = b.readUInt32BE(o); const t = b.toString('ascii', o + 4, o + 8); const d = b.subarray(o + 8, o + 8 + len);
    if (t === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ct = d[9]; if (d[8] !== 8 || d[12] !== 0 || (ct !== 2 && ct !== 6)) throw new Error(`ukendt PNG-form (bitdybde ${d[8]}, farvetype ${ct}, interlace ${d[12]})`); }
    if (t === 'IDAT') idat.push(d);
    o += 12 + len;
  }
  const bpp = ct === 6 ? 4 : 3, raa = inflateSync(Buffer.concat(idat)), st = w * bpp, px = Buffer.alloc(st * h);
  for (let y = 0; y < h; y++) {
    const f = raa[y * (st + 1)];
    for (let x = 0; x < st; x++) {
      const r = raa[y * (st + 1) + 1 + x], a = x >= bpp ? px[y * st + x - bpp] : 0, u = y ? px[(y - 1) * st + x] : 0, c = x >= bpp && y ? px[(y - 1) * st + x - bpp] : 0;
      let v = r;
      if (f === 1) v += a; else if (f === 2) v += u; else if (f === 3) v += (a + u) >> 1;
      else if (f === 4) { const p = a + u - c, pa = Math.abs(p - a), pb = Math.abs(p - u), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : (pb <= pc ? u : c); }
      px[y * st + x] = v & 255;
    }
  }
  return { w, h, bpp, px };
}
const boks = () => ({ n: 0, x0: 1e9, x1: -1, y0: 1e9, y1: -1 });
const tag = (k, x, y) => { k.n++; k.x0 = Math.min(k.x0, x); k.x1 = Math.max(k.x1, x); k.y0 = Math.min(k.y0, y); k.y1 = Math.max(k.y1, y); };
/** Elementets pixelboks: de rent magenta pixels. */
function magenta(p) {
  const k = boks();
  for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) { const i = (y * p.w + x) * p.bpp; if (p.px[i] > 240 && p.px[i + 1] < 20 && p.px[i + 2] > 240) tag(k, x, y); }
  return k;
}
/** Pixels, der er aendret mellem to billeder af samme stoerrelse (staerste kanalforskel over 10): fremhaevningen. */
function forskel(a, b) {
  const k = boks();
  if (a.w !== b.w || a.h !== b.h) return { ...k, n: -1, ulige: `${a.w}x${a.h} mod ${b.w}x${b.h}` };
  for (let y = 0; y < a.h; y++) for (let x = 0; x < a.w; x++) {
    const i = (y * a.w + x) * a.bpp;
    if (Math.max(Math.abs(a.px[i] - b.px[i]), Math.abs(a.px[i + 1] - b.px[i + 1]), Math.abs(a.px[i + 2] - b.px[i + 2])) > 10) tag(k, x, y);
  }
  return k;
}
const fmt = (k) => (k.n > 0 ? `x ${k.x0}-${k.x1} y ${k.y0}-${k.y1} (${k.n} px)` : 'ingen');
const areal = (k) => (k.x1 - k.x0 + 1) * (k.y1 - k.y0 + 1);

// ── maalingerne ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const resultater = [];   // { navn, ok, tekst }
function dom(navn, ok, tekst) { resultater.push({ navn, ok, tekst }); console.log(`  ${ok ? 'OK  ' : 'FEJL'} ${navn.padEnd(14)} ${tekst}`); return ok; }
const domP = (navn, p) => dom(navn, p.ok, p.tekst);
function placering(sandhed, hl) {
  if (hl.n < 0) return { ok: false, tekst: `billederne har ikke samme stoerrelse (${hl.ulige})` };
  if (hl.n === 0) return { ok: false, tekst: `ingen fremhaevning set under pausen · element ${fmt(sandhed)}` };
  const d = [hl.x0 - sandhed.x0, hl.x1 - sandhed.x1, hl.y0 - sandhed.y0, hl.y1 - sandhed.y1];
  const stor = Math.max(...d.map(Math.abs));
  const daekker = hl.n >= 0.5 * areal(sandhed);
  return { ok: stor <= TOLERANCE && daekker, tekst: `element ${fmt(sandhed)} · fremhaevning ${fmt(hl)} · afvigelse pr. kant (v,h,o,n) ${d.join(',')} px, stoerst ${stor}${daekker ? '' : ' · daekker under halvdelen af elementet'}` };
}

/**
 * Starter et klik, og tager billeder, mens det staar. base: billedet UDEN fremhaevning (base64) - det foerste billede, der er
 * anderledes, er billedet med fremhaevningen. rul: rul siden saa mange pixels, naar fremhaevningen er set.
 */
async function underPausen(vaelger, base, { rul = 0 } = {}) {
  let faerdig = false;
  const t0 = Date.now();
  const klik = kald('browser_click', { selector: vaelger }, 30000).then((r) => { faerdig = true; return r; });
  let med = null, tMed = null;
  for (let i = 0; i < 80 && !med && !faerdig; i++) {
    const b = await skaerm();
    if (b !== base) { med = b; tMed = Date.now() - t0; }
  }
  let rullet = null, rulletMed = null;
  if (med && rul) {
    rullet = await iSiden(`(() => { window.scrollBy(0, ${rul}); return window.scrollY; })()`);
    await vent(80);
    rulletMed = await skaerm();
  }
  const svar = await klik;
  return { med, tMed, rullet, rulletMed, svar, varighed: Date.now() - t0 };
}

async function maal() {
  // Kalibrering: browserens devicePixelRatio er det, vi bad om.
  const dpr = await iSiden('window.devicePixelRatio');
  console.log(`Kalibrering: devicePixelRatio i siden = ${dpr} (forventet ${DSF}) · vindue ${await iSiden('innerWidth + "x" + innerHeight')}`);
  if (dpr !== DSF) throw new Kalibrering(`devicePixelRatio er ${dpr}, men BMCP_ISOLERET_DSF sagde ${DSF}: koer via flow-isoleret.mjs med variablen`);

  // 1 · placering ---------------------------------------------------------------------------------------------------------------
  console.log('\n── 1 placering (browser_click, pause 1 s) ──');
  await saetKontakt(true, PAUSE_MS);
  await midtstil('mal'); await vent(300);
  const base1b64 = await skaerm();
  const base1 = png(base1b64);
  const sand1 = magenta(base1);
  console.log(`  elementet uden fremhaevning: ${fmt(sand1)}`);
  if (sand1.n < 100 || Math.abs((sand1.x1 - sand1.x0 + 1) - MAL.w * DSF) > 3) throw new Kalibrering(`elementet ses ikke som ${MAL.w * DSF} px bredt (${fmt(sand1)}): maalingen har intet at maale efter`);
  const a = await underPausen('#mal', base1b64);
  console.log(`  svaret: ${kort(a.svar)} · ${a.varighed} ms, fremhaevningen set efter ${a.tMed} ms`);
  if (!a.med) throw new Kalibrering('instrumentet saa ingen fremhaevning under pausen (billedet aendrede sig aldrig): enten tegnes den ikke, eller maalingen kan ikke se den');
  domP('1 placering', placering(sand1, forskel(png(a.med), base1)));

  // 2 · rulning -----------------------------------------------------------------------------------------------------------------
  console.log('\n── 2 rulning (siden rulles 40 px, mens fremhaevningen staar) ──');
  await midtstil('mal'); await vent(300);
  const base2voer = await skaerm();
  const b = await underPausen('#mal', base2voer, { rul: 40 });
  console.log(`  rullet til ${b.rullet} · svaret: ${kort(b.svar)}`);
  const base2 = png(await skaerm());   // nu uden fremhaevning, samme rulning
  const sand2 = magenta(base2);
  if (!b.rulletMed) dom('2 rulning', false, 'fremhaevningen blev ikke set, foer siden skulle rulles (tidsfejl i instrumentet)');
  else domP('2 rulning', placering(sand2, forskel(png(b.rulletMed), base2)));

  // 3 · emulering (#132) --------------------------------------------------------------------------------------------------------
  console.log('\n── 3 emulering (browser_emulate preset phone: devicePixelRatio 3, mobil) ──');
  const emu = await kald('browser_emulate', { preset: 'phone' });
  console.log(`  emulate: ${kort(emu)}`);
  await vent(600);
  await midtstil('mal'); await vent(300);
  const dprEmu = await iSiden('window.devicePixelRatio');
  const base3b64 = await skaerm();
  const base3 = png(base3b64);
  const sand3 = magenta(base3);
  console.log(`  devicePixelRatio under emuleringen ${dprEmu} · billede ${base3.w}x${base3.h} · element ${fmt(sand3)}`);
  if (dprEmu !== 3 || sand3.n < 100) {
    dom('3 emulering', false, `emuleringen blev ikke sat (devicePixelRatio ${dprEmu}, element ${fmt(sand3)}) - maalingen er ugyldig`);
  } else {
    const c = await underPausen('#mal', base3b64);
    console.log(`  svaret: ${kort(c.svar)}`);
    if (!c.med) dom('3 emulering', false, 'ingen fremhaevning set under pausen');
    else domP('3 emulering', placering(sand3, forskel(png(c.med), base3)));
  }
  const nul = await kald('browser_emulate', { reset: true });
  console.log(`  tilbage: ${kort(nul)}`);
  await vent(600);

  // 4 · skaermbillede lige efter svaret -----------------------------------------------------------------------------------------
  console.log('\n── 4 skaermbillede lige efter svaret (ingen pause) ──');
  await saetKontakt(true, 0);
  await midtstil('mal'); await vent(300);
  const base4 = png(await skaerm());
  const svar4 = await kald('browser_click', { selector: '#mal' });
  const efter4 = png(await skaerm());
  const f4 = forskel(efter4, base4);
  console.log(`  svaret: ${kort(svar4)}`);
  dom('4 efter svaret', f4.n === 0, f4.n === 0 ? 'billedet lige efter svaret er uden fremhaevning (0 aendrede pixels)' : `billedet lige efter svaret er ikke som foer klikket: ${f4.n} aendrede pixels ${fmt(f4)}`);

  // 5 · dialog ------------------------------------------------------------------------------------------------------------------
  console.log('\n── 5 dialog (et klik, der aabner en confirm) ──');
  await midtstil('slet'); await vent(300);
  const base5 = png(await skaerm());
  const svar5 = await kald('browser_click', { selector: '#slet' }, 20000);
  console.log(`  klikket: ${kort(svar5)}`);
  const hd = await kald('browser_handle_dialog', { action: 'accept' }, 20000);
  console.log(`  dialogen besvaret: ${kort(hd)}`);
  await vent(700);
  const efter5 = png(await skaerm());
  const f5 = forskel(efter5, base5);
  dom('5 dialog', f5.n === 0, f5.n === 0 ? 'naar dialogen er besvaret, er fremhaevningen vaek (0 aendrede pixels)' : `fremhaevningen staar efter besvarelsen: ${f5.n} aendrede pixels ${fmt(f5)}`);
}

// ── opstart (som svartid-106): serveren, udvidelsen, parringen, en fane ──────────────────────────────────────────────────────────────
async function afslut(kode) {
  try { await saetKontakt(false, 0); } catch {}   // kontakten staar som uden indstilling: slaaet fra
  try { await kald('browser_emulate', { reset: true }, 10000); } catch {}
  try { if (fane != null) await kald('browser_close_tab', { tab_id: fane }, 20000); } catch {}
  try { await srv.stop(); } catch {}
  web.close(); process.exit(kode);
}

kald('browser_list_tabs', {}, 90000);   // serveren binder foerst en port ved foerste browser-kald (MAALT 7/9): aabn doeren uden at vente
const fristKlar = Date.now() + 90000;
while (!/extension connected/i.test(srv.log) && Date.now() < fristKlar) await vent(500);
if (!/extension connected/i.test(srv.log)) { console.log('⛔ udvidelsen forbandt aldrig - ingen maaling'); await afslut(3); }
const probe = await kald('browser_list_tabs', {}, 60000);
if (ikkeParret(probe)) { console.log('⛔ IKKE-PARRET: ' + IKKE_PARRET_BESKED('omrids-106-placering')); await afslut(EXIT_IKKE_PARRET); }

let kode = 0;
try {
  console.log(`omrids-106-placering · devicePixelRatio ${DSF} · tolerance ±${TOLERANCE} px · ${new Date().toISOString()}`);
  const nav = await kald('browser_navigate', { url: URL_, new_tab: true });
  fane = nav.data?.tab_id;
  console.log('navigate :', kort(nav));
  if (nav.isError || nav.data?.ok === false || nav.data?.error || !Number.isInteger(fane) || fane < 0) throw new Error('kunne ikke aabne fixture-siden');
  const skift = await kald('browser_switch_tab', { tab_id: fane });   // fokus-kraevende vaerktoejer og pausen kraever en aktiv fane (N4)
  console.log('switch   :', kort(skift));
  if (skift.isError || skift.data?.ok === false || skift.data?.error) throw new Error('switch_tab fejlede');
  await vent(500);
  await maal();
  const rod_ = resultater.filter((r) => !r.ok);
  console.log(`\nOMRIDS-106-PLACERING: devicePixelRatio ${DSF} · ${resultater.length - rod_.length} af ${resultater.length} staar${rod_.length ? ' · FEJL: ' + rod_.map((r) => r.navn).join(', ') : ''}`);
  if (rod_.length) kode = 1;
} catch (e) {
  kode = e.kode || 3;
  console.log(`⛔ ${kode === 7 ? 'KALIBRERINGEN FEJLEDE - koerslen har ikke maalt noget brugbart: ' : ''}${e.message}`);
}
await afslut(kode);
