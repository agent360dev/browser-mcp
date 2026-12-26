/**
 * Planens 2.4, E7 mod en ATTRAP af Computer MCP: hele kaeden, hvert led det aegte undtagen Chrome og skrivebordsvaerktoejet.
 *
 *   MCP-klient -> mcp-server/index.js (egen proces, tom HOME, portene 29900-29919) -> WebSocket -> offscreen.js' udfoerKommando
 *   -> background.js' egen onMessage-lytter (i husets VM) -> et falsk Chrome med to vinduer -> og tilbage som `handover`.
 *
 * handover-vaegge.test.mjs proever leddene hver for sig; dens falske udvidelse skriver selv tab_id paa svaret. Her skriver kun
 * produktkoden den. Attrappen af Computer MCP finder vinduet ud fra handover.tab (id og url) og titlen fra browser_list_tabs,
 * afviser, naar mere end et vindue passer, goer skrivebordstrinnet, og agenten kalder saa browser_* igen: det skal ramme SAMME
 * fane (samme-fane-retur).
 *
 * Attrappen beviser intet om Computer MCP selv (AX-trae, fildialog, godkendelser, T19's knapper i popuppen): det kraever den
 * aegte app paa en Mac.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { indlaesUdvidelse, OFFSCREEN_AFSENDER, ARMERING } from './hjaelp/udvidelses-sele.mjs';
import { FalskUdvidelse, venteTil } from './hjaelp/falsk-udvidelse.mjs';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const SRV = join(rod, 'mcp-server/index.js');
const OFF = readFileSync(join(rod, 'extension/offscreen.js'), 'utf8');
const EGET = 'a'.repeat(32);          // den falske udvidelses id (FalskUdvidelses standard)
const FREMMED = 'b'.repeat(32);
const ANNULLER = /\b(click|press|choose|select)\b[^.]*\bCancel\b/i;
const SIDETEKST = 'Syntetisk T21-tekst: æøå  to mellemrum\tog en tab.\nLinje 2 «citat» 1.234,50\n';

// ── Det falske Chrome: to vinduer ────────────────────────────────────────────────────────────────────────────────────────────
function verden() {
  const v = {
    faner: new Map(),
    filadgang: false,
    valgte: [],                        // filnavne, feltet har faaet
    attachFejl: new Map(),             // tabId -> Chromes besked
    scriptFejl: new Map(),             // tabId -> Chromes besked
    injektioner: [],                   // fane-id for hvert kald, der naaede en side
  };
  v.fane = (id, url, title, windowId) => v.faner.set(id, { id, url, title, windowId, active: true, status: 'complete' });
  v.fane(999, 'https://andet-vindue.example/', 'Et andet vindue', 2);
  return v;
}

function udvidelse(v) {
  const faneEller = (id) => { const f = v.faner.get(id); if (!f) throw new Error(`No tab with id: ${id}.`); return { ...f }; };
  const u = indlaesUdvidelse({ svar: {
    'tabs.get': faneEller, 'tabs.query': () => [...v.faner.values()], 'tabs.update': (id) => faneEller(id), 'windows.update': undefined,
    'windows.get': (id) => ({ id, state: 'normal' }), 'windows.getLastFocused': { id: 2 }, 'tabGroups.query': [],
    'debugger.attach': (t) => { const f = v.attachFejl.get(t.tabId); if (f) throw new Error(f); },
    'debugger.detach': undefined,
    'debugger.getTargets': () => [...v.faner.keys()].map((tabId) => ({ tabId, attached: true })),
    'debugger.sendCommand': (t, metode, p) => {
      if (metode === 'DOM.getDocument') return { root: { nodeId: 1 } };
      if (metode === 'DOM.querySelector') return { nodeId: 2 };
      if (metode === 'DOM.setFileInputFiles') {
        if (!v.filadgang) throw new Error(JSON.stringify({ code: -32000, message: 'Not allowed' }));
        v.injektioner.push(t.tabId);
        v.valgte = p.files.map((f) => basename(f));
        return {};
      }
      if (metode === 'Runtime.evaluate' && String(p?.expression || '').includes('found:')) {
        return { result: { value: JSON.stringify({ found: true, tag: 'INPUT', type: 'file', accept: '', multiple: false }) } };
      }
      return { result: { value: null } };
    },
  } });
  const send = u.ctx.chrome.debugger.sendCommand;
  u.ctx.chrome.debugger.sendCommand = async (t, metode, p) => {
    const udtryk = String(p?.expression || '');
    if (v.udenFilfelt) {
      // En knap uden filfelt: klikket aabner en filvaelger, og Chrome giver intet felt med (T3).
      if (metode === 'Runtime.evaluate' && udtryk.includes(ARMERING)) return { result: { value: { armet: true } } };
      if (metode === 'Runtime.evaluate' && udtryk.includes('const candidates')) return { result: { value: JSON.stringify({ found: false }) } };
      if (metode === 'Input.dispatchMouseEvent' && p.type === 'mouseReleased') {
        v.dialogAaben = true;
        setTimeout(() => u.fyr('debugger.onEvent', { tabId: t.tabId }, 'Page.fileChooserOpened', { mode: 'selectSingle' }), 0);
        return {};
      }
    }
    return send(t, metode, p);
  };
  u.ctx.chrome.scripting.executeScript = async ({ target, func, args }) => {
    const f = v.scriptFejl.get(target.tabId);
    if (f) throw new Error(f);
    v.injektioner.push(target.tabId);
    if (String(func).includes('.files')) return [{ result: { antal: v.valgte.length, navne: v.valgte } }];
    if (args?.[0] === 'text') return [{ result: { fundet: true, tekst: SIDETEKST + (v.valgte.length ? `Valgt: ${v.valgte}` : '') } }];
    if (v.udenFilfelt && args?.[0] === '#knap') return [{ result: { found: true, x: 10, y: 10 } }];
    return [{ result: null }];
  };
  u.ctx.chrome.extension = { isAllowedFileSchemeAccess: async () => v.filadgang };
  u.ctx.skaermbilledeFrister = () => ({ foersteMs: 150, samletMs: 4000, haevMs: 1500 });
  return u;
}

/** offscreen.js' egen udfoerKommando, koblet til baggrundens egen lytter. */
function bro(u, sokkel) {
  const start = OFF.indexOf('async function udfoerKommando(');
  let fn = null;
  for (let i = OFF.indexOf('}', start); i !== -1 && !fn; i = OFF.indexOf('}', i + 1)) {
    try { new Function(OFF.slice(start, i + 1)); fn = OFF.slice(start, i + 1); } catch {}
  }
  assert.ok(start >= 0 && fn, 'udfoerKommando findes ikke i extension/offscreen.js');
  const lytter = u.lyttere.get('runtime.onMessage')[0];
  const sendTilBaggrund = (msg) => new Promise((ok) => { lytter(msg, OFFSCREEN_AFSENDER, ok); });
  return new Function('sendTilBaggrund', 'sendJson', 'forsegl', `${fn}\nreturn udfoerKommando;`)(
    sendTilBaggrund, (_ws, o) => sokkel.send(o), async (_st, _id, _m, r) => r);
}

// ── Den aegte server ─────────────────────────────────────────────────────────────────────────────────────────────────────────
const boern = new Set();
const mapper = [];
after(() => {
  for (const b of boern) { try { b.kill('SIGKILL'); } catch {} }
  for (const d of mapper) if (/\/bmcp-e7-[A-Za-z0-9]+$/.test(d)) { try { rmSync(d, { recursive: true, force: true }); } catch {} }
});

async function startServer() {
  const hjem = realpathSync.native(mkdtempSync(join(tmpdir(), 'bmcp-e7-')));
  mapper.push(hjem);
  const cwd = join(hjem, 'arbejde');
  mkdirSync(cwd);
  writeFileSync(join(cwd, 'a.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const p = spawn(process.execPath, [SRV], { cwd, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, HOME: hjem, USERPROFILE: hjem,
    BROWSER_MCP_TOKEN: '', BROWSER_MCP_PROFILE: '', BROWSER_MCP_EXTENSION_ID: '', BROWSER_MCP_START_CHROME: '', BROWSER_MCP_CHROME_PROFILE_DIR: '',
    BROWSER_MCP_CHECK_NPM: '', BROWSER_MCP_BASE_PORT: '29900', BROWSER_MCP_MAX_PORT: '29919' } });
  boern.add(p);
  let log = '', buf = '', nr = 1;
  const ventende = new Map();
  p.stderr.on('data', (d) => { log += d.toString(); });
  p.stdin.on('error', () => {});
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
    const ur = setTimeout(() => { ventende.delete(id); fejl(new Error(`intet svar på ${method} efter ${frist} ms; log:\n${log}`)); }, frist);
    ur.unref?.();
    ventende.set(id, (m) => { clearTimeout(ur); ok(m); });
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

function handoverAf(r) {
  for (const del of r.dele) { try { const o = JSON.parse(del); if (o && o.handover) return o.handover; } catch {} }
  return null;
}

// ── Attrappen af Computer MCP ────────────────────────────────────────────────────────────────────────────────────────────────
// Vinduerne, som et skrivebordsvaerktoej ser dem: et pr. vindue, med den synlige fanes titel og adresse (ingen fane-id'er).
function computerMcp(v) {
  const attrap = {
    haendelser: [],                   // alt, der er trykket eller valgt
    vinduer: () => [...v.faner.values()].map((f) => ({ vindue: f.windowId, title: f.title, url: f.url })),
    overtag(h, titel, trin) {
      const passer = attrap.vinduer().filter((w) => w.url === h.tab.url && w.title === titel);
      if (passer.length !== 1) return { ok: false, grund: `${passer.length} vinduer passer: spoerg personen`, vinduer: passer.length };
      attrap.haendelser.push({ vindue: passer[0].vindue, vaeg: h.wall });
      trin(passer[0]);
      return { ok: true, vindue: passer[0].vindue };
    },
  };
  return attrap;
}

describe('E7: væg, handover, skrivebordstrin, retur til samme fane (ægte server, offscreen og baggrund; attrap-CMCP)', () => {
  let s, sokkel, v, u, udfoer, cmcp;
  const kommandoer = [];
  const PORT_TILSTAND = { port: 0, gen: 'g-e7' };

  before(async () => {
    s = await startServer();
    const foerste = s.kald('browser_list_tabs');
    foerste.catch(() => {});
    await venteTil(() => { const m = s.log().match(/listening on ws:\/\/127\.0\.0\.1:(\d+)/); if (m) PORT_TILSTAND.port = Number(m[1]); return PORT_TILSTAND.port; }, 60000);
    assert.ok(PORT_TILSTAND.port >= 29900 && PORT_TILSTAND.port <= 29919, `porten ${PORT_TILSTAND.port} ligger uden for 29900-29919`);
    sokkel = await new FalskUdvidelse({ port: PORT_TILSTAND.port, auto: false, instans: '0123456789abcdef' }).forbind();
    sokkel.ws.on('message', (d) => {
      const m = JSON.parse(String(d));
      if (!m.method) return;
      kommandoer.push(m.method);
      if (udfoer) udfoer({}, PORT_TILSTAND, m);
      else sokkel.send({ id: m.id, result: { ok: true, tabs: [] } });
    });
    sokkel.send({ type: 'hello', extensionId: sokkel.id, version: '1.34.0', name: null, instance: '0123456789abcdef', profile: null });
    await venteTil(() => s.log().includes('Chrome extension connected'), 60000);
    await foerste;
  });
  after(() => { try { sokkel?.luk(); } catch {} try { s?.p.kill('SIGKILL'); } catch {} });

  /** En frisk udvidelse og verden, med sessionens fane(r). Den foerste er den aktive. */
  function scene(...faner) {
    v = verden();
    for (const f of faner) v.fane(f.id, f.url, f.title, f.windowId ?? 1);
    u = udvidelse(v);
    u.hent('sessions').set(PORT_TILSTAND.port, { tabIds: new Set(faner.map((f) => f.id)), activeTabId: faner[0].id, groupId: 1, label: 't', color: 'blue' });
    udfoer = bro(u, sokkel);
    cmcp = computerMcp(v);
    return v;
  }
  const aktivFane = () => u.hent('sessions').get(PORT_TILSTAND.port).activeTabId;
  const vis = (r) => `svar: ${r.tekst.slice(0, 700)}`;

  test('E7 T2: file-access-off -> CMCP slår kontakten til -> samme kald lykkes på samme fane', async () => {
    const fane = { id: 41, url: 'https://upload.test/form', title: 'Upload-prøve' };
    scene(fane);
    const filer = [join(s.cwd, 'a.png')];
    const foer = await s.kald('browser_upload_file', { selector: '#f', files: filer });
    const h = handoverAf(foer);
    assert.ok(h, `intet handover; ${vis(foer)}`);
    assert.match(h.wall, /^T2 /);
    assert.deepEqual(h.tab, { id: 41, url: fane.url });
    const trin = cmcp.overtag(h, fane.title, () => { v.filadgang = true; });
    assert.deepEqual(trin, { ok: true, vindue: 1 }, 'attrappen skal finde netop agentens vindue, ikke det andet');
    const efter = await s.kald('browser_upload_file', { selector: '#f', files: filer });
    assert.equal(handoverAf(efter), null, `væggen er væk; ${vis(efter)}`);
    assert.match(efter.tekst, /"ok": ?true/, vis(efter));
    assert.deepEqual(v.valgte, ['a.png']);
    assert.ok(v.injektioner.length && v.injektioner.every((id) => id === 41), `alt ramte fane 41: ${v.injektioner}`);
    assert.equal(aktivFane(), 41);
  });

  test('E7 T3: filvælger uden felt -> CMCP vælger den syntetiske fil i dialogen -> siden læses tilbage på samme fane', async () => {
    const fane = { id: 45, url: 'https://upload.test/drop', title: 'Vedhæft' };
    scene(fane);
    v.udenFilfelt = true;
    const foer = await s.kald('browser_drop_file', { selector: '#knap', files: [join(s.cwd, 'a.png')] });
    const h = handoverAf(foer);
    assert.ok(h, `intet handover; ${vis(foer)}`);
    assert.match(h.wall, /^T3 /);
    assert.deepEqual(h.tab, { id: 45, url: fane.url });
    assert.equal(v.dialogAaben, true);
    assert.equal(cmcp.overtag(h, fane.title, () => { v.valgte = ['a.png']; v.dialogAaben = false; }).ok, true);
    const efter = await s.kald('browser_get_page_content');
    assert.match(efter.tekst, /Valgt: a\.png/, vis(efter));
    assert.ok(v.injektioner.every((id) => id === 45), `alt ramte fane 45: ${v.injektioner}`);
    assert.equal(aktivFane(), 45);
  });

  test('E7 T16 og T20: instruktionens to linjer står ordret, så ingen ny rute eller browser kan loves', () => {
    assert.ok(s.instruktioner.includes("\n- Chrome's own autofill popups have no route here or on the desktop: do not pick from them; " +
      'fill the fields with browser_fill.\n'), 'T16: autofill har ingen rute, heller ikke på skrivebordet');
    assert.ok(s.instruktioner.includes('\n- Only Google Chrome is measured: Safari and Firefox are not supported.\n'), 'T20: kun Google Chrome');
  });

  for (const [nr, navn, url, sted, besked] of [
    [1, 'Chrome Web Store', 'https://chromewebstore.google.com/detail/x', 'scriptFejl', 'The extensions gallery cannot be scripted.'],
    [7, 'ExtensionsSettings-politik', 'https://intern.firma.test/', 'scriptFejl', 'This page cannot be scripted due to an ExtensionsSettings policy.'],
  ]) {
    test(`E7 T${nr} ${navn}: fejlvejen bærer fanen gennem baggrund og offscreen, og retur rammer samme fane`, async () => {
      const fane = { id: 50 + nr, url, title: navn };
      scene(fane);
      v[sted].set(fane.id, besked);
      const foer = await s.kald('browser_get_page_content');
      assert.equal(foer.isError, true, vis(foer));
      const h = handoverAf(foer);
      assert.ok(h, `intet handover; ${vis(foer)}`);
      assert.match(h.wall, new RegExp(`^T${nr} `));
      assert.deepEqual(h.tab, { id: fane.id, url });
      assert.equal(cmcp.overtag(h, navn, () => { v[sted].delete(fane.id); }).ok, true);
      const efter = await s.kald('browser_get_page_content');
      assert.equal(efter.isError, false, vis(efter));
      assert.match(efter.tekst, /Syntetisk T21-tekst/);
      // 10.1: the tool first asks whether the page answers, so there may be more than one call - all of them in the same tab.
      assert.ok(v.injektioner.length >= 1 && v.injektioner.every((id) => id === fane.id), `returkaldet ramte samme fane: ${v.injektioner}`);
      assert.equal(aktivFane(), fane.id);
    });
  }

  test('E7 T5 chrome://: handover også, når agenten har andre faner (det svar, et ægte kald får)', async () => {
    const chromeFane = { id: 61, url: 'chrome://extensions/', title: 'Extensions' };
    scene(chromeFane, { id: 62, url: 'https://arbejde.test/', title: 'Arbejde' });
    const foer = await s.kald('browser_get_page_content');
    assert.equal(foer.isError, true, vis(foer));
    const h = handoverAf(foer);
    assert.ok(h, `intet handover; ${vis(foer)}`);
    assert.match(h.wall, /^T5 /);
    assert.deepEqual(h.tab, { id: 61, url: chromeFane.url });
    assert.equal(cmcp.overtag(h, 'Extensions', () => {}).ok, true);
    assert.deepEqual(v.injektioner, [], 'intet kald naaede nogen side');
    assert.equal(aktivFane(), 61, 'den aktive fane er ikke skiftet bag agentens ryg');
  });
  test('E7 T5 adgangskodesiden med andre faner: intet handover', async () => {
    scene({ id: 63, url: 'chrome://password-manager/passwords', title: 'Passwords' }, { id: 64, url: 'https://arbejde.test/', title: 'Arbejde' });
    const r = await s.kald('browser_get_page_content');
    assert.equal(r.isError, true, vis(r));
    assert.equal(handoverAf(r), null, vis(r));
  });

  test('E7 T6: en anden udvidelses side giver handover gennem hele kæden', async () => {
    const fane = { id: 71, url: `chrome-extension://${FREMMED}/options.html`, title: 'Anden udvidelse' };
    scene(fane);
    const r = await s.kald('browser_get_page_content');
    const h = handoverAf(r);
    assert.ok(h, `intet handover; ${vis(r)}`);
    assert.match(h.wall, /^T6 /);
    assert.deepEqual(h.tab, { id: 71, url: fane.url });
  });

  test('E7 T19: Browser MCPs egen side -> intet handover, intet skrivebordstrin, ingen input, fanen urørt', async () => {
    const fane = { id: 72, url: `chrome-extension://${EGET}/popup.html`, title: 'Agent360 Browser MCP' };
    scene(fane);
    for (const [vaerktoej, args] of [['browser_get_page_content', {}], ['browser_click', { selector: '#stop' }], ['browser_fill', { selector: '#code', value: '123456' }]]) {
      const r = await s.kald(vaerktoej, args);
      assert.equal(r.isError, true, `${vaerktoej}: ${vis(r)}`);
      assert.match(r.tekst, /own extension pages/, `${vaerktoej}: ${vis(r)}`);
      assert.equal(handoverAf(r), null, `${vaerktoej} må ikke sende skrivebordsværktøjet til vores egen kontrolflade`);
      assert.doesNotMatch(r.tekst, /computer/i, `${vaerktoej}: ${vis(r)}`);
    }
    assert.equal(u.optager.antal('debugger.sendCommand'), 0);
    assert.deepEqual(v.injektioner, []);
    assert.deepEqual(cmcp.haendelser, []);
    assert.equal(aktivFane(), 72);
  });

  test('E7 T17: dækket vindue -> handover; passer to vinduer, trykker værktøjet ikke', async () => {
    const fane = { id: 81, url: 'https://covered.test/', title: 'Dækket' };
    scene(fane);
    v.fane(82, fane.url, fane.title, 3);   // samme adresse og titel i et andet vindue, uden for sessionen
    u.ctx.chrome.debugger.sendCommand = (_t, metode) => (metode === 'Page.captureScreenshot' ? new Promise(() => {}) : Promise.resolve({}));
    const r = await s.kald('browser_screenshot');
    const h = handoverAf(r);
    assert.ok(h, `intet handover; ${vis(r)}`);
    assert.match(h.wall, /^T17 /);
    assert.deepEqual(h.tab, { id: 81, url: fane.url });
    assert.match(h.step, /asks the person if more than one window fits/);
    const trin = cmcp.overtag(h, fane.title, () => {});
    assert.equal(trin.ok, false);
    assert.equal(trin.vinduer, 2);
    assert.deepEqual(cmcp.haendelser, []);
  });

  test('E7 T18: en fejlet debugger på en almindelig side sender ingen til Annuller', async () => {
    const fane = { id: 83, url: 'https://almindelig.test/', title: 'Almindelig' };
    scene(fane);
    v.attachFejl.set(83, 'Cannot attach to this target.');
    const r = await s.kald('browser_upload_file', { selector: '#f', files: [join(s.cwd, 'a.png')] });
    assert.match(r.tekst, /debugger banner/, `det ægte reattach-råd skal være i svaret: ${vis(r)}`);
    assert.doesNotMatch(r.tekst, ANNULLER, 'T18: intet svar må sende nogen til Annuller');
    assert.equal(handoverAf(r), null, vis(r));
  });

  test('E7 T21: sidens tekst kommer uændret frem, og filen, skrivebordsværktøjet skriver, har samme bytes', async () => {
    const fane = { id: 91, url: 'https://tekst.test/', title: 'Tekst' };
    scene(fane);
    const r = await s.kald('browser_get_page_content');
    assert.equal(r.isError, false, vis(r));
    const svar = JSON.parse(r.dele[0]);
    const laest = svar.content ?? svar.text;
    assert.equal(laest, SIDETEKST, vis(r));
    const fil = join(s.cwd, 't21-textedit.txt');   // staar for TextEdit-fixturen
    writeFileSync(fil, laest);
    const sum = (b) => createHash('sha256').update(b).digest('hex');
    assert.equal(sum(readFileSync(fil)), sum(Buffer.from(SIDETEKST, 'utf8')));
  });
});
