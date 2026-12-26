/**
 * #133 browser_recording i service workeren (extension/background.js), koert i udvidelses-selen. Offscreen-dokumentet er falsk:
 * det svarer paa bmcp_rec_start/frame/tick/end, som det aegte goer (offscreen.js proeves for sig).
 *
 * Det, der proeves (DESIGN-OPTAGELSE-133.md §7, REVIEW-DESIGN-133-EFTER-MAALINGER-0212.md):
 *  - start: sessionens aktive fane, kassen (S5), port og generation til offscreen; fangsten direkte til chrome.debugger med clip + scale
 *  - S14: ingen aktiv fane eller en about:/chrome://-side afvises, og ingen fane oprettes
 *  - T11: én optagelse i browseren, ogsaa ved to samtidige start
 *  - B1/T6: én fangst i luften, holdt til Chrome svarer; tempo-reglen med k = 3; ventetiden fordobles efter fejl
 *  - B4/T3: intet billede, mens ask_user venter paa fanen; et billede taget imens kasseres
 *  - dialog: ingen fangst og waiting: dialog
 *  - S10: tik hvert sekund; kender offscreen ikke optagelsen, stopper loekken
 *  - hver slutvej med sin grund, og T2: debuggeren tilsluttes ikke igen
 *  - S9/T20: en opdatering venter; reload_extension afslutter foerst
 *  - S8/T23: gruppens navn, notifikationen, ikonets REC og popuppens raekke - og at de fjernes igen
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { indlaesUdvidelse, OFFSCREEN_AFSENDER, ROD } from './hjaelp/udvidelses-sele.mjs';
import { join } from 'node:path';

const PORT = 9101;
const ID = 'rec-00000000000a';
const vent = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const ren = (x) => JSON.parse(JSON.stringify(x));
// Siden: 1000 x 800 CSS-pixel med taethed 2 (2000 x 1600 enhedspixel), rullet 120 ned.
const MAAL = { cssVisualViewport: { clientWidth: 1000, clientHeight: 800, pageX: 0, pageY: 120 }, visualViewport: { clientWidth: 2000, clientHeight: 1600 } };

async function venteTil(fn, ms = 4000, hvad = 'betingelsen') {
  const slut = Date.now() + ms;
  for (;;) {
    if (await fn()) return;
    if (Date.now() > slut) throw new Error(`${hvad} blev ikke opfyldt inden for ${ms} ms`);
    await vent(10);
  }
}

function sele({ url = 'https://x.dk/side', aktiv = 5, fangst = null, offscreen = null, frister = {}, metrik = MAAL, ekstra = {} } = {}) {
  const fangster = [];
  const beskeder = [];
  const faner = new Map([[5, { id: 5, url, title: 'Siden', windowId: 1, active: true }], [6, { id: 6, url: 'https://y.dk/', title: 'Anden', windowId: 1 }]]);
  let koblet = true;
  const standard = (m) => {
    if (m?.type === 'bmcp_rec_start') return { ok: true };
    if (m?.type === 'bmcp_rec_frame') return { ok: true };
    if (m?.type === 'bmcp_rec_tick') return { kendt: true };
    if (m?.type === 'bmcp_rec_end') return { ok: true };
    return undefined;
  };
  const u = indlaesUdvidelse({ svar: {
    'debugger.attach': () => { koblet = true; },
    'debugger.detach': () => { koblet = false; },
    'debugger.getTargets': () => [...faner.keys()].map((tabId) => ({ tabId, attached: koblet })),
    'tabs.get': (id) => { const t = faner.get(id); if (!t) throw new Error(`No tab with id: ${id}.`); return t; },
    'tabs.group': 77,
    'debugger.sendCommand': (maal, metode, p) => {
      if (metode === 'Page.getLayoutMetrics') return typeof metrik === 'function' ? metrik() : metrik;
      if (metode === 'Page.captureScreenshot') {
        const f = { t: Date.now(), p: ren(p), tabId: maal.tabId };
        fangster.push(f);
        return fangst ? fangst(fangster.length, f) : { data: 'QUJD' };
      }
      return {};
    },
    'runtime.sendMessage': (m) => { beskeder.push(ren(m)); return offscreen ? offscreen(m, standard) : standard(m); },
    ...ekstra,
  } });
  Object.assign(u.hent('OPT_FRISTER'), frister);
  u.hent('sessions').set(PORT, { tabIds: new Set([5, 6]), activeTabId: aktiv, groupId: 11, label: 'Claude 1', color: 'blue', gen: 'g-1', faneGen: new Map() });
  const live = (udtryk) => vm.runInContext(udtryk, u.ctx);
  const s = {
    u, fangster, beskeder, faner, live,
    start: (p = {}, port = PORT) => u.hent('dispatch')(port, 'recording', { action: 'start', id: ID, max_fps: 2, max_width: 1280, max_duration_s: 600, ...p }).then(ren),
    stop: (p = {}) => u.hent('dispatch')(PORT, 'recording', { action: 'stop', id: ID, ...p }).then(ren),
    af: (type) => beskeder.filter((m) => m?.type === type),
    optager: () => live('optagelse !== null'),
    attach: () => u.optager.antal('debugger.attach'),
    // Slut uanset hvad, saa ingen ur holder proeven i live.
    ryd: async () => { await live("optagelse ? optagelseSlut('stop') : null"); },
  };
  return s;
}

test('start: sessionens aktive fane, kassen og forbindelsen til offscreen; fangsten gaar direkte til chrome.debugger i den faerdige stoerrelse', async () => {
  const s = sele();
  try {
    const r = await s.start();
    assert.deepEqual(r, { ok: true, recording: true, id: ID, tab_id: 5, width: 1280, height: 1024 });
    // 2000 x 1600 enhedspixel passet ind i 1280 x 1280: 1280 x 1024 (S5).
    assert.deepEqual(s.af('bmcp_rec_start'), [{ type: 'bmcp_rec_start', id: ID, port: PORT, gen: 'g-1', width: 1280, height: 1024, fps: 2 }]);
    await venteTil(() => s.af('bmcp_rec_frame').length >= 2, 4000, 'to billeder til offscreen');
    // M3: fang i den faerdige stoerrelse. Chrome tegner clip x scale x taetheden: 1000 x 0,64 x 2 = 1280 (review F1).
    for (const f of s.fangster) {
      assert.equal(f.tabId, 5, 'en anden fane blev fanget');
      assert.deepEqual(f.p, { format: 'jpeg', quality: 80, clip: { x: 0, y: 120, width: 1000, height: 800, scale: 0.64 } });
    }
    assert.deepEqual(s.af('bmcp_rec_frame')[0], { type: 'bmcp_rec_frame', id: ID, data: 'QUJD' });
    // B3: loekken tilslutter aldrig selv; kun start gjorde det (én gang).
    assert.equal(s.attach(), 1);
    const stop = await s.stop();
    assert.equal(stop.ok, true);
    assert.equal(stop.reason, 'stop');
    assert.equal(stop.tab_id, 5);
    assert.ok(stop.frames >= 2);
    assert.deepEqual(s.af('bmcp_rec_end').map((m) => [m.id, m.reason]), [[ID, 'stop']]);
    assert.equal(s.optager(), false);
    const n = s.fangster.length;
    await vent(700);
    assert.equal(s.fangster.length, n, 'der blev fanget efter stop');
    // stop igen: intet koerer
    assert.equal((await s.stop()).error, 'not-recording');
  } finally { await s.ryd(); }
});

test('start under last: sidens maal faar OPT_FRISTER.start (15 s, hoejst det halve af serverens 30 s); svarer Chrome aldrig, afvises start', { timeout: 30000 }, async () => {
  // e2e ved belastning 109 (2/12): start fejlede med «Page.getLayoutMetrics did not answer within 5000 ms», mens serveren giver hele
  // start 30 s (KALD_FRIST_MS). M3 viste, at CDP kan staa stille i mange sekunder under last.
  const server = readFileSync(join(ROD, 'mcp-server/index.js'), 'utf8');
  const kaldFrist = Number(/let KALD_FRIST_MS = proeveFrist\('BROWSER_MCP_TEST_CALL_TIMEOUT_MS', (\d+)\)/.exec(server)?.[1]);
  assert.equal(kaldFrist, 30000, 'serverens frist for et kald blev ikke fundet');
  {
    const s = sele();
    assert.equal(s.u.hent('OPT_FRISTER').start, 15000);
    assert.ok(s.u.hent('OPT_FRISTER').start <= kaldFrist / 2, 'svaret skal naa tilbage, foer serveren giver op');
  }
  // Maalene svarer efter 7 s (over den gamle 5 s): start lykkes med standardfristen.
  const s = sele({ metrik: () => vent(7000).then(() => MAAL) });
  try {
    const r = await s.start();
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual([r.width, r.height], [1280, 1024]);
  } finally { await s.ryd(); }
  // Svarer Chrome aldrig: afvist med recording-failed efter fristen (her kortet ned), og offscreen fik aldrig en start.
  const aldrig = sele({ frister: { start: 300 }, metrik: () => new Promise(() => {}) });
  try {
    const r = await aldrig.start();
    assert.equal(r.ok, false);
    assert.equal(r.error, 'recording-failed');
    assert.equal(r.sent, false);
    assert.match(r.note, /Page\.getLayoutMetrics did not answer within 300 ms.*Nothing was recorded\./);
    assert.deepEqual(aldrig.af('bmcp_rec_start'), [], 'offscreen fik en start');
    assert.equal(aldrig.optager(), false);
  } finally { await aldrig.ryd(); }
});

test('F4: en fangst, Chrome aldrig svarer paa, holder pladsen - en ny start venter hoejst sin frist og afvises med recording-failed', async () => {
  // Pladsen holdes, til Chrome svarer (B1). Uden loft paa ventetiden hang en ny start bag fangsten, til serverens 30 s var gaaet.
  const s = sele({ frister: { start: 500 }, fangst: () => new Promise(() => {}) });
  try {
    await s.start();
    await venteTil(() => s.fangster.length >= 1, 2000, 'fangsten i luften');
    await s.stop();
    const t0 = Date.now();
    const r = await Promise.race([s.start(), vent(4000).then(() => 'haenger')]);
    assert.notEqual(r, 'haenger', 'start ventede paa pladsen uden loft');
    assert.equal(r.ok, false);
    assert.equal(r.error, 'recording-failed');
    assert.match(r.note, /previous capture/);
    assert.ok(Date.now() - t0 < 2500, `start svarede efter ${Date.now() - t0} ms`);
    assert.deepEqual(s.af('bmcp_rec_start').length, 1, 'offscreen fik en start mere');
  } finally { await s.ryd(); }
});

test('F11 (S6/T16): skaermbillede og emulering paa den optagne fane venter paa optagerens fangst; optageren henter maalene igen efter emuleringen', async () => {
  // Foer gik produktets eget skaermbillede og emulering uden om optagerens plads: to fangster kunne vaere i luften (B1's GPU-tid), og
  // en fangst efter en emulering brugte maalene fra foer den.
  let slip = null;
  let sluppet = 0;
  const s = sele({ frister: { maal: 60000 }, fangst: (n, f) => {
    if (f.p?.format !== 'jpeg') return { data: 'UE5H' };   // produktets eget skaermbillede
    return n === 2 ? new Promise((ok) => { slip = () => { sluppet = Date.now(); ok({ data: 'QUJD' }); }; }) : { data: 'QUJD' };
  } });
  const kald = (metode) => s.u.optager.til('debugger.sendCommand').filter((k) => k.args[1] === metode).length;
  try {
    await s.start();
    await venteTil(() => slip, 4000, 'optagerens fangst i luften');
    const billede = s.u.hent('cdpSend')(5, 'Page.captureScreenshot', { format: 'png' });
    const emu = s.u.hent('emuSend')(5, 'Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] }, 5000);
    await vent(300);
    assert.equal(s.fangster.filter((f) => f.p?.format === 'png').length, 0, 'skaermbilledet blev sendt, mens optagerens fangst var i luften');
    assert.equal(kald('Emulation.setEmulatedMedia'), 0, 'emuleringen blev sendt, mens optagerens fangst var i luften');
    const maalFoer = kald('Page.getLayoutMetrics');
    slip();
    assert.equal((await billede).data, 'UE5H');
    await emu;
    assert.ok(s.fangster.find((f) => f.p?.format === 'png').t >= sluppet);
    await venteTil(() => kald('Page.getLayoutMetrics') > maalFoer, 4000, 'maalene hentet igen efter emuleringen');
    assert.equal(s.optager(), true, 'optagelsen stoppede');
    assert.equal(s.live('optIFlugtMaks'), 1, 'mere end én af optagerens kommandoer i luften');
  } finally { await s.ryd(); }
});

test('F11: uden en optagelse paa fanen gaar skaermbillede og emulering direkte (ingen ventetid)', async () => {
  const s = sele();
  const t0 = Date.now();
  await s.u.hent('cdpSend')(6, 'Page.captureScreenshot', { format: 'png' });
  await s.u.hent('emuSend')(6, 'Emulation.setEmulatedMedia', { features: [] }, 5000);
  assert.ok(Date.now() - t0 < 500);
});

test('S5: en hoej side passes ind i kassen i hoejden, og formen bevares', async () => {
  // 400 x 1000 CSS-pixel med taethed 2 = 800 x 2000 enhedspixel: kassen er 512 x 1280, og fangstens scale 0,64 (x taetheden 2 = kassen).
  const s = sele({ metrik: { cssVisualViewport: { clientWidth: 400, clientHeight: 1000, pageX: 0, pageY: 0 }, visualViewport: { clientWidth: 800 } } });
  try {
    const r = await s.start();
    assert.deepEqual([r.width, r.height], [512, 1280]);
    await venteTil(() => s.fangster.length >= 1, 2000, 'foerste fangst');
    assert.deepEqual(s.fangster[0].p.clip, { x: 0, y: 0, width: 400, height: 1000, scale: 0.64 });
  } finally { await s.ryd(); }
});

test('F1: Chrome faar netop kassen - clip x scale x taetheden er kassen ved taethed 1, 1,25, 2 og 3, og en lille side skaleres ikke op', () => {
  // Chrome tegner clip.width x scale x DPR enhedspixel (M3: 1440 x 0,4444 x 2 = 1280). Ganges skalaen med DPR igen, bliver hver
  // fangst paa en Retina-skaerm dobbelt saa bred og hoej som kassen (4 gange pixlerne), og den hovedloese e2e (taethed 1) ser det ikke.
  const s = sele();
  const optKasse = s.u.hent('optKasse');
  const optClip = s.u.hent('optClip');
  for (const dpr of [1, 1.25, 2, 3]) {
    for (const [w, h] of [[1440, 757], [1000, 800], [400, 1000], [2560, 1440], [600, 400], [300, 200]]) {
      const maal = { cssVisualViewport: { clientWidth: w, clientHeight: h, pageX: 0, pageY: 0 }, visualViewport: { clientWidth: w * dpr } };
      const kasse = optKasse(maal, 1280);
      const clip = optClip(maal, kasse);
      const ud = [clip.width * clip.scale * dpr, clip.height * clip.scale * dpr];
      const hvad = `taethed ${dpr}, ${w} x ${h}: Chrome tegner ${ud.map((v) => v.toFixed(1)).join(' x ')}, kassen er ${kasse.bredde} x ${kasse.hoejde}`;
      assert.ok(ud[0] <= kasse.bredde + 0.5 && ud[1] <= kasse.hoejde + 0.5, `stoerre end kassen: ${hvad}`);
      // Kassen er lige tal (optLige), saa siderne kan afvige med et par pixel; den side, der bestemmer, rammer kassen.
      assert.ok(Math.min(Math.abs(ud[0] - kasse.bredde), Math.abs(ud[1] - kasse.hoejde)) <= 1, `rammer ikke kassen: ${hvad}`);
      assert.ok(Math.abs(ud[0] - kasse.bredde) <= 2 && Math.abs(ud[1] - kasse.hoejde) <= 2, `formen passer ikke: ${hvad}`);
      if (w * dpr <= 1280 && h * dpr <= 1280) assert.equal(clip.scale, 1, `en lille side blev skaleret: ${hvad}`);
    }
  }
});

test('S14: ingen aktiv fane eller en about:/chrome://-side afvises, og ingen fane oprettes eller tilsluttes', async () => {
  for (const [opsaet, kode, moenster] of [
    [{ aktiv: null }, 'no-active-tab', /no active tab to record.*no tab was opened/],
    [{ url: 'about:blank' }, 'page-not-recordable', /Cannot record about: pages — navigate to a real page first\. Nothing was recorded\./],
    [{ url: 'chrome://settings/' }, 'page-not-recordable', /Cannot record chrome: pages/],
  ]) {
    const s = sele(opsaet);
    try {
      const r = await s.start();
      assert.equal(r.ok, false);
      assert.equal(r.error, kode, JSON.stringify(opsaet));
      assert.equal(r.sent, false);
      assert.match(r.note, moenster);
      assert.equal(s.u.optager.antal('tabs.create'), 0, 'en fane blev oprettet');
      assert.equal(s.attach(), 0, 'debuggeren blev tilsluttet');
      assert.equal(s.af('bmcp_rec_start').length, 0);
      assert.equal(s.optager(), false, 'pladsen blev ikke frigivet efter afslaget');
    } finally { await s.ryd(); }
  }
});

test('T11: én optagelse i browseren - ogsaa fra en anden session og ved to samtidige start', async () => {
  const s = sele();
  s.u.hent('sessions').set(PORT + 1, { tabIds: new Set([6]), activeTabId: 6, groupId: 12, label: 'Claude 2', color: 'red', gen: 'g-2', faneGen: new Map() });
  try {
    const [a, b] = await Promise.all([s.start(), s.start({ id: 'rec-00000000000b' }, PORT + 1)]);
    const ok = [a, b].filter((x) => x.ok);
    const nej = [a, b].filter((x) => !x.ok);
    assert.equal(ok.length, 1, `to samtidige start: ${JSON.stringify([a, b])}`);
    assert.equal(nej[0].error, 'recording-running');
    assert.match(nej[0].note, /One recording at a time/);
    assert.equal(s.af('bmcp_rec_start').length, 1, 'offscreen fik to start');
    const tredje = await s.start({ id: 'rec-00000000000c' }, PORT + 1);
    assert.equal(tredje.error, 'recording-running');
    await s.u.hent('dispatch')(ok[0] === a ? PORT : PORT + 1, 'recording', { action: 'stop', id: ok[0].id });
    assert.equal((await s.start({ id: 'rec-00000000000d' })).ok, true, 'en ny start efter stop blev afvist');
  } finally { await s.ryd(); }
});

test('B1/T6: kun én fangst i luften i hele browseren; pladsen holdes, til Chrome svarer, ogsaa efter tidsgraensen', async () => {
  // Foerste fangst svarer efter 900 ms; tidsgraensen er 150 ms. Imens maa ingen anden kommando sendes fra optageren.
  const s = sele({ frister: { fangst: 150, backoffStart: 20 }, fangst: (n) => (n === 1 ? vent(900).then(() => ({ data: 'QUJD' })) : { data: 'QUJD' }) });
  try {
    await s.start();
    await venteTil(() => s.fangster.length >= 1, 2000, 'foerste fangst');
    const foerste = s.fangster[0].t;
    await vent(600);
    assert.equal(s.fangster.length, 1, 'en ny fangst blev sendt, mens den foerste stadig var i luften');
    await venteTil(() => s.fangster.length >= 3, 4000, 'fangsterne efter den haengende');
    assert.ok(s.fangster[1].t - foerste >= 850, `naeste fangst kom ${s.fangster[1].t - foerste} ms efter den haengende startede`);
    assert.equal(s.live('optIFlugtMaks'), 1, 'mere end én kommando var i luften');
    const stats = (await s.stop());
    assert.ok(stats.capture_timeouts >= 1, 'tidsgraensen blev ikke talt');
  } finally { await s.ryd(); }
});

test('B1: tempo-reglen - naeste fangst tidligst sidste slut + 3 x fangsttiden, og ellers 1/max_fps', async () => {
  // De tre foerste fangster tager 300 ms (en tung side): afstanden er mindst 300 + 3 x 300 = 1200 ms = 2,4 pladser a 500 ms, saa hver
  // springer netop én over. Derefter 0 ms: 500 ms (max_fps 2).
  // 9/12-2026: med 250 ms laa afstanden PRAECIS paa 2 pladser (1000 ms). Maalte Date.now fangsten til 249 ms (et timer-kald, der
  // runder ned), blev det 996 ms = 0 oversprungne, og proeven roed (CI paa 111dd349, Node 20: «sprang 2 billeder over»). 300 ms
  // giver 50 ms luft til grænsen.
  const s = sele({ fangst: (n) => (n <= 3 ? vent(300).then(() => ({ data: 'QUJD' })) : { data: 'QUJD' }) });
  try {
    await s.start();
    await venteTil(() => s.fangster.length >= 6, 8000, 'seks fangster');
    const t = s.fangster.map((f) => f.t);
    for (let i = 1; i <= 3; i++) assert.ok(t[i] - t[i - 1] >= 1160, `afstand ${i}: ${t[i] - t[i - 1]} ms efter en fangst paa 300 ms`);
    for (let i = 4; i <= 5; i++) {
      assert.ok(t[i] - t[i - 1] >= 470 && t[i] - t[i - 1] < 800, `afstand ${i}: ${t[i] - t[i - 1]} ms, ventet ca. 500 (max_fps 2)`);
    }
    const stop = await s.stop();
    assert.ok(stop.skipped_frames >= 3, `tempo-reglen sprang ${stop.skipped_frames} billeder over, ventet mindst 3`);
  } finally { await s.ryd(); }
});

test('efter en fejl fordobles ventetiden op til loftet, og et billede nulstiller den', async () => {
  // Fejl 4 gange (vinduet tegnes ikke): 600, 1200, 1300 (loftet), 1300 ms. Saa lykkes det, og naeste kommer efter 500 ms.
  // Den 6. fejler igen: billedet foer nulstillede ventetiden, saa den starter forfra paa 600 ms (ikke loftet).
  const s = sele({ frister: { backoffStart: 300, backoffLoft: 1300 }, fangst: (n) => { if (n <= 4 || n === 6) throw new Error('image readback failed'); return { data: 'QUJD' }; } });
  try {
    await s.start();
    await venteTil(() => s.fangster.length >= 7, 11000, 'syv fangster');
    const t = s.fangster.map((f) => f.t);
    const af = [1, 2, 3, 4, 5, 6].map((i) => t[i] - t[i - 1]);
    assert.ok(af[0] >= 570 && af[0] < 900, `foerste ventetid ${af[0]}`);
    assert.ok(af[1] >= 1170 && af[1] < 1500, `anden ventetid ${af[1]}`);
    assert.ok(af[2] >= 1270 && af[2] < 1600, `tredje ventetid ${af[2]} (loftet 1300)`);
    assert.ok(af[3] >= 1270 && af[3] < 1600, `fjerde ventetid ${af[3]} (loftet 1300)`);
    assert.ok(af[4] >= 470 && af[4] < 800, `efter et billede: ${af[4]}, ventet ca. 500`);
    assert.ok(af[5] >= 570 && af[5] < 900, `ny fejl efter et billede: ${af[5]}, ventet ca. 600 (forfra)`);
  } finally { await s.ryd(); }
});

test('B4/T3: mens ask_user venter paa den optagne fane, tages intet billede; et billede taget imens kasseres; tiden taelles', async () => {
  let slip = null;
  const s = sele({ fangst: (n) => (n === 3 ? new Promise((ok) => { slip = () => ok({ data: 'U1BPRVJHU01BQUw=' }); }) : { data: 'QUJD' }) });
  const asks = s.u.hent('pendingAsks');
  try {
    await s.start();
    await venteTil(() => s.fangster.length >= 3 && slip, 4000, 'tredje fangst i luften');
    // Spoergsmaalet kommer frem, mens tredje fangst er i luften: det billede kan vise det og maa ikke naa filen.
    asks.set('a1', { tabId: 5, startet: Date.now() });
    const foer = s.af('bmcp_rec_frame').length;
    slip();
    await vent(900);
    assert.equal(s.fangster.length, 3, 'der blev fanget, mens spoergsmaalet ventede');
    assert.equal(s.af('bmcp_rec_frame').length, foer, 'billedet fra spoergsmaalets oejeblik naaede offscreen');
    assert.ok(!s.af('bmcp_rec_frame').some((m) => m.data === 'U1BPRVJHU01BQUw='));
    const stats = s.live('optStats(optagelse)');
    assert.equal(stats.waiting, 'paused-for-user');
    assert.ok(stats.paused_for_user_s >= 0.7, `paused_for_user_s ${stats.paused_for_user_s}`);
    asks.delete('a1');
    await venteTil(() => s.fangster.length >= 4, 2000, 'fangsten efter spoergsmaalet');
    // Et spoergsmaal paa en ANDEN fane standser ikke optagelsen.
    asks.set('a2', { tabId: 6 });
    const n = s.fangster.length;
    await venteTil(() => s.fangster.length >= n + 1, 2000, 'fangst med et spoergsmaal paa en anden fane');
    asks.delete('a2');
    const stop = await s.stop();
    assert.ok(stop.paused_for_user_s >= 0.7 && stop.paused_for_user_s < 3, `stop: paused_for_user_s ${stop.paused_for_user_s}`);
  } finally { asks.clear(); await s.ryd(); }
});

test('F2: et spoergsmaal, der udloeber, holder optagelsen paa pause, til prompten er fjernet fra siden (browser_ask_user selv)', async () => {
  // Spoergsmaalet glemtes, foer prompten var fjernet: naeste billede kunne vise prompten med det, brugeren havde skrevet.
  let fjernet = 0;
  let billederVedFjernet = -1;
  const s = sele({ ekstra: { 'scripting.executeScript': (o) => {
    if (typeof o?.args?.[0] !== 'string') return [{ result: true }];   // tegningen
    return new Promise((ok) => setTimeout(() => { billederVedFjernet = s.af('bmcp_rec_frame').length; fjernet = Date.now(); ok([]); }, 1200));
  } } });
  try {
    await s.start();
    await venteTil(() => s.af('bmcp_rec_frame').length >= 1, 4000, 'foerste billede');
    const svar = await s.u.hent('dispatch')(PORT, 'ask_user', { message: 'Kode?', timeout: 300 });
    assert.equal(svar.action, 'timeout');
    const vedUdloeb = s.af('bmcp_rec_frame').length;
    await venteTil(() => fjernet > 0, 4000, 'prompten fjernet');
    assert.equal(billederVedFjernet, vedUdloeb, 'et billede blev sendt, mens prompten stadig stod paa siden');
    await venteTil(() => s.af('bmcp_rec_frame').length > vedUdloeb, 4000, 'optagelsen fortsatte efter prompten var vaek');
    assert.equal(s.live('optAskLukker.size'), 0);
  } finally { await s.ryd(); }
});

test('F2: en fangst, der var i luften, mens et spoergsmaal kom og gik, kasseres - ogsaa naar den svarer efter spoergsmaalet', async () => {
  let slip = null;
  const s = sele({ fangst: (n) => (n === 2 ? new Promise((ok) => { slip = () => ok({ data: 'TUVEUFJPTVBU' }); }) : { data: 'QUJD' }) });
  try {
    await s.start();
    await venteTil(() => slip, 4000, 'anden fangst i luften');
    // Et spoergsmaal kommer og gaar (svaret: done), mens fangsten er i luften.
    s.live("optAskSkiftede(5); pendingAsks.set('kort', { tabId: 5, startet: Date.now() }); pendingAsks.delete('kort'); optAskSkiftede(5)");
    slip();
    await venteTil(() => s.fangster.length >= 3, 4000, 'tredje fangst');
    assert.ok(!s.af('bmcp_rec_frame').some((m) => m.data === 'TUVEUFJPTVBU'), 'billedet fra spoergsmaalets tid naaede offscreen');
  } finally { await s.ryd(); }
});

test('B4: pausen taelles fra spoergsmaalets start, ogsaa naar loekken foerst ser det senere', async () => {
  // Fangsten tager 400 ms, saa loekken sover ca. 1,2 s efter hvert billede (k = 3). Tikket er sat ud af spil.
  const s = sele({ frister: { tik: 60000 }, fangst: () => new Promise((ok) => setTimeout(() => ok({ data: 'QUJD' }), 400)) });
  const asks = s.u.hent('pendingAsks');
  try {
    await s.start();
    await venteTil(() => s.af('bmcp_rec_frame').length >= 1, 4000, 'foerste billede');
    // Loekken sover nu; spoergsmaalet kommer frem og staar i 1,5 s.
    asks.set('a1', { tabId: 5, startet: Date.now() });
    await vent(1500);
    asks.delete('a1');
    const stop = await s.stop();
    assert.ok(stop.paused_for_user_s >= 1.3 && stop.paused_for_user_s < 2.5, `paused_for_user_s ${stop.paused_for_user_s}, ventet ca. 1,5`);
  } finally { asks.clear(); await s.ryd(); }
});

test('B3: en fangst, der faar «not attached», tilslutter ikke debuggeren igen og proeves ikke igen med det samme', async () => {
  const s = sele({ frister: { backoffStart: 100 }, fangst: (n) => { if (n === 1) throw new Error('Debugger is not attached to the tab with id: 5.'); return { data: 'QUJD' }; } });
  try {
    await s.start();
    await venteTil(() => s.af('bmcp_rec_frame').length >= 1, 4000, 'et billede efter fejlen');
    assert.equal(s.attach(), 1, 'optageren tilsluttede debuggeren igen (B3)');
    const af = s.fangster[1].t - s.fangster[0].t;
    assert.ok(af >= 450, `fangsten blev proevet igen efter ${af} ms (tempo-reglen giver 500)`);
  } finally { await s.ryd(); }
});

test('M6: en aaben JavaScript-dialog paa fanen giver ingen fangst og waiting: dialog; optagelsen fortsaetter bagefter', async () => {
  const s = sele();
  const dialoger = s.u.hent('dialogFaner');
  try {
    await s.start();
    await venteTil(() => s.fangster.length >= 1, 2000, 'foerste fangst');
    dialoger.set(5, { ejer: null, boks: { type: 'alert', message: 'Hej' }, pendingUrl: null, uafgjort: null, udestaaende: new Set(), lukketFane: false });
    await vent(100);
    const n = s.fangster.length;
    await vent(900);
    assert.equal(s.fangster.length, n, 'der blev fanget med en dialog aaben');
    assert.equal(s.live('optStats(optagelse)').waiting, 'dialog');
    assert.equal(s.optager(), true, 'optagelsen sluttede af en dialog');
    dialoger.delete(5);
    await venteTil(() => s.fangster.length > n, 2000, 'fangst efter dialogen');
  } finally { await s.ryd(); }
});

test('S10: et tik hvert sekund med tallene - ogsaa uden billeder; kender offscreen ikke optagelsen, stopper loekken uden et nyt slut', async () => {
  let kendt = true;
  const s = sele({ frister: { tik: 100 }, offscreen: (m, std) => (m.type === 'bmcp_rec_tick' ? { kendt, grund: 'extension-background-restarted' } : std(m)) });
  const dialoger = s.u.hent('dialogFaner');
  try {
    await s.start();
    // Ogsaa uden billeder (en dialog staar): tikket kommer stadig.
    dialoger.set(5, { boks: { type: 'alert' }, udestaaende: new Set() });
    // Maalt 2/12 ved load 85-91: en fast ventetid paa 450 ms gav 2 tik i 1 af 3 koersler (timeren naaede ikke at fyre). Der ventes nu
    // paa tre tik, hoejst 2 s: med tik hvert 100 ms kommer de langt inden; et tik, der ignorerer indstillingen (1 s), naar kun 2 og er roedt.
    await venteTil(() => s.af('bmcp_rec_tick').length >= 3, 2000, 'tre tik med tik hvert 100 ms');
    const tik = s.af('bmcp_rec_tick');
    const sidste = tik.at(-1);
    assert.equal(sidste.id, ID);
    assert.equal(sidste.stats.tab_id, 5);
    assert.equal(sidste.stats.width, 1280);
    assert.equal(sidste.stats.waiting, 'dialog');
    assert.equal(typeof sidste.stats.seconds_without_frames, 'number');
    dialoger.delete(5);
    kendt = false;
    await venteTil(() => !s.optager(), 2000, 'loekken stoppede');
    const n = s.fangster.length;
    await vent(700);
    assert.equal(s.fangster.length, n, 'der blev fanget, efter offscreen sagde, at den ikke kender optagelsen');
    assert.equal(s.af('bmcp_rec_end').length, 0, 'et slut blev sendt til en optagelse, offscreen allerede havde afsluttet');
  } finally { dialoger.clear(); await s.ryd(); }
});

// Hver slutvej: grunden naar offscreen, loekken stopper, og pladsen frigives.
const SLUTVEJE = [
  ['fanen lukkes', 'tab-closed', (s) => s.u.fyr('tabs.onRemoved', 5, { windowId: 1 })],
  ['brugeren annullerer debuggerens bjaelke (T2)', 'debugger-detached', (s) => s.u.fyr('debugger.onDetach', { tabId: 5 }, 'canceled_by_user')],
  ['fanen gaar til chrome:// (target_closed, fanen lever)', 'page-not-recordable', (s) => s.u.fyr('debugger.onDetach', { tabId: 5 }, 'target_closed')],
  ['target_closed, og fanen er vaek', 'tab-closed', (s) => { s.faner.delete(5); return s.u.fyr('debugger.onDetach', { tabId: 5 }, 'target_closed'); }],
  ['vores egen frakobling (debuggerForceDetach, fx naar sessionen frigives)', 'debugger-detached', (s) => s.u.hent('debuggerForceDetach')(5)],
  ['siden gaar ned', 'tab-crashed', (s) => s.u.fyr('debugger.onEvent', { tabId: 5 }, 'Inspector.targetCrashed', {})],
  ['«Stop all agents»', 'stopped-by-user', (s) => s.u.fyr('storage.onChanged', { bmcpPauset: { newValue: { siden: Date.now() } } }, 'local')],
  ['sessionen frigives (forbindelsen er slut)', 'session-released', (s) => s.u.hent('releaseSession')(PORT, 'g-1')],
  ['serveren har afsluttet (disken er fuld)', 'disk-full', (s) => s.stop({ reason: 'disk-full' })],
  ['reload_extension (npx-opdateringen)', 'extension-update', (s) => s.u.hent('dispatch')(PORT, 'reload_extension', {})],
];
for (const [hvad, grund, udloes] of SLUTVEJE) {
  test(`slutvej: ${hvad} -> ${grund}; loekken stopper, og debuggeren tilsluttes ikke igen`, async () => {
    const s = sele();
    try {
      await s.start();
      await venteTil(() => s.fangster.length >= 1, 2000, 'foerste fangst');
      const attach = s.attach();
      await udloes(s);
      await venteTil(() => s.af('bmcp_rec_end').length === 1 && !s.optager(), 2000, `slut med ${grund}`);
      assert.equal(s.af('bmcp_rec_end')[0].reason, grund);
      const n = s.fangster.length;
      await vent(700);
      assert.ok(s.fangster.length <= n + 1, 'loekken blev ved med at fange');
      assert.equal(s.attach(), attach, 'debuggeren blev tilsluttet igen efter slut (T2)');
    } finally { await s.ryd(); }
  });
}

test('F3: browser_reattach_debugger afslutter optagelsen med debugger-detached (vaerktoejets egen vej), og loekken fanger ikke videre', async () => {
  // Beskrivelsen lover, at optagelsen slutter, naar debuggeren loesnes. reattach_debugger loesner den selv (Chrome sender intet onDetach
  // for vores egen frakobling), saa uden et kald her optog den videre med et hul. Vaerktoejet tilslutter selv igen - kun den ene gang.
  const s = sele();
  try {
    await s.start();
    await venteTil(() => s.fangster.length >= 1, 2000, 'foerste fangst');
    const attach = s.attach();
    const svar = await s.u.hent('dispatch')(PORT, 'reattach_debugger', {});
    assert.equal(svar.reattached, true);
    await venteTil(() => s.af('bmcp_rec_end').length === 1 && !s.optager(), 2000, 'slut med debugger-detached');
    assert.equal(s.af('bmcp_rec_end')[0].reason, 'debugger-detached');
    const n = s.fangster.length;
    await vent(700);
    assert.ok(s.fangster.length <= n + 1, 'loekken blev ved med at fange efter reattach');
    assert.equal(s.attach(), attach + 1, 'kun vaerktoejets egen tilslutning');
  } finally { await s.ryd(); }
});

test('F5: er offscreen-dokumentet vaek (hver besked fejler), slutter optagelsen, og loekken fanger ikke videre', async () => {
  // Foer slugte baade billedet og tikket fejlen, saa siden blev ved med at blive fanget, og REC stod, uden at noget blev skrevet.
  const vaek = () => { throw new Error('Could not establish connection. Receiving end does not exist.'); };
  const s = sele({ offscreen: (m, std) => (m.type === 'bmcp_rec_frame' || m.type === 'bmcp_rec_tick' ? vaek() : std(m)) });
  try {
    await s.start();
    await venteTil(() => !s.optager(), 6000, 'optagelsen sluttede');
    assert.equal(s.af('bmcp_rec_end').length, 1, 'offscreen fik ikke et slut (det fejler stille, hvis dokumentet er vaek)');
    const n = s.fangster.length;
    await vent(700);
    assert.ok(s.fangster.length <= n + 1, 'loekken blev ved med at fange');
  } finally { await s.ryd(); }
});

test('F5: én fejlet besked afslutter ikke - et svar imellem nulstiller taellingen', async () => {
  let n = 0;
  const s = sele({ offscreen: (m, std) => {
    if (m.type === 'bmcp_rec_frame' && ++n % 2 === 0) throw new Error('Receiving end does not exist.');
    return std(m);
  } });
  try {
    await s.start();
    await venteTil(() => s.af('bmcp_rec_frame').length >= 7, 6000, 'syv billeder, hvert andet fejlet');
    assert.equal(s.optager(), true, 'en enkelt fejl afsluttede optagelsen');
  } finally { await s.ryd(); }
});

test('F6 a: en sovetur, der sover faerdig, fjerner sin vaekker - 100 ture efterlader ingen', async () => {
  // Ved 2 billeder i sekundet og pausernes korte ture blev en time til titusinder af vaekkere, der aldrig blev fjernet.
  const s = sele();
  await s.live('globalThis.__r = { vaekkere: new Set() }; Promise.all(Array.from({ length: 100 }, () => optSov(globalThis.__r, 1)))');
  assert.equal(s.live('globalThis.__r.vaekkere.size'), 0);
  // En vaekker, der vaekkes (slut), fjerner ogsaa sig selv.
  const sover = s.live('globalThis.__p = optSov(globalThis.__r, 60000); globalThis.__r.vaekkere.size');
  assert.equal(sover, 1);
  await s.live('for (const v of [...globalThis.__r.vaekkere]) v(); globalThis.__p');
  assert.equal(s.live('globalThis.__r.vaekkere.size'), 0);
});

test('F9: et billede, offscreen smider (dropped), taelles ikke som optaget, og uret for «uden billeder» nulstilles ikke', async () => {
  // offscreen taeller det selv som dropped_frames. Taltes det ogsaa her, var frames for hoejt og «seconds_without_frames» for lavt.
  const s = sele({ offscreen: (m, std) => (m.type === 'bmcp_rec_frame' ? { ok: true, dropped: true } : std(m)) });
  try {
    await s.start();
    await venteTil(() => s.af('bmcp_rec_frame').length >= 3, 4000, 'tre billeder sendt og smidt');
    const stats = s.live('optStats(optagelse)');
    assert.equal(stats.frames, 0, `frames ${stats.frames}`);
    assert.equal(stats.fps_reached, 0);
    assert.equal(stats.first_frame_after_s, undefined);
    assert.ok(stats.seconds_without_frames >= 0.9, `seconds_without_frames ${stats.seconds_without_frames}`);
  } finally { await s.ryd(); }
});

test('F12: en genstartet service worker fjerner «● REC» fra gruppernes navne og optagelsens notifikation - intet andet', async () => {
  // Den genstartede service worker har ingen optagelse i hukommelsen; offscreen slutter selv efter 10 s uden tik. Maerket og
  // notifikationen sagde ellers «optager», til sessionen sluttede.
  const u = indlaesUdvidelse({ svar: {
    'tabGroups.query': [{ id: 11, title: 'Claude 1 ● REC' }, { id: 12, title: 'Mine faner' }, { id: 13, title: 'Claude 2' }],
    'notifications.getAll': { 'bmcp-rec-rec-0123456789ab': true, 'mcp-ask-17': true },
  } });
  // Hver loekke kalder update/clear for alle sine elementer i samme mikroopgave: er det foerste kald kommet, er loekken faerdig.
  await venteTil(() => u.optager.antal('tabGroups.update') >= 1 && u.optager.antal('notifications.clear') >= 1, 2000, 'oprydningen');
  assert.deepEqual(ren(u.optager.til('tabGroups.update').map((k) => k.args)), [[11, { title: 'Claude 1' }]]);
  assert.deepEqual(ren(u.optager.til('notifications.clear').map((k) => k.args[0])), ['bmcp-rec-rec-0123456789ab']);
});

test('max_duration_s: optagelsen slutter med max-duration', async () => {
  const s = sele();
  try {
    await s.start({ max_duration_s: 1 });
    await venteTil(() => s.af('bmcp_rec_end').length === 1, 3000, 'slut ved varigheden');
    assert.equal(s.af('bmcp_rec_end')[0].reason, 'max-duration');
    assert.equal(s.optager(), false);
  } finally { await s.ryd(); }
});

test('offscreen sluttede selv (bmcp_rec_ended): loekken stopper uden et nyt slut; fra en fane tages beskeden ikke', async () => {
  const s = sele();
  try {
    await s.start();
    await s.u.fyr('runtime.onMessage', { type: 'bmcp_rec_ended', id: ID, reason: 'encoder-error' }, { id: 'test-udvidelse-id', tab: { id: 5 }, url: 'https://x.dk/' }, () => {});
    await vent(50);
    assert.equal(s.optager(), true, 'en fane kunne afslutte optagelsen');
    await s.u.fyr('runtime.onMessage', { type: 'bmcp_rec_ended', id: ID, reason: 'encoder-error' }, OFFSCREEN_AFSENDER, () => {});
    await venteTil(() => !s.optager(), 2000, 'loekken stoppede');
    assert.equal(s.af('bmcp_rec_end').length, 0);
  } finally { await s.ryd(); }
});

test('S9/T20: en opdatering venter paa optagelsen; reload_extension afslutter foerst og genindlaeser bagefter', async () => {
  const s = sele();
  try {
    await s.start();
    await s.u.fyr('runtime.onUpdateAvailable', { version: '9.9.9' });
    await vent(100);
    assert.equal(s.u.optager.antal('runtime.reload'), 0, 'udvidelsen blev genindlaest midt i optagelsen');
    assert.equal(s.optager(), true);
    // npx-opdateringen: optagelsen afsluttes med extension-update, FOER genindlaesningen.
    await s.u.hent('dispatch')(PORT, 'reload_extension', {});
    assert.equal(s.af('bmcp_rec_end')[0]?.reason, 'extension-update');
    assert.equal(s.u.optager.antal('runtime.reload'), 0);
    await venteTil(() => s.u.optager.antal('runtime.reload') === 1, 2000, 'genindlaesningen efter slut');
  } finally { await s.ryd(); }
});

test('a card for a secret that waits keeps its KEY on the icon when a recording starts and when it ends', async () => {
  const s = sele();
  const maerke = () => s.u.optager.til('action.setBadgeText').map((k) => k.args[0].text).at(-1);
  try {
    s.live("hemmelighed = { id: 'k', art: 'felt', tilstand: 'venter', afsluttet: false }");
    await s.start();
    assert.equal(maerke(), 'KEY', 'the recording took the mark from the card');
    await s.stop();
    assert.equal(maerke(), 'KEY', 'the card lost its mark when the recording ended');
    s.live('hemmelighed = null');
    await s.start();
    assert.equal(maerke(), 'REC', 'without a card a recording shows its own mark');
  } finally { s.live('hemmelighed = null'); await s.ryd(); }
});

test('S8/T23: gruppens navn faar maerket (ogsaa efter set_group_label og i en ny gruppe), notifikation, REC og popuppens raekke - og det fjernes ved slut', async () => {
  const s = sele();
  const titler = () => s.u.optager.til('tabGroups.update').map((k) => k.args[1]?.title).filter((t) => t !== undefined);
  const maerke = () => s.u.optager.til('action.setBadgeText').map((k) => k.args[0].text);
  try {
    await s.start();
    assert.equal(titler().at(-1), 'Claude 1 ● REC');
    const notif = s.u.optager.til('notifications.create');
    assert.equal(notif.length, 1);
    assert.equal(notif[0].args[0], `bmcp-rec-${ID}`);
    assert.match(notif[0].args[1].message, /recording "Siden" to a video file/);
    assert.equal(maerke().at(-1), 'REC');
    const raekke = s.u.optager.til('storage.session.set').map((k) => k.args[0]).filter((o) => 'bmcpOptagelse' in o).at(-1);
    assert.deepEqual(ren(raekke.bmcpOptagelse).tab_id, 5);
    assert.equal(raekke.bmcpOptagelse.label, 'Claude 1');
    // Agenten omdoeber gruppen: maerket bliver.
    const omdoeb = ren(await s.u.hent('dispatch')(PORT, 'set_group_label', { label: 'Indkoeb' }));
    assert.equal(omdoeb.ok, true, JSON.stringify(omdoeb));
    assert.equal(titler().at(-1), 'Indkoeb ● REC');
    // Gruppen oprettes paa ny (fanen blev lukket og en ny lagt i): maerket er med.
    s.u.hent('sessions').get(PORT).groupId = null;
    await s.u.hent('addTabToSession')(PORT, 6);
    assert.equal(titler().at(-1), 'Indkoeb ● REC');
    // Ikonets antal fra broen tager ikke REC - men et spoergsmaal (!) har forrang.
    await s.u.fyr('runtime.onMessage', { type: 'ws_status', connected: true, count: 1 }, OFFSCREEN_AFSENDER, () => {});
    assert.equal(maerke().at(-1), 'REC');
    s.u.hent('pendingAsks').set('a1', { tabId: 6 });
    s.u.hent('malOptagelsesMaerke')();
    await s.u.fyr('runtime.onMessage', { type: 'ws_status', connected: true, count: 1 }, OFFSCREEN_AFSENDER, () => {});
    assert.notEqual(maerke().at(-1), 'REC', 'REC tog pladsen fra spoergsmaalet');
    s.u.hent('pendingAsks').clear();
    await s.stop();
    assert.equal(titler().at(-1), 'Indkoeb', 'maerket blev staaende efter slut');
    assert.deepEqual(s.u.optager.til('notifications.clear').map((k) => k.args[0]), [`bmcp-rec-${ID}`]);
    assert.notEqual(maerke().at(-1), 'REC');
    const sidst = s.u.optager.til('storage.session.set').map((k) => k.args[0]).filter((o) => 'bmcpOptagelse' in o).at(-1);
    assert.equal(sidst.bmcpOptagelse, null);
  } finally { s.u.hent('pendingAsks').clear(); await s.ryd(); }
});

test('S8/T23: popuppen viser raekken «Recording» fra chrome.storage.session som tekst og skjuler den, naar optagelsen er slut', async () => {
  const el = {};
  const node = (id) => (el[id] ??= { innerHTML: '', textContent: '', className: '', value: '', hidden: true, classList: { toggle() {} }, addEventListener() {} });
  let gemt = { label: '<img src=//x.example/p>', tab_id: 5, url: 'https://x.dk/side', since: Date.now() };
  const lyttere = [];
  const chrome = {
    storage: {
      local: { get: (d, cb) => cb && cb({ ...d, sessions: {}, actionLog: [] }), set: (_o, cb) => cb && cb() },
      session: { get: (d, cb) => cb({ ...d, bmcpOptagelse: gemt }) },
      onChanged: { addListener: (f) => lyttere.push(f) },
    },
    tabs: { get: async () => ({}) },
    runtime: { sendMessage: () => Promise.resolve(null) },
  };
  vm.runInNewContext(readFileSync(join(ROD, 'extension/popup.js'), 'utf8'), { chrome, document: { getElementById: node }, setTimeout, clearTimeout });
  await vent(20);
  assert.equal(el.recording.hidden, false, 'raekken vises ikke under en optagelse');
  assert.match(el.recording.textContent, /^● Recording: <img src=\/\/x\.example\/p> · https:\/\/x\.dk\/side \(since /);
  assert.match(el.recording.textContent, /Stop all agents ends it/);
  assert.equal(el.recording.innerHTML, '', 'raekken blev skrevet som HTML');
  gemt = null;
  for (const f of lyttere) f({ bmcpOptagelse: { newValue: null } }, 'session');
  await vent(20);
  assert.equal(el.recording.hidden, true, 'raekken blev staaende efter optagelsen');
  const html = readFileSync(join(ROD, 'extension/popup.html'), 'utf8');
  assert.match(html, /<div class="recording" id="recording" role="status" aria-live="polite" hidden><\/div>/);
});
