/**
 * Planens 2.4 (D24a): Browser MCP siger selv, hvor Computer MCP tager over - feltet `handover` ved væggene fra FUND-S7.
 *
 * Gustav (P11): «Hvor Browser MCP ikke kan nå, tager Computer MCP over, og Browser MCP siger det selv.»
 * N6 (Gustav 29/10 15.16): «Og hvis ikke den er ledig, så kan den prompte brugeren til ligesom at downloade computer MCP».
 *
 * Det, prøven kræver (og som mangler på 52658ba6):
 *
 *  1. mcp-server/index.js har en topniveau-funktion, selvstændig og synkron (ingen brug af modulets andre navne):
 *
 *       function lavHandover({ signal, tab, egetId })
 *         signal  fejlbeskeden (streng) eller udvidelsens resultat (objekt, fx { ok:false, error:'file-access-off', ... })
 *         tab     { id, url } for fanen, kaldet gjaldt; id er et ikke-negativt heltal og url en ikke-tom streng, ellers null
 *         egetId  udvidelses-id'et for den forbundne Browser MCP (conn.extensionId)
 *       -> { wall: 'T<nr> <navn>', tab: { id, url }, step, resume: RESUME, no_desktop_tool } eller null (ingen væg)
 *
 *  2. Udvidelsen (extension/background.js, spejlet byte for byte i mcp-server/extension/) sætter tab_id og url på svarene
 *     file-access-off (upload_file og drop_file), file-chooser-without-node og window-covered.
 *  3. extension/offscreen.js' udfoerKommando sender tab_id og url med i fejlsvaret, når baggrunden giver dem ({ __error, tab_id, url }).
 *  4. Serveren sætter `handover` på svaret: i resultatet (JSON) eller, ved en fejl, som en ekstra tekstdel `{"handover": {...}}` efter
 *     den forklarende tekst, som bevares. Overgangen skrives i ~/.browser-mcp/feedback.jsonl (kind 'handover') uden query-strengen.
 *  5. INSTRUCTIONS har T22-linjen ordret, chrome://-linjen er skiftet ud, og de personlige vægge (T4, T9-T16, T20) står hver på sin linje.
 *
 * Ingen Chrome, intet net, ingen GUI: udvidelsen køres i husets VM (udvidelses-sele), serveren som barneproces med tom HOME på
 * portene 29876-29895 og en falsk udvidelse (version 1.34.0, så ingen parring).
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync, existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { indlaesUdvidelse } from './hjaelp/udvidelses-sele.mjs';
import { FalskUdvidelse, venteTil } from './hjaelp/falsk-udvidelse.mjs';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const SRV = join(rod, 'mcp-server/index.js');
const RESUME = 'when the step is done, call browser_* again on this tab';
const EGET = 'a'.repeat(32);
const FREMMED = 'b'.repeat(32);
const BUTIK_ID = 'jdehgalffmffhfhmmhaokfbfnafnmgcl';
const EGEN_SIDE = 'The tab shows an extension page (chrome-extension:). Browser MCP does not open or act on its own extension pages. Nothing was sent. Use another tab.';
const ANNULLER = /\b(click|press|choose|select)\b[^.]*\bCancel\b/i;
const T22_LINJE = "Open web pages in the user's own Chrome with these tools. Do not start a separate browser (Playwright, Puppeteer, headless) " +
  'for something this Chrome can do: it is signed in, the others are not. When a tool answers `handover`, do that step with the desktop ' +
  'tool in the same tab, then come back here.';
const genheft = (last) => `Debugger attach failed after 3 attempts (tab 12). Last: ${last}. If persistent: the page may be continuously ` +
  'reloading (dev-server mid-build — wait, then retry), or the user canceled Chrome\'s debugger banner — reload Browser MCP ' +
  '(chrome://extensions/ → ↻) or restart Chrome.';

// ── En funktion ud af en kildefil: den første afslutning, der kan oversættes, er hele funktionen ────────────────────────────────
function hentFunktion(kilde, navn) {
  for (const m of kilde.matchAll(new RegExp(`(?:async\\s+)?function\\s+${navn}\\s*\\(`, 'g'))) {   // en omtale i en kommentar springes over
    const start = m.index;
    for (let i = kilde.indexOf('}', start); i !== -1 && i - start < 40000; i = kilde.indexOf('}', i + 1)) {
      const udsnit = kilde.slice(start, i + 1);
      try { return { udsnit, fn: new Function(`${udsnit}\nreturn ${navn};`)() }; } catch {}
    }
  }
  return null;
}
const lav = hentFunktion(readFileSync(SRV, 'utf8'), 'lavHandover')?.fn ?? null;
function H(signal, tab, egetId = EGET) {
  assert.equal(typeof lav, 'function', 'function lavHandover({ signal, tab, egetId }) findes ikke i mcp-server/index.js');
  return lav({ signal, tab, egetId });
}

/** Det, hvert handover-felt skal bære, uanset væg. */
function tjek(h, nr, tab) {
  assert.ok(h && typeof h === 'object', `forventede et handover for T${nr}, fik ${JSON.stringify(h)}`);
  assert.match(String(h.wall), new RegExp(`^T${nr} \\S`), `wall skal navngive væggen som «T${nr} <navn>»: ${h.wall}`);
  assert.deepEqual(h.tab, { id: tab.id, url: tab.url }, 'handover.tab skal være kaldets fane (id og url)');
  assert.equal(h.resume, RESUME);
  assert.equal(typeof h.step, 'string');
  assert.ok(h.step.length > 20, 'step skal sige, hvad skrivebordsværktøjet gør');
  assert.match(String(h.no_desktop_tool), /https:\/\/computermcp\.dev/, 'no_desktop_tool skal pege på computermcp.dev (N6)');
  assert.doesNotMatch(String(h.no_desktop_tool), /\b(npx|npm|brew)\b|@agent360\/computer-mcp/, 'ingen installationskommando (INSTRUCTIONS: «do not give the user an install command»)');
  assert.doesNotMatch(JSON.stringify(h), /Safari|Firefox/, 'T20: kun Google Chrome er målt');
  assert.doesNotMatch(h.step, ANNULLER, 'T18: et handover må aldrig sende nogen til Annuller');
}

// ── 1. lavHandover: væg for væg ───────────────────────────────────────────────────────────────────────────────────────────────
describe('lavHandover', () => {
  const butik = { id: 12, url: 'https://chromewebstore.google.com/detail/x' };

  test('T1 butikken: Chromes egen besked giver handover', () => {
    tjek(H('The extensions gallery cannot be scripted.', butik), 1, butik);
  });
  test('T1 butikken: også pakket ind i reattach-teksten (før T5, selv om teksten nævner chrome://extensions)', () => {
    tjek(H(genheft('The extensions gallery cannot be scripted.'), butik), 1, butik);
  });
  test('T1 butikken: også bag execute_scripts «not run»-sætning', () => {
    tjek(H('The code was not run (nothing was sent): ' + genheft('The extensions gallery cannot be scripted.'), butik), 1, butik);
  });

  test('T2 file-access-off: kontakten på chrome://extensions med samtykke', () => {
    const tab = { id: 3, url: 'https://upload.test/form' };
    const h = H({ ok: false, error: 'file-access-off', detail: 'Not allowed', file_access: false, note: 'x' }, tab);
    tjek(h, 2, tab);
    assert.match(h.step, /chrome:\/\/extensions/);
    assert.match(h.step, /Allow access to file URLs/);
    assert.match(h.step, /consent/i, 'kontakten slås kun til med personens samtykke');
  });

  test('T3 file-chooser-without-node giver handover', () => {
    const tab = { id: 4, url: 'https://upload.test/drop' };
    tjek(H({ ok: false, error: 'file-chooser-without-node', note: 'x' }, tab), 3, tab);
  });
  test('T3 negative kontroller: almindelige fejl og datovælgeren giver intet handover', () => {
    const tab = { id: 4, url: 'https://upload.test/drop' };
    assert.equal(H({ ok: false, error: 'element-not-found' }, tab), null);
    assert.equal(H('Element not found: #x', tab), null);
    assert.equal(H({ ok: true, value: '2026-12-19' }, tab), null, 'datovælgeren klares af browser_set_date');
  });

  test('T5 chrome://-sider: handover uden «the user has to»', () => {
    const tab = { id: 5, url: 'chrome://settings/' };
    for (const s of ['Cannot access chrome:// pages', 'Cannot execute scripts on chrome:// pages', 'Cannot interact with chrome:// pages']) {
      const h = H(s, tab);
      tjek(h, 5, tab);
      assert.match(h.step, /chrome:\/\//);
      assert.doesNotMatch(h.step, /user (has|must) to/i);
    }
    const flag = { id: 6, url: 'chrome://flags/' };
    tjek(H('Cannot access a chrome:// URL', flag), 5, flag);
  });
  test('T5 adgangskodesiderne forbliver personens: intet handover', () => {
    for (const url of ['chrome://settings/passwords', 'chrome://password-manager/passwords']) {
      assert.equal(H('Cannot access chrome:// pages', { id: 5, url }), null, url);
    }
  });

  test('T6 en anden udvidelses side: handover, der nævner den anden udvidelse og adgangskodeprogrammer', () => {
    const tab = { id: 7, url: `chrome-extension://${FREMMED}/options.html` };
    const h = H(EGEN_SIDE, tab);
    tjek(h, 6, tab);
    assert.match(h.step, /another extension/i);
    assert.match(h.step, /password manager/i, 'adgangskodeudvidelser afvises af skrivebordsværktøjet');
  });
  test('T19 Browser MCPs egen side (også butiksudgaven): intet handover', () => {
    assert.equal(H(EGEN_SIDE, { id: 8, url: `chrome-extension://${EGET}/popup.html` }), null);
    assert.equal(H(EGEN_SIDE, { id: 8, url: `chrome-extension://${BUTIK_ID}/popup.html` }), null);
  });

  test('T7 ExtensionsSettings-politik: handover, og årsagen bevares', () => {
    const tab = { id: 9, url: 'https://intern.example/' };
    const h = H('This page cannot be scripted due to an ExtensionsSettings policy.', tab);
    tjek(h, 7, tab);
    assert.match(h.step, /policy/i);
    assert.match(JSON.stringify(h), /ExtensionsSettings/, 'politikkens navn skal stå i feltet');
  });

  test('T17 window-covered: det rigtige vindue ud fra fanen', () => {
    const tab = { id: 10, url: 'https://covered.test/' };
    const h = H({ ok: false, error: 'window-covered', detail: 'x', note: 'x' }, tab);
    tjek(h, 17, tab);
    assert.match(h.step, /window/i);
  });

  test('T18 reattach på en almindelig side: intet råd om at trykke Annuller', () => {
    const h = H(genheft('Another debugger is already attached to the tab with id: 12'), { id: 11, url: 'https://app.example/' });
    if (h !== null) assert.doesNotMatch(String(h.step), ANNULLER);
  });

  test('T22 fanen skal være gyldig: ellers intet handover', () => {
    const s = 'The extensions gallery cannot be scripted.';
    assert.equal(H(s, null), null);
    assert.equal(H(s, { id: 'x', url: butik.url }), null);
    assert.equal(H(s, { id: 5 }), null);
  });
});

// ── 2. Udvidelsen sætter fanen på væggenes svar ──────────────────────────────────────────────────────────────────────────────
const cdpFejl = (besked) => JSON.stringify({ code: -32000, message: besked });
function filSele() {
  const fane = { id: 1, url: 'https://x.example', windowId: 1, active: false };
  const u = indlaesUdvidelse({ svar: {
    'debugger.attach': undefined, 'debugger.detach': undefined, 'debugger.getTargets': [{ tabId: 1, attached: true }],
    'tabs.get': fane, 'tabs.query': [fane], 'tabs.update': undefined, 'windows.update': undefined,
    'debugger.sendCommand': (_m, metode, p) => {
      if (metode === 'DOM.getDocument') return { root: { nodeId: 1 } };
      if (metode === 'DOM.querySelector') return { nodeId: 2 };
      if (metode === 'DOM.setFileInputFiles') throw new Error(cdpFejl('Not allowed'));
      if (metode === 'Runtime.evaluate') {
        if (String(p?.expression || '').includes('found:')) return { result: { value: JSON.stringify({ found: true, tag: 'INPUT', type: 'file', accept: '', multiple: false }) } };
        return { result: { value: null } };
      }
      return {};
    },
  } });
  u.hent('sessions').set(9876, { tabIds: new Set([1]), activeTabId: 1, groupId: 1, label: 't', color: 'blue' });
  u.ctx.chrome.scripting.executeScript = async ({ func }) => (String(func).includes('.files') ? [{ result: { antal: 1, navne: ['a.png'] } }] : [{ result: null }]);
  u.ctx.chrome.extension = { isAllowedFileSchemeAccess: async () => false };
  return u;
}
for (const vaerktoej of ['upload_file', 'drop_file']) {
  test(`T2 ${vaerktoej}: file-access-off bærer fanens id og url`, async () => {
    const svar = await filSele().hent('dispatch')(9876, vaerktoej, { selector: '#f', files: ['/tmp/a.png'] });
    assert.equal(svar.error, 'file-access-off', JSON.stringify(svar).slice(0, 200));
    assert.equal(svar.tab_id, 1, 'tab_id mangler på file-access-off');
    assert.equal(svar.url, 'https://x.example', 'url mangler på file-access-off');
  });
}

test('T17 window-covered bærer fanens id og url', async () => {
  const u = indlaesUdvidelse({ svar: {
    'debugger.attach': undefined, 'debugger.getTargets': [{ tabId: 1, attached: true }],
    'tabs.get': { id: 1, url: 'https://agent.example', active: true, windowId: 9 },
    'tabs.query': [{ id: 1, url: 'https://agent.example', active: true, windowId: 9 }],
    'debugger.sendCommand': (_m, metode) => (metode !== 'Page.captureScreenshot' ? {} : new Promise(() => {})),
    'tabs.captureVisibleTab': 'data:image/png;base64,AAAA', 'windows.getLastFocused': { id: 9 }, 'windows.update': undefined, 'tabs.update': undefined,
  } });
  u.hent('sessions').set(9876, { tabIds: new Set([1]), activeTabId: 1, groupId: 1, label: 't', color: 'blue' });
  u.ctx.skaermbilledeFrister = () => ({ foersteMs: 150, samletMs: 4000, haevMs: 1500 });
  const svar = await u.hent('dispatch')(9876, 'screenshot', {}).catch((e) => ({ fejl: e.message }));
  assert.equal(svar.error, 'window-covered', JSON.stringify(svar).slice(0, 200));
  assert.equal(svar.tab_id, 1, 'tab_id mangler på window-covered');
  assert.equal(svar.url, 'https://agent.example', 'url mangler på window-covered');
});

// ── 3. Offscreen-broen giver fanen videre i fejlsvaret ──────────────────────────────────────────────────────────────────────────
const OFF = readFileSync(join(rod, 'extension/offscreen.js'), 'utf8');
async function bro(baggrundSvar) {
  const fundet = hentFunktion(OFF, 'udfoerKommando');
  assert.ok(fundet, 'udfoerKommando findes ikke i extension/offscreen.js');
  const sendt = [];
  const udfoer = new Function('sendTilBaggrund', 'sendJson', 'forsegl', `${fundet.udsnit}\nreturn udfoerKommando;`)(
    async () => baggrundSvar, (_ws, o) => sendt.push(JSON.parse(JSON.stringify(o))), async (_st, _id, _m, r) => r);
  await udfoer({}, { port: 9876, gen: 'g1' }, { id: 7, method: 'click', params: {} });
  return sendt;
}
test('T22 offscreen: fejlsvaret bærer tab_id og url fra baggrunden', async () => {
  assert.deepEqual(await bro({ __error: 'X', tab_id: 5, url: 'https://a.test/' }), [{ id: 7, error: 'X', tab_id: 5, url: 'https://a.test/' }]);
});
test('T22 offscreen kontrol: fejl uden fane og almindelige resultater er uændrede', async () => {
  assert.deepEqual(await bro({ __error: 'X' }), [{ id: 7, error: 'X' }]);
  assert.deepEqual(await bro({ ok: true }), [{ id: 7, result: { ok: true } }]);
});
test('T22 spejlet: udvidelsens filer er byte-identiske i mcp-server/extension', () => {
  for (const f of ['background.js', 'offscreen.js']) {
    assert.ok(readFileSync(join(rod, 'extension', f)).equals(readFileSync(join(rod, 'mcp-server/extension', f))), `${f} er ikke spejlet`);
  }
});

// ── 4. Den ægte server: feltet når agenten, og overgangen står i logbogen ──────────────────────────────────────────────────────
const boern = new Set();
const mapper = [];
after(() => {
  for (const b of boern) { try { b.kill('SIGKILL'); } catch {} }
  for (const d of mapper) if (/\/bmcp-handover-[A-Za-z0-9]+$/.test(d)) { try { rmSync(d, { recursive: true, force: true }); } catch {} }
});

async function startServer() {
  const hjem = realpathSync.native(mkdtempSync(join(tmpdir(), 'bmcp-handover-')));
  mapper.push(hjem);
  const cwd = join(hjem, 'arbejde');
  mkdirSync(cwd);
  writeFileSync(join(cwd, 'a.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const p = spawn(process.execPath, [SRV], { cwd, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, HOME: hjem, USERPROFILE: hjem,
    BROWSER_MCP_TOKEN: '', BROWSER_MCP_PROFILE: '', BROWSER_MCP_EXTENSION_ID: '', BROWSER_MCP_START_CHROME: '', BROWSER_MCP_CHROME_PROFILE_DIR: '',
    BROWSER_MCP_CHECK_NPM: '', BROWSER_MCP_BASE_PORT: '29876', BROWSER_MCP_MAX_PORT: '29895' } });
  boern.add(p);
  let log = '', buf = '', nr = 1, doed = null;
  const ventende = new Map();
  p.stderr.on('data', (d) => { log += d.toString(); });
  p.stdin.on('error', () => {});
  p.on('exit', (kode, signal) => { doed = `serveren sluttede (${signal || kode}); log:\n${log}`; for (const f of ventende.values()) f({ doed }); ventende.clear(); });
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
  const rpc = (id, method, params, frist = 60000) => new Promise((ok, fejl) => {
    if (doed) return fejl(new Error(doed));
    const ur = setTimeout(() => { ventende.delete(id); fejl(new Error(`intet svar på ${method} efter ${frist} ms; log:\n${log}`)); }, frist);
    ur.unref?.();
    ventende.set(id, (m) => { clearTimeout(ur); if (m.doed) fejl(new Error(m.doed)); else ok(m); });
    send({ id, method, params });
  });
  const init = await rpc(1, 'initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'proeve', version: '0' } }, 120000);
  send({ method: 'notifications/initialized' });
  const kald = (name, args = {}) => rpc(++nr, 'tools/call', { name, arguments: args }).then((m) => {
    if (m.error) throw new Error(JSON.stringify(m.error));
    const dele = (m.result.content || []).filter((c) => c.type === 'text').map((c) => c.text);
    return { isError: m.result.isError === true, tekst: dele.join('\n'), dele };
  });
  return { p, hjem, cwd, kald, log: () => log, instruktioner: init.result?.instructions ?? '' };
}

/** Det handover-felt, svaret bærer: i resultatets JSON eller i en tekstdel for sig. */
function findHandover(r) {
  for (const del of r.dele) { try { const o = JSON.parse(del); if (o && o.handover) return o.handover; } catch {} }
  return null;
}

describe('serveren med en falsk udvidelse', () => {
  let s, u;
  const ok = (r) => `svar: ${r.tekst.slice(0, 600)}`;
  before(async () => {
    s = await startServer();
    const foerste = s.kald('browser_list_tabs');
    foerste.catch(() => {});
    let port = null;
    await venteTil(() => { const m = s.log().match(/listening on ws:\/\/127\.0\.0\.1:(\d+)/); if (m) port = Number(m[1]); return port; }, 30000);
    assert.ok(port >= 29876 && port <= 29895, `porten ${port} ligger uden for 29876-29895`);
    u = await new FalskUdvidelse({ port, auto: false, instans: '0123456789abcdef' }).forbind();
    u.ws.on('message', (d) => {
      const m = JSON.parse(String(d));
      if (!m.method) return;
      const sel = m.params?.selector;
      if (m.method === 'upload_file') u.send({ id: m.id, result: { ok: false, error: 'file-access-off', detail: 'Not allowed', file_access: false,
        note: 'Chrome refused the file.', tab_id: 4711, url: 'https://upload.test/form?sid=1' } });
      else if (m.method === 'screenshot') u.send({ id: m.id, result: { ok: false, error: 'window-covered', detail: 'no frame', note: 'covered', tab_id: 4712, url: 'https://covered.test/' } });
      else if (m.method === 'get_page_content') u.send({ id: m.id, error: 'The extensions gallery cannot be scripted.', tab_id: 4713, url: 'https://chromewebstore.google.com/detail/abc' });
      else if (m.method === 'click' && sel === '#fremmed') u.send({ id: m.id, error: EGEN_SIDE, tab_id: 4714, url: `chrome-extension://${FREMMED}/options.html` });
      else if (m.method === 'click' && sel === '#egen') u.send({ id: m.id, error: EGEN_SIDE, tab_id: 4715, url: `chrome-extension://${EGET}/popup.html` });
      else u.send({ id: m.id, result: { ok: true } });
    });
    u.send({ type: 'hello', extensionId: u.id, version: '1.34.0', name: null, instance: '0123456789abcdef', profile: null });
    await venteTil(() => s.log().includes('Chrome extension connected'));
    await foerste;
  });
  after(() => { try { u?.luk(); } catch {} try { s?.p.kill('SIGKILL'); } catch {} });

  test('T2 upload_file: svaret bærer handover med fanen', async () => {
    const r = await s.kald('browser_upload_file', { selector: '#f', files: [join(s.cwd, 'a.png')] });
    const h = findHandover(r);
    assert.ok(h, `intet handover-felt; ${ok(r)}`);
    assert.match(String(h.wall), /^T2 /);
    assert.deepEqual(h.tab, { id: 4711, url: 'https://upload.test/form?sid=1' });
    assert.equal(h.resume, RESUME);
  });

  test('T17 screenshot window-covered: handover med fanen', async () => {
    const r = await s.kald('browser_screenshot', {});
    const h = findHandover(r);
    assert.ok(h, `intet handover-felt; ${ok(r)}`);
    assert.match(String(h.wall), /^T17 /);
    assert.deepEqual(h.tab, { id: 4712, url: 'https://covered.test/' });
  });

  test('T1 butikken via fejlvejen: handover efter den bevarede forklaring', async () => {
    const r = await s.kald('browser_get_page_content', {});
    assert.equal(r.isError, true);
    assert.match(r.tekst, /This is Chrome's own rule/, 'forklaringen fra forklarSkaevhed skal bevares');
    const h = findHandover(r);
    assert.ok(h, `intet handover-felt; ${ok(r)}`);
    assert.match(String(h.wall), /^T1 /);
    assert.deepEqual(h.tab, { id: 4713, url: 'https://chromewebstore.google.com/detail/abc' });
  });

  test('T6 en anden udvidelses side via fejlvejen: handover', async () => {
    const r = await s.kald('browser_click', { selector: '#fremmed' });
    const h = findHandover(r);
    assert.ok(h, `intet handover-felt; ${ok(r)}`);
    assert.match(String(h.wall), /^T6 /);
    assert.deepEqual(h.tab, { id: 4714, url: `chrome-extension://${FREMMED}/options.html` });
  });

  test('T19 Browser MCPs egen side: intet handover, og teksten er den samme', async () => {
    const r = await s.kald('browser_click', { selector: '#egen' });
    assert.equal(findHandover(r), null, ok(r));
    assert.match(r.tekst, /does not open or act on its own extension pages/);
  });

  test('T22 logbogen: overgangene står i feedback.jsonl uden query-strengen', () => {
    const fil = join(s.hjem, '.browser-mcp', 'feedback.jsonl');
    const raa = existsSync(fil) ? readFileSync(fil, 'utf8') : '';
    const linjer = raa.split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.kind === 'handover');
    for (const nr of [2, 17, 1, 6]) assert.ok(linjer.some((l) => String(l.wall).startsWith(`T${nr} `)), `ingen handover-linje for T${nr} i ${fil}`);
    assert.ok(linjer.some((l) => l.url === 'https://upload.test/form'), 'T2-linjen skal have adressen uden query (afkortUrl)');
    assert.doesNotMatch(raa, /sid=/, 'query-strengen må aldrig stå i logbogen');
    assert.ok(!linjer.some((l) => String(l.wall).startsWith('T19')), 'Browser MCPs egen side er ingen overgang');
  });

  // ── 5. Instruktionen, som agenten får ved initialize ──
  test('T22 instruktionen: egen Chrome, ingen separat browser, handover-linjen ordret', () => {
    assert.ok(s.instruktioner.includes(T22_LINJE), 'T22-linjen står ikke ordret i INSTRUCTIONS');
  });

  test('T5 instruktionen: chrome://-linjen er skiftet ud med skrivebordsværktøjet og samtykke', () => {
    const linjer = s.instruktioner.split('\n');
    assert.ok(!/the user must do this manually/.test(s.instruktioner), 'den gamle chrome://-linje står der stadig');
    assert.ok(linjer.some((l) => /chrome:\/\//.test(l) && /desktop tool/i.test(l) && /consent/i.test(l) && /password/i.test(l)),
      'ingen linje om chrome://-sider med desktop tool, consent og adgangskodesiderne');
  });

  const personens = {
    'T4 Gem som': [/Save As/i, /\b(user|person)/i, /\b(Return|Enter)\b/],
    'T9 klientcertifikat': [/client certificate/i, /\b(user|person)/i],
    'T10 Chrome Safe Storage': [/Chrome Safe Storage/i, /\b(user|person)/i],
    'T11 Bloker/Tillad': [/\bBlock\b/, /\bAllow\b/, /computer_ask_user/],
    'T12 macOS-tilladelse': [/macOS/, /permission/i, /\b(user|person)/i],
    'T13 downloadboblen': [/download/i, /\bKeep\b/, /\b(user|person)/i],
    'T14 window.print': [/window\.print/, /browser_pdf/, /\b(user|person)/i],
    'T15 PDF-fremviseren': [/PDF viewer/i, /browser_download/, /sha256/i],
    'T16 autofyld': [/autofill/i, /\b(no|not|never)\b/i],
    'T20 Safari og Firefox': [/Safari/, /Firefox/, /\b(not|only)\b/i],
  };
  for (const [navn, krav] of Object.entries(personens)) {
    test(`${navn}: instruktionen har sin linje`, () => {
      const linjer = s.instruktioner.split('\n');
      assert.ok(linjer.some((l) => krav.every((re) => re.test(l))), `ingen linje i INSTRUCTIONS matcher ${krav.map(String).join(' og ')}`);
    });
  }
});
