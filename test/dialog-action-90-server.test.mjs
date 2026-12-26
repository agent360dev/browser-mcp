/**
 * #90 (1.36): en 1.36-server foran en udvidelse fra foer 1.36.
 *
 * Chrome opdaterer en installeret udvidelse i sit eget tempo, saa en ny server moeder en gammel udvidelse i et stykke tid. En
 * udvidelse fra foer 1.36 accepterer en confirm og svarer en prompt, naar handle_dialog ikke har noget action - ogsaa armeret,
 * og ogsaa med leave_page: true alene. Vaerktoejsteksten lover det modsatte, saa serveren holder loeftet, som den gjorde for
 * leave_page i 1.33 (test/dialog-gammel-udvidelse.test.mjs):
 *  - uden action (eller med et andet action end accept/dismiss) -> action-required, sent:false, intet sendt - naar udvidelsen
 *    ikke melder evnen (dialog_action_required) og ikke er 1.36.0+.
 *  - med action sendes kaldet uroert; en udvidelse, der melder evnen eller er 1.36.0+, faar ogsaa kaldet uden action.
 *  - action-required fra udvidelsen selv er en fejl for klienten (isError), som leave-page-required.
 * Broen koerer AEGTE (test/hjaelp/bro-model.mjs) med falske udvidelser paa rigtige porte; isError maales paa en startet server.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { broModel, falskUdvidelse, venteTil, WebSocket, sporProces, proeve as test } from './hjaelp/bro-model.mjs';
import { ledigtSpaend } from './hjaelp/ledigt-spaend.mjs';
import { tomtHjem } from './hjaelp/tomt-hjem.mjs';

const ID = 'a'.repeat(32);
const I1 = '1111111111111111';

async function bro() {
  const base = await ledigtSpaend(5);
  return broModel({ BROWSER_MCP_BASE_PORT: String(base), BROWSER_MCP_MAX_PORT: String(base + 4) }, { genforsoegMs: 100 });
}

/** En udvidelse med `version` (null = melder ingen); `vaern` = dialog_leave_page (1.33), `handling` = dialog_action_required (1.36). */
async function udvidelse(m, version, { vaern = true, handling = false } = {}) {
  assert.equal(await m.k('sikrePort(standardBane)'), true);
  const p = await m.k('standardBane.activePort');
  const hello = { type: 'hello', extensionId: ID, name: null, instance: I1 };
  if (version !== null) hello.version = version;
  if (vaern) hello.dialog_leave_page = true;
  if (handling) hello.dialog_action_required = true;
  const e = await falskUdvidelse(p, { id: ID, hello });
  e.ws.on('message', (d) => { const msg = JSON.parse(String(d)); if (msg.method) e.svar(msg.id, { ok: true }); });
  assert.ok(await venteTil(() => m.k(`liveConnections(standardBane).filter((c) => c.harHilst && c.version === ${JSON.stringify(version)}).length`) === 1));
  return e;
}

let n = 0;
function kald(m, method, params) {
  const id = '__k' + (++n);
  return new Promise((ok) => {
    m.ctx[id] = (r) => ok(JSON.parse(JSON.stringify(r)));
    m.k(`sendToExtension(${JSON.stringify(method)}, ${JSON.stringify(params)}, 5000, standardBane)` +
      `.then((r) => ${id}({ ok: r }), (e) => ${id}({ fejl: e.message, svar: e.svar || null }))`);
  });
}

/** handle_dialog-kald, udvidelsen har modtaget - efter et svar paa list_tabs, saa tidligere beskeder er naaet frem. */
async function sendteDialoger(m, e) {
  assert.deepEqual((await kald(m, 'list_tabs', {})).ok, { ok: true });
  return e.kom.filter((k) => k.method === 'handle_dialog');
}

async function afvist(m, params, version) {
  const r = await kald(m, 'handle_dialog', params);
  assert.equal(r.svar?.error, 'action-required', `${JSON.stringify(params)}: ${JSON.stringify(r)}`);
  assert.equal(r.svar.sent, false);
  assert.equal(r.svar.extension_version, version);
  assert.equal(r.svar.needs, '1.37.0');
  assert.match(r.svar.note, /action "accept" or "dismiss"/);
  assert.match(r.svar.note, /browser_ask_user/);
}

async function uroert(m, e, params) {
  const foer = e.kom.length;
  const r = await kald(m, 'handle_dialog', params);
  assert.deepEqual(r.ok, { ok: true }, `${JSON.stringify(params)}: ${JSON.stringify(r)}`);
  const sendt = e.kom.slice(foer).find((k) => k.method === 'handle_dialog');
  assert.deepEqual(sendt?.params, params, 'serveren aendrede kaldet til en udvidelse, der selv lader en confirm staa');
}

for (const version of ['1.33.0', '1.35.0']) {
  test(`#90: udvidelse ${version} (uden evnen): handle_dialog uden action afvises - intet sendes, ogsaa ikke med leave_page`, async () => {
    const m = await bro();
    try {
      const e = await udvidelse(m, version);
      for (const params of [{}, { leave_page: true }, { text: 'Gustav' }, { wait: true }, { action: 'ok' }, { timeout: 5000 }]) {
        await afvist(m, params, version);
      }
      assert.equal((await sendteDialoger(m, e)).length, 0, 'et kald uden action blev sendt til en udvidelse, der accepterer confirm');
      // Med action sendes det, som det er.
      await uroert(m, e, { action: 'accept' });
      await uroert(m, e, { action: 'dismiss', wait: true, timeout: 5000 });
    } finally { m.luk(); }
  });
}

test('#90: en udvidelse, der melder evnen (grenens 1.37 hedder 1.35.0 til --prepare), eller er 1.37.0, faar kaldet uden action uroert', async () => {
  for (const [version, handling] of [['1.35.0', true], ['1.37.0', false], ['1.37.1', true]]) {
    const m = await bro();
    try {
      const e = await udvidelse(m, version, { handling });
      await uroert(m, e, {});
      await uroert(m, e, { text: 'Gustav', timeout: 5000 });
    } finally { m.luk(); }
  }
});

test('#90: en udvidelse fra foer 1.33 faar heller ikke leave_page:true uden action - med action sendes det, loftet paa 30 s', async () => {
  const m = await bro();
  try {
    const e = await udvidelse(m, '1.31.0', { vaern: false });
    await afvist(m, { leave_page: true }, '1.31.0');
    assert.equal((await sendteDialoger(m, e)).length, 0);
    const foer = e.kom.length;
    const r = await kald(m, 'handle_dialog', { action: 'accept', leave_page: true, timeout: 60000 });
    assert.deepEqual(r.ok, { ok: true }, JSON.stringify(r));
    assert.deepEqual(e.kom.slice(foer).find((k) => k.method === 'handle_dialog')?.params,
      { action: 'accept', leave_page: true, timeout: 30000 });
  } finally { m.luk(); }
});

// ── isError: en AEGTE server med en falsk udvidelse (som serveren-proeven i dialog-1303) ──────────────────────────────────
const SRV = fileURLToPath(new URL('../mcp-server/index.js', import.meta.url));

/** Starter serveren, lader en falsk 1.30.2-udvidelse svare `result`, og kalder browser_handle_dialog med `args`. */
async function vaerktoejskald(args, result) {
  const base = await ledigtSpaend(5), maks = base + 4;
  const p = sporProces(spawn(process.execPath, [SRV], { stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, ...tomtHjem(), BROWSER_MCP_BASE_PORT: String(base), BROWSER_MCP_MAX_PORT: String(maks) } }));
  p.stderr.on('data', () => {});
  const sokler = [];
  let stop = false;
  const forbundet = new Set();
  const proev = () => {
    if (stop) return;
    for (let port = base; port <= maks; port++) {
      if (forbundet.has(port)) continue;
      forbundet.add(port);
      const ws = new WebSocket(`ws://127.0.0.1:${port}`, { origin: 'chrome-extension://' + ID });
      ws.on('error', () => {});
      ws.on('close', () => forbundet.delete(port));
      ws.on('open', () => { sokler.push(ws); ws.send(JSON.stringify({ type: 'hello', extensionId: ID, version: '1.30.2', name: 'fake' })); });
      ws.on('message', (d) => {
        let msg; try { msg = JSON.parse(d); } catch { return; }
        if (msg.id !== undefined) ws.send(JSON.stringify({ id: msg.id, result }));
      });
    }
    setTimeout(proev, 400);
  };
  proev();
  let buf = '';
  try {
    return await new Promise((ok) => {
      const ur = setTimeout(() => ok(null), 40000);
      p.stdout.on('data', (d) => {
        buf += d;
        for (const l of buf.split('\n')) {
          let msg; try { msg = JSON.parse(l); } catch { continue; }
          if (msg.id === 2) { clearTimeout(ur); ok(msg.result); }
        }
      });
      p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize',
        params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '1' } } }) + '\n');
      p.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
      p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call',
        params: { name: 'browser_handle_dialog', arguments: args } }) + '\n');
    });
  } finally {
    stop = true;
    for (const s of sokler) try { s.terminate(); } catch {}
    p.kill('SIGKILL');
  }
}

test('#90: action-required er en fejl for klienten (isError) - fra udvidelsen og fra serverens egen vagt', async () => {
  const fraUdvidelsen = await vaerktoejskald({ action: 'dismiss' },
    { ok: false, error: 'action-required', dialog_type: 'confirm', message: 'Delete this item?', sent: false });
  assert.ok(fraUdvidelsen, 'intet svar fra serveren');
  assert.equal(fraUdvidelsen.isError, true, `en agent laeser ellers «action-required» som et gennemfoert kald: ${JSON.stringify(fraUdvidelsen)}`);
  assert.match(fraUdvidelsen.content[0].text, /action-required/);
  const fraVagten = await vaerktoejskald({ leave_page: true }, { ok: true, armed: true, action: 'accept' });
  assert.ok(fraVagten, 'intet svar fra serveren');
  assert.equal(fraVagten.isError, true, JSON.stringify(fraVagten));
  assert.match(fraVagten.content[0].text, /"error": ?"action-required"/, 'den gamle udvidelse fik kaldet uden action');
  assert.match(fraVagten.content[0].text, /"sent": ?false/);
}, 120000);
