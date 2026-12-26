// 10.12 (8): a live bridge whose thread is busy for some seconds is not replaced. The real offscreenSvarer, on a clock the test moves.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './hjaelp/del-10-12-ens.mjs';

async function ask(folder, freeAfter) {   // the document answers every ping that waits when its thread is free again; null: never
  const src = readFileSync(join(ROOT, folder, 'background.js'), 'utf8').replace(/\r\n/g, '\n');   // a Windows checkout may have CRLF
  const from = src.indexOf('async function offscreenSvarer()');
  const code = src.slice(from, src.indexOf('\n}\n', from) + 2);
  let now = 0, timers = [], pings = 0;
  const setTimeout = (f, ms) => { timers.push({ f, at: now + ms }); };
  const chrome = { runtime: { getManifest: () => ({ version: '1' }), sendMessage: () => { pings++; return new Promise((ok) => {
    if (freeAfter !== null) setTimeout(() => ok({ ok: true, version: '1' }), Math.max(0, freeAfter - now));
  }); } } };
  let result;
  new Function('chrome', 'setTimeout', `${code}; return offscreenSvarer();`)(chrome, setTimeout).then((r) => { result = { alive: r, at: now, pings }; });
  while (!result) {
    await new Promise((ok) => setImmediate(ok));
    if (result) break;
    timers.sort((a, b) => a.at - b.at);
    const t = timers.shift();
    assert.ok(t, 'nothing left to wait for');
    now = t.at; t.f();
  }
  return result;
}
for (const folder of ['extension', 'mcp-server/extension']) {
  test(`10.12 #8: a bridge that is busy for 4.5 s and for 9 s is alive (${folder})`, async () => {
    for (const ms of [0, 1400, 4500, 9000]) assert.equal((await ask(folder, ms)).alive, true, `busy for ${ms} ms`);
  });
  test(`10.12 #8: a dead bridge is found after 10 s and two pings (${folder})`, async () => {
    assert.deepEqual(await ask(folder, null), { alive: false, at: 10000, pings: 2 });
  });
}
