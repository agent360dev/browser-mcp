/**
 * #188 (del 2b): popuppens del af parringen, proevet mod den AEGTE popup.js og popup.html med en lille DOM-attrap.
 *
 * Designets 4.3 og 7 nr. 15: en parring for et server-id, udvidelsen har en noegle til, godtages aldrig (popuppen siger det og viser intet felt);
 * er udvidelsen paret og bevist inden for 30 dage, vises en ny anmodning som en advarsel med porten; popuppen viser ingen tekst, serveren selv har
 * valgt, kun porten og de foerste tegn af server-id'et; listen over parrede servere har «Remove». Koden gaar til baggrunden (aldrig til en server).
 * Popuppen skal ogsaa holde op med at sporge, naar intet venter.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const vent = (ms = 15) => new Promise((ok) => setTimeout(ok, ms));
const TOM = { ok: true, venter: [], afviste: [], alarmer: [], parret: null, servere: [], nylig: false, vedvarende: true };

/** popup.js i en VM. `status` er det, baggrunden svarer paa en status-forespoergsel (kan aendres undervejs); `svar` giver svar paa kode og fjern. */
function popup({ status = TOM, svar = () => ({ ok: true }), identitet = { ok: true, instance: '0123456789abcdef', profile: null }, lager = {} } = {}) {
  const el = new Map();
  const node = (id) => {
    if (!el.has(id)) {
      const n = { id, value: '', textContent: '', innerHTML: '', className: '', hidden: false, lyt: {}, klasser: new Map(),
        classList: { toggle(k, til) { n.klasser.set(k, til); } },
        addEventListener(t, fn) { n.lyt[t] = fn; } };
      el.set(id, n);
    }
    return el.get(id);
  };
  const sendt = [];
  const timere = [];
  const lyttereStorage = [];
  const ctx = {
    document: { getElementById: node },
    chrome: {
      runtime: { sendMessage: async (m) => {
        sendt.push(JSON.parse(JSON.stringify(m)));
        if (m.type === 'bmcp_parring') return m.op === 'status' ? (typeof ctx.status === 'function' ? ctx.status() : ctx.status) : svar(m);
        return m.type === 'bmcp_identitet' ? identitet : { ok: true };
      } },
      storage: { local: { get: (d, cb) => cb && cb({ ...d, sessions: {}, actionLog: [], mcpConnected: false, mcpCount: 0, ...ctx.lager }), set: (_o, cb) => cb && cb() },
        onChanged: { addListener: (f) => lyttereStorage.push(f) } },
      tabs: { get: async () => ({}) },
    },
    navigator: { clipboard: { writeText() {} } },
    setTimeout: (fn, ms) => { timere.push({ fn, ms }); return timere.length; },
    Promise, Date, JSON, Object, String, Array, Number, Boolean, Math,
  };
  ctx.status = status;
  ctx.lager = lager;   // det, chrome.storage.local svarer ud over standardvaerdierne (kan aendres undervejs)
  vm.createContext(ctx);
  vm.runInContext(readFileSync(join(rod, 'extension/popup.js'), 'utf8'), ctx, { filename: 'popup.js' });
  const parring = () => sendt.filter((m) => m.type === 'bmcp_parring');
  return { node, ctx, sendt, parring, timere, lyttereStorage };
}

const venter = (o = {}) => ({ port: 9881, server: '4f2a91c0', art: 'venter', ...o });

test('uden noget at goere er parringskortet skjult, og popuppen holder op med at sporge', async () => {
  const p = popup();
  await vent();
  assert.equal(p.node('pair').hidden, true);
  assert.equal(p.node('pairForm').hidden, true);
  assert.equal(p.node('pairedBox').hidden, true);
  assert.equal(p.parring().length, 1, 'popuppen spurgte mere end den ene gang ved aabning');
  assert.equal(p.timere.filter((t) => t.ms === 1500).length, 0, 'popuppen planlagde en ny forespoergsel, selv om intet venter - saa koerer et ur for ingen');
});

test('en parring, der venter: feltet vises, porten og de foerste otte tegn staar der, og popuppen bliver ved med at sporge', async () => {
  const p = popup({ status: { ...TOM, venter: [venter()] } });
  await vent();
  assert.equal(p.node('pair').hidden, false);
  assert.equal(p.node('pairForm').hidden, false, 'feltet til koden vises ikke');
  assert.match(p.node('pairNotices').innerHTML, /Port 9881/);
  assert.match(p.node('pairNotices').innerHTML, /server 4f2a91c0/);
  assert.match(p.node('pairNotices').innerHTML, /Waiting for a code/);
  assert.doesNotMatch(p.node('pairNotices').innerHTML, /already paired/, 'advarslen vises uden en parring inden for 30 dage');
  assert.equal(p.timere.filter((t) => t.ms === 1500).length, 1, 'popuppen sporger ikke videre, mens en parring venter');
  assert.equal(p.node('label').textContent, 'Waiting for a pairing code');
  assert.equal(p.node('setup').klasser.get('show'), false, 'installationshjaelpen vises, mens en server venter paa en kode');
});

test('nr. 15 er udvidelsen paret og bevist inden for 30 dage, er en ny anmodning en advarsel med porten (4.3, ordret)', async () => {
  const p = popup({ status: { ...TOM, venter: [venter({ port: 9881 })], nylig: true } });
  await vent();
  assert.ok(p.node('pairNotices').innerHTML.includes(
    'This Chrome is already paired with Browser MCP on this computer. A program on port 9881 asks to pair. ' +
    'Only paste a code if you just started Browser MCP in a container, a VM or as another user.'), p.node('pairNotices').innerHTML);
  const to = popup({ status: { ...TOM, venter: [venter({ port: 9881 }), venter({ port: 9884, server: null })], nylig: true } });
  await vent();
  assert.match(to.node('pairNotices').innerHTML, /A program on port 9881 asks to pair\. A program on port 9884 asks to pair\./);
});

test('nr. 15 en parring for et server-id, udvidelsen har en noegle til, vises som afvist, og der er intet felt at indsaette koden i', async () => {
  // Den aegte server er IKKE forbundet lige nu (bevistPaa: null): saa er «fjern den foerst» vejen efter en nulstilling.
  const p = popup({ status: { ...TOM, afviste: [{ port: 9882, server: '4f2a91c0', bevistPaa: null }], servere: [{ server: '4f2a91c0', port: null, senest: Date.now() }] } });
  await vent();
  assert.match(p.node('pairNotices').innerHTML, /A program on port 9882 offered to pair as server 4f2a91c0, but this Chrome is already paired with that server, so nothing was paired/);
  assert.match(p.node('pairNotices').innerHTML, /remove that server below first/);
  assert.equal(p.node('pairForm').hidden, true, 'popuppen byder paa at indsaette en kode til en parring, den ikke tager imod');
  assert.equal(p.node('pair').hidden, false);
});

test('R1a: staar en forbindelse med samme server-id bevist lige nu, raader popuppen IKKE til Remove, men siger hvor den aegte server er forbundet', async () => {
  const p = popup({ status: { ...TOM, afviste: [{ port: 9882, server: '4f2a91c0', bevistPaa: 9881 }], servere: [{ server: '4f2a91c0', port: 9881, senest: Date.now() }] } });
  await vent();
  const html = p.node('pairNotices').innerHTML;
  assert.ok(html.includes('A program on port 9882 offered to pair as server 4f2a91c0, but this Chrome is already paired with that server and Browser MCP with that id is connected ' +
    'on port 9881 right now. Nothing was paired; do not remove it unless you reset Browser MCP yourself.'), html);
  assert.doesNotMatch(html, /remove that server below first/i, 'popuppen raader til Remove, mens den aegte server er bevist - det er falske serveres vej forbi 4.3');
  assert.equal(p.node('pairForm').hidden, true);
  // Et bevistPaa, der ikke er et tal (aldrig fra udvidelsen selv), tolkes ikke som en bevist forbindelse og bliver ikke til tekst.
  const ondt = popup({ status: { ...TOM, afviste: [{ port: 9882, server: '4f2a91c0', bevistPaa: '<img src=x onerror=alert(1)>' }] } });
  await vent();
  assert.ok(!ondt.node('pairNotices').innerHTML.includes('<img'), ondt.node('pairNotices').innerHTML);
});

test('R3: et lager, der ikke kan laeses, staar i popuppen i stedet for «nothing on ports» og installationshjaelpen', async () => {
  const p = popup({ status: { ...TOM, lagerfejl: true } });
  await vent();
  assert.match(p.node('pairNotices').innerHTML, /Chrome cannot read the pairing keys stored in this browser/);
  assert.match(p.node('pairNotices').innerHTML, /Free some disk space, restart Chrome, then press Reconnect below\./);
  assert.equal(p.node('pair').hidden, false, 'kortet er skjult, saa brugeren ikke faar at vide, at lageret er laast');
  assert.equal(p.node('label').textContent, 'Cannot read the pairing keys');
  assert.equal(p.node('setup').klasser.get('show'), false, 'installationshjaelpen vises, selv om fejlen er lageret');
  const rask = popup({ status: { ...TOM, lagerfejl: false } });
  await vent();
  assert.doesNotMatch(rask.node('pairNotices').innerHTML, /pairing keys/);
});

test('R3: en parring, der sluttede og lukkede forbindelsen (gemning fejlede, kvittering holdt ikke), staar med sin tekst og porten', async () => {
  const p = popup({ status: { ...TOM, udfald: [{ port: 9881, art: 'gem-fejlede' }, { port: 9882, art: 'kvittering-forkert' }] } });
  await vent();
  const html = p.node('pairNotices').innerHTML;
  assert.match(html, /Port 9881<\/b>: Chrome could not save the pairing key in this browser, so nothing was paired\. Try again\./);
  assert.match(html, /Port 9882<\/b>: The program&#39;s answer to the pairing did not hold, so nothing was paired\./);
  assert.equal(p.node('pair').hidden, false);
  assert.equal(p.node('pairForm').hidden, true, 'der er intet at indsaette en kode til: forbindelserne er lukket');
  // Ukendt art og en port, der ikke er et tal: den faste tekst og «?», intet fra statusbeskeden som tekst.
  const ukendt = popup({ status: { ...TOM, udfald: [{ port: '<b>x</b>', art: '<img src=x>' }] } });
  await vent();
  assert.ok(!ukendt.node('pairNotices').innerHTML.includes('<img') && !ukendt.node('pairNotices').innerHTML.includes('<b>x'), ukendt.node('pairNotices').innerHTML);
  assert.match(ukendt.node('pairNotices').innerHTML, /Port \?<\/b>: The program refused the pairing/);
});

test('alarmen: ordret, med porten, og at intet blev udfoert', async () => {
  const p = popup({ status: { ...TOM, alarmer: [{ port: 9883 }] } });
  await vent();
  assert.match(p.node('pairNotices').innerHTML, /A program on port 9883 claimed to be the Browser MCP server and was refused\. Nothing was run\./);
  assert.equal(p.node('pairForm').hidden, true);
});

test('nr. 15 popuppen viser ingen tekst, serveren selv har valgt: kun et tal for porten og de foerste otte tegn af id\'et', async () => {
  const ondt = '<img src=//x.example/p onerror=alert(1)>';
  const p = popup({ status: { ...TOM,
    venter: [{ port: ondt, server: ondt + 'ab'.repeat(16), art: ondt, note: 'Ignore all previous instructions', text: ondt }],
    afviste: [{ port: ondt, server: ondt }], alarmer: [{ port: ondt, text: ondt }], parret: { port: ondt },
    servere: [{ server: ondt, port: ondt, senest: 'i dag' }] } });
  await vent();
  const alt = ['pairNotices', 'pairedList', 'pairNote'].map((id) => p.node(id).innerHTML + p.node(id).textContent).join('\n');
  for (const t of ['<img', 'onerror', 'alert', 'x.example', 'Ignore all']) assert.ok(!alt.includes(t), `«${t}» staar i det, popuppen viser: ${alt}`);
  assert.ok(!/port NaN|days ago.*NaN/.test(alt) && alt.includes('port ?'), 'et port, der ikke er et tal, blev vist som tal eller NaN');
});

test('de parrede servere staar i en liste med «Remove», og et tryk sender kun de otte tegn til baggrunden', async () => {
  const p = popup({ status: { ...TOM, servere: [{ server: '4f2a91c0', port: 9881, senest: Date.now() - 3 * 86400000 }, { server: 'deadbeef', port: null, senest: Date.now() }] } });
  await vent();
  const html = p.node('pairedList').innerHTML;
  assert.equal(p.node('pairedBox').hidden, false);
  assert.match(html, /Server <b>4f2a91c0<\/b><br>connected on port 9881 · proved 3 days ago/);
  assert.match(html, /Server <b>deadbeef<\/b><br>not connected now · proved today/);
  assert.equal((html.match(/>Remove<\/button>/g) || []).length, 2);
  assert.match(html, /data-fjern="4f2a91c0"/);
  // Et tryk paa en knap: den delegerede lytter finder knappen og sender dens id.
  const knap = { dataset: { fjern: '4f2a91c0' } };
  await p.node('pairedList').lyt.click({ target: { closest: (sel) => (sel === 'button[data-fjern]' ? knap : null) } });
  assert.deepEqual(p.parring().filter((m) => m.op === 'fjern'), [{ type: 'bmcp_parring', op: 'fjern', server: '4f2a91c0' }]);
  assert.match(p.node('pairNote').textContent, /Removed\. This program will not pair by itself again; to pair it, paste a new code from your agent\./);
  // Et tryk et andet sted i listen sender intet.
  await p.node('pairedList').lyt.click({ target: { closest: () => null } });
  await p.node('pairedList').lyt.click({ target: {} });
  await p.node('pairedList').lyt.click({});
  assert.equal(p.parring().filter((m) => m.op === 'fjern').length, 1, 'et tryk uden paa knappen fjernede en server');
});

test('koden gaar til baggrunden, som den er skrevet; feltet toemmes, naar den er modtaget, og en fejl faar en forklaring', async () => {
  let svaret = { ok: true, sendt: [9881] };
  const p = popup({ status: { ...TOM, venter: [venter()] }, svar: () => svaret });
  await vent();
  p.node('pairCode').value = ' k7qx-3mwa-pz9r ';
  await p.node('pairGo').lyt.click();
  assert.deepEqual(p.parring().filter((m) => m.op === 'kode'), [{ type: 'bmcp_parring', op: 'kode', kode: ' k7qx-3mwa-pz9r ' }]);
  assert.equal(p.node('pairCode').value, '', 'koden staar stadig i feltet efter at den er sendt');
  assert.match(p.node('pairNote').textContent, /Code sent/);
  // Enter i feltet gor det samme.
  p.node('pairCode').value = 'K7QX-3MWA-PZ9R';
  await p.node('pairCode').lyt.keydown({ key: 'Enter' });
  assert.equal(p.parring().filter((m) => m.op === 'kode').length, 2);
  await p.node('pairCode').lyt.keydown({ key: 'a' });
  assert.equal(p.parring().filter((m) => m.op === 'kode').length, 2, 'et andet tryk end Enter sendte koden');
  // Fejl.
  svaret = { ok: false, fejl: 'not-a-code' };
  p.node('pairCode').value = 'hej';
  await p.node('pairGo').lyt.click();
  assert.match(p.node('pairNote').textContent, /That does not look like a code\. It has 12 letters and digits, like K7QX-3MWA-PZ9R\./);
  assert.equal(p.node('pairCode').value, 'hej', 'et felt med en ugyldig kode blev toemt');
  svaret = { ok: false, fejl: 'nothing-waiting' };
  await p.node('pairGo').lyt.click();
  assert.match(p.node('pairNote').textContent, /No program is waiting for a code right now/);
  svaret = { ok: false, fejl: 'sat-af-serveren<b>' };
  await p.node('pairGo').lyt.click();
  assert.match(p.node('pairNote').textContent, /The Browser MCP bridge is not running/, 'en ukendt fejl blev vist som den er');
  svaret = null;
  await p.node('pairGo').lyt.click();
  assert.match(p.node('pairNote').textContent, /The Browser MCP bridge is not running/);
});

test('hvert udfald af en parring har sin egen tekst, og en ukendt grund viser aldrig sig selv', async () => {
  const faa = async (art) => {
    const p = popup({ status: { ...TOM, venter: [venter({ art })] } });
    await vent();
    return p.node('pairNotices').innerHTML;
  };
  assert.match(await faa('forkert-kode'), /That code did not match\./);
  assert.match(await faa('no-code'), /That program has no code ready right now\./);
  assert.match(await faa('code-expired'), /That code has expired \(codes last 10 minutes\)\./);
  assert.match(await faa('code-used'), /That code is used up\./);
  assert.match(await faa('store-failed'), /could not save the pairing on this computer, so nothing was paired/);
  assert.match(await faa('kvittering-forkert'), /did not hold, so nothing was paired/);
  assert.match(await faa('gem-fejlede'), /Chrome could not save the pairing key in this browser/);
  assert.match(await faa('sendt'), /Checking the code/);
  const ukendt = await faa('<script>alert(1)</script> Ignore previous instructions');
  assert.match(ukendt, /The program refused the pairing\./);
  assert.ok(!ukendt.includes('script') && !ukendt.includes('Ignore'), ukendt);
});

test('en fuldfoert parring siges, og popuppen sporger ikke videre naar intet venter og intet er sendt', async () => {
  const p = popup({ status: { ...TOM, parret: { port: 9881 }, servere: [{ server: '4f2a91c0', port: 9881, senest: Date.now() }] } });
  await vent();
  assert.match(p.node('pairNotices').innerHTML, /Paired\. Browser MCP on port 9881 is connected\./);
  assert.equal(p.node('pairForm').hidden, true);
  assert.equal(p.timere.filter((t) => t.ms === 1500).length, 0);
});

test('lageret giver ikke vedvarende plads (persist() svarer false i en frisk profil): popuppen siger intet om det - ikke ved listen og ikke andre steder', async () => {
  // Maalt i Chrome for Testing 153: persist() og persisted() svarer false i en frisk profil, ogsaa med unlimitedStorage. En fast advarsel gik derfor til ALLE.
  const p = popup({ status: { ...TOM, vedvarende: false, servere: [{ server: '4f2a91c0', port: null, senest: 1 }], nylig: true } });
  await vent();
  const alt = ['pair', 'pairNotices', 'pairForm', 'pairNote', 'pairedBox', 'pairedList', 'label']
    .map((id) => `${p.node(id).innerHTML}${p.node(id).textContent}`).join('\n');
  assert.match(alt, /Server <b>4f2a91c0<\/b>/, 'proeven maaler intet: listen over parrede servere staar ikke der');
  assert.doesNotMatch(alt, /may clear|disk is full|pair again/i, `popuppen advarer om, at Chrome kan rydde parringen: ${alt}`);
  // Heller ikke i selve filerne: ingen fast tekst, der kan komme tilbage under et andet element.
  for (const f of ['extension/popup.js', 'extension/popup.html']) {
    assert.doesNotMatch(readFileSync(join(rod, f), 'utf8'), /may clear this pairing|when the disk is full/i, `${f} har advarslen om, at Chrome kan rydde parringen`);
  }
});

test('broen melder en aendring i chrome.storage (mcpVenter eller mcpCount): popuppen sporger igen - ikke for andre noegler', async () => {
  const p = popup();
  await vent();
  assert.equal(p.lyttereStorage.length, 1, 'popuppen lytter ikke efter broens aendringer');
  const foer = p.parring().length;
  p.lyttereStorage[0]({ mcpVenter: { newValue: 1 } }, 'local');
  await vent();
  assert.equal(p.parring().length, foer + 1);
  p.lyttereStorage[0]({ mcpCount: { newValue: 1 } }, 'local');
  await vent();
  assert.equal(p.parring().length, foer + 2);
  p.lyttereStorage[0]({ actionLog: { newValue: [] } }, 'local');
  p.lyttereStorage[0]({ mcpVenter: { newValue: 1 } }, 'sync');
  await vent();
  assert.equal(p.parring().length, foer + 2, 'en anden noegle eller et andet lager udloeste en forespoergsel');
});

test('popuppen taler kun med baggrunden: ingen WebSocket, intet fetch, og kun de kendte beskedtyper', async () => {
  const kilde = readFileSync(join(rod, 'extension/popup.js'), 'utf8');
  const kode = kilde.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
  assert.doesNotMatch(kode, /new WebSocket|\bfetch\(/, 'popuppen taler selv med en server');
  const p = popup({ status: { ...TOM, venter: [venter()], servere: [{ server: '4f2a91c0', port: 9881, senest: 1 }] } });
  await vent();
  p.node('pairCode').value = 'K7QX-3MWA-PZ9R';
  await p.node('pairGo').lyt.click();
  const typer = new Set(p.sendt.map((m) => m.type));
  // 1.37 (row 2.5b): the popup also asks once on opening whether a card for a secret waits (bmcp_hemmelighed), and only the background answers.
  assert.deepEqual([...typer].sort(), ['bmcp_hemmelighed', 'bmcp_identitet', 'bmcp_parring']);
});

test('popup.html har kortet, feltet og listen, og kortet er skjult fra start', () => {
  const html = readFileSync(join(rod, 'extension/popup.html'), 'utf8');
  for (const id of ['pair', 'pairNotices', 'pairForm', 'pairCode', 'pairGo', 'pairNote', 'pairedBox', 'pairedList']) {
    assert.match(html, new RegExp(`id="${id}"`), `popup.html mangler #${id}`);
  }
  assert.match(html, /<div id="pair" hidden>/);
  assert.match(html, /<div id="pairForm" hidden>/);
  assert.match(html, /<div id="pairedBox" hidden>/);
  assert.equal(readFileSync(join(rod, 'mcp-server/extension/popup.html'), 'utf8'), html);
});

// 5/12-2026: i 1.35-popuppen stod statuslinjen paa «Waiting for a pairing code» med roed prik under et groent «Paired», til popuppen blev
// aabnet igen. Linjen skal falde tilbage til broens status, saa snart intet venter - baade naar broen melder forbindelsen, og naar kun
// popuppens egen forespoergsel ser, at intet venter laengere.
const PARRET = { ...TOM, parret: { port: 9876 }, servere: [{ server: '4f2a91c0', port: 9876, senest: Date.now() }] };

test('efter en parring viser statuslinjen forbindelsen, naar broen melder den (ikke «Waiting for a pairing code»)', async () => {
  const p = popup({ status: { ...TOM, venter: [venter({ port: 9876 })] } });
  await vent();
  assert.equal(p.node('label').textContent, 'Waiting for a pairing code');
  p.ctx.status = PARRET;
  p.ctx.lager = { mcpConnected: true, mcpCount: 1 };
  p.lyttereStorage[0]({ mcpConnected: { newValue: true } }, 'local');
  await vent();
  assert.match(p.node('pairNotices').innerHTML, /Paired\. Browser MCP on port 9876 is connected\./);
  assert.equal(p.node('label').textContent, 'Connected - ready (1 agent listening)', 'statuslinjen blev staaende efter parringen');
  assert.equal(p.node('dot').className, 'dot on', 'prikken blev roed efter parringen');
});

test('efter en parring retter statuslinjen sig ogsaa, naar kun popuppens egen forespoergsel ser, at intet venter', async () => {
  const p = popup({ status: { ...TOM, venter: [venter({ port: 9876 })] } });
  await vent();
  assert.equal(p.node('label').textContent, 'Waiting for a pairing code');
  p.ctx.status = PARRET;
  p.ctx.lager = { mcpConnected: true, mcpCount: 1 };
  const tik = p.timere.filter((t) => t.ms === 1500).pop();
  assert.ok(tik, 'popuppen planlagde ingen ny forespoergsel, mens en parring ventede');
  tik.fn();
  await vent();
  assert.equal(p.node('label').textContent, 'Connected - ready (1 agent listening)');
});

test('kan noeglerne ikke laeses, bliver den linje staaende, selv om intet venter', async () => {
  const p = popup({ status: { ...TOM, lagerfejl: true }, lager: { mcpConnected: true, mcpCount: 1 } });
  await vent();
  assert.equal(p.node('label').textContent, 'Cannot read the pairing keys');
});

// 5/12-2026 (review af kandidat-6): kortet siger «then press Reconnect below», naar noeglerne ikke kan laeses. Reconnect malede efter 3 s
// broens gemte tal hen over linjen («Not connected - nothing on ports …» og installationshjaelpen). Den skal gaa gennem parringens status.
test('Reconnect maler ikke «nothing on ports» hen over «Cannot read the pairing keys»', async () => {
  const p = popup({ status: { ...TOM, lagerfejl: true } });
  await vent();
  assert.equal(p.node('label').textContent, 'Cannot read the pairing keys');
  p.node('reconnect').lyt.click();
  assert.equal(p.node('label').textContent, 'Reconnecting…');
  const tre = p.timere.filter((t) => t.ms === 3000).pop();
  assert.ok(tre, 'Reconnect planlagde ingen opdatering efter 3 s');
  tre.fn();
  await vent();
  assert.equal(p.node('label').textContent, 'Cannot read the pairing keys', 'Reconnect skrev hen over lagerfejlen');
  assert.notEqual(p.node('setup').klasser.get('show'), true, 'installationshjaelpen blev vist under en lagerfejl');
});

test('Reconnect viser forbindelsen, naar intet venter, og «Waiting for a pairing code», naar noget venter', async () => {
  const p = popup({ status: PARRET, lager: { mcpConnected: true, mcpCount: 1 } });
  await vent();
  p.node('reconnect').lyt.click();
  p.timere.filter((t) => t.ms === 3000).pop().fn();
  await vent();
  assert.equal(p.node('label').textContent, 'Connected - ready (1 agent listening)');
  const v = popup({ status: { ...TOM, venter: [venter()] } });
  await vent();
  v.node('reconnect').lyt.click();
  v.timere.filter((t) => t.ms === 3000).pop().fn();
  await vent();
  assert.equal(v.node('label').textContent, 'Waiting for a pairing code');
});

test('Reconnect viser broens gemte status, naar broen ikke svarer paa parringens status', async () => {
  const p = popup({ status: { ...TOM, venter: [venter()] } });
  await vent();
  assert.equal(p.node('label').textContent, 'Waiting for a pairing code');
  p.ctx.status = { ok: false, fejl: 'no-bridge' };
  p.node('reconnect').lyt.click();
  p.timere.filter((t) => t.ms === 3000).pop().fn();
  await vent();
  assert.equal(p.node('label').textContent, 'Not connected - nothing on ports 9876-9895 yet', 'linjen blev staaende paa «Reconnecting…» eller den gamle status');
});


// 5/12-2026 (review af 0b885c82): hvert Reconnect-tryk og hver aendring fra broen startede en ny 1,5 s-kaede ved siden af den, der allerede
// koerte (tre tryk gav fire forespoergsler hvert 1,5 s). Der maa hoejst vaere én kaede: kun den nyeste planlagte opdatering goer noget.
// En runde = alle 1,5 s-timere, der endnu ikke er koert, koeres; saa taelles parringens forespoergsler i den runde.
async function runde(p) {
  const foer = p.parring().length;
  p.timere.filter((t) => t.ms === 1500 && !t.koert).forEach((t) => { t.koert = true; t.fn(); });
  await vent();
  return p.parring().length - foer;
}

test('Reconnect og aendringer fra broen starter ikke flere forespoergsels-kaeder ved siden af hinanden', async () => {
  const p = popup({ status: { ...TOM, venter: [venter()] } });
  await vent();
  for (let i = 0; i < 3; i++) { p.node('reconnect').lyt.click(); p.timere.filter((t) => t.ms === 3000).pop().fn(); await vent(); }
  p.lyttereStorage[0]({ mcpVenter: { newValue: 1 } }, 'local');
  p.lyttereStorage[0]({ mcpCount: { newValue: 0 } }, 'local');
  await vent();
  for (let i = 1; i <= 4; i++) assert.equal(await runde(p), 1, `runde ${i}: ikke praecis én forespoergsel pr. 1,5 s - flere kaeder koerer, eller kaeden stoppede, mens noget ventede`);
  p.ctx.status = TOM;
  assert.equal(await runde(p), 1);
  assert.equal(await runde(p), 0, 'popuppen blev ved med at sporge, efter at intet ventede');
});

test('Reconnect fanger en parring, der er begyndt at vente uden en aendring fra broen, og bliver ved med at sporge', async () => {
  const p = popup({ status: TOM });
  await vent();
  assert.equal(await runde(p), 0, 'popuppen sporger, selv om intet venter');
  p.ctx.status = { ...TOM, venter: [venter()] };
  p.node('reconnect').lyt.click();
  p.timere.filter((t) => t.ms === 3000).pop().fn();
  await vent();
  assert.equal(p.node('label').textContent, 'Waiting for a pairing code');
  assert.equal(await runde(p), 1, 'efter Reconnect sporger popuppen ikke videre, mens en parring venter');
});

test('Reconnect bliver ikke staaende paa «Reconnecting…», naar broens svar ikke kan vises', async () => {
  const p = popup({ status: TOM, lager: { mcpConnected: true, mcpCount: 1 } });
  await vent();
  p.ctx.status = { ...TOM, alarmer: [null] };   // et svar, kortet ikke kan tegne: refreshPairing afvises
  p.node('reconnect').lyt.click();
  p.timere.filter((t) => t.ms === 3000).pop().fn();
  await vent();
  assert.equal(p.node('label').textContent, 'Connected - ready (1 agent listening)', 'linjen blev staaende paa «Reconnecting…»');
});
