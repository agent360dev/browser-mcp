/**
 * browser_screenshot({ path }) maa kun skrive inden for arbejdsmappen - ogsaa naar stien gaar gennem et symlink.
 *
 * MAALT 10/9 af Astra (anden runde): vagten var leksikalsk. "ud/x.png" med ud -> en mappe udenfor
 * passerede, fordi stien saa rigtig ud som tekst, og PNG-bytes blev skrevet udenfor. Stien kommer fra
 * en model der laeser fremmede sider.
 *
 * Testen starter en AEGTE server og en falsk udvidelse over WebSocket (samme Origin-header som Chrome
 * saetter), som svarer paa skaermbillede-kaldet med en lille PNG. Saa er det serverens egen skrivevej der proeves.
 */
import { test as nodeTest, after } from 'node:test';
import { deadlines } from './hjaelp/frister.mjs';
import { tomtHjem } from './hjaelp/tomt-hjem.mjs';   // 1.35 (#188): serveren faar et tomt hjem, ikke brugerens
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, symlinkSync, existsSync, rmSync, writeFileSync, linkSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, parse } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ledigtSpaend } from './hjaelp/ledigt-spaend.mjs';

const test = deadlines.test(nodeTest);

const SRV = fileURLToPath(new URL('../mcp-server/index.js', import.meta.url));
const { WebSocket } = createRequire(new URL('../mcp-server/package.json', import.meta.url))('ws');
// ⛔ Var et FAST spaend, og to samtidige suiter ramte derfor hinanden: den ene koersels
// falske udvidelse besvarede den andens server. Se test/hjaelp/ledigt-spaend.mjs.
const servers = new Map();
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

const arbejd = mkdtempSync(join(tmpdir(), 'bmcp-skaerm-'));
const udenfor = mkdtempSync(join(tmpdir(), 'bmcp-skaerm-ude-'));
symlinkSync(udenfor, join(arbejd, 'ud'));                                   // mappe-link ud af arbejdsmappen
symlinkSync(join(udenfor, 'findes-ikke.png'), join(arbejd, 'dinglende.png')); // fil-link til noget der ikke findes endnu
mkdirSync(join(arbejd, 'inde'));
writeFileSync(join(udenfor, 'vigtig.png'), 'BRUGERENS-FIL');
linkSync(join(udenfor, 'vigtig.png'), join(arbejd, 'haard.png'));   // hardlink: samme fil som en udenfor

const boern = [];
const sokler = new Set();
const retryTimers = new Set();
const pending = new Set();
after(async () => {
  for (const timer of retryTimers) clearTimeout(timer);
  for (const socket of sokler) socket.terminate();
  for (const reject of pending) reject(new Error('Screenshot fixture closed'));
  await Promise.all(boern.map((child) => new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
    const timer = setTimeout(resolve, deadlines.exit);
    child.once('close', () => { clearTimeout(timer); resolve(); });
    child.kill('SIGKILL');
  })));
  for (const dir of [arbejd, udenfor]) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

let billederTaget = 0;
async function startServer(cwd) {
  const base = await ledigtSpaend(5);
  const child = spawn(process.execPath, [SRV], { cwd, stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, ...tomtHjem(), BROWSER_MCP_BASE_PORT: String(base), BROWSER_MCP_MAX_PORT: String(base + 4) } });
  boern.push(child);
  child.stderr.on('data', () => {});
  const requests = new Map();
  let buffer = '', nextId = 0, closed = false, connected = false;
  const fail = (error) => {
    closed = true;
    for (const request of requests.values()) request.reject(error);
  };
  child.on('error', fail);
  child.on('close', () => fail(new Error('Screenshot server exited before replying')));
  child.stdin.on('error', fail);
  child.stdout.on('data', (data) => {
    buffer += data;
    let newline;
    while ((newline = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1);
      let message; try { message = JSON.parse(line); } catch { continue; }
      const request = requests.get(message.id);
      if (request) {
        if (message.error) request.reject(new Error(JSON.stringify(message.error)));
        else request.resolve(message);
      }
    }
  });
  const send = (message) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  const request = (method, params) => new Promise((resolve, reject) => {
    if (closed) return reject(new Error('Screenshot server is closed'));
    const id = ++nextId;
    const finish = (callback, value) => {
      clearTimeout(timer); requests.delete(id); pending.delete(onError); callback(value);
    };
    const onError = (error) => finish(reject, error);
    const timer = setTimeout(() => onError(new Error(`Screenshot request timed out: ${method}`)), deadlines.call);
    requests.set(id, { resolve: (value) => finish(resolve, value), reject: onError });
    pending.add(onError);
    send({ id, method, params });
  });
  const connecting = new Set();
  const connect = () => {
    if (closed || connected) return;
    for (let port = base; port < base + 5; port++) {
      if (connecting.has(port)) continue;
      connecting.add(port);
      const socket = new WebSocket(`ws://127.0.0.1:${port}`, { origin: 'chrome-extension://' + 'a'.repeat(32) });
      sokler.add(socket);
      socket.on('error', () => {});
      socket.on('close', () => { connecting.delete(port); sokler.delete(socket); });
      socket.on('open', () => {
        connected = true;
        socket.send(JSON.stringify({ type: 'hello', extensionId: 'a'.repeat(32), version: '1.29.0', name: 'fake' }));
      });
      socket.on('message', (data) => {
        let message; try { message = JSON.parse(data); } catch { return; }
        if (message.id === undefined) return;
        if (message.method === 'screenshot') billederTaget++;
        const result = message.method === 'screenshot' ? { image: 'data:image/png;base64,' + PNG } : {};
        socket.send(JSON.stringify({ id: message.id, result }));
      });
    }
    const timer = setTimeout(() => { retryTimers.delete(timer); connect(); }, deadlines.retry);
    retryTimers.add(timer);
  };
  connect();
  await request('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '1' } });
  send({ method: 'notifications/initialized' });
  return request;
}

async function skaermbillede(sti, cwd = arbejd, ekstra = {}) {
  const key = realpathSync.native(cwd);
  if (!servers.has(key)) servers.set(key, startServer(cwd));
  const request = await servers.get(key);
  return JSON.stringify(await request('tools/call', { name: 'browser_screenshot', arguments: { path: sti, ...ekstra } }));
}

// Positiv kontrol FOERST: bevis at den falske udvidelse faktisk leverer et billede og serveren skriver.
// Uden den ville en vagt der afviser ALT - eller en udvidelse der aldrig svarer - bestaa testene nedenfor.
test('en almindelig undermappe i arbejdsmappen virker', async () => {
  const svar = await skaermbillede('inde/ok.png');
  assert.match(svar, /successfully saved/, `billedet blev ikke gemt: ${svar.slice(0, 240)}`);
  assert.ok(existsSync(join(arbejd, 'inde', 'ok.png')));
});

test('en sti gennem et mappe-symlink ud af arbejdsmappen afvises, og intet skrives udenfor', async () => {
  const svar = await skaermbillede('ud/x.png');
  assert.match(svar, /points outside/, `slap forbi vagten: ${svar.slice(0, 240)}`);
  assert.ok(!existsSync(join(udenfor, 'x.png')), 'PNG-bytes blev skrevet uden for arbejdsmappen');
});

test('en sti der selv er et dinglende symlink afvises, og intet skrives udenfor', async () => {
  const svar = await skaermbillede('dinglende.png');
  assert.match(svar, /points outside/, `slap forbi vagten: ${svar.slice(0, 240)}`);
  assert.ok(!existsSync(join(udenfor, 'findes-ikke.png')), 'filen blev skabt gennem linket, uden for arbejdsmappen');
});

// 1.35 (review af browser_pdf 30/11, maalt): overwrite paa en navngiven pipe frøs hele serveren - skrivningen ventede paa en
// laeser, der aldrig kom, og alle senere kald hang. Noget, der findes og ikke er en almindelig fil, skrives der aldrig til.
test('en navngiven pipe skrives der aldrig til, heller ikke med overwrite - og serveren hænger ikke', { skip: process.platform === 'win32' }, async () => {
  execFileSync('mkfifo', [join(arbejd, 'roer.png')]);
  const foer = billederTaget;
  const t = Date.now();
  const svar = await skaermbillede('roer.png', arbejd, { overwrite: true });
  assert.match(svar, /not a regular file/, `skrev til en pipe: ${svar.slice(0, 200)}`);
  assert.ok(Date.now() - t < deadlines.ms(30000), 'serveren hang paa pipen');
  assert.equal(billederTaget, foer, 'der blev taget et billede, selv om maalet var en pipe');
});

// Astra, tredje runde: en eksisterende HARDLINK er ikke et symlink, men writeFileSync trunkerer den faelles fil.
test('en hardlink til en fil udenfor overskrives ikke', async () => {
  const svar = await skaermbillede('haard.png');
  assert.match(svar, /points outside/, `slap forbi vagten: ${svar.slice(0, 240)}`);
  assert.equal(readFileSync(join(udenfor, 'vigtig.png'), 'utf8'), 'BRUGERENS-FIL', 'filen udenfor blev overskrevet');
});

// MAALT 11/9 (Astra R5 F10, samme klasse): med arbejdsmappen "/" blev praefikset "//", og en sti i en
// almindelig mappe blev afvist som "udenfor".
// 1.36.1 (K9): rettelsen af F10 gjorde en rod til et ja for ALT. En rod som arbejdsmappe begraenser intet, saa en sti afvises nu med en
// tekst, der siger det, og der tages intet billede (test/upload-noeglefiler.test.mjs holder det for upload og PDF).
// Platformens egen rod: "/" paa mac og Linux, "C:\\" (eller hvad drevet nu hedder) paa Windows.
// MAALT 29/9 paa GitHubs Windows-maskine: process.cwd() ligger paa D:, temp-mappen paa C:. Roden skal
// vaere roden af den sti MAALET ligger paa, ikke af den mappe proeven koeres fra.
const roden = parse(arbejd).root;

test('arbejdsmappen "/" (en rod) er ikke et ja til alt: stien afvises og teksten siger hvorfor (K9, afloeser F10)', async () => {
  const maal = join(arbejd, 'inde', 'rod.png');
  const svar = await skaermbillede(maal, roden);
  assert.match(svar, /The working directory is the file system root/, `afvisningen siger ikke hvorfor: ${svar.slice(0, 240)}`);
  assert.doesNotMatch(svar, /successfully saved/, `billedet blev gemt med arbejdsmappen "/": ${svar.slice(0, 240)}`);
  assert.ok(!existsSync(maal), 'filen blev skrevet med arbejdsmappen "/"');
});

// #70 (arasmileska): VS Code starter serveren i «c:\Projects\X», og «C:\Projects\X\shot.png» blev afvist som «points outside»,
// fordi tekst-tjekket skelnede store og smaa bogstaver. Windows' og macOS' standarddiske goer ikke. Proeven koerer kun, hvor
// disken selv er ufoelsom for store og smaa bogstaver (den samme mappe kan naas med den anden stavemaade).
const anden = (sti) => {
  const p = parse(sti);
  const rod = process.platform === 'win32' ? p.root.toLowerCase() : p.root;
  return join(rod, p.dir.slice(p.root.length), p.base.toUpperCase());
};
// Ud fra den rigtige sti (macOS' midlertidige mappe naas ellers gennem /var -> /private/var), saa kun bogstaverne er anderledes.
const arbejdReel = realpathSync.native(arbejd), udenforReel = realpathSync.native(udenfor);
const ufoelsom = existsSync(anden(arbejdReel)) && anden(arbejdReel) !== arbejdReel;
test('#70: en absolut sti med anden bogstavstoerrelse paa arbejdsmappen godtages, hvor disken er ufoelsom', { skip: !ufoelsom && 'disken skelner store og smaa bogstaver' }, async () => {
  const maal = join(anden(arbejdReel), 'inde', 'stor.png');
  const svar = await skaermbillede(maal);
  assert.match(svar, /successfully saved/, `afvist paa bogstavstoerrelsen alene: ${svar.slice(0, 240)}`);
  assert.ok(existsSync(join(arbejd, 'inde', 'stor.png')));
});
test('#70 positiv kontrol: anden bogstavstoerrelse aabner ikke for en mappe udenfor', { skip: !ufoelsom && 'disken skelner store og smaa bogstaver' }, async () => {
  const svar = await skaermbillede(join(anden(udenforReel), 'stor.png'));
  assert.match(svar, /points outside/, `slap forbi vagten: ${svar.slice(0, 240)}`);
  assert.ok(!existsSync(join(udenfor, 'stor.png')), 'PNG-bytes blev skrevet uden for arbejdsmappen');
});

// R93 (Opus, maalt paa GitHubs Windows): arbejdsmappen hed C:\Users\RUNNER~1\..., stien c:\Users\runneradmin\... - samme mappe
// gennem et 8.3-kortnavn. Paa macOS er /var et link til /private/var. En absolut sti stavet gennem et alias for SELVE
// arbejdsmappen (ikke for noget udenfor) skal godtages; afgoerelsen tages paa de kanoniske stier.
const alias = arbejd !== arbejdReel ? arbejd : null;   // mkdtemp's stavemaade, naar den ikke er den kanoniske
test('#70: en absolut sti gennem et alias for arbejdsmappen (/var, 8.3-kortnavn) godtages', { skip: !alias && 'ingen alias-stavemaade paa denne maskine' }, async () => {
  const svar = await skaermbillede(join(alias, 'inde', 'alias.png'), arbejdReel);
  assert.match(svar, /successfully saved/, `afvist paa stavemaaden alene: ${svar.slice(0, 240)}`);
  assert.ok(existsSync(join(arbejdReel, 'inde', 'alias.png')));
});

// 1.33 (R172, MAALT af begge bedoemmere paa d002938): package.json og .vscode/tasks.json i arbejdsmappen blev overskrevet med
// PNG-bytes, og serveren svarede «successfully saved». Stien kommer fra en model, der laeser fremmede sider.
test('1.33: en sti uden billedendelse afvises - projektets filer roeres ikke', async () => {
  writeFileSync(join(arbejd, 'package.json'), '{"name":"brugerens"}');
  mkdirSync(join(arbejd, '.vscode'), { recursive: true });
  writeFileSync(join(arbejd, '.vscode', 'tasks.json'), '{"tasks":[]}');
  // R173 (Opus S1): 'billede.png.json' fanger en endelsesregel uden $-anker.
  // R173 (Opus S3): en afvist sti maa heller ikke efterlade en ny mappe ('nymappe/x.json').
  // R173 (Opus): .jpg/.webp holdt PNG-bytes - billedet er altid PNG, saa kun .png.
  const foer = billederTaget;
  for (const sti of ['package.json', '.vscode/tasks.json', 'ny.txt', 'billede.png.json', 'nymappe/x.json', 'foto.jpg', 'foto.webp']) {
    const svar = await skaermbillede(sti);
    assert.match(JSON.stringify(svar), /must end in \.png/, `${sti}: ${JSON.stringify(svar).slice(0, 200)}`);
  }
  assert.equal(readFileSync(join(arbejd, 'package.json'), 'utf8'), '{"name":"brugerens"}');
  assert.equal(readFileSync(join(arbejd, '.vscode', 'tasks.json'), 'utf8'), '{"tasks":[]}');
  assert.ok(!existsSync(join(arbejd, 'ny.txt')));
  assert.ok(!existsSync(join(arbejd, 'billede.png.json')));
  assert.ok(!existsSync(join(arbejd, 'nymappe')), 'en afvist sti oprettede en mappe');
  assert.equal(billederTaget, foer, 'et skaermbillede blev taget, selv om stien blev afvist (R173, Opus)');
});

test('1.33: et billede, der findes, overskrives kun med overwrite: true', async () => {
  writeFileSync(join(arbejd, 'inde', 'gammel.png'), 'GAMMELT-BILLEDE');
  const foer = billederTaget;
  const nej = await skaermbillede('inde/gammel.png');
  assert.equal(billederTaget, foer, 'et skaermbillede blev taget til en fil, der findes');
  assert.match(JSON.stringify(nej), /already exists[^"]*Pass overwrite: true/, JSON.stringify(nej).slice(0, 300));
  assert.equal(readFileSync(join(arbejd, 'inde', 'gammel.png'), 'utf8'), 'GAMMELT-BILLEDE');
  const ja = await skaermbillede('inde/gammel.png', arbejd, { overwrite: true });
  assert.match(JSON.stringify(ja), /successfully saved/, JSON.stringify(ja).slice(0, 200));
  // R173 (Astra): ogsaa de skrevne bytes - ikke kun at filen aendrede sig.
  assert.deepEqual(readFileSync(join(arbejd, 'inde', 'gammel.png')), Buffer.from(PNG, 'base64'));
});

test('R173: overwrite skal vaere true - en sandhedsvaerdi som "yes" erstatter ikke', async () => {
  writeFileSync(join(arbejd, 'inde', 'ja.png'), 'BEHOLD');
  const svar = await skaermbillede('inde/ja.png', arbejd, { overwrite: 'yes' });
  // 10.9: a value of the wrong type is refused before anything is sent; the file is untouched either way.
  assert.match(JSON.stringify(svar), /invalid-argument/, JSON.stringify(svar).slice(0, 200));
  assert.match(JSON.stringify(svar), /overwrite/, JSON.stringify(svar).slice(0, 400));
  assert.equal(readFileSync(join(arbejd, 'inde', 'ja.png'), 'utf8'), 'BEHOLD');
});

test('R173 (Opus S4): en billedendelse med store bogstaver godtages', async () => {
  // Et navn ingen anden proeve bruger: macOS skelner ikke store og smaa bogstaver, og 'inde/stor.png' skrives ovenfor.
  const svar = await skaermbillede('inde/STORE-BOGSTAVER.PNG');
  assert.match(JSON.stringify(svar), /successfully saved/, JSON.stringify(svar).slice(0, 200));
  assert.ok(existsSync(join(arbejd, 'inde', 'STORE-BOGSTAVER.PNG')));
});

test('R174 (Opus): en mappe ved navn x.png afvises som mappe - uden optagelse', async () => {
  mkdirSync(join(arbejd, 'inde', 'mappe.png'), { recursive: true });
  const foer = billederTaget;
  const svar = await skaermbillede('inde/mappe.png');
  assert.match(JSON.stringify(svar), /is a folder, not a file/, JSON.stringify(svar).slice(0, 200));
  assert.equal(billederTaget, foer);
});

test('R175 (Astra): en sti uden for arbejdsmappen afvises foer optagelsen - ogsaa gennem et link', async () => {
  const foer = billederTaget;
  for (const sti of ['../ude.png', 'ud/x.png', 'haard.png']) {
    const svar = await skaermbillede(sti);
    assert.match(JSON.stringify(svar), /points outside/, `${sti}: ${JSON.stringify(svar).slice(0, 200)}`);
  }
  assert.equal(billederTaget, foer, 'et skaermbillede blev taget til en sti, der blev afvist');
});

test('server fixture is reused across screenshot calls in the same working directory', async () => {
  const before = boern.length;
  for (const path of ['inde/reuse-a.png', 'inde/reuse-b.png']) {
    assert.match(await skaermbillede(path), /successfully saved/);
  }
  assert.equal(boern.length, before, 'repeated screenshots must reuse the existing server');
  assert.equal(boern.length, 2, 'only the working directory and filesystem root need servers');
});
