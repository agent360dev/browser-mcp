#!/usr/bin/env node
/**
 * Opstart under samtidighed - det instrument der manglede.
 *
 * MAALT 22/8: 116 gruene tests, og ingen af dem kunne se den fejl Gustav faktisk
 * meldte. De maaler at sessioner er ADSKILTE naar de foerst er der. De maaler ikke
 * hvor lang tid der gaar FOER de er der. Den maaling var hele hullet.
 *
 * Foerste maaling (gammel udvidelse, alle 19 porte levende, intet andet i vejen):
 *     efter  4s →  3/19        efter 14s → 13/19
 *     efter  8s →  8/19        efter 22s → 14/19   ← fem kom aldrig
 *
 * Chrome serialiserer WebSocket-haandtryk til samme adresse og laegger en ventetid
 * paa der vokser med antallet af nylige forsoeg. Udvidelsen scanner 20 porte hvert
 * 2. sekund, saa hvert blindt forsoeg puster den ventetid op: chat nr. 8 venter
 * laengere end nr. 2, og nr. 15 kommer maaske aldrig.
 *
 * Koeres mod en RIGTIG Chrome med udvidelsen indlaest - derfor flow-laget og ikke
 * `npm test`. #188: de falske servere taler den aegte parringshalvdel, saa udvidelsen skal vaere parret (exit 8, hvis den ikke er). Den er roed indtil fejlen er rettet. Det er meningen: en test der er
 * groen mens fejlen lever, er ikke et instrument.
 *
 *   node test/flow/samtidighed.mjs [--porte N] [--frist SEK] [--krav ANDEL]
 */
import net from 'node:net';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
// `ws` bor i mcp-server/node_modules; denne fil ligger i test/flow/, saa den
// almindelige opadgaaende opløsning finder den ikke. Peg direkte paa den.
const krav = createRequire(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'mcp-server', 'package.json'));
const { WebSocketServer } = krav('ws');
import { lavParring } from '../../mcp-server/parring.js';

const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? Number(process.argv[i + 1]) : d; };
// Portspaendet: menneskets 9876-9895 - eller det isolerede spaend, flow-isoleret saetter (19900-19904).
const PORT_FRA = Number(process.env.BROWSER_MCP_BASE_PORT) || 9876;
const PORT_TIL = Number(process.env.BROWSER_MCP_MAX_PORT) || 9895;
const ØNSKEDE = arg('--porte', Math.min(10, PORT_TIL - PORT_FRA + 1));
const FRIST = arg('--frist', 10);       // sekunder en ny chat maa vente
const KRAV = arg('--krav', 1.0);        // andel der skal vaere oppe inden fristen

const ledig = (p) => new Promise(r => {
  const s = net.createServer().once('error', () => r(false)).once('listening', () => s.close(() => r(true))).listen(p, '127.0.0.1');
});

const ledige = [];
for (let p = PORT_FRA; p <= PORT_TIL; p++) if (await ledig(p)) ledige.push(p);
const brug = ledige.slice(0, ØNSKEDE);

if (brug.length < 2) {
  console.error(`FEJL: kun ${brug.length} ledig port. Luk nogle chats og proev igen.`);
  process.exit(2);
}

const t0 = Date.now();
const oppe = new Map();   // port → sekunder til forbindelse
const bevist = new Map(); // port → sekunder til forbindelsen havde bevist noeglen (parringens haandtryk)
const navn = new Map();   // port → sessionsnavn
const afvist = [];        // svar, hvor udvidelsen sagde nej til en kommando (server-too-old: den har ikke bevist sig for udvidelsen)

// #188: en forbindelse udfoerer intet, foer serveren har bevist en noegle, udvidelsen kender. De falske servere her taler derfor den AEGTE
// parringshalvdel (mcp-server/parring.js) med det HOME, de koeres med - samme noegle som udvidelsen er parret med (flow-isoleret parrer den
// gennem popuppen foer instrumentet). Er den ikke parret, bliver ingen forbindelse bevist, og instrumentet staar roedt (exit 8), ikke groent.
const parring = lavParring({ log: () => {} });
for (const port of brug) {
  const wss = new WebSocketServer({ port, host: '127.0.0.1' });
  wss.on('connection', (ws) => {
    const sek = () => (Date.now() - t0) / 1000;
    if (!oppe.has(port)) oppe.set(port, sek());
    const conn = { ws, harHilst: false, parring: null };
    // En besked efter beviset (eller fra en gammel udvidelse): den fulde hilsen, aftrykket og svaret paa list_tabs.
    const videre = (m) => {
      if (m.type === 'hello') { conn.harHilst = true; return; }
      if (m.id === 1 && m.result?.session) navn.set(port, m.result.session);
      else if (m.id === 1 && m.error) afvist.push(`port ${port}: ${String(m.error?.message || m.error).slice(0, 120)}`);
    };
    ws.on('message', (raw) => {
      let m; try { m = JSON.parse(raw); } catch { return; }
      if (!m || typeof m !== 'object' || Array.isArray(m)) return;
      parring.modtag(conn, m, port, videre);
    });
    let sendt = false;
    const poll = setInterval(() => {
      if (sendt || !parring.erBevist(conn)) return;
      sendt = true; clearInterval(poll);
      if (!bevist.has(port)) bevist.set(port, sek());
      setTimeout(() => { try { ws.send(JSON.stringify({ id: 1, method: 'list_tabs', params: {} })); } catch { /* lukket */ } }, 500);
    }, 100);
    ws.on('close', () => { clearInterval(poll); parring.lukket(conn); });
  });
}

console.log(`Rejser ${brug.length} samtidige sessioner. Frist: ${FRIST}s.\n`);
for (const t of [2, 5, 10, 15, 22]) {
  await new Promise(r => setTimeout(r, Math.max(0, t * 1000 - (Date.now() - t0))));
  const pct = Math.round(oppe.size / brug.length * 100);
  console.log(`  efter ${String(t).padStart(2)}s → ${String(oppe.size).padStart(2)}/${brug.length} oppe (${pct}%)`);
}

await new Promise(r => setTimeout(r, 2000));   // de sidst bevisende naar at svare paa list_tabs
const indenFrist = [...oppe.values()].filter(s => s <= FRIST).length;
const andel = indenFrist / brug.length;
const unikke = new Set(navn.values()).size;

console.log(`\n  oppe inden fristen: ${indenFrist}/${brug.length} (${Math.round(andel * 100)}%)`);
console.log(`  langsomste: ${oppe.size ? Math.max(...oppe.values()).toFixed(1) + 's' : '-'}`);
console.log(`  aldrig oppe: ${brug.length - oppe.size}`);
console.log(`  unikke sessioner: ${unikke}/${navn.size} svar`);
console.log(`  beviste (parring): ${bevist.size}/${oppe.size} forbundne`);

const fejl = [];
// #188: uden en bevist forbindelse har instrumentet ikke maalt sessionernes identitet - det staar roedt, aldrig groent med «0 svar».
if (oppe.size > 0 && bevist.size === 0) {
  console.log('\n⛔ IKKE-PARRET: ingen forbindelse beviste sig for udvidelsen - udvidelsen er ikke parret med den noegle, instrumentet bruger (HOME). ' +
    'Koer via scripts/flow-isoleret.mjs --koer, som parrer foer instrumentet starter. Et instrument uden parring har ikke maalt noget.');
  process.exit(8);
}
if (bevist.size > navn.size) fejl.push(`${bevist.size - navn.size} bevist(e) forbindelse(r) svarede aldrig paa list_tabs${afvist.length ? ` (${afvist[0]})` : ''}`);
if (andel < KRAV) fejl.push(`kun ${Math.round(andel * 100)}% var oppe inden ${FRIST}s (kraevet ${Math.round(KRAV * 100)}%)`);
if (navn.size && unikke !== navn.size) fejl.push(`${navn.size - unikke} session(er) blev delt mellem chats`);

if (fejl.length) { console.log('\n❌ ' + fejl.join('\n❌ ')); process.exit(1); }
console.log('\n✅ alle sessioner oppe inden fristen, hver med sin egen identitet');
process.exit(0);
