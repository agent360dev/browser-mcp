/**
 * Den falske udvidelse (test/hjaelp/bro-model.mjs, falskUdvidelse) maa se en kommando, serveren sender i samme oejeblik, forbindelsen aabnes.
 *
 * MAALT 1/12-2026 (partitioner R2, «Command timed out after 15000ms: get_page_content», 1-2 af 44 ved load 40-90, paa 73180aaf og paa parringen):
 * serverens retry-ur kan ramme lige, naar en ny forbindelse er oppe, og kommandoen staar saa i `ws`' egen nextTick-koe, foer `await falskUdvidelse(...)`
 * fortsaetter og proeven naar at saette sin `message`-lytter. Den rigtige udvidelse saetter sin lytter, mens forbindelsen oprettes; den falske missede
 * kommandoen, og kaldet ventede paa et svar, der aldrig kom. Nu faar den foerste lytter, der saettes i aabningens tur, det, der er kommet; en lytter, der
 * saettes senere i en proeve, faar kun det, der kommer efter (ellers ville gamle kommandoer dukke op midt i en proeve).
 *
 * Proeven laver kun en WebSocket-server paa en fri port paa 127.0.0.1 og lukker den selv; ingen filer.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { falskUdvidelse, WebSocket, vent, venteTil } from './hjaelp/bro-model.mjs';

/** En server, der sender en kommando i samme oejeblik, nogen forbinder. */
async function serverDerSenderStraks() {
  const wss = new WebSocket.WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise((ok) => wss.once('listening', ok));
  wss.on('connection', (ws) => { ws.on('error', () => {}); ws.send(JSON.stringify({ id: 7, method: 'tidlig', params: {} })); });
  return wss;
}

test('en kommando, serveren sender straks, naar frem til den foerste lytter, proeven saetter efter await', async () => {
  const wss = await serverDerSenderStraks();
  try {
    const port = wss.address().port;
    let glemt = 0;
    for (let i = 0; i < 60; i++) {
      const e = await falskUdvidelse(port, { hello: null });
      const set = [];
      e.ws.on('message', (d) => set.push(JSON.parse(String(d))));
      await venteTil(() => set.length > 0 || e.kom.length > 0, 2000, 5);
      await vent(10);
      if (set.length !== 1 || set[0].id !== 7) glemt++;
      assert.equal(e.kom.length, 1, 'falskUdvidelse selv har ikke set kommandoen: proeven maaler intet');
      e.luk();
    }
    assert.equal(glemt, 0, `${glemt} af 60 forbindelser fik ikke kommandoen, serveren sendte straks`);
  } finally { wss.close(); }
});

test('en lytter, der saettes senere i en proeve, faar ikke gamle kommandoer afleveret igen - og en anden lytter i aabningens tur heller ikke dobbelt', async () => {
  const wss = await serverDerSenderStraks();
  try {
    const port = wss.address().port;
    // Senere lytter: kommandoen er kommet og vaek; lytteren faar intet.
    const e = await falskUdvidelse(port, { hello: null });
    await venteTil(() => e.kom.length === 1, 3000, 5);
    await vent(30);
    const sent = [];
    e.ws.on('message', (d) => sent.push(JSON.parse(String(d))));
    await vent(50);
    assert.deepEqual(sent, [], 'en lytter, der blev sat efter aabningens tur, fik en gammel kommando afleveret');
    e.luk();
    // To lyttere i aabningens tur: kun den foerste faar det, der kom foer den; ingen faar noget to gange.
    // MAALT 9/12 (PR #153, macOS-runneren): kommandoen kan ogsaa naa frem, EFTER begge lyttere er sat. Saa faar begge den helt normalt
    // fra ws, og det er rigtigt. Den anden lytter skal derfor kun staa tom, naar kommandoen var kommet, foer lytterne blev sat
    // (f.kom fyldes af hjaelperens egen lytter, som sidder foerst).
    const f = await falskUdvidelse(port, { hello: null });
    const komFoer = f.kom.length;
    const a = [], b = [];
    f.ws.on('message', (d) => a.push(JSON.parse(String(d))));
    f.ws.on('message', (d) => b.push(JSON.parse(String(d))));
    await venteTil(() => f.kom.length === 1, 3000, 5);
    await vent(30);
    assert.equal(a.length, 1, 'den foerste lytter fik ikke kommandoen praecis én gang');
    if (komFoer === 1) assert.equal(b.length, 0, 'den anden lytter fik en gammel kommando afleveret');
    else assert.equal(b.length, 1, 'den anden lytter fik ikke praecis én gang den kommando, der kom efter tilmeldingen');
    f.luk();
  } finally { wss.close(); }
});

test('en kommando, der kommer, efter begge lyttere er sat, naar hver lytter praecis én gang (det sene tilfaelde fra macOS-runneren 9/12)', async () => {
  const wss = new WebSocket.WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise((ok) => wss.once('listening', ok));
  // Serveren sender foerst, naar proeven beder om det, EFTER begge lyttere er sat. (En fast forsinkelse paa 40 ms var for kort under
  // belastning: 1 af 40 koersler 9/12 fik kommandoen foer lytterne.)
  wss.on('connection', (ws) => {
    ws.on('error', () => {});
    ws.on('message', (d) => { if (String(d).includes('"klar"')) ws.send(JSON.stringify({ id: 8, method: 'sen', params: {} })); });
  });
  try {
    const f = await falskUdvidelse(wss.address().port, { hello: null });
    const a = [], b = [];
    f.ws.on('message', (d) => a.push(JSON.parse(String(d))));
    f.ws.on('message', (d) => b.push(JSON.parse(String(d))));
    assert.equal(f.kom.length, 0, 'en kommando kom foer lytterne: proeven maaler ikke det sene tilfaelde');
    f.send({ type: 'klar' });
    await venteTil(() => f.kom.length === 1, 3000, 5);
    await vent(30);
    assert.deepEqual([a.length, b.length], [1, 1], 'en sen kommando skal naa begge lyttere praecis én gang');
    f.luk();
  } finally { wss.close(); }
});
