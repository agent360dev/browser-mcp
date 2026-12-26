import './felter-10-9-kopier.mjs';
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { TOOLS } from '../mcp-server/tools.js';
import { FalskUdvidelse, venteTil } from './hjaelp/falsk-udvidelse.mjs';
import { server } from './felter-10-9-hjaelp.mjs';
import { FACIT } from './felter-10-9-noter-facit.mjs';

// A note the tool gave with a refusal on fa364592 is still there. Two ways to run it:
//   node --test test/felter-10-9-noter.test.mjs                               fake extension, which replays the recorded answers
//   node scripts/flow-isoleret.mjs --koer test/felter-10-9-noter.test.mjs     the real extension in Chrome
const chrome = !!process.env.FLOW_CDP_PORT;
let s, web, home, extension, current;
before(async () => {
  if (chrome) {
    web = createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end('<!doctype html><title>notes</title><input id="a"><div id="top">Top</div>'); });
    await new Promise((ok, fejl) => { web.once('error', fejl); web.listen(22086, '127.0.0.1', ok); });
    s = await server();
    const r = await s.call('browser_navigate', { url: 'http://127.0.0.1:22086', new_tab: true });
    assert.equal(r.json?.ok, true, r.text);
    return;
  }
  home = mkdtempSync(join(tmpdir(), 'notes-109-'));
  s = await server({ HOME: home, USERPROFILE: home, BROWSER_MCP_EXTENSION_ID: '', BROWSER_MCP_PROFILE: '', BROWSER_MCP_TOKEN: '' });
  const first = s.call('browser_list_tabs');
  first.catch(() => {});
  assert.ok(await venteTil(() => /listening on ws:/.test(s.log())));
  const port = Number(s.log().match(/listening on ws:\/\/127\.0\.0\.1:(\d+)/)[1]);
  extension = await new FalskUdvidelse({ port, version: '1.37.0', svar: m => m.method === 'list_tabs' ? { tabs: [] } : current?.answer || { ok: true } }).forbind();
  extension.hilsen();
  const pair = await first;
  extension.indsaetKode(pair.json.code);
  await extension.ventPaa('pair_ok');
  assert.ok(await venteTil(() => extension.parret));
});
after(async () => {
  extension?.luk(); await s?.stop();
  if (web) { web.closeAllConnections(); await new Promise(r => web.close(r)); }
  if (home) rmSync(home, { recursive: true, force: true });
});
test('the recorded answers cover every published tool', () => {
  assert.deepEqual([...new Set(FACIT.map(f => 'browser_' + f.tool))].sort(), TOOLS.map(t => t.name).sort());
  assert.equal(TOOLS.length, 51);
});
for (const f of FACIT) {
  test(`${f.note ? 'the note is kept' : 'the call is refused'}: ${f.tool} ${JSON.stringify(f.args)}`, async () => {
    current = f;
    const sent = extension?.kommandoer.length;
    const r = await s.call('browser_' + f.tool, f.args);
    assert.notEqual(r.json?.ok, true, r.text);
    if (f.note) assert.ok(typeof r.json?.note === 'string' && r.json.note.trim(), 'fa364592 gave a note, and it is gone: ' + r.text);
    else assert.equal(r.json?.sent, false, r.text);
    // Only a call that the extension itself refused with a note may reach it.
    if (extension && !f.answer) assert.equal(extension.kommandoer.length, sent, 'No command may reach the extension');
  });
}
