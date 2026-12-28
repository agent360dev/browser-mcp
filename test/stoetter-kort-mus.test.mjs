/**
 * Oenske-kortet med rigtige musehaendelser: den AEGTE popup.html og popup.js i en rigtig, hovedloes Chrome med sin egen tomme profil.
 * DOM-attrappen i stoetter-kort.test.mjs kender ikke forskel paa click og auxclick og kan ikke se en fane, browseren selv aabner; det kan denne.
 * Chrome styres gennem et roer (--remote-debugging-pipe), saa der bruges ingen port, og intet navn slaas op paa nettet. Kun chrome.* er en attrap.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROD } from './hjaelp/udvidelses-sele.mjs';

const CHROME = ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/opt/google/chrome/chrome'].find((p) => existsSync(p));
const VALG = process.platform === 'linux' && CHROME ? { timeout: 90000 } : { skip: 'kraever Google Chrome paa Linux' };
const OENSKE_URL = 'https://github.com/agent360dev/browser-mcp/issues/new?template=wish.yml';
const POPUP = pathToFileURL(join(ROD, 'extension/popup.html')).href;
const vent = (ms) => new Promise((ok) => setTimeout(ok, ms));

// Attrappen ligger foran popup.js. Lageret er sidens localStorage; proeven baerer det selv videre, naar popuppen aabnes igen (file:// goer det ikke).
const ATTRAP = `(() => {
  const nu = Date.now();
  if (!localStorage.lager) localStorage.lager = JSON.stringify({
    actionLog: Array.from({ length: 40 }, (_, i) => ({ time: nu - i * 1000, method: 'navigate', category: 'safe', session: 'Claude 1', color: 'blue' })),
    bmcpStoetter: { stjerne: { svar: 'klik', t: nu - 2e6 }, folg: { svar: 'folg', t: nu - 1e6 } } });
  window.faner = [];
  window.chrome = {
    runtime: { lastError: null, sendMessage: async (m) => (m.type === 'bmcp_parring'
      ? { ok: true, venter: [], afviste: [], alarmer: [], parret: null, servere: [], nylig: false, vedvarende: true } : { ok: true }) },
    storage: { onChanged: { addListener() {} }, local: {
      get: (d, cb) => setTimeout(() => cb({ ...d, ...JSON.parse(localStorage.lager) })),
      set: (o, cb) => setTimeout(() => { localStorage.lager = JSON.stringify({ ...JSON.parse(localStorage.lager), ...o }); if (cb) cb(); }) } },
    tabs: { get: async () => ({}), create: (o) => { window.faner.push({ ...o, gemt: JSON.parse(localStorage.lager).bmcpStoetter.oenske?.svar ?? null }); } },
    action: { setBadgeText() {} } };
})();`;

/** Start Chrome, og giv `kald(metode, parametre, session)` og listen over haendelser. */
function startChrome(profil) {
  const p = spawn(CHROME, ['--headless=new', `--user-data-dir=${profil}`, '--remote-debugging-pipe', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--host-resolver-rules=MAP * ~NOTFOUND', 'about:blank'],
  { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const venter = new Map();
  const haendelser = [];
  let id = 0;
  let rest = '';
  p.stdio[4].setEncoding('utf8').on('data', (d) => {
    const dele = (rest + d).split('\0');
    rest = dele.pop();
    for (const m of dele.map((x) => JSON.parse(x))) {
      if (!m.id) { haendelser.push(m); continue; }
      const v = venter.get(m.id);
      venter.delete(m.id);
      if (m.error) v.fejl(new Error(m.error.message)); else v.ok(m.result);
    }
  });
  const doed = new Promise((ok) => p.once('exit', ok));
  doed.then(() => { for (const v of venter.values()) v.fejl(new Error('Chrome lukkede')); });
  p.stdio[3].on('error', () => {});
  const kald = (method, params = {}, sessionId) => new Promise((ok, fejl) => {
    venter.set(++id, { ok, fejl });
    p.stdio[3].write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
  });
  // Browser.close lader Chrome afslutte sine underprocesser foerst; draebes kun hovedprocessen, skriver de videre i profilen, mens den slettes.
  const luk = async () => {
    kald('Browser.close').catch(() => {});
    const noed = setTimeout(() => p.kill('SIGKILL'), 10000);
    await doed;
    clearTimeout(noed);
  };
  return { kald, haendelser, luk };
}

for (const [navn, knap, faner] of [
  ['venstreklik', 'left', [{ url: OENSKE_URL, gemt: 'klik' }]],
  ['midterklik', 'middle', [{ url: OENSKE_URL, active: false, gemt: 'klik' }]],
]) {
  test(`oensket i rigtig Chrome: et ${navn} paa «Make a wish» gemmer svaret, aabner netop én fane, og kortet er vaek, naar popuppen aabnes igen`, VALG, async () => {
    const profil = mkdtempSync(join(tmpdir(), 'bmcp-kort-mus-'));
    const c = startChrome(profil);
    try {
      const { targetId } = await c.kald('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await c.kald('Target.attachToTarget', { targetId, flatten: true });
      const paa = (m, a) => c.kald(m, a, sessionId);
      const laes = async (expression) => (await paa('Runtime.evaluate', { expression, returnByValue: true })).result.value;
      const synlig = () => laes("document.getElementById('kortOenske').hidden === false");
      const aabn = async () => {
        await paa('Page.navigate', { url: POPUP });
        for (let i = 0; i < 100 && !(await laes(`location.href === ${JSON.stringify(POPUP)} && document.readyState === 'complete'`)); i++) await vent(50);
        await vent(300);
      };
      await paa('Page.enable');
      await paa('Network.enable');
      await paa('Page.addScriptToEvaluateOnNewDocument', { source: ATTRAP });
      await aabn();
      assert.equal(await synlig(), true, 'kortet staar der ikke fra begyndelsen');
      const hentet = c.haendelser.filter((h) => h.method === 'Network.requestWillBeSent').map((h) => h.params.request.url);
      assert.deepEqual(hentet, [POPUP, new URL('popup.js', POPUP).href], 'popuppen hentede andet end sine egne to filer');

      await c.kald('Target.setDiscoverTargets', { discover: true });
      await vent(200);
      const foer = c.haendelser.length;
      const midt = await laes("(() => { const n = document.getElementById('oenskeGo'); n.scrollIntoView({ block: 'center' }); const r = n.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()");
      for (const type of ['mousePressed', 'mouseReleased']) await paa('Input.dispatchMouseEvent', { type, ...midt, button: knap, clickCount: 1 });
      await vent(1000);
      const selv = c.haendelser.slice(foer).filter((h) => h.method === 'Target.targetCreated' && h.params.targetInfo.type === 'page');
      assert.deepEqual({ faner: await laes('window.faner'), browserensEgne: selv.length }, { faner, browserensEgne: 0 });
      assert.equal(await synlig(), false, 'kortet staar der stadig efter klikket');
      const lager = await laes('localStorage.lager');
      await paa('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.lager = ${JSON.stringify(lager)};` });
      await aabn();
      assert.equal(await laes('localStorage.lager'), lager, 'lageret fulgte ikke med');
      assert.equal(await synlig(), false, 'kortet kom igen, da popuppen blev aabnet igen');
    } finally {
      await c.luk();
      rmSync(profil, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  });
}
