/**
 * 1.35: browser_batch - mange trin i ét kald. Designet: ~/.claude/plans/browsermcp-133/DESIGN-BATCH-VAERKTOEJ.md (afsnit 6 vinder).
 *
 * To halvdele, begge med den AEGTE kode:
 *  - batch.js uden server: valideringen, stopreglerne, loebet (med en udfoerer, der svarer, som vi bestemmer) og svaret;
 *  - serveren (mcp-server/index.js som barneproces) + en falsk udvidelse over WebSocket, som i pdf.test.mjs. Den falske udvidelse
 *    hilser MED og UDEN batch_safe og svarer paa hver metode, som den rigtige gor (samme form: { id, result }).
 *
 * Hver regel har en proeve, der KAN blive roed: et trin efter et stopsignal maa ikke naa udvidelsen (den falske udvidelse taeller
 * hver kommando), og en validering maa ikke have sendt noget som helst. Et positivt kontrolsvar staar foer hver afvisningsrække,
 * saa en vagt, der afviser ALT, ikke bestaar.
 */
import { test, before, after } from 'node:test';
import { tomtHjem } from './hjaelp/tomt-hjem.mjs';   // 1.35 (#188): serveren faar et tomt hjem, ikke brugerens
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, symlinkSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ledigtSpaend } from './hjaelp/ledigt-spaend.mjs';
import { udenParringsnote } from './hjaelp/uden-parringsnote.mjs';
import {
  valider, vurder, laesSvar, koerTrin, byggSvar, byggSvarOgNote, klipJson, etiket, afbrudtNote, erLaesende, normaliser, UDELUKKEDE,
  MAKS_TRIN, LAES_TEGN, SVAR_TEGN, BUDGET_STANDARD_MS, sendteVaerdier, skjulSvar, samlRest, restTilSvar,
} from '../mcp-server/batch.js';
import { TOOLS } from '../mcp-server/tools.js';

const rod = fileURLToPath(new URL('..', import.meta.url));
const ren = (x) => JSON.parse(JSON.stringify(x));
const txt = (svar) => (svar.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
const tekstSvar = (obj, fejl = false) => ({ content: [{ type: 'text', text: JSON.stringify(obj, null, 2) }], ...(fejl ? { isError: true } : {}) });

// ── Del 1: batch.js uden server ──────────────────────────────────────────────────────────────────────────────────────────

const hj = { frist: () => 30000, stiTjek: () => null };
const trin = (...t) => ({ steps: t.map(([tool, args]) => ({ tool, args })) });
const problemer = (r) => r.fejl.flatMap((f) => f.problems).join(' | ');

test('valider: et gyldigt kald giver trin, budget og partition - positiv kontrol foer afvisningerne', () => {
  const r = valider({ steps: [{ tool: 'browser_navigate', args: { url: 'https://x.dk' } }, { tool: 'browser_list_tabs' }], partition: 'p1' }, hj);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.trin.length, 2);
  assert.equal(r.budget, BUDGET_STANDARD_MS);
  assert.equal(r.partition, 'p1');
  assert.deepEqual(r.trin[1].args, {}, 'args der mangler, er et tomt objekt');
});

test('valider: de ti udelukkede vaerktoejer og handle_dialog med wait:true afvises, og hvert afslag nævner hvilket trin', () => {
  // #133: browser_recording er udelukket - en optagelse lever laenger end batchen, og en fejlet batch ville aldrig naa stop.
  assert.deepEqual(Object.keys(UDELUKKEDE).sort(), ['browser_about', 'browser_ask_user', 'browser_batch', 'browser_extract_token',
    'browser_fill_secret', 'browser_partition', 'browser_provide_feedback', 'browser_recording', 'browser_secret_to_keychain', 'browser_solve_captcha']);
  for (const tool of Object.keys(UDELUKKEDE)) {
    const r = valider(trin(['browser_list_tabs', {}], [tool, {}]), hj);
    assert.equal(r.ok, false, `${tool} blev godtaget`);
    assert.equal(r.fejl[0].step, 2, `${tool}: forkert trinnummer`);
    assert.match(problemer(r), /cannot be a step/);
  }
  const wait = valider(trin(['browser_handle_dialog', { action: 'accept', wait: true }], ['browser_click', { selector: 'a' }]), hj);
  assert.equal(wait.ok, false);
  assert.match(problemer(wait), /"wait": true/);
  // …men uden wait er det en armering, og den staar lige foer det trin, der aabner dialogen.
  assert.equal(valider(trin(['browser_handle_dialog', { action: 'accept' }], ['browser_click', { selector: 'a' }]), hj).ok, true);
  const sidst = valider(trin(['browser_click', { selector: 'a' }], ['browser_handle_dialog', { action: 'accept' }]), hj);
  assert.equal(sidst.ok, false, 'en armering som sidste trin blev godtaget');
  assert.match(problemer(sidst), /right after it/);
});

test('valider: ukendt vaerktoej, manglende og forkerte argumenter, enum, antal trin og skaermbilleder', () => {
  const tabel = [
    [trin(['browser_nope', {}]), /unknown tool/],
    [{ steps: [{ args: {} }] }, /"tool" must be the name/],
    [{ steps: ['browser_click'] }, /a step is an object/],
    [trin(['browser_click', {}]), /"selector" is required/],
    [trin(['browser_click', { selector: 5 }]), /"selector" must be a string/],
    [trin(['browser_click', { selector: null }]), /"selector" must be a string/],
    [trin(['browser_wait', { selector: 'a', state: 'hidden' }]), /"state" must be one of "visible", "attached"/],
    [trin(['browser_press_key', { key: 'a', ctrl: 'yes' }]), /"ctrl" must be true or false/],
    [trin(['browser_click_xy', { x: 1 }]), /"y" is required/],
    [trin(['browser_click_xy', { x: 1, y: '2' }]), /"y" must be a number/],
    [trin(['browser_upload_file', { files: [1] }]), /item 1 must be a string/],
    [trin(['browser_click', 'a']), /"args" must be an object/],
    [{ steps: [] }, /nothing to run/],
    [{ steps: 'x' }, /"steps" is required and must be an array/],
    [{}, /"steps" is required/],
    [{ steps: Array.from({ length: MAKS_TRIN + 1 }, () => ({ tool: 'browser_list_tabs' })) }, /at most 25 steps/],
    [{ ...trin(['browser_list_tabs', {}]), budget_ms: 'x' }, /"budget_ms" must be a number/],
    [{ ...trin(['browser_list_tabs', {}]), budget_ms: 500 }, /"budget_ms" must be between/],
    [{ ...trin(['browser_list_tabs', {}]), budget_ms: 240001 }, /"budget_ms" must be between/],
    [{ ...trin(['browser_list_tabs', {}]), partition: 7 }, /"partition" must be a string/],
    [trin(['browser_screenshot', {}], ['browser_screenshot', {}], ['browser_screenshot', {}]), /at most 2 screenshots/],
    [trin(['browser_click', { selector: 'a', partition: 'p1' }]), /belongs at the top level/],
  ];
  for (const [kald, moenster] of tabel) {
    const r = valider(kald, hj);
    assert.equal(r.ok, false, `blev godtaget: ${JSON.stringify(kald).slice(0, 120)}`);
    assert.match(problemer(r), moenster, JSON.stringify(kald).slice(0, 120));
  }
  assert.equal(valider(trin(['browser_screenshot', {}], ['browser_screenshot', {}]), hj).ok, true, 'to skaermbilleder er lovlige');
  assert.equal(valider({ steps: Array.from({ length: MAKS_TRIN }, () => ({ tool: 'browser_list_tabs' })) }, hj).ok, true, '25 trin er lovligt');
});

test('valider: aliasserne i design 6.6 normaliseres, FOER required tjekkes (select_option, execute_script, select_frame, upload_file, set_cookies, drop_file)', () => {
  const ok = [
    ['browser_select_option', { selector: 's', value: 'x' }], ['browser_select_option', { selector: 's', label: 'x' }],
    ['browser_execute_script', { script: '1+1' }], ['browser_select_frame', { frame_index: 1, script: '1' }],
    ['browser_upload_file', { file: 'a.txt' }], ['browser_upload_file', { file_path: 'a.txt' }], ['browser_upload_file', { files: 'a.txt' }],
    ['browser_set_cookies', { cookies: [{ name: 'a', value: 'b', domain: 'x.dk' }] }],
    ['browser_drop_file', { selector: 'd', file: 'a.txt' }], ['browser_drop_file', { selector: 'd', file_path: 'a.txt' }],
  ];
  for (const [tool, args] of ok) { const r = valider(trin([tool, args]), hj); assert.equal(r.ok, true, `${tool} ${JSON.stringify(args)} blev afvist: ${r.ok ? '' : problemer(r)}`); }
  // Uden aliasset mangler feltet stadig, og en cookie uden vaerdi i listen afvises.
  const nej = [
    ['browser_select_option', { selector: 's' }, /"option" is required/], ['browser_execute_script', {}, /"code" is required/],
    ['browser_upload_file', {}, /"files" is required/], ['browser_upload_file', { files: [] }, /"files" is required/],
    ['browser_set_cookies', { name: 'a' }, /"value" is required/], ['browser_set_cookies', { cookies: [{ name: 'a' }] }, /string name and a string value/],
    ['browser_drop_file', { selector: 'd' }, /"files" \(or "file", "file_path"\) is required/],
  ];
  for (const [tool, args, m] of nej) assert.match(problemer(valider(trin([tool, args]), hj)), m, `${tool} ${JSON.stringify(args)}`);
  // normaliser aendrer kun kopien: den oprindelige args er uroert (trinnet sendes uaendret).
  const a = { selector: 's', label: 'x' };
  const { n } = normaliser('browser_select_option', a);
  assert.equal(n.option, 'x');
  assert.deepEqual(a, { selector: 's', label: 'x' });
});

test('valider: et trin, hvis egen frist er laengere end budgettet, afvises - ogsaa naar budgettet haeves, men ikke over loftet', () => {
  const frister = { frist: (tool) => (tool === 'browser_extract_list' ? 180000 : 30000), stiTjek: () => null };
  const el = trin(['browser_extract_list', { selector: 'tr' }]);
  const r = valider(el, frister);
  assert.equal(r.ok, false);
  assert.match(problemer(r), /browser_extract_list can take up to 180 s, more than the batch budget of 50 s; send it alone/);
  assert.equal(valider({ ...el, budget_ms: 179000 }, frister).ok, false);
  assert.equal(valider({ ...el, budget_ms: 180000 }, frister).ok, true);
  // Det andet trin faar sit eget afslag, og det foerste (gyldige) sendes ikke.
  const to = valider(trin(['browser_list_tabs', {}], ['browser_extract_list', { selector: 'tr' }]), frister);
  assert.deepEqual(to.fejl.map((f) => f.step), [2]);
});

test('valider: stiens regler koeres ved valideringen (en forkert sti i trin 3 afviser hele kaldet) og faar en KOPI af argumenterne', () => {
  const set = [];
  const med = { frist: () => 30000, stiTjek: (tool, args) => { set.push([tool, args]); return args.path === 'daarlig.png' ? 'path points outside' : null; } };
  const r = valider(trin(['browser_navigate', { url: 'https://x.dk' }], ['browser_list_tabs', {}], ['browser_screenshot', { path: 'daarlig.png' }]), med);
  assert.equal(r.ok, false);
  assert.deepEqual(r.fejl.map((f) => [f.step, f.tool]), [[3, 'browser_screenshot']]);
  assert.match(problemer(r), /path points outside/);
  assert.equal(set.length, 3, 'stiTjek kaldes for hvert gyldigt trin');
});

test('vurder: positive svar pr. vaerktoej, og hvert andet svar stopper - en tabel over formerne i udvidelsen', () => {
  const pos = [
    ['browser_navigate', { ok: true, url: 'u', title: 't' }], ['browser_click', { ok: true, landed: true }], ['browser_fill', { ok: true, value: 'v', actual: 'v' }],
    ['browser_wait', { found: true, visible: true }], ['browser_get_page_content', { content: 'x', url: 'u', title: 't' }],
    ['browser_extract_list', { rows: ['a'], count: 1 }], ['browser_execute_script', { result: 1, method: 'debugger' }], ['browser_execute_script', { method: 'debugger' }],
    ['browser_select_frame', { result: 'x', method: 'debugger', frame_url: 'u' }], ['browser_list_tabs', { tabs: [] }], ['browser_list_frames', { frames: [] }],
    ['browser_get_cookies', { cookies: [] }], ['browser_get_local_storage', { value: null }], ['browser_console_logs', { logs: [] }],
    ['browser_get_new_tab', { id: 7, url: 'u', title: 't' }], ['browser_set_cookies', { results: [{ ok: true, name: 'a' }] }],
    ['browser_upload_file', { ok: true, attached: ['a.txt'] }], ['browser_handle_dialog', { ok: true, armed: true }],
    ['browser_switch_tab', { id: 3, url: 'u', title: 't', windowFocused: null, visibility: 'visible' }], ['browser_close_tab', { ok: true, remaining: 1 }], ['browser_fetch', { ok: true, status: 200, body: 'x' }],
    ['browser_pdf', { ok: true, saved: '/x.pdf' }], ['browser_emulate', { ok: true }], ['browser_network', { ok: true, capturing: true }],
  ];
  for (const [tool, svar] of pos) assert.equal(vurder(tool, laesSvar(tekstSvar(svar))).positiv, true, `${tool} ${JSON.stringify(svar)} er ikke positivt`);
  assert.equal(vurder('browser_screenshot', laesSvar({ content: [{ type: 'image', data: 'AAAA', mimeType: 'image/png' }] })).positiv, true);

  const stop = [
    ['browser_wait', { found: false }, 'not-confirmed'], ['browser_select_frame', { error: 'Frame 3 not found' }, 'Frame 3 not found'],
    ['browser_get_new_tab', { error: 'no-new-tab-yet' }, 'no-new-tab-yet'], ['browser_upload_file', { found: false, error: 'File input not found' }, 'File input not found'],
    ['browser_upload_file', { found: true }, 'not-confirmed'], ['browser_click', { ok: false, error: 'covered' }, 'covered'], ['browser_click', { ok: true, error: 'x' }, 'x'],
    ['browser_click', { ok: false }, 'ok-false'], ['browser_click', {}, 'not-confirmed'], ['browser_navigate', { ok: true, captcha_detected: 'recaptcha' }, 'captcha_detected'],
    ['browser_click', { ok: true, dialog_open: { type: 'confirm' } }, 'dialog_open'], ['browser_click', { ok: false, maybe_landed: true, dialog_open: { type: 'alert' } }, 'dialog_open'],
    ['browser_fill', { ok: true, unchanged: true }, 'unchanged'], ['browser_fill', { ok: true, differs: true, actual: 'x' }, 'differs'],
    ['browser_upload_file', { ok: true, differs: true }, 'differs'], ['browser_set_cookies', { results: [{ ok: true }, { ok: false, error: 'domain-not-in-session' }] }, 'not-confirmed'],
    ['browser_console_logs', { logs: [], error: 'x' }, 'x'], ['browser_get_page_content', { ok: false, error: 'Element not found: #a' }, 'Element not found: #a'],
    ['browser_list_tabs', { ok: true }, 'not-confirmed'], ['browser_fetch', { ok: false, status: 404 }, 'ok-false'],
    ['browser_switch_tab', { ok: true }, 'not-confirmed'],
    // navigate i en NY fane svarer uden ok-noegle (udvidelsen har ikke bevist indlaesningen): det er ikke et groent lys
    ['browser_navigate', { title: 'T', url: 'u', tab_id: 5, session: 's', active: false }, 'not-confirmed'],
  ];
  for (const [tool, svar, kode] of stop) {
    const v = vurder(tool, laesSvar(tekstSvar(svar)));
    assert.equal(v.positiv, false, `${tool} ${JSON.stringify(svar)} blev regnet som positivt`);
    assert.equal(v.haard, kode, `${tool} ${JSON.stringify(svar)}`);
  }
  // usikre svar: handlingen er sendt, virkningen er ikke bevist
  for (const [svar, kode] of [[{ ok: false, landed: null, maybe_landed: true }, 'maybe_landed'], [{ ok: true, maybe_landed: true }, 'maybe_landed'],
    [{ ok: true, unknown: true }, 'unknown'], [{ ok: true, unverified: true }, 'unverified']]) {
    const v = vurder('browser_click', laesSvar(tekstSvar(svar)));
    assert.deepEqual([v.positiv, v.haard, v.usikker], [false, null, kode], JSON.stringify(svar));
  }
  // en rulning, der staar stille (bunden er naaet), er ikke usikker - men et fill, der ikke kunne laeses bagefter, er
  assert.equal(vurder('browser_scroll', laesSvar(tekstSvar({ ok: true, unknown: true, note: 'The bottom has been reached.' }))).positiv, true);
  assert.equal(vurder('browser_fill', laesSvar(tekstSvar({ ok: true, unknown: true }))).usikker, 'unknown');
  // isError, tekst der ikke er JSON, et JSON-svar der ikke er et objekt, et tomt svar
  assert.equal(vurder('browser_click', laesSvar({ content: [{ type: 'text', text: 'Error: boom' }], isError: true })).haard, 'error');
  assert.equal(vurder('browser_click', laesSvar({ content: [{ type: 'text', text: 'ok' }] })).haard, 'unreadable-answer');
  assert.equal(vurder('browser_click', laesSvar({ content: [{ type: 'text', text: '"banan"' }] })).haard, 'unreadable-answer');
  assert.equal(vurder('browser_click', laesSvar({ content: [] })).haard, 'unreadable-answer');
  assert.equal(vurder('browser_screenshot', laesSvar(tekstSvar({ ok: false, error: 'window-covered' }))).haard, 'window-covered');
  assert.equal(vurder('browser_click', laesSvar(tekstSvar({ ok: true }, true))).positiv, false, 'isError vinder over ok:true');
});

test('erLaesende: den eksplicitte liste - laesninger ja, handlinger, execute_script, fetch og network start/stop nej', () => {
  for (const t of ['browser_wait', 'browser_get_page_content', 'browser_screenshot', 'browser_list_tabs', 'browser_console_logs', 'browser_list_frames',
    'browser_get_cookies', 'browser_get_local_storage', 'browser_wait_for_network', 'browser_snapshot']) assert.equal(erLaesende(t, {}), true, t);
  assert.equal(erLaesende('browser_network', { action: 'read' }), true);
  for (const [t, a] of [['browser_click', {}], ['browser_fill', {}], ['browser_navigate', {}], ['browser_execute_script', {}], ['browser_fetch', {}], ['browser_extract_list', {}],
    ['browser_network', { action: 'start' }], ['browser_network', { action: 'stop' }], ['browser_handle_dialog', {}], ['browser_set_cookies', {}], ['browser_pdf', {}]]) {
    assert.equal(erLaesende(t, a), false, t);
  }
});

// En udfoerer, der svarer fra en tabel, taeller hvad der blev sendt, og lader uret gaa 1 s pr. trin.
function koer(trinListe, svar, { aborteret = () => false, forbindelseFejl = () => null, budget = 50000 } = {}) {
  const sendt = [];
  let nu = 0;
  return koerTrin(trinListe, {
    udfoer: async (t) => { sendt.push(t.nr); nu += 1000; const s = svar[t.nr]; return typeof s === 'function' ? s() : s; },
    aborteret, forbindelseFejl, nu: () => nu, budget,
  }).then((r) => ({ r, sendt }));
}
const mk = (...liste) => valider({ steps: liste.map(([tool, args]) => ({ tool, args })) }, hj).trin;
const ok = (o = { ok: true }) => tekstSvar(o);

test('koerTrin: en kaede af positive svar koerer alle, og et stopsignal efterlader resten uden at kalde udfoereren', async () => {
  const t = mk(['browser_navigate', { url: 'https://x.dk' }], ['browser_click', { selector: 'a' }], ['browser_press_key', { key: 'Enter' }]);
  const alle = await koer(t, { 1: ok(), 2: ok(), 3: ok() });
  assert.deepEqual(alle.sendt, [1, 2, 3]);
  assert.equal(alle.r.aarsag, null);
  assert.equal(alle.r.fejl, false);
  const stop = await koer(t, { 1: ok(), 2: tekstSvar({ ok: false, error: 'covered' }), 3: ok() });
  assert.deepEqual(stop.sendt, [1, 2], 'trin 3 blev kaldt efter et stop');
  assert.match(stop.r.aarsag, /step 2 stopped the batch \(covered\)/);
  assert.equal(stop.r.fejl, true);
});

test('koerTrin: efter maybe_landed koerer kun laesninger - og batchen stopper foer den naeste handling', async () => {
  const t = mk(['browser_click', { selector: 'pay' }], ['browser_wait', { selector: 'text=Thanks' }], ['browser_get_page_content', {}], ['browser_click', { selector: 'again' }], ['browser_get_page_content', {}]);
  const { r, sendt } = await koer(t, {
    1: tekstSvar({ ok: false, landed: null, maybe_landed: true, note: 'check the page' }),
    2: tekstSvar({ found: true }), 3: tekstSvar({ content: 'Thanks' }), 4: ok(), 5: ok(),
  });
  assert.deepEqual(sendt, [1, 2, 3], 'en handling eller et trin efter den blev kaldt');
  assert.match(r.aarsag, /step 1 answered maybe_landed.*only reading steps may follow it, and step 4 is an action/);
  assert.deepEqual(r.koert.map((k) => k.v.positiv), [false, true, true]);
  // Foerste trin er en laesning efter en handling uden usikkerhed: ingen begraensning.
  const fri = await koer(mk(['browser_click', { selector: 'a' }], ['browser_click', { selector: 'b' }]), { 1: ok(), 2: ok() });
  assert.deepEqual(fri.sendt, [1, 2]);
  // unknown og unverified er samme klasse som maybe_landed
  for (const felt of ['unknown', 'unverified']) {
    const s = await koer(mk(['browser_fill', { selector: 'a', value: 'v' }], ['browser_click', { selector: 'b' }]), { 1: tekstSvar({ ok: true, [felt]: true }), 2: ok() });
    assert.deepEqual(s.sendt, [1], felt);
  }
});

test('koerTrin: afbrydelse, budget og skiftet forbindelse stopper FOER et trin - aldrig midt i et', async () => {
  const t = mk(['browser_click', { selector: 'a' }], ['browser_click', { selector: 'b' }], ['browser_click', { selector: 'c' }]);
  let stoppet = false;
  const afbrudt = await koer(t, { 1: () => { stoppet = true; return ok(); }, 2: ok(), 3: ok() }, { aborteret: () => stoppet });
  assert.deepEqual(afbrudt.sendt, [1]);
  assert.match(afbrudt.r.aarsag, /client cancelled/);
  assert.equal(afbrudt.r.afbrudt, true);
  assert.equal(afbrudt.r.fejl, false, 'en afbrydelse er ikke en fejl i et trin');

  // Hvert trin koster 1 s paa uret, og hvert trins egen frist er 30 s: med 31 s budget naas to trin, og det tredje faar for lidt tid.
  const budget = await koer(t, { 1: ok(), 2: ok(), 3: ok() }, { budget: 31000 });
  assert.deepEqual(budget.sendt, [1, 2]);
  assert.match(budget.r.aarsag, /time budget of 31 s is used \(step 3 can take up to 30 s\)/);
  assert.equal(budget.r.fejl, false);
  // Praecis nok tid: trin 3 koeres.
  assert.deepEqual((await koer(t, { 1: ok(), 2: ok(), 3: ok() }, { budget: 32000 })).sendt, [1, 2, 3]);

  let forbindelse = null;
  const skiftet = await koer(t, { 1: () => { forbindelse = 'the extension connection on this lane is no longer the one the batch started with'; return ok(); }, 2: ok(), 3: ok() }, { forbindelseFejl: () => forbindelse });
  assert.deepEqual(skiftet.sendt, [1]);
  assert.match(skiftet.r.aarsag, /no longer the one the batch started with/);
  assert.equal(skiftet.r.fejl, true);
});

test('koerTrin: en armering og dens udloeser tjekkes samlet - en afbrydelse eller et udloebet budget mellem dem stopper dem ikke', async () => {
  const t = mk(['browser_handle_dialog', { action: 'accept' }], ['browser_click', { selector: 'open' }], ['browser_click', { selector: 'after' }]);
  let stoppet = false;
  const { r, sendt } = await koer(t, {
    1: () => { stoppet = true; return tekstSvar({ ok: true, armed: true }); },   // klienten opgiver, LIGE efter armeringen
    2: ok(), 3: ok(),
  }, { aborteret: () => stoppet });
  assert.deepEqual(sendt, [1, 2], 'udloeseren blev ikke koert, eller trin 3 blev det');
  assert.equal(r.armet, null, 'udloeseren er koert, saa armeringen er brugt');
  // Afbrudt FOER armeringen: hverken armering eller udloeser koerer.
  const foer = await koer(t, { 1: ok(), 2: ok(), 3: ok() }, { aborteret: () => true });
  assert.deepEqual(foer.sendt, []);
  // Budgettet tjekkes for parret samlet, FOER armeringen: med akkurat den laengste frist tilbage koerer begge (udloeseren tjekkes
  // ikke igen, selv om der efter armeringen er under 30 s), og med mindre end det koerer ingen af dem.
  const lige = await koer(t, { 1: tekstSvar({ ok: true, armed: true }), 2: ok(), 3: ok() }, { budget: 30000 });
  assert.deepEqual(lige.sendt, [1, 2], 'parret fik ikke lov at koere, selv om budgettet rummer dets laengste frist');
  const for2 = await koer(t, { 1: ok(), 2: ok(), 3: ok() }, { budget: 29000 });
  assert.deepEqual(for2.sendt, [], 'en armering blev sendt uden plads til sin udloeser');
  // Er armeringen ikke positiv, koerer udloeseren ikke.
  const fejl = await koer(t, { 1: tekstSvar({ ok: false, error: 'dialog-open' }), 2: ok(), 3: ok() });
  assert.deepEqual(fejl.sendt, [1]);
  // Skifter forbindelsen mellem dem, stoppes udloeseren, og svaret siger, at armeringen staar.
  let skiftet = null;
  const skift = await koer(t, { 1: () => { skiftet = 'connection changed'; return tekstSvar({ ok: true, armed: true }); }, 2: ok(), 3: ok() }, { forbindelseFejl: () => skiftet });
  assert.deepEqual(skift.sendt, [1]);
  assert.equal(skift.r.armet, 1);
  assert.match(txt(byggSvar(skift.r, 3)), /step 1 armed a dialog handler, and the step that should open the dialog did not run/);
});

test('koerTrin: get_new_tab afslutter batchen, og en netvaerksoptagelse uden stop nævnes', async () => {
  const t = mk(['browser_network', { action: 'start' }], ['browser_get_new_tab', {}], ['browser_click', { selector: 'a' }]);
  const { r, sendt } = await koer(t, { 1: tekstSvar({ ok: true, capturing: true }), 2: tekstSvar({ id: 4, url: 'u', title: 't' }), 3: ok() });
  assert.deepEqual(sendt, [1, 2]);
  assert.match(r.aarsag, /browser_get_new_tab ends a batch/);
  assert.equal(r.fejl, false);
  assert.equal(r.netStart, 1);
  assert.match(txt(byggSvar(r, 3)), /network capture started in step 1 is still running/);
  const stoppet = await koer(mk(['browser_network', { action: 'start' }], ['browser_network', { action: 'stop' }]), { 1: tekstSvar({ ok: true }), 2: tekstSvar({ ok: true }) });
  assert.equal(stoppet.r.netStart, null);
});

test('byggSvar: én linje pr. trin, hvidlistet etiket, ingen fill-vaerdi, bevarede felter, og to afsluttende linjer', async () => {
  const t = mk(['browser_navigate', { url: 'https://x.dk/login' }], ['browser_fill', { selector: 'text=Email', value: 'hunter2-SECRET' }], ['browser_click', { selector: 'button:text(Go)' }],
    ['browser_execute_script', { code: 'document.title /* TOPHEMMELIGT */' }]);
  const { r } = await koer(t, {
    1: tekstSvar({ ok: true, url: 'https://x.dk/login', title: 'Log ind', active: false, active_note: 'opened in the background' }),
    2: tekstSvar({ ok: true, method: 'debugger', value: 'hunter2-SECRET', actual: 'hunter2-SECRET', expected: 'hunter2-SECRET' }),
    3: tekstSvar({ ok: true, landed: true, note: 'The page navigated on the action.', hint: 'maybe wait', stale: true, tag: 'BUTTON' }),
    4: tekstSvar({ result: 'Log ind', method: 'debugger' }),
  });
  const s = byggSvar(r, 4);
  const tekst = txt(s);
  assert.equal(s.isError, undefined);
  assert.match(tekst, /^✓ 1 browser_navigate https:\/\/x\.dk\/login$/m);
  assert.match(tekst, /^   active_note: opened in the background$/m);
  assert.match(tekst, /^✓ 2 browser_fill text=Email$/m);
  assert.match(tekst, /^✓ 3 browser_click button:text\(Go\)$/m);
  assert.match(tekst, /^   note: The page navigated on the action\.$/m);
  assert.match(tekst, /^   hint: maybe wait$/m);
  assert.match(tekst, /^   stale: true$/m);
  assert.match(tekst, /^✓ 4 browser_execute_script$/m);
  assert.match(tekst, /"result": "Log ind"/, 'et laesetrins tekst staar under dets linje');
  assert.ok(!tekst.includes('hunter2-SECRET'), 'en fill-vaerdi staar i svaret');
  assert.ok(!tekst.includes('TOPHEMMELIGT'), 'koden fra execute_script staar i svaret');
  assert.match(tekst, /^Steps 1-4 ran - do not resend them\.$/m);
  assert.ok(!/not run/.test(tekst));
  assert.ok(!/[—–]/.test(tekst), 'en lang tankestreg i svaret (repoets regel: kun bindestreg)');
  assert.equal(etiket({ selector: 'a\nb\u0000c', value: 'x' }), 'a b c');
  assert.equal(etiket({ value: 'x' }), '');
  assert.equal(etiket({ selector: 'x'.repeat(200) }).length, 80);
});

test('byggSvar: det stoppende trins HELE svar staar uaendret til sidst, isError er sat, og resten meldes «not run» med aarsag', async () => {
  const hel = { ok: false, error: 'covered', sent: true, note: 'x'.repeat(200), actual: 'AKTUEL-VAERDI', extra: { a: 1 } };
  const t = mk(['browser_click', { selector: 'a' }], ['browser_click', { selector: 'b' }], ['browser_click', { selector: 'c' }], ['browser_click', { selector: 'd' }]);
  const { r } = await koer(t, { 1: ok(), 2: tekstSvar(hel), 3: ok(), 4: ok() });
  const s = byggSvar(r, 4);
  assert.equal(s.isError, true);
  const tekst = txt(s);
  assert.match(tekst, /^✗ 2 browser_click b - covered$/m);
  assert.match(tekst, /^Steps 1-2 ran - do not resend them\.$/m);
  assert.match(tekst, /^Steps 3-4 not run \(step 2 stopped the batch \(covered\)\)\.$/m);
  const sidste = s.content.slice(-2);
  assert.equal(sidste[0].text, 'Full answer of step 2 (browser_click), unchanged:');
  assert.deepEqual(JSON.parse(sidste[1].text), hel, 'det stoppende svar er ikke uaendret');
  assert.equal(sidste[1], r.koert[1].svar.content[0], 'det er ikke selve elementet');
});

test('byggSvar: 10.000 tegn pr. laesning (gyldig JSON med afkortet/tegn_i_alt bevaret), 80.000 i alt, billeder bevaret, intet roeres i stoppesvaret', async () => {
  const stor = { content: 'Aa\n"'.repeat(20000), url: 'https://x.dk', title: 'T', afkortet: true, tegn_i_alt: 90000, note: 'The page is 90000 characters.' };
  const k = klipJson(JSON.stringify(stor, null, 2), LAES_TEGN);
  assert.equal(k.afkortet, true);
  assert.ok(k.tekst.length <= LAES_TEGN, `${k.tekst.length} tegn`);
  const j = JSON.parse(k.tekst);   // stadig gyldig JSON
  assert.equal(j.afkortet, true);
  assert.equal(j.tegn_i_alt, 90000);
  assert.equal(j.url, 'https://x.dk');
  assert.deepEqual(klipJson('kort', 100), { tekst: 'kort', afkortet: false, laengde: 4 });
  assert.equal(klipJson('x'.repeat(500), 100).tekst.length, 100, 'ikke-JSON klippes haardt');

  // 12 laesninger a 30.000 tegn: hver max 10.000, i alt max 80.000.
  const trin12 = mk(...Array.from({ length: 12 }, () => ['browser_get_page_content', {}]));
  const svar = {};
  for (let i = 1; i <= 12; i++) svar[i] = tekstSvar({ content: 'x'.repeat(30000), url: 'u', title: 't' });
  const { r } = await koer(trin12, svar);
  const s = byggSvar(r, 12);
  const alt = txt(s);
  assert.ok(alt.length <= SVAR_TEGN + 3000, `svaret er ${alt.length} tegn (loft ${SVAR_TEGN}; linjer og noter oven i)`);
  assert.ok(s.content.filter((c) => c.type === 'text').reduce((x, c) => x + c.text.length, 0) < SVAR_TEGN + 3000);
  assert.match(alt, /\[cut: \d+ of \d+ characters shown/);
  assert.match(alt, /^Steps 1-12 ran - do not resend them\.$/m);
  // et billede foelger sit trin, og et stoppende svar over 80.000 tegn roeres ikke
  const png = { type: 'image', data: 'AAAA', mimeType: 'image/png' };
  const sk = await koer(mk(['browser_screenshot', {}], ['browser_click', { selector: 'a' }]), { 1: { content: [png, { type: 'text', text: 'stale: true - older than the request' }] }, 2: ok() });
  const ss = byggSvar(sk.r, 2);
  assert.ok(ss.content.some((c) => c.type === 'image' && c.data === 'AAAA'));
  assert.ok(ss.content.some((c) => c.type === 'text' && c.text.includes('stale: true')));
  const kaempe = { ok: false, error: 'big', note: 'y'.repeat(100000) };
  const st = await koer(mk(['browser_get_page_content', {}], ['browser_click', { selector: 'a' }]), { 1: tekstSvar({ content: 'z'.repeat(5000) }), 2: tekstSvar(kaempe) });
  const sst = byggSvar(st.r, 2);
  assert.equal(sst.content.at(-1).text, JSON.stringify(kaempe, null, 2), 'et stort stoppesvar blev klippet');
});

test('byggSvar: serverens engangsadvarsel i et handlingstrins svar gaar ikke tabt, og afbrudtNote siger hvor mange trin der koerte', async () => {
  const med = { content: [{ type: 'text', text: JSON.stringify({ ok: true }) }, { type: 'text', text: '\n⚠️ Extension was updated on startup.' }] };
  const { r } = await koer(mk(['browser_click', { selector: 'a' }]), { 1: med });
  assert.ok(byggSvar(r, 1).content.some((c) => c.text === '\n⚠️ Extension was updated on startup.'));
  assert.match(afbrudtNote({ koert: [1, 2, 3] }, 5), /ran steps 1-3 of 5; its answer did not reach you - do not resend them/);
  assert.match(afbrudtNote({ koert: [] }, 5), /ran no steps/);
});

test('vurder (review F1): ok:true med framework_did_not_hear stopper haardt, verificeret:false og cleared_by_page er usikre - og et almindeligt fill er stadig positivt', () => {
  const v = (tool, svar) => vurder(tool, laesSvar(tekstSvar(svar)));
  const hoert = v('browser_fill', { ok: true, method: 'debugger', value: 'x', actual: 'x', framework_did_not_hear: true, note: 'React has not heard it' });
  assert.deepEqual([hoert.positiv, hoert.haard, hoert.usikker, hoert.kode], [false, 'framework_did_not_hear', null, 'framework_did_not_hear']);
  const ulaest = v('browser_fill', { ok: true, method: 'fallback', value: 'x', verificeret: false });
  assert.deepEqual([ulaest.positiv, ulaest.haard, ulaest.usikker, ulaest.kode], [false, null, 'unverified', 'unverified']);
  const ryddet = v('browser_upload_file', { ok: true, seen_in_field: ['a.txt'], cleared_by_page: true, note: 'the page emptied the field' });
  assert.deepEqual([ryddet.positiv, ryddet.haard, ryddet.usikker, ryddet.kode], [false, null, 'cleared_by_page', 'cleared_by_page']);
  // positive kontroller: de samme svar uden flaget er groenne, og et fill, der blev laest tilbage, har ikke verificeret:false
  for (const [tool, svar] of [['browser_fill', { ok: true, method: 'debugger', value: 'x', actual: 'x' }], ['browser_fill', { ok: true, method: 'fallback', value: 'x' }],
    ['browser_upload_file', { ok: true, attached: ['a.txt'] }]]) assert.equal(v(tool, svar).positiv, true, JSON.stringify(svar));
  // framework_did_not_hear:false og verificeret:true er ikke de flag (kun praecis true/false)
  assert.equal(v('browser_fill', { ok: true, value: 'x', actual: 'x', framework_did_not_hear: false, verificeret: true }).positiv, true);
});

test('byggSvar (review F2): et stoppende trin med sent:false koerte aldrig - «ran» taeller det ikke, «not run» begynder ved det, og dets linje og svar bliver', async () => {
  const t = mk(['browser_click', { selector: 'a' }], ['browser_navigate', { url: 'https://x.dk/2' }], ['browser_click', { selector: 'b' }]);
  const hel = { ok: false, error: 'navigation-in-progress', sent: false, note: 'A navigation is under way' };
  const { r } = await koer(t, { 1: ok(), 2: tekstSvar(hel), 3: ok() });
  const s = byggSvar(r, 3);
  const tekst = txt(s);
  assert.match(tekst, /^Steps 1-1 ran - do not resend them\.$/m);
  assert.match(tekst, /^Steps 2-3 not run \(step 2 answered navigation-in-progress and sent nothing\)\.$/m);
  assert.match(tekst, /^✗ 2 browser_navigate https:\/\/x\.dk\/2 - navigation-in-progress$/m);
  assert.deepEqual(JSON.parse(s.content.at(-1).text), hel);
  assert.equal(s.isError, true);
  assert.match(afbrudtNote(r, 3), /ran steps 1-1 of 3/);
  // det foerste trin er stoppet med sent:false: intet koerte
  const alene = await koer(mk(['browser_click', { selector: 'a' }], ['browser_click', { selector: 'b' }]), { 1: tekstSvar({ ok: false, error: 'paused-by-user', sent: false }), 2: ok() });
  assert.match(txt(byggSvar(alene.r, 2)), /^No steps ran\.\nSteps 1-2 not run \(step 1 answered paused-by-user and sent nothing\)\.$/m);
  assert.match(afbrudtNote(alene.r, 2), /ran no steps/);
  // alt andet end sent:false taeller som koert: sent:true, 'unknown' og et svar uden sent
  for (const sendt of [{ sent: true }, { sent: 'unknown' }, {}]) {
    const x = await koer(t, { 1: ok(), 2: tekstSvar({ ok: false, error: 'tab-closed', ...sendt }), 3: ok() });
    const tx = txt(byggSvar(x.r, 3));
    assert.match(tx, /^Steps 1-2 ran - do not resend them\.$/m, JSON.stringify(sendt));
    assert.match(tx, /^Steps 3-3 not run \(step 2 stopped the batch \(tab-closed\)\)\.$/m, JSON.stringify(sendt));
  }
  // sent:false paa et trin, der IKKE er det sidste i koert (et usikkert trin foer et laesetrin), aendrer intet
  const usikker = await koer(mk(['browser_click', { selector: 'a' }], ['browser_wait', { selector: 'b' }]),
    { 1: tekstSvar({ ok: false, maybe_landed: true, sent: false }), 2: tekstSvar({ found: true }) });
  assert.match(txt(byggSvar(usikker.r, 2)), /^Steps 1-2 ran - do not resend them\.$/m);
});

test('skjulSvar og sendteVaerdier (review F4): value, actual og expected skjules paa alle dybder, sendte vaerdier paa 3+ tegn i hver tekst - og laesende trin roeres aldrig', () => {
  const hemmelig = 'hunter2-SECRET';
  const svar = [{ type: 'text', text: JSON.stringify({ ok: true, differs: true, method: 'debugger', value: 'hunter2-SEC', actual: 'hunter2-SEC', expected: hemmelig,
    results: [{ value: 'x', ok: false }], note: `Typed ${hemmelig}, the field shows other text.`, n: 5, value2: 7 }, null, 2) }, { type: 'text', text: `Error: bad ${hemmelig} and "quote"` }];
  const ud = skjulSvar('browser_fill', { selector: 's', value: hemmelig }, svar);
  const j = JSON.parse(ud[0].text);
  assert.deepEqual([j.value, j.actual, j.expected], ['[hidden in browser_batch: run this step alone to see it]', '[hidden in browser_batch: run this step alone to see it]', '[hidden in browser_batch: run this step alone to see it]']);
  assert.equal(j.results[0].value, '[hidden in browser_batch: run this step alone to see it]', 'value paa en dybde');
  assert.equal(j.note, 'Typed [value you sent], the field shows other text.');
  assert.deepEqual([j.differs, j.method, j.n, j.value2, j.results[0].ok], [true, 'debugger', 5, 7, false], 'alt andet er uroert');
  assert.equal(ud[1].text, 'Error: bad [value you sent] and "quote"');
  assert.equal(svar[0].text.includes(hemmelig), true, 'originalen er uroert');
  // en vaerdi som en del af markoeren rammer ikke markoeren (ét gennemloeb), og vaerdier paa under 3 tegn erstattes ikke i teksten
  const raa = skjulSvar('browser_fill', { selector: 's', value: 'you' }, [{ type: 'text', text: 'you typed you' }]);
  assert.equal(raa[0].text, '[value you sent] typed [value you sent]');
  assert.equal(skjulSvar('browser_fill', { selector: 's', value: 'ab' }, [{ type: 'text', text: 'ab ab' }])[0].text, 'ab ab');
  // trin uden vaerdi-felter: selve listen og elementerne gives tilbage uroert (ogsaa en laesning, hvis tekst ligner en vaerdi)
  const liste = [{ type: 'text', text: JSON.stringify({ value: hemmelig, actual: hemmelig }) }];
  for (const tool of ['browser_get_page_content', 'browser_click', 'browser_execute_script', 'browser_press_key', 'browser_fetch']) {
    assert.equal(skjulSvar(tool, { selector: 's', value: hemmelig, key: hemmelig }, liste), liste, tool);
  }
  // hvilke felter: de, der skriver eller saetter noget
  assert.deepEqual(sendteVaerdier('browser_select_option', { selector: 's', label: 'Danmark' }), ['Danmark']);
  assert.deepEqual(sendteVaerdier('browser_set_combobox', { selector: 's', values: ['ab', 'Aarhus', 'Odense'] }), ['Aarhus', 'Odense']);
  assert.deepEqual(sendteVaerdier('browser_set_cookies', { cookies: [{ name: 'n', value: 'cookie-vaerdi' }, { name: 'm', value: 'x' }] }), ['cookie-vaerdi']);
  assert.deepEqual(sendteVaerdier('browser_set_date', { selector: 'd', date: '2026-12-24' }), ['2026-12-24']);
  assert.deepEqual(sendteVaerdier('browser_set_local_storage', { key: 'k', value: 'abc' }), ['abc']);
  assert.deepEqual(sendteVaerdier('browser_handle_dialog', { action: 'accept', text: 'svar' }), ['svar']);
  assert.equal(sendteVaerdier('browser_press_key', { key: 'Enter' }), null);
  assert.equal(sendteVaerdier('browser_wait', { selector: 'a' }), null);
});

test('samlRest og restTilSvar (review F3): noterne samles aeldste foerst, over loftet droppes de aeldste hele noter med én linje, og en enkelt for lang note klippes', () => {
  const note = (t) => [{ type: 'text', text: t }];
  const tegn = (r, maks) => restTilSvar(r, maks).reduce((x, c) => x + c.text.length, 0);
  const to = samlRest(samlRest(null, note('A')), note('B'));
  assert.deepEqual(restTilSvar(to).map((c) => c.text), ['A', 'B'], 'aeldste foerst, og en anden opgivet batch overskriver ikke den foerste');
  assert.equal(to.tabt, 0);
  // Tre noter paa 150 tegn under et loft paa 400: de to aeldste droppes (linjen taeller med i loftet), den nyeste staar hel.
  const tre = [1, 2, 3].reduce((r, i) => samlRest(r, note(String(i).repeat(150)), 400), null);
  const ud = restTilSvar(tre, 400).map((c) => c.text);
  assert.equal(tre.tabt, 2);
  assert.match(ud[0], /^2 older notes about batches whose answers did not reach you were dropped here/);
  assert.deepEqual(ud.slice(1), ['3'.repeat(150)]);
  assert.ok(tegn(tre, 400) <= 400, `${tegn(tre, 400)} tegn`);
  // Taellingen fortsaetter paa tvaers af kald, og hver note er enten bevaret eller talt som droppet.
  const fire = [1, 2, 3, 4].reduce((r, i) => samlRest(r, note(String(i).repeat(150)), 400), null);
  assert.equal(fire.noter.length + fire.tabt, 4);
  assert.ok(tegn(fire, 400) <= 400);
  // Den nyeste alene er over loftet: kun dens begyndelse, med en linje om det - og stadig under loftet.
  const enorm = samlRest(null, note('z'.repeat(1000)), 300);
  assert.ok(tegn(enorm, 300) <= 300, `${tegn(enorm, 300)} tegn`);
  assert.match(restTilSvar(enorm, 300).at(-1).text, /^\[cut: this note was longer than 300 characters/);
  assert.ok(restTilSvar(enorm, 300)[0].text.startsWith('zzz'));
  // Standardloftet er svarets loft.
  assert.ok(tegn(samlRest(samlRest(null, note('x'.repeat(50000))), note('y'.repeat(50000))), SVAR_TEGN) <= SVAR_TEGN);
});

test('skjulSvar og vurder (review 2 R2): en fast fejlkode, url, vaelger og titel roeres aldrig, en vaerdi skjules kun som helt ord, og de korte vaerdier er stadig skjult i vaerdifelterne', async () => {
  const SK = '[hidden in browser_batch: run this step alone to see it]';
  const MK = '[value you sent]';
  // A: vaerdien «user» og den faste kode paused-by-user (sent:false): koden staar urort i linjen, aarsagen og det fulde svar
  const a = await koer(mk(['browser_fill', { selector: '#u', value: 'user' }], ['browser_click', { selector: 'b' }]),
    { 1: tekstSvar({ ok: false, error: 'paused-by-user', sent: false, note: 'Paused (paused-by-user); the username field was not touched; user typed nothing.' }) });
  const sa = byggSvar(a.r, 2);
  const ta = txt(sa);
  assert.match(ta, /^✗ 1 browser_fill #u - paused-by-user$/m);
  assert.match(ta, /^Steps 1-2 not run \(step 1 answered paused-by-user and sent nothing\)\.$/m);
  const ja = JSON.parse(sa.content.at(-1).text);
  assert.equal(ja.error, 'paused-by-user');
  assert.equal(ja.note, `Paused (paused-by-user); the username field was not touched; ${MK} typed nothing.`, 'kun «user» som helt ord er skjult');
  assert.equal(sa.content.at(-2).text, 'Full answer of step 1 (browser_fill), with the values you sent hidden:');
  assert.match(afbrudtNote(a.r, 2), /ran no steps/);
  // koden alene: en fast kode skjules aldrig, ogsaa naar den er lig med, hvad der blev sendt
  assert.equal(vurder('browser_fill', laesSvar(tekstSvar({ ok: false, error: 'paused-by-user' })), ['user']).kode, 'paused-by-user');
  assert.equal(vurder('browser_fill', laesSvar(tekstSvar({ ok: false, error: 'tab-closed' })), ['tab-closed']).kode, 'tab-closed');
  assert.equal(vurder('browser_fill', laesSvar(tekstSvar({ ok: false, error: 'maybe_landed_x' })), ['maybe_landed_x']).kode, 'maybe_landed_x');
  // en fejltekst, der IKKE er en kode, er fri tekst: en sendt vaerdi skjules som helt ord, og trinnets egen vaelger staar
  assert.equal(vurder('browser_select_option', laesSvar(tekstSvar({ ok: false, error: 'The selection was rolled back: set "Denmark", the field is on "Sweden"' })), ['Denmark']).kode,
    `The selection was rolled back: set "${MK}", the f`);   // klippet til 60 tegn EFTER skjulet
  assert.equal(vurder('browser_fill', laesSvar(tekstSvar({ ok: false, error: 'element-not-found: #order' })), ['order'], ['#order']).kode, 'element-not-found: #order');
  assert.equal(vurder('browser_fill', laesSvar(tekstSvar({ ok: false, error: 'no field named order' })), ['order'], ['#order']).kode, `no field named ${MK}`);

  // D: adresse, vaelger, titel og de andre faste felter er intakte - ogsaa dybt - og «order» er skjult i value/actual, men ikke i #order
  const hel = { ok: false, error: 'element-not-found: #order', url: 'https://shop.dk/order/42', selector: '#order', title: 'order', tab_url: 'https://shop.dk/order',
    frame_url: 'https://shop.dk/order/f', method: 'order', session: 'order', tab_id: 7, tabs: [{ url: 'https://x.dk/order', title: 'order page', tab_id: 1 }],
    note: 'order was not placed, see #order', value: 'order', actual: 'order' };
  const d = skjulSvar('browser_fill', { selector: '#order', value: 'order' }, [{ type: 'text', text: JSON.stringify(hel) }]);
  const jd = JSON.parse(d[0].text);
  assert.deepEqual({ ...jd, note: null, value: null, actual: null }, { ...hel, note: null, value: null, actual: null }, 'et fast felt er roert');
  assert.deepEqual([jd.value, jd.actual], [SK, SK]);
  assert.equal(jd.note, `${MK} was not placed, see #order`, 'trinnets egen vaelger staar ogsaa i teksten');
  // et helt ord: «user» rammer ikke username, paused-by-user, user_id eller user.name (punktum er ikke en del af et ord her)
  const ord = skjulSvar('browser_fill', { selector: 's', value: 'user' }, [{ type: 'text', text: 'user, username, paused-by-user, user_id, "user", (user), my-user, users' }]);
  assert.equal(ord[0].text, `${MK}, username, paused-by-user, user_id, "${MK}", (${MK}), my-user, users`);
  // en liste af tekster i et JSON-svar er ogsaa fri tekst; en fast kode i `code` ligeledes urort
  const liste = skjulSvar('browser_select_option', { selector: 's', option: 'Denmark' }, [{ type: 'text', text: JSON.stringify({ ok: false, code: 'no-match', available: ['Denmark', 'Sweden', 'Denmark-West'] }) }]);
  assert.deepEqual(JSON.parse(liste[0].text).available, [MK, 'Sweden', 'Denmark-West']);
  assert.equal(JSON.parse(liste[0].text).code, 'no-match');

  // C: en kort vaerdi (under 3 tegn) er stadig skjult i vaerdifelterne - men aldrig i fri tekst
  const c = skjulSvar('browser_fill', { selector: '#pin', value: '12' }, [{ type: 'text', text: JSON.stringify({ ok: false, error: 'differs', value: '12', actual: '12', expected: '12', note: 'Typed 12 into the field', results: [{ value: '12' }] }) }]);
  const jc = JSON.parse(c[0].text);
  assert.deepEqual([jc.value, jc.actual, jc.expected, jc.results[0].value], [SK, SK, SK, SK]);
  assert.equal(jc.note, 'Typed 12 into the field');
  assert.equal(jc.error, 'differs');

  // E: overskriften siger «hidden» kun, naar noget blev skjult - og skjulSvar giver listen selv tilbage, naar intet blev det
  const ingen = [{ type: 'text', text: JSON.stringify({ ok: false, error: 'element-not-found' }) }];
  assert.equal(skjulSvar('browser_fill', { selector: '#pin', value: '12' }, ingen), ingen, 'intet skjult: samme liste');
  assert.equal(skjulSvar('browser_fill', { selector: '#pin', value: 'hunter2' }, ingen), ingen, 'en lang vaerdi, der ikke staar i svaret: samme liste');
  const e1 = await koer(mk(['browser_fill', { selector: '#pin', value: '12' }]), { 1: tekstSvar({ ok: false, error: 'element-not-found' }) });
  assert.equal(byggSvar(e1.r, 1).content.at(-2).text, 'Full answer of step 1 (browser_fill), unchanged:');
  const e2 = await koer(mk(['browser_fill', { selector: '#pin', value: '12' }]), { 1: tekstSvar({ ok: false, error: 'differs', actual: '12' }) });
  assert.equal(byggSvar(e2.r, 1).content.at(-2).text, 'Full answer of step 1 (browser_fill), with the values you sent hidden:');
  const e3 = await koer(mk(['browser_fill', { selector: '#pin', value: 'hunter2' }]), { 1: tekstSvar({ ok: false, error: 'element-not-found', note: 'Typed hunter2 nowhere' }) });
  assert.equal(byggSvar(e3.r, 1).content.at(-2).text, 'Full answer of step 1 (browser_fill), with the values you sent hidden:');
  assert.match(byggSvar(e3.r, 1).content.at(-1).text, /Typed \[value you sent\] nowhere/);
  // et element, der intet fik skjult, er det oprindelige (selv om et andet element fik det)
  const to = [{ type: 'text', text: '{"a":1}' }, { type: 'text', text: 'Error: bad hunter2' }];
  const fra = skjulSvar('browser_fill', { selector: 's', value: 'hunter2' }, to);
  assert.equal(fra[0], to[0]);
  assert.equal(fra[1].text, `Error: bad ${MK}`);
});

test('koerTrin og byggSvar (review 2 R3): en udloeser, der svarede sent:false, efterlader armeringen aaben - og det staar i svaret', async () => {
  const arm = tekstSvar({ ok: true, armed: true, action: 'accept', expires_in_ms: 10000 });
  const nav = tekstSvar({ ok: false, error: 'navigation-in-progress', sent: false });
  const note = /^Note: step 1 armed a dialog handler, and the step that should open the dialog did not run\. The handler expires by itself \(30 s at most\)\.$/m;
  const t = mk(['browser_handle_dialog', { action: 'accept' }], ['browser_click', { selector: 'Delete' }], ['browser_click', { selector: 'x' }]);
  const a = await koer(t, { 1: arm, 2: nav, 3: ok() });
  assert.equal(a.r.armet, 1);
  assert.match(txt(byggSvar(a.r, 3)), note);
  // udloeseren er det SIDSTE trin: der er ikke flere trin, der ikke koerte, men armeringen staar stadig
  const sidst = await koer(t.slice(0, 2), { 1: arm, 2: nav });
  assert.equal(sidst.r.armet, 1);
  assert.match(txt(byggSvar(sidst.r, 2)), note);
  // et trin, der svarede sent:false, aendrer intet paa siden eller i handleren - heller ikke en ny armering
  const to = await koer(mk(['browser_handle_dialog', { action: 'accept' }], ['browser_handle_dialog', { action: 'dismiss' }], ['browser_click', { selector: 'x' }]), { 1: arm, 2: nav, 3: ok() });
  assert.equal(to.r.armet, 1);
  // positive kontroller: en udloeser, der KOERTE (sent:true, ukendt, mangler, ok), efterlader intet
  for (const sendt of [{ sent: true }, { sent: 'unknown' }, {}]) {
    const x = await koer(t, { 1: arm, 2: tekstSvar({ ok: false, error: 'covered', ...sendt }), 3: ok() });
    assert.equal(x.r.armet, null, JSON.stringify(sendt));
    assert.ok(!/armed a dialog handler/.test(txt(byggSvar(x.r, 3))), JSON.stringify(sendt));
  }
  const fint = await koer(t, { 1: arm, 2: ok(), 3: ok() });
  assert.equal(fint.r.armet, null);
  // armering og udloeser tjekkes samlet mod budgettet: er der ikke plads til begge, koerer ingen af dem, og intet er armeret
  const smalt = await koer(t, { 1: arm, 2: ok(), 3: ok() }, { budget: 1500 });
  assert.equal(smalt.r.armet, null);
  assert.deepEqual(smalt.sendt, []);
});

test('samlRest (review 2 R1): over loftet kortes laesningernes tekst foerst - trinlinjerne, de afsluttende linjer, netvaerksnoten og det stoppende svar bliver, og loftet holder', async () => {
  const antalTegn = (el) => el.reduce((x, c) => x + c.text.length, 0);
  // Proeve 2 fra review 2: netvaerksstart + 9 sidelaesninger paa 9.800 tegn + 2 klik, opgivet under trin 10
  let afbrudt = false;
  const svar = { 1: tekstSvar({ ok: true, capturing: true }) };
  for (let i = 2; i <= 10; i++) svar[i] = () => { if (i === 10) afbrudt = true; return tekstSvar({ content: 'x'.repeat(9800), url: 'https://x.dk/', title: 'Side' }); };
  svar[11] = ok(); svar[12] = ok();
  const { r, sendt } = await koer(mk(['browser_network', { action: 'start' }], ...Array.from({ length: 9 }, () => ['browser_get_page_content', {}]), ['browser_click', { selector: 'x' }], ['browser_click', { selector: 'y' }]),
    svar, { aborteret: () => afbrudt });
  assert.deepEqual(sendt, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(r.afbrudt, true);
  const { svar: s, note } = byggSvarOgNote(r, 12);
  assert.ok(antalTegn(note) > SVAR_TEGN, `forudsaetning: noten er ${antalTegn(note)} tegn, og det er ikke over loftet - proeven rammer ikke fejlen`);
  assert.equal(txt(s).includes('Steps 11-12 not run'), true, 'svaret selv har linjen');
  const gemt = samlRest(null, note);
  const ud = restTilSvar(gemt);
  const t = ud.map((c) => c.text).join('\n');
  assert.ok(antalTegn(ud) <= SVAR_TEGN, `noten er ${antalTegn(ud)} tegn`);
  assert.match(t, /^The previous batch on this lane ran steps 1-10 of 12; its answer did not reach you/);
  assert.match(t, /^Steps 1-10 ran - do not resend them\.$/m);
  assert.match(t, /^Steps 11-12 not run \(the client cancelled the call\)\.$/m);
  assert.match(t, /^Note: the network capture started in step 1 is still running; stop it with browser_network \(action "stop"\)/m);
  for (let i = 1; i <= 10; i++) assert.match(t, new RegExp(`^✓ ${i} browser_(network|get_page_content)$`, 'm'), `linjen for trin ${i}`);
  // den AELDSTE laesning er den, der er udeladt, med en linje om at laese siden igen; de nyere er der
  assert.match(t, /✓ 2 browser_get_page_content\n\[the page text this step read \(\d+ characters\) was left out of this note to keep it short: read the page again\]/);
  assert.equal((t.match(/was left out of this note to keep it short/g) || []).length, 1, 'kun den ene laesning, der skulle til');
  assert.ok(t.includes('x'.repeat(9000)), 'de nyere laesninger er bevaret');
  assert.equal(gemt.tabt, 0, 'ingen hel note er droppet');
  // flagene er serverens egne og kommer aldrig ud til agenten
  for (const c of ud) assert.deepEqual(Object.keys(c).sort(), ['text', 'type']);
  // et svar, der ER under loftet, roeres ikke (positiv kontrol)
  const lille = samlRest(null, byggSvarOgNote((await koer(mk(['browser_get_page_content', {}]), { 1: tekstSvar({ content: 'kort', url: 'u', title: 't' }) })).r, 1).note);
  assert.ok(!/was left out/.test(restTilSvar(lille).map((c) => c.text).join('\n')));

  // To noter paa ca. 50.000 tegn: den aeldstes laesetekst udelades, FOER en hel note droppes - begge noters lukkelinjer er med
  const lang = (n) => [
    { type: 'text', text: `The previous batch ${n}` },
    { type: 'text', text: `✓ 1 browser_get_page_content ${n}` },
    { type: 'text', text: n.repeat(50000), laes: true },
    { type: 'text', text: '[cut: 50000 of 90000 characters shown]', laes: 'klip' },
    { type: 'text', text: `Steps 1-1 ran - do not resend them.\nSteps 2-2 not run (closing ${n}).` },
  ];
  const to = samlRest(samlRest(null, lang('a')), lang('b'));
  const tu = restTilSvar(to).map((c) => c.text);
  assert.equal(to.tabt, 0);
  assert.ok(antalTegn(restTilSvar(to)) <= SVAR_TEGN);
  assert.ok(tu.includes('b'.repeat(50000)), 'den nyeste notes laesetekst er bevaret');
  assert.ok(!tu.some((x) => x.includes('a'.repeat(100))), 'den aeldstes laesetekst er udeladt');
  assert.ok(tu.some((x) => /^\[the page text this step read \(50000 characters\) was left out/.test(x)));
  assert.equal(tu.filter((x) => x.includes('closing')).length, 2, 'begge noters afsluttende linjer er med');
  assert.equal(tu.filter((x) => x.startsWith('[cut: 50000 of 90000')).length, 1, 'klippelinjen gaar med den udeladte tekst: kun den nyeste notes er tilbage');
  // Tre noter, hvor ingen laesetekst kan spare nok: de aeldste HELE noter droppes som foer (linjen taeller med i loftet)
  const fast = (n) => [{ type: 'text', text: `closing ${n} `.padEnd(150, n) }];
  const tre = [1, 2, 3].reduce((x, i) => samlRest(x, fast(String(i)), 400), null);
  assert.equal(tre.tabt, 2);
  assert.ok(antalTegn(restTilSvar(tre, 400)) <= 400);
  assert.match(restTilSvar(tre, 400)[0].text, /^2 older notes about batches/);
  // Sidste udvej: det stoppende svar alene er laengere end loftet. Det klippes bagfra, linjerne og de afsluttende linjer bliver.
  const kaempe = [{ type: 'text', text: 'The previous batch ran steps 1-1 of 2.' }, { type: 'text', text: '✗ 1 browser_click a - covered\nSteps 1-1 ran - do not resend them.\nSteps 2-2 not run (step 1 stopped the batch (covered)).' },
    { type: 'text', text: 'Full answer of step 1 (browser_click), unchanged:' }, { type: 'text', text: 'y'.repeat(2000), fuld: true }];
  const k = restTilSvar(samlRest(null, kaempe, 600), 600);
  assert.ok(antalTegn(k) <= 600, `${antalTegn(k)} tegn`);
  assert.equal(k[1].text, kaempe[1].text, 'linjerne og de afsluttende linjer er uroert');
  assert.equal(k[2].text, kaempe[2].text);
  assert.match(k[3].text, /^y+\[cut: the rest of this answer was left out of the note\]$/);
});

test('samlRest (review 3 N1): kun en ren laesning udelades af noten - et fetch-svar (POST) bliver, selv naar det er det aeldste, og en nyere sidelaesning gaar i stedet', async () => {
  const antalTegn = (el) => el.reduce((x, c) => x + c.text.length, 0);
  // Trin 1 er en fetch-POST, der faar et ordre-id tilbage; trin 2-10 er store sidelaesninger; klienten opgiver under trin 10
  let afbrudt = false;
  const ordre = 'ORDRE-4711-' + 'o'.repeat(9000);
  const svar = { 1: tekstSvar({ ok: true, status: 201, body: ordre }) };
  for (let i = 2; i <= 10; i++) svar[i] = () => { if (i === 10) afbrudt = true; return tekstSvar({ content: 'x'.repeat(9800), url: 'https://x.dk/', title: 'Side' }); };
  svar[11] = ok();
  const { r, sendt } = await koer(mk(['browser_fetch', { url: 'https://x.dk/api/ordre', method: 'POST' }], ...Array.from({ length: 9 }, () => ['browser_get_page_content', {}]), ['browser_click', { selector: 'x' }]),
    svar, { aborteret: () => afbrudt });
  assert.deepEqual(sendt, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  const { note } = byggSvarOgNote(r, 11);
  assert.ok(antalTegn(note) > SVAR_TEGN, `forudsaetning: noten er ${antalTegn(note)} tegn, og det er ikke over loftet - proeven rammer ikke fejlen`);
  assert.ok(note.some((c) => c.text.includes('ORDRE-4711-')), 'forudsaetning: fetch-svaret staar i noten, foer den samles');
  const ud = restTilSvar(samlRest(null, note));
  const t = ud.map((c) => c.text).join('\n');
  assert.ok(antalTegn(ud) <= SVAR_TEGN, `noten er ${antalTegn(ud)} tegn`);
  assert.ok(t.includes('ORDRE-4711-'), 'fetch-svaret (ordre-id\'et) er bevaret: det kan ikke hentes igen uden at sende POST\'en igen');
  assert.doesNotMatch(t, /✓ 1 browser_fetch[^\n]*\n\[the page text this step read/, 'fetch-trinnet faar aldrig linjen «read the page again»');
  assert.match(t, /✓ 2 browser_get_page_content\n\[the page text this step read \(\d+ characters\) was left out of this note to keep it short: read the page again\]/,
    'i stedet udelades den aeldste RENE laesning');
  assert.match(t, /^Steps 1-10 ran - do not resend them\.$/m);
  // positiv kontrol: erLaesende afgoer det - en sidelaesning er en ren laesning, fetch og execute_script er ikke
  assert.equal(erLaesende('browser_get_page_content', {}), true);
  assert.equal(erLaesende('browser_fetch', { method: 'POST' }), false);
  assert.equal(erLaesende('browser_execute_script', {}), false);
});

test('byggSvar (review 3 N3): i det fulde stopsvar staar en fast fejlkode uroert, ogsaa naar den ER den sendte vaerdi', async () => {
  // Agenten fylder «covered»; udvidelsen svarer error «covered». Uden undtagelsen for faste koder (felt i skjulSvar) ville koden,
  // der her er ét helt ord paa 3+ tegn, blive maskeret som fri tekst, og agenten mistede den kode, den skal handle paa.
  const fyld = () => mk(['browser_fill', { selector: '#f', value: 'covered' }]);
  const { r } = await koer(fyld(), { 1: tekstSvar({ ok: false, error: 'covered' }) });
  assert.match(txt(byggSvar(r, 1)), /"error": "covered"/, 'koden staar ordret i det fulde svar');
  const { r: r2 } = await koer(fyld(), { 1: tekstSvar({ ok: false, error: 'the field covered by a banner' }) });
  const t2 = txt(byggSvar(r2, 1));
  assert.match(t2, /"error": "the field /, 'forudsaetning: det fulde svar staar der');
  assert.doesNotMatch(t2, /field covered by/, 'positiv kontrol: i fri tekst i error-feltet er den sendte vaerdi skjult, naar den staar som helt ord');
});

// ── Del 2: serveren og en falsk udvidelse ────────────────────────────────────────────────────────────────────────────────

const SRV = fileURLToPath(new URL('../mcp-server/index.js', import.meta.url));
const { WebSocket } = createRequire(new URL('../mcp-server/package.json', import.meta.url))('ws');
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const ORIGIN = 'chrome-extension://' + 'a'.repeat(32);
const vent = (ms) => new Promise((ok2) => setTimeout(ok2, ms));

const arbejd = mkdtempSync(join(tmpdir(), 'bmcp-batch-'));
const udenfor = mkdtempSync(join(tmpdir(), 'bmcp-batch-ude-'));
symlinkSync(udenfor, join(arbejd, 'ud'));
mkdirSync(join(arbejd, 'inde'));
writeFileSync(join(arbejd, 'inde', 'a.txt'), 'hej');
writeFileSync(join(udenfor, 'hemmelig.txt'), 'BRUGERENS-FIL');

const boern = [];
const sokler = [];
const lukkere = [];
after(async () => {
  for (const l of lukkere) try { l(); } catch {}
  for (const s of sokler) try { s.terminate(); } catch {}
  await Promise.all(boern.map((b) => new Promise((ok2) => {
    if (b.exitCode !== null || b.signalCode !== null) return ok2();
    b.once('exit', ok2); setTimeout(ok2, 5000);
    try { b.kill('SIGKILL'); } catch { ok2(); }
  })));
  for (const d of [arbejd, udenfor]) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

// Hver metode svarer, som den rigtige udvidelse gør (samme form, samme felter) - med mindre en proeve ændrer det.
const STANDARD = {
  navigate: () => ({ ok: true, title: 'Side', url: 'https://x.dk/', tab_id: 1, session: 'Claude 1' }),
  click: () => ({ method: 'debugger', tag: 'BUTTON', text: 'Go', landed: true, ok: true }),
  fill: (p) => ({ ok: true, method: 'debugger', value: p.value, actual: p.value }),
  wait: () => ({ found: true, visible: true }),
  get_page_content: () => ({ content: 'Hej verden', url: 'https://x.dk/', title: 'Side' }),
  list_tabs: () => ({ tabs: [{ id: 1, url: 'https://x.dk/', title: 'Side', active: true }], session: 'Claude 1', color: 'blue' }),
  screenshot: () => ({ image: 'data:image/png;base64,' + PNG }),
  handle_dialog: () => ({ ok: true, armed: true, action: 'accept', expires_in_ms: 30000, note: 'Now click whatever opens it.' }),
  press_key: (p) => ({ ok: true, key: p.key, landed: true }),
  execute_script: () => ({ result: 'Side', method: 'debugger' }),
  upload_file: (p) => ({ ok: true, attached: (p.files || []).map((f) => f.split('/').pop()) }),
  get_new_tab: () => ({ id: 9, url: 'https://x.dk/popup', title: 'Popup' }),
  select_option: () => ({ ok: true, type: 'native_select', selected: 'A', value: 'a' }),
};

/** En falsk udvidelse, der forbinder til serverens spaend, hilser (med eller uden batch_safe) og svarer paa hver kommando. */
function falskUdvidelse(base, max, { batchSafe = true, version = '1.35.0', instance = null, udenPort = [] } = {}) {
  const ext = { sendt: [], besvaret: 0, handlers: { ...STANDARD }, ws: null, lukEfterSvar: false, forbindelser: 0, spaend: [base, max] };
  let stop = false;
  ext.afbryd = () => { stop = true; try { ext.ws?.terminate(); } catch {} };
  ext.nulstil = () => { ext.sendt.length = 0; ext.handlers = { ...STANDARD }; ext.lukEfterSvar = false; };
  ext.metoder = () => ext.sendt.map((k) => k.method);
  const proev = () => {
    if (stop) return;
    if (!ext.ws) {
      for (let p = base; p <= max; p++) {
        if (udenPort.includes(p)) continue;   // en partitions udvidelse forbinder til partitionens port, ikke til chattens
        const ws = new WebSocket(`ws://127.0.0.1:${p}`, { origin: ORIGIN });
        ws.on('error', () => {});
        ws.on('open', () => {
          if (ext.ws) { ws.terminate(); return; }
          ext.ws = ws; ext.port = p; ext.forbindelser++; sokler.push(ws);
          ws.send(JSON.stringify({ type: 'hello', extensionId: 'a'.repeat(32), version, name: 'falsk', dialog_leave_page: true, ...(instance ? { instance } : {}), ...(batchSafe ? { batch_safe: true } : {}) }));
        });
        ws.on('close', () => { if (ext.ws === ws) ext.ws = null; });
        ws.on('message', async (d) => {
          let m; try { m = JSON.parse(d); } catch { return; }
          if (m.id === undefined) return;
          ext.sendt.push({ method: m.method, params: m.params });
          const h = ext.handlers[m.method];
          let svar;
          try { svar = h ? await h(m.params || {}, m) : { ok: true }; } catch (e) { ws.send(JSON.stringify({ id: m.id, error: String(e.message || e) })); ext.besvaret++; return; }
          ws.send(JSON.stringify({ id: m.id, result: svar }));
          ext.besvaret++;
          if (ext.lukEfterSvar) { ext.lukEfterSvar = false; ws.close(); }   // i samme taek som svaret: serveren ser lukningen, foer naeste trin
        });
      }
    }
    setTimeout(proev, 300);
  };
  proev();
  lukkere.push(() => { stop = true; });
  return ext;
}

/** En MCP-klient over stdio mod en aegte server. kald() giver et loefte med .id; annuller(id) sender notifications/cancelled. */
async function startServer({ base, max, env = {} }) {
  const p = spawn(process.execPath, [SRV], { cwd: arbejd, stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, ...tomtHjem(), BROWSER_MCP_BASE_PORT: String(base), BROWSER_MCP_MAX_PORT: String(max), ...env } });
  boern.push(p);
  p.stderr.on('data', () => {});
  const ventende = new Map();
  let buf = '';
  p.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const l = buf.slice(0, i); buf = buf.slice(i + 1);
      let m; try { m = JSON.parse(l); } catch { continue; }
      if (m.id !== undefined && ventende.has(m.id)) { ventende.get(m.id)(m); ventende.delete(m.id); }
    }
  });
  const send = (o) => p.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n');
  let nr = 1;
  const rpc = (method, params, frist = 60000) => {
    const id = ++nr;
    const lov = new Promise((ok2, fejl) => {
      const ur = setTimeout(() => { ventende.delete(id); fejl(new Error(`intet svar paa ${method} efter ${frist} ms`)); }, frist);
      ur.unref();
      ventende.set(id, (m) => { clearTimeout(ur); ok2(m); });
    });
    lov.id = id;
    send({ id, method, params });
    return lov;
  };
  const init = new Promise((ok2) => ventende.set(1, ok2));
  send({ id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
  await init;
  send({ method: 'notifications/initialized' });
  const kald = (name, args, frist) => {
    const lov = rpc('tools/call', { name, arguments: args }, frist);
    // 1.35 (#188): uden den advarsel, en gammel (falsk) udvidelse faar i hvert svar - disse proever handler ikke om parringen.
    const ud = lov.then((m) => { if (m.error) throw new Error(JSON.stringify(m.error)); return udenParringsnote(m.result); });
    ud.id = lov.id;
    return ud;
  };
  const annuller = (id) => send({ method: 'notifications/cancelled', params: { requestId: id, reason: 'test' } });
  return { kald, annuller, rpc, proces: p, ventende };
}

// Serverne startes i before(): top-level await her lod node:test koere de foerste proever og rydde arbejdsmappen, mens modulet endnu
// ventede (spawn ENOENT). Server A: udvidelsen melder batch_safe, og serverens egen kaldfrist er kort, saa budgettet kan proeves med
// faa sekunder. Server B: en udvidelse, der IKKE melder batch_safe (en 1.34-udvidelse).
let A, B, extA, extB;
before(async () => {
  const baseA = await ledigtSpaend(5);
  A = await startServer({ base: baseA, max: baseA + 4, env: { BROWSER_MCP_TEST_CALL_TIMEOUT_MS: '2500' } });
  extA = falskUdvidelse(baseA, baseA + 4, { batchSafe: true, instance: '0123456789abcdef' });   // en udvidelse fra 1.31 og frem melder altid sin installation
  const baseB = await ledigtSpaend(5);
  B = await startServer({ base: baseB, max: baseB + 4, env: { BROWSER_MCP_TEST_BATCH_CONNECT_MS: '4000' } });
  extB = falskUdvidelse(baseB, baseB + 4, { batchSafe: false, version: '1.34.0', instance: 'fedcba9876543210' });
});

/** Venter, til betingelsen er sand (polling med en fast takt; fristen er kun en sikring mod et hang, ikke selve synkroniseringen). */
async function ventPaa(betingelse, hvad, frist = 15000) {
  const slut = Date.now() + frist;
  while (!betingelse()) {
    if (Date.now() > slut) throw new Error(`ventede forgaeves paa ${hvad}`);
    await vent(20);
  }
}

/**
 * Venter, til banen er fri efter en opgivet batch - UDEN at bruge den note, der venter paa banen: et kald, der selv er afbrudt, bruger
 * den ikke. Probeen er et list_tabs, der afbrydes med det samme; er banen optaget, svarer serveren lane-busy og kontakter ikke
 * udvidelsen, er den fri, naar kaldet udvidelsen. Det er den observerbare betingelse (batchens note er gemt, FOER banen frigives).
 * Review 2 R4: proeven taeller som et enkeltkald, indtil serveren er faerdig med den (banelaasen afviser en batch imens), og et
 * afbrudt kald faar intet svar. Derfor venter vi paa udvidelsens svar paa proeven, og opgivBatch proever igen, hvis banelaasen
 * stadig afviser (det sidste skridt i serveren har intet svar at vente paa).
 */
async function ventPaaFriBane(S, ext) {
  for (let i = 0; i < 300; i++) {
    const foer = ext.sendt.length;
    const foerBesvaret = ext.besvaret;
    const probe = S.kald('browser_list_tabs', {}, 30000);
    probe.catch(() => {});
    S.annuller(probe.id);
    for (let j = 0; j < 15 && ext.sendt.length === foer; j++) await vent(20);
    if (ext.sendt.length > foer) { await ventPaa(() => ext.besvaret > foerBesvaret, 'udvidelsens svar paa banens proeve'); return; }
  }
  throw new Error('banen blev ikke fri efter den opgivne batch');
}

/**
 * Starter en batch, holder dens foerste trin aabent hos den falske udvidelse (et loefte, vi selv slipper), opgiver kaldet som klienten
 * (cancel), slipper trinnet og venter paa, at banen er fri. Efter kaldet staar batchens note paa banen. cancel er behandlet, foer trinnet
 * slippes: stdin laeses i raekkefoelge, saa svaret paa en ping efter cancel kommer, naar cancel er set.
 */
async function opgivBatch(S, ext, trinListe) {
  let slip; const holdt = new Promise((ok2) => { slip = ok2; });
  const metode = trinListe[0][0].replace('browser_', '');
  const gammel = ext.handlers[metode];
  ext.handlers[metode] = async (p, m) => { await holdt; return gammel(p, m); };
  const foer = ext.sendt.length;
  // Review 2 R4: et enkeltkald (banens proeve efter den forrige opgivne batch) kan stadig koere hos serveren; saa afviser banelaasen
  // batchen med lane-busy, og den proeves igen. Alt andet end det er en fejl i proeven.
  let kaldet = null;
  for (let forsoeg = 0; ; forsoeg++) {
    kaldet = S.kald('browser_batch', batch(trinListe), 30000);
    let svaret = null;
    kaldet.then((x) => { svaret = x; }, () => {});
    await ventPaa(() => ext.sendt.length > foer || svaret !== null, `det foerste trin (${metode}) hos udvidelsen`);
    if (ext.sendt.length > foer) break;
    if (!(svaret.isError && /"error": ?"lane-busy"/.test(txt(svaret))) || forsoeg >= 200) throw new Error(`batchen blev afvist foer det foerste trin: ${txt(svaret).slice(0, 300)}`);
    await vent(25);
  }
  S.annuller(kaldet.id);
  await S.rpc('ping', {});
  slip();
  await ventPaaFriBane(S, ext);
  ext.handlers[metode] = gammel;
}

/** Det foerste svar paa banen, der ikke er lane-busy (en lane-busy bruger ingen note). */
async function naesteSvarPaaBanen(S, tool = 'browser_list_tabs', args = {}) {
  for (let i = 0; i < 100; i++) {
    const svar = await S.kald(tool, args);
    if (!(svar.isError && /"error": ?"lane-busy"/.test(txt(svar)))) return svar;
    await vent(25);
  }
  throw new Error('banen blev ved med at vaere optaget');
}

const json = (svar) => JSON.parse(svar.content[0].text);
const SKJULT = '[hidden in browser_batch: run this step alone to see it]';   // teksten staar i agentens svar; proeven holder den fast
const batch = (steps, ekstra = {}) => ({ steps: steps.map(([tool, args]) => ({ tool, args })), ...ekstra });

/**
 * Foerste kald paa en bane aabner porten, og den falske udvidelse scanner hver 300 ms. Paa en travl runner kan den misse serverens
 * budget (CI paa 111dd349, Node 22, 9/12-2026: «Port N was opened ... has not connected yet» paa server B, og «profile-not-connected»
 * paa en ny partition; to proever mere fejlede i kaede efter den foerste). Proeverne her handler om batch, ikke om forbindelsens tid,
 * saa banen varmes op, som en agent goer efter serverens eget raad («try the command again in a moment»): hoejst tre forsoeg, og kun
 * paa de to svar. Ethvert andet svar gaar direkte videre til proevens tjek.
 */
const IKKE_FORBUNDET_ENDNU = /has not connected yet|"error": ?"profile-not-connected"/;
async function varmOp(kald, forsoeg = 3) {
  let svar;
  for (let i = 0; i < forsoeg; i++) {
    svar = await kald();
    if (!(svar.isError && IKKE_FORBUNDET_ENDNU.test(txt(svar)))) return svar;
  }
  return svar;
}

test('varmOp: proever igen kun paa «endnu ikke forbundet», hoejst tre gange, og giver alt andet videre straks', async () => {
  const raekke = (...svar) => { let n = 0; const f = async () => svar[Math.min(n++, svar.length - 1)]; f.n = () => n; return f; };
  const port = { isError: true, content: [{ type: 'text', text: 'Error: Port 19100 was opened 9 seconds ago, and the extension has not connected yet.' }] };
  const profil = { isError: true, content: [{ type: 'text', text: '{\n  "error": "profile-not-connected",\n  "sent": false\n}' }] };
  const anden = { isError: true, content: [{ type: 'text', text: '{\n  "error": "lane-busy"\n}' }] };
  const ok = { content: [{ type: 'text', text: '{"tabs":[{"id":1}]}' }] };
  let k = raekke(port, ok); assert.equal(await varmOp(k), ok); assert.equal(k.n(), 2);
  k = raekke(profil, profil, ok); assert.equal(await varmOp(k), ok); assert.equal(k.n(), 3);
  k = raekke(anden, ok); assert.equal(await varmOp(k), anden, 'et andet fejlsvar blev proevet igen'); assert.equal(k.n(), 1);
  k = raekke(port); assert.equal(await varmOp(k), port); assert.equal(k.n(), 3, 'flere end tre forsoeg');
});

test('server: et enkeltkald virker som foer (positiv kontrol af serveren og den falske udvidelse) - og varmer banen op', { timeout: 120000 }, async () => {
  extA.nulstil();
  const svar = await varmOp(() => A.kald('browser_list_tabs', {}));
  assert.equal(svar.isError, undefined, txt(svar));
  assert.equal(json(svar).tabs[0].id, 1);
  assert.deepEqual(extA.metoder(), ['list_tabs']);
  extB.nulstil();
  const b = await varmOp(() => B.kald('browser_list_tabs', {}));
  assert.equal(json(b).tabs[0].id, 1, 'serveren B (uden batch_safe) svarer ikke paa et enkeltkald');
});

test('server: uden batch_safe i hilsenen afviser serveren browser_batch med sent:false, og intet naar udvidelsen', { timeout: 60000 }, async () => {
  extB.nulstil();
  const svar = await B.kald('browser_batch', batch([['browser_navigate', { url: 'https://x.dk' }], ['browser_click', { selector: 'a' }]]));
  assert.equal(svar.isError, true);
  const j = json(svar);
  assert.equal(j.error, 'batch-not-supported');
  assert.equal(j.sent, false);
  assert.equal(j.extension_version, '1.34.0');
  assert.match(j.note, /does not report batch support/);
  assert.match(j.note, /Nothing was sent/);
  assert.deepEqual(extB.metoder(), [], 'et kommando naaede udvidelsen, selv om den ikke kan en batch');
  // Banen er ikke laast bagefter: et enkeltkald virker stadig.
  assert.equal(json(await B.kald('browser_list_tabs', {})).tabs[0].id, 1);
});

test('server: en batch uden en forbundet udvidelse afvises med sent:false efter ventetiden (ikke et hang)', { timeout: 60000 }, async () => {
  const baseC = await ledigtSpaend(5);
  const C = await startServer({ base: baseC, max: baseC + 4, env: { BROWSER_MCP_TEST_BATCH_CONNECT_MS: '1500' } });
  const t0 = Date.now();
  const svar = await C.kald('browser_batch', batch([['browser_list_tabs', {}]]));
  const j = json(svar);
  assert.equal(svar.isError, true);
  assert.equal(j.error, 'extension-not-connected');
  assert.equal(j.sent, false);
  assert.ok(Date.now() - t0 < 20000);
});

test('server: en gyldig batch koerer alle trin gennem den aegte indgang, med en KOPI af argumenterne, og svaret er linjer', { timeout: 60000 }, async () => {
  extA.nulstil();
  const svar = await A.kald('browser_batch', batch([
    ['browser_navigate', { url: 'https://x.dk/login' }], ['browser_fill', { selector: 'text=Email', value: 'hunter2-SECRET' }],
    ['browser_click', { selector: 'button:text(Go)' }], ['browser_wait', { selector: 'text=Velkommen' }], ['browser_get_page_content', {}],
  ]));
  const t = txt(svar);
  assert.equal(svar.isError, undefined, t);
  assert.deepEqual(extA.metoder(), ['navigate', 'fill', 'click', 'wait', 'get_page_content']);
  // get_page_content faar max_chars med (§6.12); resten er uroert, og partition sendes aldrig videre
  assert.equal(extA.sendt[4].params.max_chars, LAES_TEGN);
  assert.deepEqual(extA.sendt[1].params, { selector: 'text=Email', value: 'hunter2-SECRET' });
  assert.match(t, /^✓ 1 browser_navigate https:\/\/x\.dk\/login$/m);
  assert.match(t, /^✓ 2 browser_fill text=Email$/m);
  assert.match(t, /^✓ 5 browser_get_page_content$/m);
  assert.match(t, /"content": "Hej verden"/);
  assert.match(t, /^Steps 1-5 ran - do not resend them\.$/m);
  assert.ok(!t.includes('hunter2-SECRET'), 'fill-vaerdien staar i batch-svaret');
  // en agentens egen max_chars bevares
  extA.nulstil();
  await A.kald('browser_batch', batch([['browser_get_page_content', { max_chars: 500 }]]));
  assert.equal(extA.sendt[0].params.max_chars, 500);
});

test('server: validering - hver afvisning har sent:false, nævner trinnet, og INTET naar udvidelsen (heller ikke de gyldige trin foer det)', { timeout: 120000 }, async () => {
  const gyldig = ['browser_navigate', { url: 'https://x.dk' }];
  const tabel = [
    ['ukendt vaerktoej', [gyldig, ['browser_nope', {}]], 2, /unknown tool/],
    ['browser_ask_user', [gyldig, ['browser_ask_user', { message: 'hej' }]], 2, /cannot be a step/],
    ['browser_batch i en batch', [gyldig, ['browser_batch', { steps: [] }]], 2, /cannot contain a batch/],
    ['browser_solve_captcha', [gyldig, ['browser_solve_captcha', {}]], 2, /cannot be a step/],
    ['browser_partition', [gyldig, ['browser_partition', { action: 'new' }]], 2, /cannot be a step/],
    ['browser_extract_token', [gyldig, ['browser_extract_token', { provider: 'stripe' }]], 2, /cannot be a step/],
    ['handle_dialog wait:true', [gyldig, ['browser_handle_dialog', { action: 'accept', wait: true }], ['browser_click', { selector: 'a' }]], 2, /"wait": true/],
    ['manglende argument', [gyldig, ['browser_click', {}]], 2, /"selector" is required/],
    ['forkert type', [gyldig, ['browser_fill', { selector: 'a', value: 5 }]], 2, /"value" must be a string/],
    ['forkert enum', [gyldig, ['browser_wait', { selector: 'a', state: 'gone' }]], 2, /"state" must be one of/],
    ['partition i et trin', [gyldig, ['browser_click', { selector: 'a', partition: 'p1' }]], 2, /belongs at the top level/],
    ['for mange skaermbilleder', [gyldig, ['browser_screenshot', {}], ['browser_screenshot', {}], ['browser_screenshot', {}]], 4, /at most 2 screenshots/],
    ['skaermbilledsti udenfor', [gyldig, ['browser_screenshot', { path: '../uden.png' }]], 2, /outside|points/],
    ['skaermbilledsti gennem et link', [gyldig, ['browser_screenshot', { path: 'ud/x.png' }]], 2, /outside|points/],
    ['skaermbilledsti uden .png', [gyldig, ['browser_screenshot', { path: 'inde/x.txt' }]], 2, /must end in \.png/],
    ['pdf-sti udenfor', [gyldig, ['browser_pdf', { path: '../uden.pdf' }]], 2, /outside|points/],
    ['pdf uden sti', [gyldig, ['browser_pdf', {}]], 2, /"path" is required/],
    ['upload udenfor (files)', [gyldig, ['browser_upload_file', { selector: 'input', files: ['../hemmelig.txt'] }]], 2, /must be inside the working directory/],
    ['upload udenfor (alias file)', [gyldig, ['browser_upload_file', { file: 'ud/hemmelig.txt' }]], 2, /must be inside the working directory/],
    ['upload der ikke findes', [gyldig, ['browser_upload_file', { file: 'inde/findes-ikke.txt' }]], 2, /does not exist/],
    ['drop_file udenfor', [gyldig, ['browser_drop_file', { selector: 'd', file_path: '../hemmelig.txt' }]], 2, /must be inside the working directory/],
    ['frist laengere end budgettet', [gyldig, ['browser_extract_list', { selector: 'tr' }]], 2, /extract_list can take up to 180 s, more than the batch budget of 50 s; send it alone/],
    ['wait over budgettet', [gyldig, ['browser_wait', { selector: 'a', timeout: 60000 }]], 2, /browser_wait can take up to 65 s/],
    ['armering som sidste trin', [gyldig, ['browser_handle_dialog', { action: 'accept' }]], 2, /right after it/],
  ];
  for (const [navn, steps, trinNr, moenster] of tabel) {
    extA.nulstil();
    const svar = await A.kald('browser_batch', batch(steps));
    assert.equal(svar.isError, true, `${navn}: ikke afvist - ${txt(svar).slice(0, 200)}`);
    const j = json(svar);
    assert.equal(j.error, 'invalid-batch', navn);
    assert.equal(j.sent, false, navn);
    assert.ok(j.steps.some((f) => f.step === trinNr), `${navn}: trin ${trinNr} er ikke nævnt: ${JSON.stringify(j.steps)}`);
    assert.match(j.steps.flatMap((f) => f.problems).join(' | '), moenster, navn);
    assert.deepEqual(extA.metoder(), [], `${navn}: ${extA.metoder().join(', ')} naaede udvidelsen, selv om kaldet var afvist`);
  }
  // Selve kaldet: tomt, for langt, forkert budget og en partition, serveren ikke kender (sent:false, aldrig standardbanen).
  for (const [kald, m] of [[{ steps: [] }, /nothing to run/], [{ steps: Array.from({ length: 26 }, () => ({ tool: 'browser_list_tabs' })) }, /at most 25 steps/],
    [{ steps: [{ tool: 'browser_list_tabs' }], budget_ms: 999999 }, /"budget_ms" must be between/], [{ steps: [{ tool: 'browser_list_tabs' }], partition: 'p9' }, /partition-not-found/]]) {
    extA.nulstil();
    const svar = await A.kald('browser_batch', kald);
    assert.equal(svar.isError, true);
    assert.match(txt(svar).replace(/\\"/g, '"'), m);
    assert.equal(json(svar).sent, false);
    assert.deepEqual(extA.metoder(), []);
  }
  // Positiv kontrol: de samme tre vagter (sti, upload, frist) slipper en lovlig batch igennem og sender den.
  extA.nulstil();
  const lovlig = await A.kald('browser_batch', batch([gyldig, ['browser_upload_file', { file: 'inde/a.txt' }], ['browser_screenshot', { path: 'inde/sk.png' }], ['browser_wait', { selector: 'a', timeout: 20000 }]]));
  assert.equal(lovlig.isError, undefined, txt(lovlig));
  assert.deepEqual(extA.metoder(), ['navigate', 'upload_file', 'screenshot', 'wait']);
  assert.equal(extA.sendt[1].params.file, undefined, 'upload: aliasset er erstattet af de kanoniske stier');
  assert.match(extA.sendt[1].params.files[0], /inde[\\/]a\.txt$/);
});

test('server: stopsignaler - hvert svar stopper batchen, trinnet efter naar ALDRIG udvidelsen, og det stoppende svar staar uaendret til sidst', { timeout: 120000 }, async () => {
  const tabel = [
    ['paused-by-user', 'browser_click', { selector: 'a' }, { ok: false, error: 'paused-by-user', sent: false, note: 'stopped' }, 'paused-by-user'],
    ['stop-state-unreadable', 'browser_click', { selector: 'a' }, { ok: false, error: 'stop-state-unreadable', sent: false }, 'stop-state-unreadable'],
    ['session-changed', 'browser_navigate', { url: 'https://x.dk' }, { ok: false, error: 'session-changed', sent: false }, 'session-changed'],
    ['tab-closed', 'browser_navigate', { url: 'https://x.dk' }, { ok: false, error: 'tab-closed', sent: true }, 'tab-closed'],
    ['navigation-in-progress', 'browser_navigate', { url: 'https://x.dk' }, { ok: false, error: 'navigation-in-progress', sent: false }, 'navigation-in-progress'],
    ['page-changed', 'browser_click', { selector: 'a' }, { ok: false, error: 'page-changed', sent: false }, 'page-changed'],
    ['dialog_open', 'browser_click', { selector: 'a' }, { ok: false, landed: null, maybe_landed: true, dialog_open: { type: 'confirm', message: 'Sure?' }, note: 'A dialog opened' }, 'dialog_open'],
    ['captcha_detected', 'browser_navigate', { url: 'https://x.dk' }, { ok: true, title: 'T', url: 'u', captcha_detected: 'recaptcha', hint: 'CAPTCHA detected' }, 'captcha_detected'],
    ['fill unchanged', 'browser_fill', { selector: 'a', value: 'v' }, { ok: true, method: 'debugger', unchanged: true, actual: 'v' }, 'unchanged'],
    ['fill differs', 'browser_fill', { selector: 'a', value: 'v' }, { ok: true, method: 'debugger', differs: true, actual: 'andet' }, 'differs'],
    ['ok:false med fejlkode', 'browser_click', { selector: 'a' }, { ok: false, error: 'Element not found: a' }, 'Element not found: a'],
    ['wait found:false', 'browser_wait', { selector: 'a' }, { found: false }, 'not-confirmed'],
    ['select_frame error', 'browser_select_frame', { frame_index: 3 }, { error: 'Frame 3 not found. Available: 1 frames' }, 'Frame 3 not found. Available: 1 frames'],
    ['upload found:false', 'browser_upload_file', { file: 'inde/a.txt' }, { found: false, error: 'File input not found: input' }, 'File input not found: input'],
    ['upload differs', 'browser_upload_file', { file: 'inde/a.txt' }, { ok: true, attached: [], differs: true }, 'differs'],
    ['ulaeseligt svar', 'browser_click', { selector: 'a' }, 'banan', 'unreadable-answer'],
  ];
  for (const [navn, tool, args, svarFraUdvidelsen, kode] of tabel) {
    extA.nulstil();
    extA.handlers[tool.replace('browser_', '')] = () => svarFraUdvidelsen;
    const svar = await A.kald('browser_batch', batch([[tool, args], ['browser_press_key', { key: 'Enter' }], ['browser_get_page_content', {}]]));
    const t = txt(svar);
    assert.equal(svar.isError, true, `${navn}: ${t.slice(0, 300)}`);
    assert.deepEqual(extA.metoder(), [tool.replace('browser_', '')], `${navn}: trinnet efter stopsignalet naaede udvidelsen (${extA.metoder().join(', ')})`);
    assert.ok(t.includes(`✗ 1 ${tool}`) && t.includes(` - ${kode}`), `${navn}: linjen mangler: ${t.slice(0, 300)}`);
    if (svarFraUdvidelsen && svarFraUdvidelsen.sent === false) {
      // F2: et svar med sent:false naaede aldrig siden - trin 1 er IKKE koert, og resten starter ved trin 1
      assert.match(t, /^No steps ran\.$/m, navn);
      assert.ok(!/ran - do not resend/.test(t), `${navn}: siger, at trin 1 er koert: ${t.slice(0, 400)}`);
      assert.ok(t.split('\n').includes(`Steps 1-3 not run (step 1 answered ${kode} and sent nothing).`), `${navn}: ${t.slice(0, 500)}`);
    } else {
      assert.match(t, /^Steps 1-1 ran - do not resend them\.$/m, navn);
      assert.match(t, /^Steps 2-3 not run \(step 1 stopped the batch/m, navn);
    }
    // det stoppende svar staar sidst; kun fill's vaerdi-felter (value, actual, expected) er skjult (F4), alt andet uaendret
    const sidste = svar.content.at(-1).text;
    const forventet = tool === 'browser_fill' && 'actual' in svarFraUdvidelsen ? { ...svarFraUdvidelsen, actual: SKJULT } : svarFraUdvidelsen;
    assert.equal(sidste, JSON.stringify(forventet), `${navn}: det stoppende svar er ikke uaendret`);   // packed: the same JSON without indentation
    assert.equal(svar.content.at(-2).text, tool === 'browser_fill' ? `Full answer of step 1 (${tool}), with the values you sent hidden:` : `Full answer of step 1 (${tool}), unchanged:`, navn);
  }
  // Positiv kontrol: samme tre trin med normale svar koerer alle (ellers beviser ovenstaaende intet om stopreglerne).
  extA.nulstil();
  const fint = await A.kald('browser_batch', batch([['browser_click', { selector: 'a' }], ['browser_press_key', { key: 'Enter' }], ['browser_get_page_content', {}]]));
  assert.equal(fint.isError, undefined, txt(fint));
  assert.deepEqual(extA.metoder(), ['click', 'press_key', 'get_page_content']);
});

test('server: maybe_landed - kun laesninger koerer bagefter, handlingen efter dem naar ikke udvidelsen, og isError er sat', { timeout: 60000 }, async () => {
  extA.nulstil();
  extA.handlers.click = () => ({ ok: false, landed: null, maybe_landed: true, method: 'debugger', note: 'The click was sent, but its effect could not be confirmed.' });
  const svar = await A.kald('browser_batch', batch([
    ['browser_click', { selector: 'button:text(Pay)' }], ['browser_wait', { selector: 'text=Thanks' }], ['browser_get_page_content', {}],
    ['browser_click', { selector: 'button:text(Pay)' }], ['browser_get_page_content', {}],
  ]));
  const t = txt(svar);
  assert.equal(svar.isError, true);
  assert.deepEqual(extA.metoder(), ['click', 'wait', 'get_page_content'], 'handlingen efter laesningerne naaede udvidelsen');
  assert.match(t, /^✗ 1 browser_click button:text\(Pay\) - maybe_landed$/m);
  assert.match(t, /^✓ 2 browser_wait text=Thanks$/m);
  assert.match(t, /^✓ 3 browser_get_page_content$/m);
  assert.match(t, /^Steps 1-3 ran - do not resend them\.$/m);
  assert.match(t, /^Steps 4-5 not run \(step 1 answered maybe_landed: whether it took effect is not proven, so only reading steps may follow it, and step 4 is an action\)\.$/m);
  assert.match(svar.content.at(-1).text, /could not be confirmed/, 'det usikre svars fulde indhold staar til sidst');
  // en handling lige efter maybe_landed: den koerer ikke
  extA.nulstil();
  extA.handlers.click = () => ({ ok: false, landed: null, maybe_landed: true, note: 'x' });
  const to = await A.kald('browser_batch', batch([['browser_click', { selector: 'a' }], ['browser_fill', { selector: 'b', value: 'v' }]]));
  assert.deepEqual(extA.metoder(), ['click']);
  assert.equal(to.isError, true);
});

test('server: get_new_tab afslutter batchen uden at vaere en fejl', { timeout: 60000 }, async () => {
  extA.nulstil();
  const svar = await A.kald('browser_batch', batch([['browser_click', { selector: 'a[target=_blank]' }], ['browser_get_new_tab', {}], ['browser_click', { selector: 'b' }]]));
  assert.deepEqual(extA.metoder(), ['click', 'get_new_tab']);
  assert.equal(svar.isError, undefined, txt(svar));
  assert.match(txt(svar), /^Steps 3-3 not run \(browser_get_new_tab ends a batch/m);
});

test('server: budgettet stopper FOER et trin, der ikke kan naa sin frist - aldrig midt i et', { timeout: 60000 }, async () => {
  extA.nulstil();
  extA.handlers.click = async () => { await vent(1500); return { ok: true, landed: true }; };
  // serverens kaldfrist er 2,5 s her; 3 s budget rummer det foerste trin, men efter 1,5 s er der kun 1,5 s tilbage.
  const svar = await A.kald('browser_batch', batch([['browser_click', { selector: 'a' }], ['browser_click', { selector: 'b' }], ['browser_click', { selector: 'c' }]], { budget_ms: 3000 }));
  assert.deepEqual(extA.metoder(), ['click']);
  assert.match(txt(svar), /^Steps 2-3 not run \(the time budget of 3 s is used \(step 2 can take up to 2\.5 s\)\)\.$/m);
  assert.equal(svar.isError, undefined, 'et udloebet budget er ikke en fejl i et trin');
});

test('server: banelaas - et andet kald paa banen svarer lane-busy (sent:false) imens en batch koerer, og banen er fri bagefter', { timeout: 60000 }, async () => {
  extA.nulstil();
  extA.handlers.wait = async () => { await vent(1200); return { found: true }; };
  const lang = A.kald('browser_batch', batch([['browser_wait', { selector: 'a' }], ['browser_click', { selector: 'b' }]]));
  await vent(300);
  const enkelt = await A.kald('browser_list_tabs', {});
  assert.equal(enkelt.isError, true);
  assert.equal(json(enkelt).error, 'lane-busy');
  assert.equal(json(enkelt).sent, false);
  const toende = await A.kald('browser_batch', batch([['browser_list_tabs', {}]]));
  assert.equal(json(toende).error, 'lane-busy', 'en anden batch paa samme bane blev ikke afvist');
  const fra = await lang;
  assert.equal(fra.isError, undefined, txt(fra));
  assert.deepEqual(extA.metoder(), ['wait', 'click'], 'lane-busy-kaldene naaede udvidelsen');
  extA.nulstil();
  assert.equal(json(await A.kald('browser_list_tabs', {})).tabs[0].id, 1, 'banen blev ikke frigivet efter batchen');
  assert.deepEqual(extA.metoder(), ['list_tabs']);
});

test('server: klienten opgiver kaldet midt i batchen - ingen flere trin, og naeste svar paa banen foeres af «previous batch ran steps 1-k» (én gang)', { timeout: 60000 }, async () => {
  extA.nulstil();
  extA.handlers.navigate = async () => { await vent(900); return { ok: true, title: 'T', url: 'https://x.dk/' }; };
  const lang = A.kald('browser_batch', batch([['browser_navigate', { url: 'https://x.dk' }], ['browser_click', { selector: 'a' }], ['browser_click', { selector: 'b' }]]), 15000);
  lang.catch(() => {});
  await vent(300);
  A.annuller(lang.id);
  await vent(1600);   // navigate svarer efter 900 ms; serveren ser afbrydelsen foer trin 2
  assert.deepEqual(extA.metoder(), ['navigate'], 'et trin efter afbrydelsen naaede udvidelsen');
  const naeste = await A.kald('browser_list_tabs', {});
  assert.equal(naeste.isError, undefined, txt(naeste));
  assert.match(naeste.content[0].text, /^The previous batch on this lane ran steps 1-1 of 3; its answer did not reach you - do not resend them\./);
  assert.ok(naeste.content.some((c) => c.type === 'text' && /✓ 1 browser_navigate https:\/\/x\.dk/.test(c.text)), 'det gemte svar følger ikke med');
  assert.ok(naeste.content.some((c) => c.type === 'text' && /Steps 2-3 not run \(the client cancelled the call\)/.test(c.text)));
  assert.equal(json({ content: [naeste.content.find((c) => c.text.includes('"tabs"'))] }).tabs[0].id, 1, 'selve svaret er med');
  const igen = await A.kald('browser_list_tabs', {});
  assert.ok(!txt(igen).includes('previous batch'), 'noten blev vist to gange');
});

test('server: skifter udvidelsens forbindelse paa banen midt i batchen, stopper batchen foer det naeste trin', { timeout: 60000 }, async () => {
  extA.nulstil();
  // Trin 1 tager 1,5 s. Imens forbinder en ANDEN forbindelse fra samme installation: banen har to forbindelser til den, og
  // activeConnection svarer ikke laengere med den, batchen startede med (laasen siger, at det ikke kan afgoeres hvilken).
  extA.handlers.click = async () => { await vent(1500); return { ok: true, landed: true }; };
  const lang = A.kald('browser_batch', batch([['browser_click', { selector: 'a' }], ['browser_click', { selector: 'b' }], ['browser_press_key', { key: 'Enter' }]]));
  await vent(300);
  const kopi = falskUdvidelse(...extA.spaend, { batchSafe: true, instance: '0123456789abcdef' });
  try {
    const svar = await lang;
    assert.deepEqual(extA.metoder(), ['click'], 'et trin efter skiftet naaede udvidelsen');
    assert.equal(svar.isError, true);
    assert.match(txt(svar), /^Steps 2-3 not run \(the extension connection on this lane is no longer the one the batch started with/m);
    assert.match(txt(svar), /^Steps 1-1 ran - do not resend them\.$/m);
  } finally {
    kopi.afbryd();
  }
  // Kopien er vaek, banen er den samme igen, og den naeste batch koerer (positiv kontrol).
  await vent(500);
  extA.nulstil();
  const igen = await A.kald('browser_batch', batch([['browser_click', { selector: 'a' }], ['browser_press_key', { key: 'Enter' }]]));
  assert.equal(igen.isError, undefined, txt(igen));
  assert.deepEqual(extA.metoder(), ['click', 'press_key']);
});

test('server: partition - trinnene gaar til batchens EGEN bane (aldrig standardbanen), og banelaasen gaelder kun den bane', { timeout: 150000 }, async () => {
  extA.nulstil();
  assert.ok(extA.port, 'standardbanens forbindelse kender ikke sin port');
  // Partitionens udvidelse er samme installation (samme instans) paa partitionens egen port - som den rigtige udvidelse.
  const extP = falskUdvidelse(...extA.spaend, { batchSafe: true, instance: '0123456789abcdef', udenPort: [extA.port] });
  try {
    const ny = await A.kald('browser_partition', { action: 'new' });
    assert.equal(ny.isError, undefined, txt(ny));
    const id = json(ny).partition;
    assert.match(id, /^p\d+$/);
    // Partitionens port aabnes ved dens foerste kald; varm den op, saa batchen nedenfor maaler banen og ikke forbindelsens tid.
    const varm = await varmOp(() => A.kald('browser_list_tabs', { partition: id }));
    assert.equal(varm.isError, undefined, txt(varm));
    extA.nulstil(); extP.nulstil();
    const svar = await A.kald('browser_batch', batch([['browser_navigate', { url: 'https://x.dk/p' }], ['browser_click', { selector: 'a' }]], { partition: id }));
    assert.equal(svar.isError, undefined, txt(svar));
    assert.deepEqual(extP.metoder(), ['navigate', 'click'], 'trinnene naaede ikke partitionens udvidelse');
    assert.deepEqual(extA.metoder(), [], 'et trin i en partitions batch landede paa standardbanen');
    assert.ok(extP.sendt.every((k) => k.params.partition === undefined), 'partition blev sendt videre til udvidelsen');
    // Laasen er pr. bane: imens en batch koerer paa partitionen, er standardbanen fri, og partitionen er optaget.
    extA.nulstil(); extP.nulstil();
    extP.handlers.wait = async () => { await vent(1200); return { found: true }; };
    const lang = A.kald('browser_batch', batch([['browser_wait', { selector: 'a' }], ['browser_click', { selector: 'b' }]], { partition: id }));
    await vent(300);
    const paaStandard = await A.kald('browser_list_tabs', {});
    assert.equal(paaStandard.isError, undefined, 'standardbanen blev laast af en batch paa en partition');
    const paaPartition = await A.kald('browser_list_tabs', { partition: id });
    assert.equal(json(paaPartition).error, 'lane-busy');
    assert.equal((await lang).isError, undefined);
    assert.deepEqual(extP.metoder(), ['wait', 'click']);
    assert.deepEqual(extA.metoder(), ['list_tabs'], 'kun standardbanens eget kald naaede standardbanens udvidelse');
    await A.kald('browser_partition', { action: 'close', partition: id });
  } finally {
    extP.afbryd();
  }
});

test('server: batchens svar gaar gennem medForbindelsesNote ÉN gang - en advarsel om dobbelt forbindelse staar i svaret, ikke tabt i et trin', { timeout: 90000 }, async () => {
  const baseD = await ledigtSpaend(5);
  const D = await startServer({ base: baseD, max: baseD + 4 });
  const e1 = falskUdvidelse(baseD, baseD + 4);
  // Foerste kald binder porten; kun e1 er forbundet, saa der er endnu ingen advarsel at bruge op. Saa kommer en anden forbindelse
  // fra SAMME udvidelse, og advarslen om det er ny - den maa staa i batchens svar, ikke tabe i et trins svar.
  await D.kald('browser_list_tabs', {});
  const e2 = falskUdvidelse(baseD, baseD + 4);
  for (let i = 0; i < 40 && !(e1.ws && e2.ws); i++) await vent(250);
  assert.ok(e1.ws && e2.ws, 'begge forbindelser skal vaere oppe');
  const svar = await D.kald('browser_batch', batch([['browser_click', { selector: 'a' }], ['browser_press_key', { key: 'Enter' }]]));
  const advarsler = svar.content.filter((c) => c.type === 'text' && c.text.includes('⚠️'));
  assert.equal(svar.isError, undefined, txt(svar));
  assert.equal(advarsler.length, 1, `advarslen staar ${advarsler.length} gange: ${txt(svar).slice(0, 500)}`);
  assert.match(advarsler[0].text, /same extension/);
  assert.match(txt(svar), /^Steps 1-2 ran - do not resend them\.$/m);
});

test('server: en laesning over 10.000 tegn klippes, og to skaermbilleder bevares som billeder', { timeout: 60000 }, async () => {
  extA.nulstil();
  extA.handlers.get_page_content = (p) => ({ content: 'ABCDEFGHIJ'.repeat(5000).slice(0, p.max_chars || 30000), url: 'https://x.dk/', title: 'Stor', afkortet: true, tegn_i_alt: 50000, note: 'The page is 50000 characters.' });
  const svar = await A.kald('browser_batch', batch([['browser_get_page_content', {}], ['browser_screenshot', {}], ['browser_screenshot', {}]]));
  assert.equal(svar.isError, undefined, txt(svar));
  assert.equal(svar.content.filter((c) => c.type === 'image').length, 2);
  const tekst = svar.content.find((c) => c.type === 'text' && c.text.includes('"afkortet"')).text;
  assert.ok(tekst.length < LAES_TEGN + 1500, `${tekst.length} tegn`);
  assert.match(tekst, /"tegn_i_alt": 50000/);
});

test('server (review F1): framework_did_not_hear stopper haardt, verificeret:false og cleared_by_page lader kun laesninger koere - en tom formular sendes aldrig', { timeout: 60000 }, async () => {
  // Positiv kontrol: et almindeligt fill efterfulgt af Submit koerer begge (ellers beviser det, der kommer, intet).
  extA.nulstil();
  const fint = await A.kald('browser_batch', batch([['browser_fill', { selector: '#email', value: 'ib@example.com' }], ['browser_click', { selector: 'button:text(Submit)' }]]));
  assert.equal(fint.isError, undefined, txt(fint));
  assert.deepEqual(extA.metoder(), ['fill', 'click']);

  // Haardt stop: feltet viser teksten, men sidens egen tilstand har ikke hoert den. Submit maa ikke naa udvidelsen.
  extA.nulstil();
  extA.handlers.fill = (p) => ({ ok: true, method: 'debugger', value: p.value, actual: p.value, framework_did_not_hear: true,
    note: 'The field SHOWS the right text, but the page\'s own state has not heard it: React\'s value tracker is still on the old value.' });
  const hoert = await A.kald('browser_batch', batch([['browser_fill', { selector: '#email', value: 'ib@example.com' }], ['browser_click', { selector: 'button:text(Submit)' }]]));
  const th = txt(hoert);
  assert.equal(hoert.isError, true, th);
  assert.deepEqual(extA.metoder(), ['fill'], 'Submit blev klikket paa en formular, hvor sidens egen tilstand er tom');
  assert.match(th, /^✗ 1 browser_fill #email - framework_did_not_hear$/m);
  assert.match(th, /^Steps 1-1 ran - do not resend them\.$/m);
  assert.match(th, /^Steps 2-2 not run \(step 1 stopped the batch \(framework_did_not_hear\)\)\.$/m);
  assert.match(th, /has not heard it/, 'det stoppende svars note staar med');

  // Usikkert: fill-reservevejen kunne ikke laese feltet bagefter. Kun laesninger maa koere efter det, og handlingen efter dem naar ikke frem.
  extA.nulstil();
  extA.handlers.fill = (p) => ({ ok: true, method: 'fallback', value: p.value, verificeret: false });
  const ulaest = await A.kald('browser_batch', batch([['browser_fill', { selector: '#email', value: 'ib@example.com' }], ['browser_wait', { selector: 'text=Hej' }],
    ['browser_click', { selector: 'button:text(Submit)' }]]));
  const tu = txt(ulaest);
  assert.equal(ulaest.isError, true, tu);
  assert.deepEqual(extA.metoder(), ['fill', 'wait'], 'handlingen efter et ulaest fill naaede udvidelsen');
  assert.match(tu, /^✗ 1 browser_fill #email - unverified$/m);
  assert.match(tu, /^✓ 2 browser_wait text=Hej$/m);
  assert.match(tu, /^Steps 3-3 not run \(step 1 answered unverified: whether it took effect is not proven, so only reading steps may follow it, and step 3 is an action\)\.$/m);

  // Usikkert: siden tomte filfeltet, efter den havde laest filen (beholdt eller afvist?).
  extA.nulstil();
  extA.handlers.upload_file = () => ({ ok: true, seen_in_field: ['a.txt'], cleared_by_page: true, note: 'The page has since emptied the field.' });
  const ryddet = await A.kald('browser_batch', batch([['browser_upload_file', { file: 'inde/a.txt' }], ['browser_get_page_content', {}], ['browser_click', { selector: 'button:text(Post)' }]]));
  assert.equal(ryddet.isError, true, txt(ryddet));
  assert.deepEqual(extA.metoder(), ['upload_file', 'get_page_content']);
  assert.match(txt(ryddet), /^✗ 1 browser_upload_file - cleared_by_page$/m);
});

test('server (review F2): et stoppende trin med sent:false koerte aldrig - «ran» taeller det ikke, «not run» begynder ved det, og dets linje og svar bliver', { timeout: 60000 }, async () => {
  extA.nulstil();
  const hel = { ok: false, error: 'navigation-in-progress', sent: false, note: 'A navigation is under way on this tab.' };
  extA.handlers.navigate = () => hel;
  const svar = await A.kald('browser_batch', batch([['browser_click', { selector: 'a' }], ['browser_navigate', { url: 'https://x.dk/2' }], ['browser_click', { selector: 'b' }]]));
  const t = txt(svar);
  assert.equal(svar.isError, true, t);
  assert.deepEqual(extA.metoder(), ['click', 'navigate']);
  assert.match(t, /^Steps 1-1 ran - do not resend them\.$/m, 'trin 2 blev aldrig sendt, men staar som koert');
  assert.match(t, /^Steps 2-3 not run \(step 2 answered navigation-in-progress and sent nothing\)\.$/m);
  assert.match(t, /^✗ 2 browser_navigate https:\/\/x\.dk\/2 - navigation-in-progress$/m, 'linjen for trinnet staar stadig');
  assert.equal(svar.content.at(-1).text, JSON.stringify(hel), 'det fulde svar staar stadig til sidst');
  // sent:true og sent:'unknown' er sendt: de taeller som koert (der er intet bevis for, at de ikke naaede siden)
  for (const sendt of [true, 'unknown']) {
    extA.nulstil();
    extA.handlers.navigate = () => ({ ok: false, error: 'tab-closed', sent: sendt });
    const x = txt(await A.kald('browser_batch', batch([['browser_click', { selector: 'a' }], ['browser_navigate', { url: 'https://x.dk/2' }], ['browser_click', { selector: 'b' }]])));
    assert.match(x, /^Steps 1-2 ran - do not resend them\.$/m, String(sendt));
    assert.match(x, /^Steps 3-3 not run \(step 2 stopped the batch \(tab-closed\)\)\.$/m, String(sendt));
  }
  // Afbrudt af klienten, mens et trin med sent:false svarer: noten siger, at intet koerte
  extA.nulstil();
  extA.handlers.navigate = () => ({ ok: false, error: 'paused-by-user', sent: false });
  await opgivBatch(A, extA, [['browser_navigate', { url: 'https://x.dk/3' }], ['browser_click', { selector: 'a' }]]);
  const note = await naesteSvarPaaBanen(A);
  assert.match(note.content[0].text, /^The previous batch on this lane ran no steps; its answer did not reach you\./);
  assert.ok(txt(note).split('\n').includes('Steps 1-2 not run (step 1 answered paused-by-user and sent nothing).'));
});

test('server (review F3): to opgivne batches efter hinanden - begge noter foeres foran det naeste svar, aeldste foerst, og kun én gang', { timeout: 90000 }, async () => {
  extA.nulstil();
  await opgivBatch(A, extA, [['browser_navigate', { url: 'https://x.dk/foerste' }], ['browser_click', { selector: 'a' }]]);
  await opgivBatch(A, extA, [['browser_navigate', { url: 'https://x.dk/anden' }], ['browser_click', { selector: 'a' }], ['browser_click', { selector: 'b' }]]);
  const naeste = await naesteSvarPaaBanen(A);
  const tekster = naeste.content.filter((c) => c.type === 'text').map((c) => c.text);
  const foerste = tekster.findIndex((x) => /ran steps 1-1 of 2; its answer did not reach you/.test(x));
  const anden = tekster.findIndex((x) => /ran steps 1-1 of 3; its answer did not reach you/.test(x));
  assert.ok(foerste >= 0, `den foerste batchs note er tabt: ${tekster.map((x) => x.slice(0, 80)).join(' | ')}`);
  assert.ok(anden > foerste, 'den anden batchs note skal staa efter den foerstes (aeldste foerst)');
  assert.ok(tekster.some((x) => /✓ 1 browser_navigate https:\/\/x\.dk\/foerste/.test(x)) && tekster.some((x) => /✓ 1 browser_navigate https:\/\/x\.dk\/anden/.test(x)), 'begge batches svar skal med');
  assert.ok(tekster.some((x) => x.includes('"tabs"')), 'selve svaret er med');
  assert.ok(!txt(await A.kald('browser_list_tabs', {})).includes('previous batch'), 'noterne blev vist to gange');
});

test('server (review F3): kun et kald, der har fundet sin bane og er et banekald, bruger noten - about, feedback, partition og en ukendt partition lader den vente', { timeout: 90000 }, async () => {
  extA.nulstil();
  await opgivBatch(A, extA, [['browser_navigate', { url: 'https://x.dk/opgivet' }], ['browser_click', { selector: 'a' }]]);
  const uden = [
    ['browser_about', {}],
    ['browser_provide_feedback', { what_happened: 'a probe in the test suite' }],
    ['browser_partition', { action: 'close', partition: 'p9' }],
    ['browser_list_tabs', { partition: 'p9' }],
    ['browser_nonexistent_tool', {}],   // review 2 R4: et ukendt vaerktoejsnavn er ikke et banekald
  ];
  for (const [tool, args] of uden) {
    const svar = await A.kald(tool, args);
    assert.ok(!txt(svar).includes('previous batch'), `${tool} brugte noten, selv om det ikke har foert sin bane: ${txt(svar).slice(0, 200)}`);
  }
  assert.match(txt(await A.kald('browser_list_tabs', { partition: 'p9' })), /partition-not-found/, 'positiv kontrol: den ukendte partition afvises stadig');
  // Noten ventede hele tiden: det naeste kald paa banen faar den, og kun det.
  const lane = await A.kald('browser_list_tabs', {});
  assert.match(lane.content[0].text, /^The previous batch on this lane ran steps 1-1 of 2;/, 'noten gik tabt hos et kald, der ikke bruger banen');
  assert.ok(!txt(await A.kald('browser_list_tabs', {})).includes('previous batch'), 'noten blev vist to gange');
});

test('server (review F4): de vaerdier, agenten selv sendte, staar ikke i trinlinjerne, ikke i det stoppende svar og ikke i den note, der gemmes - men en laesning viser, hvad siden viser', { timeout: 90000 }, async () => {
  const hemmelig = 'hunter2-SECRET-9';
  // Kodeord, der blev klippet af maxlength: actual er et PRAEFIKS af det, agenten sendte. Felterne skjules, ogsaa hvor teksten ikke lader sig matche.
  const differs = (p) => ({ ok: true, method: 'debugger', differs: true, value: p.value.slice(0, 11), actual: p.value.slice(0, 11), expected: p.value,
    note: `The field contains something other than what was typed (${p.value}). The page has probably formatted the value.` });
  extA.nulstil();
  extA.handlers.fill = differs;
  const svar = await A.kald('browser_batch', batch([['browser_fill', { selector: '#pw', value: hemmelig }], ['browser_click', { selector: 'a' }]]));
  const t = txt(svar);
  assert.equal(svar.isError, true, t);
  assert.deepEqual(extA.metoder(), ['fill']);
  assert.ok(!t.includes('hunter2'), `en sendt vaerdi (eller dens begyndelse) staar i svaret: ${t.slice(0, 600)}`);
  assert.match(t, /^✗ 1 browser_fill #pw - differs$/m);
  const j = JSON.parse(svar.content.at(-1).text);
  assert.deepEqual([j.value, j.actual, j.expected], [SKJULT, SKJULT, SKJULT]);
  assert.deepEqual([j.ok, j.differs, j.method], [true, true, 'debugger'], 'resten af det stoppende svar er uroert');
  assert.match(j.note, /^The field contains something other than what was typed \(\[value you sent\]\)\./);
  assert.equal(svar.content.at(-2).text, 'Full answer of step 1 (browser_fill), with the values you sent hidden:');

  // En laesning skjules ALDRIG: en side, der viser en tekst, der ligner vaerdien, viser den.
  extA.nulstil();
  extA.handlers.get_page_content = () => ({ content: `Du skrev ${hemmelig}`, url: 'https://x.dk/', title: 'Side' });
  const laes = await A.kald('browser_batch', batch([['browser_fill', { selector: '#pw', value: hemmelig }], ['browser_get_page_content', {}]]));
  const tl = txt(laes);
  assert.equal(laes.isError, undefined, tl);
  assert.ok(tl.includes(`Du skrev ${hemmelig}`), 'et laesetrins tekst blev roert');
  assert.match(tl, /^✓ 1 browser_fill #pw$/m);
  assert.equal(tl.split(hemmelig).length - 1, 1, 'vaerdien staar kun i det, siden viste');

  // Hvert vaerktoej, der skriver eller saetter en vaerdi: den staar hverken i linjen, i svaret eller i fejlkoden. (Svaret er ellers uroert.)
  const tabel = [
    ['browser_set_combobox', { selector: 'c', value: hemmelig }, { ok: false, error: 'no-match-found', results: [{ value: hemmelig, ok: false, error: 'no-match-found' }], note: `Nothing for ${hemmelig}.` }],
    ['browser_set_combobox', { selector: 'c', values: [hemmelig, 'Aarhus'], multi: true }, { ok: false, results: [{ value: 'Aarhus', ok: false }], note: `Not ${hemmelig}` }],
    ['browser_select_option', { selector: 's', option: hemmelig }, { ok: false, type: 'native_select', landed: false, error: `The selection was rolled back: set "${hemmelig}", the field is on "x" and nothing else changed.` }],
    ['browser_select_option', { selector: 's', label: hemmelig }, { ok: false, error: `No option matched: ${hemmelig}`, available: [hemmelig, 'Other'] }],
    ['browser_set_date', { selector: 'd', date: '2026-12-24' }, { ok: false, error: 'all-paths-failed', current_value: '2026-12-24', value_before: '', tried: [{ path: 'native', value: '2026-12-24' }] }],
    ['browser_set_local_storage', { key: 'k', value: hemmelig }, { ok: false, error: 'storage-refused', value: hemmelig, note: `Could not store ${hemmelig}` }],
    ['browser_set_cookies', { cookies: [{ name: 'n', value: hemmelig, domain: 'x.dk' }] }, { results: [{ ok: false, name: 'n', error: `bad ${hemmelig}` }] }],
    ['browser_set_cookies', { name: 'n', value: hemmelig, domain: 'x.dk' }, { results: [{ ok: false, name: 'n', error: `bad ${hemmelig}` }] }],
  ];
  for (const [tool, args, svarFraUdvidelsen] of tabel) {
    extA.nulstil();
    extA.handlers[tool.replace('browser_', '')] = () => svarFraUdvidelsen;
    const r = await A.kald('browser_batch', batch([[tool, args], ['browser_click', { selector: 'a' }]]));
    const tx = txt(r);
    const hvad = `${tool} ${JSON.stringify(args)}`;
    assert.equal(r.isError, true, `${hvad}: ${tx.slice(0, 300)}`);
    assert.deepEqual(extA.metoder(), [tool.replace('browser_', '')], hvad);
    const raa = args.cookies?.[0]?.value || args.value || args.option || args.label || args.date;
    assert.ok(!tx.includes(raa) && !tx.includes('hunter2'), `${hvad}: en sendt vaerdi staar i svaret: ${tx.slice(0, 700)}`);
    assert.ok(tx.includes(`Full answer of step 1 (${tool}), with the values you sent hidden:`), hvad);
  }
  // Prompt-teksten i en dialog er ogsaa en sendt vaerdi
  extA.nulstil();
  extA.handlers.handle_dialog = () => ({ ok: false, error: 'dialog-unconfirmed', note: `The prompt answer ${hemmelig} was not confirmed` });
  const dialog = txt(await A.kald('browser_batch', batch([['browser_handle_dialog', { action: 'accept', text: hemmelig }], ['browser_click', { selector: 'open' }]])));
  assert.ok(dialog.includes('dialog-unconfirmed') && !dialog.includes(hemmelig), dialog.slice(0, 500));
  // Et trin, der ikke baerer vaerdier (et klik), faar sit svar uaendret, ogsaa et felt, der hedder actual
  extA.nulstil();
  const klik = { ok: false, error: 'covered', actual: 'staar-der', value: 'og-der' };
  extA.handlers.click = () => klik;
  const k = await A.kald('browser_batch', batch([['browser_click', { selector: 'a' }]]));
  assert.equal(k.content.at(-1).text, JSON.stringify(klik));
  assert.equal(k.content.at(-2).text, 'Full answer of step 1 (browser_click), unchanged:');

  // Den note, der gemmes, naar klienten opgiver kaldet, er uden de sendte vaerdier
  extA.nulstil();
  extA.handlers.fill = differs;
  await opgivBatch(A, extA, [['browser_fill', { selector: '#pw', value: hemmelig }], ['browser_click', { selector: 'a' }]]);
  const note = await naesteSvarPaaBanen(A);
  const tn = txt(note);
  assert.match(note.content[0].text, /^The previous batch on this lane ran steps 1-1 of 2;/, tn.slice(0, 300));
  assert.ok(tn.includes('Full answer of step 1 (browser_fill), with the values you sent hidden:'), tn.slice(0, 500));
  assert.ok(!tn.includes('hunter2'), `den gemte note har en sendt vaerdi: ${tn.slice(0, 700)}`);
});

test('server (review F5): banelaasen virker begge veje - en batch afvises med lane-busy, mens et enkeltkald koerer, og taelleren laekker ikke paa nogen udgang', { timeout: 90000 }, async () => {
  extA.nulstil();
  let slip; const holdt = new Promise((ok2) => { slip = ok2; });
  extA.handlers.wait = async () => { await holdt; return { found: true }; };
  const enkelt = A.kald('browser_wait', { selector: 'a' }, 30000);
  await ventPaa(() => extA.metoder().includes('wait'), 'enkeltkaldet hos udvidelsen');
  const afvist = await A.kald('browser_batch', batch([['browser_click', { selector: 'a' }], ['browser_click', { selector: 'b' }]]));
  assert.equal(afvist.isError, true, txt(afvist));
  const j = json(afvist);
  assert.equal(j.error, 'lane-busy');
  assert.equal(j.sent, false);
  assert.match(j.note, /A single call is still running on this lane/);
  assert.deepEqual(extA.metoder(), ['wait'], 'batchens trin koerte midt i et enkeltkald');
  // Et andet enkeltkald er ikke spaerret af det foerste (laasen er kun for batches); og en anden bane er fri
  slip();
  assert.equal(json(await enkelt).found, true);
  // Banen er fri bagefter: batchen koerer (positiv kontrol)
  extA.nulstil();
  const fri = await A.kald('browser_batch', batch([['browser_click', { selector: 'a' }], ['browser_click', { selector: 'b' }]]));
  assert.equal(fri.isError, undefined, txt(fri));
  assert.deepEqual(extA.metoder(), ['click', 'click']);

  // Taelleren laekker ikke: et enkeltkald, der fejler hos udvidelsen, og et, der rammer serverens egen frist, taelles ned igen
  extA.nulstil();
  extA.handlers.click = () => { throw new Error('boom'); };
  const fejlet = await A.kald('browser_click', { selector: 'a' });
  assert.equal(fejlet.isError, true);
  extA.handlers.click = () => new Promise(() => {});   // svarer aldrig: serverens frist (2,5 s her) afgoer
  const udloebet = await A.kald('browser_click', { selector: 'b' }, 30000);
  assert.equal(udloebet.isError, true, txt(udloebet));
  // kald, der aldrig faar en bane (ukendt partition), og kald, der ikke er banekald (about), taelles aldrig op
  await A.kald('browser_list_tabs', { partition: 'p9' });
  await A.kald('browser_about', {});
  extA.nulstil();
  const efter = await A.kald('browser_batch', batch([['browser_click', { selector: 'a' }], ['browser_press_key', { key: 'Enter' }]]));
  assert.equal(efter.isError, undefined, `taelleren laekkede: ${txt(efter).slice(0, 300)}`);
  assert.deepEqual(extA.metoder(), ['click', 'press_key']);

  // Review 2 R4: taelleren gaar ned paa HVER udgang - ogsaa de tidlige returveje (et ukendt vaerktoej, extract_token, en afvist
  // upload-sti, et skaermbillede, der lykkes) og de afviste skaermbillede- og pdf-stier (de kaster). Efter hver af dem er banen fri:
  // en batch afvises ikke med lane-busy. En nedtaelling, der kun staar paa den normale vej og i catch, laekker paa de fire foerste.
  const tidlige = [
    ['et ukendt vaerktoej', 'browser_nonexistent_tool', {}, /Unknown tool/, []],
    ['browser_extract_token med en ukendt udbyder', 'browser_extract_token', { provider: 'ukendt-udbyder' }, /Unknown provider/, []],
    ['en upload-sti, der afvises', 'browser_upload_file', { selector: 'f', files: ['../hemmelig.txt'] }, /must be inside the working directory/, []],
    ['et skaermbillede, der lykkes', 'browser_screenshot', {}, /"?data"?|image/, ['screenshot']],
    ['en skaermbilledsti, der afvises', 'browser_screenshot', { path: '../uden.png' }, /outside|points/, []],
    ['en pdf-sti, der afvises', 'browser_pdf', { path: '../uden.pdf' }, /outside|points/, []],
  ];
  for (const [hvad, tool, args, moenster, metoder] of tidlige) {
    extA.nulstil();
    const svar = await A.kald(tool, args);
    assert.deepEqual(extA.metoder(), metoder, `${hvad}: kaldet gik ikke den vej, proeven vil dreje`);
    assert.ok(moenster.test(JSON.stringify(svar.content.map((c) => (c.type === 'image' ? 'image' : c.text)))), `${hvad}: ${JSON.stringify(svar).slice(0, 300)}`);
    extA.nulstil();
    const fri = await A.kald('browser_batch', batch([['browser_click', { selector: 'a' }]]));
    assert.equal(fri.isError, undefined, `taelleren laekkede efter ${hvad}: ${txt(fri).slice(0, 300)}`);
    assert.deepEqual(extA.metoder(), ['click'], hvad);
  }
});

test('server (review 2 R1): en opgivet batch med store laesninger - noten foran det naeste svar har stadig de afsluttende linjer og netvaerksnoten, og holder loftet', { timeout: 90000 }, async () => {
  extA.nulstil();
  let laeste = 0; let slip; const holdt = new Promise((ok2) => { slip = ok2; });
  extA.handlers.get_page_content = async () => { if (++laeste === 9) await holdt; return { content: 'x'.repeat(9800), url: 'https://x.dk/', title: 'Side' }; };
  const trin12 = [['browser_network', { action: 'start' }], ...Array.from({ length: 9 }, () => ['browser_get_page_content', {}]), ['browser_click', { selector: 'x' }], ['browser_click', { selector: 'y' }]];
  const kaldet = A.kald('browser_batch', batch(trin12), 30000);
  kaldet.catch(() => {});
  await ventPaa(() => laeste === 9, 'trin 10 (den niende laesning) hos udvidelsen');
  A.annuller(kaldet.id);
  await A.rpc('ping', {});
  slip();
  await ventPaaFriBane(A, extA);
  const naeste = await naesteSvarPaaBanen(A);
  const tekster = naeste.content.filter((c) => c.type === 'text').map((c) => c.text);
  const nr = tekster.findIndex((x) => x.includes('"tabs"'));
  assert.ok(nr > 0, 'selve svaret er med');
  const foran = tekster.slice(0, nr);
  const alt = foran.join('\n');
  assert.ok(foran.reduce((x, c) => x + c.length, 0) <= SVAR_TEGN, `noten er ${foran.reduce((x, c) => x + c.length, 0)} tegn`);
  assert.match(alt, /^The previous batch on this lane ran steps 1-10 of 12; its answer did not reach you/);
  assert.match(alt, /^Steps 1-10 ran - do not resend them\.$/m);
  assert.match(alt, /^Steps 11-12 not run \(the client cancelled the call\)\.$/m);
  assert.match(alt, /network capture started in step 1 is still running/);
  assert.match(alt, /was left out of this note to keep it short: read the page again/);
  assert.ok(alt.includes('x'.repeat(9000)), 'de nyere laesninger er med');
  for (let i = 2; i <= 10; i++) assert.match(alt, new RegExp(`^✓ ${i} browser_get_page_content$`, 'm'), `linjen for trin ${i}`);
  assert.ok(!txt(await A.kald('browser_list_tabs', {})).includes('previous batch'), 'noten blev vist to gange');
});

test('server (review 2 R2 og R3): en fast fejlkode, url og vaelger er uroerte, selv om vaerdien ligner dem - og en armering, hvis udloeser ikke naaede siden, staar i svaret', { timeout: 90000 }, async () => {
  // «user» er den sendte vaerdi, og udvidelsens svar er den faste kode paused-by-user
  extA.nulstil();
  extA.handlers.fill = () => ({ ok: false, error: 'paused-by-user', sent: false, note: 'Paused (paused-by-user); the username field was not touched.' });
  const a = await A.kald('browser_batch', batch([['browser_fill', { selector: '#u', value: 'user' }], ['browser_click', { selector: 'b' }]]));
  const ta = txt(a);
  assert.equal(a.isError, true, ta);
  assert.match(ta, /^✗ 1 browser_fill #u - paused-by-user$/m);
  assert.match(ta, /^Steps 1-2 not run \(step 1 answered paused-by-user and sent nothing\)\.$/m);
  const ja = JSON.parse(a.content.at(-1).text);
  assert.equal(ja.error, 'paused-by-user');
  assert.equal(ja.note, 'Paused (paused-by-user); the username field was not touched.', 'ingen vaerdi stod i noten som helt ord');
  assert.equal(a.content.at(-2).text, 'Full answer of step 1 (browser_fill), unchanged:', 'intet er skjult, saa der staar «unchanged»');
  assert.deepEqual(extA.metoder(), ['fill']);
  // adresse og vaelger i svaret, hvor vaerdien ogsaa staar som del af dem
  extA.nulstil();
  const raa = { ok: false, error: 'element-not-found: #order', url: 'https://shop.dk/order/42', selector: '#order', title: 'order', value: 'order', actual: 'order' };
  extA.handlers.fill = () => raa;
  const d = await A.kald('browser_batch', batch([['browser_fill', { selector: '#order', value: 'order' }]]));
  assert.match(txt(d), /^✗ 1 browser_fill #order - element-not-found: #order$/m);
  assert.deepEqual(JSON.parse(d.content.at(-1).text), { ...raa, value: SKJULT, actual: SKJULT });
  assert.equal(d.content.at(-2).text, 'Full answer of step 1 (browser_fill), with the values you sent hidden:');
  // armering + udloeser, der svarer sent:false: noten om den armerede handler staar i svaret
  extA.nulstil();
  extA.handlers.click = () => ({ ok: false, error: 'navigation-in-progress', sent: false });
  const arm = await A.kald('browser_batch', batch([['browser_handle_dialog', { action: 'accept' }], ['browser_click', { selector: 'Delete' }]]));
  assert.match(txt(arm), /^Note: step 1 armed a dialog handler, and the step that should open the dialog did not run\./m);
  assert.match(txt(arm), /^Steps 1-1 ran - do not resend them\.$/m);
  assert.deepEqual(extA.metoder(), ['handle_dialog', 'click']);
});

// ── Del 3: fladerne ──────────────────────────────────────────────────────────────────────────────────────────────────────

test('hilsenen: den fulde hilsen i offscreen.js melder batch_safe (kun ét sted bygger den), og mcp-server/extension er en byteidentisk kopi', () => {
  const kilde = readFileSync(join(rod, 'extension/offscreen.js'), 'utf8');
  // 1.35 (#188, del 2b): hilsenen bygges kun ét sted (byggFuldHilsen) og sendes foerst efter beviset; foer var der tre steder.
  const hilsner = kilde.match(/dialog_leave_page: true[^}]*\}/g) || [];
  assert.equal(hilsner.length, 1, 'der er ikke ét sted, der bygger den fulde hilsen');
  for (const h of hilsner) assert.match(h, /batch_safe: true/);
  assert.equal(readFileSync(join(rod, 'mcp-server/extension/offscreen.js'), 'utf8'), kilde, 'npm-pakkens kopi af udvidelsen er ikke ens');
});

test('server (gennemgang af 1bc67db0): et trin med en count, der ikke er et helt tal fra 1 til 200, afviser HELE batchen, foer noget sendes', { timeout: 60000 }, async () => {
  // count i browser_console_logs ender i JavaScript, som udvidelsen koerer i siden; stiTjek afviser den, ogsaa naar den staar i en batch.
  // (En streng som count afvises allerede af batchens egen typetjek, «"count" must be a number»; her er det tal, skemaet lader gennem, men som
  // ikke er et helt tal fra 1 til 200.)
  for (const c of [1.5, 0, 1000]) {
    extA.nulstil();
    const daarlig = await A.kald('browser_batch', batch([['browser_get_page_content', {}], ['browser_console_logs', { count: c }]]));
    assert.equal(daarlig.isError, true, `count ${c}: ${txt(daarlig)}`);
    assert.match(txt(daarlig), /count must be a whole number from 1 to 200/, `count ${c}`);
    assert.deepEqual(extA.metoder(), [], `count ${c}: et trin naaede udvidelsen, selv om batchen blev afvist`);
  }
  extA.nulstil();
  const streng = await A.kald('browser_batch', batch([['browser_console_logs', { count: '1);alert(1);//' }]]));
  assert.equal(streng.isError, true, txt(streng));
  assert.deepEqual(extA.metoder(), []);
  // Positiv kontrol: et helt tal i intervallet koerer
  extA.nulstil();
  extA.handlers.console_logs = () => ({ logs: [] });
  const fint = await A.kald('browser_batch', batch([['browser_console_logs', { count: 200 }]]));
  assert.equal(fint.isError, undefined, txt(fint));
  assert.deepEqual(extA.metoder(), ['console_logs']);
  assert.equal(extA.sendt[0].params.count, 200);
});

test('vaerktoejsdefinitionen: browser_batch fortaeller, at den stopper ved foerste fejl, hvad der er udelukket, lofterne og at den kraever 1.35', () => {
  const d = TOOLS.find((t) => t.name === 'browser_batch');
  assert.ok(d, 'browser_batch findes ikke i tools.js');
  assert.deepEqual(d.inputSchema.required, ['steps']);
  assert.ok(d.inputSchema.properties.budget_ms && d.inputSchema.properties.steps && d.inputSchema.properties.partition);
  const t = d.description;
  assert.match(t, /It stops at the first failure; after an uncertain step only reading steps still run, and it stops before the next action\./);
  assert.ok(!/does not go on/.test(t), 'beskrivelsen modsiger sig selv: «does not go on»');
  for (const kode of ['maybe_landed', 'unknown', 'unverified', 'cleared_by_page']) assert.ok(t.includes(kode), `den usikre kode ${kode} staar ikke i beskrivelsen`);
  assert.match(t, /Error codes such as paused-by-user, and the fields url, selector and title, are never changed/);
  assert.match(t, /sent text of 3 or more characters/);
  for (const n of Object.keys(UDELUKKEDE)) assert.ok(t.includes(n), `beskrivelsen naevner ikke at ${n} er udelukket`);
  assert.match(t, /browser_handle_dialog with wait: true/);
  assert.match(t, /at most 25 steps and at most 2 screenshots/);
  assert.match(t, /budget_ms \(default 50000, at most 240000\)/);
  assert.match(t, /10000 characters/);
  assert.match(t, /80000/);
  assert.match(t, /extension 1\.35 or newer/);
  assert.match(t, /lane-busy/);
});

test('npm-pakken: batch.js er med i files, og MCPB-bygget kopierer den', () => {
  assert.ok(JSON.parse(readFileSync(join(rod, 'mcp-server/package.json'), 'utf8')).files.includes('batch.js'));
  // 3/12-2026: byg-mcpb.sh kopierer alle serverens moduler med en glob (mcp-server/*.js) i stedet for en fast liste.
  // Kun en cp-linje taeller; test/byg-mcpb.test.mjs foelger desuden hele import-kaeden fra index.js.
  assert.match(readFileSync(join(rod, 'scripts/byg-mcpb.sh'), 'utf8'), /^\s*cp\s.*mcp-server\/(?:batch|\*)\.js/m);
});

test('byggSvar: a refused tab id did nothing - «ran» does not count the step', async () => {
  const nej = { content: [{ type: 'text', text: 'Error: Tab 5 does not belong to this session (t)' }], isError: true };
  const { r } = await koer(mk(['browser_switch_tab', { tab_id: 5 }], ['browser_click', { selector: 'b' }]), { 1: nej, 2: ok() });
  const tekst = txt(byggSvar(r, 2));
  assert.match(tekst, /^No steps ran\.$/m);
  assert.doesNotMatch(tekst, /do not resend/);
});
