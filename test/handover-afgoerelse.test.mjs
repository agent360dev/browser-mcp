/**
 * Fuld-review 8214b0de, trin 3 (D24a): hvem afgør det? Handover-trinnene og INSTRUCTIONS-linjerne låst med den sætning, der siger,
 * hvem der træffer afgørelsen: agenten, skrivebordsværktøjet eller personen.
 *
 * Findes fordi mutationsbeviset (MUT-handover-signering.md, linje 119 og 120) vendte afgørelsen om ti steder, og ingen prøve blev rød:
 *   - trinnet for T2 sagde «turn off» i stedet for «turn on» Allow access to file URLs,
 *   - trinnet for T5 sagde «is done without asking» i stedet for personens samtykke,
 *   - no_desktop_tool sagde «Fetch and set it up yourself first» i stedet for «Do not fetch or set it up yourself»,
 *   - chrome://-linjen lod skrivebordsværktøjet læse adgangskodesiderne,
 *   - linjerne for Gem som (T4), klientcertifikat (T9), Chrome Safe Storage (T10), tilladelsesbokse (T11), macOS-rettigheder (T12)
 *     og downloadboblen (T13) gav personens afgørelse til skrivebordsværktøjet eller byttede Allow og Block.
 * Koden er rigtig. Det, der manglede, var en prøve, der bliver rød, når afgørelsen vendes. Den eksisterende prøve
 * (handover-vaegge.test.mjs) kigger kun efter få nøgleord pr. trin og linje, så en omvendt sætning slap igennem.
 *
 * Ingen Chrome, intet net, ingen porte: `lavHandover` læses ud af mcp-server/index.js og køres i sig selv (den er ren og
 * selvstændig), og INSTRUCTIONS-teksten læses ud af den samme kilde (en skabelonstreng uden indsatte værdier).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const KILDE = readFileSync(join(rod, 'mcp-server/index.js'), 'utf8');
const EGET = 'a'.repeat(32);
const FREMMED = 'b'.repeat(32);

// ── lavHandover ud af kilden: den første afslutning, der kan oversættes, er hele funktionen ─────────────────────────────────────
function hentFunktion(kilde, navn) {
  for (const m of kilde.matchAll(new RegExp(`(?:async\\s+)?function\\s+${navn}\\s*\\(`, 'g'))) {   // en omtale i en kommentar springes over
    const start = m.index;
    for (let i = kilde.indexOf('}', start); i !== -1 && i - start < 40000; i = kilde.indexOf('}', i + 1)) {
      const udsnit = kilde.slice(start, i + 1);
      try { return new Function(`${udsnit}\nreturn ${navn};`)(); } catch {}
    }
  }
  return null;
}
const lav = hentFunktion(KILDE, 'lavHandover');
function H(signal, tab) {
  assert.equal(typeof lav, 'function', 'function lavHandover({ signal, tab, egetId }) findes ikke i mcp-server/index.js');
  const h = lav({ signal, tab, egetId: EGET });
  assert.ok(h && typeof h === 'object', `forventede et handover for ${JSON.stringify(signal)}, fik ${JSON.stringify(h)}`);
  return h;
}

// ── INSTRUCTIONS ud af kilden (samme tekst, som serveren giver agenten ved initialize) ───────────────────────────────────────────
function hentInstruktioner(kilde) {
  const aabning = 'const INSTRUCTIONS = `';
  const start = kilde.indexOf(aabning);
  assert.ok(start > -1, 'const INSTRUCTIONS = `…` findes ikke i mcp-server/index.js');
  const fra = start + aabning.length;
  let i = fra;
  for (; i < kilde.length; i++) {
    if (kilde[i] === '\\') { i++; continue; }          // en escapet backtick lukker ikke skabelonstrengen
    if (kilde[i] === '`') break;
  }
  assert.ok(i < kilde.length, 'INSTRUCTIONS-skabelonstrengen lukker aldrig');
  const raa = kilde.slice(fra, i);
  assert.ok(!raa.includes('${'), 'INSTRUCTIONS har fået indsatte værdier (${…}); prøven skal så læse den ud af den kørende server');
  return new Function(`return \`${raa}\`;`)();
}
const INSTRUKTIONER = hentInstruktioner(KILDE);
const LINJER = INSTRUKTIONER.split('\n');

/** Den ene linje i INSTRUCTIONS, der handler om emnet. Findes den ikke, eller er der flere, er afgørelsen ikke til at pege på. */
function linjeOm(anker) {
  const fund = LINJER.filter((l) => anker.test(l));
  assert.equal(fund.length, 1, `forventede præcis én linje i INSTRUCTIONS om ${anker}, fandt ${fund.length}`);
  return fund[0];
}

// ── 1. Trinnene: hvem gør hvad, og hvad kræver samtykke ────────────────────────────────────────────────────────────────────────
test('T2 file-access-off: trinnet siger «turn on» Allow access to file URLs, og kontakten røres kun med personens samtykke', () => {
  const tab = { id: 3, url: 'https://upload.test/form' };
  const h = H({ ok: false, error: 'file-access-off', detail: 'Not allowed', file_access: false }, tab);
  assert.match(h.wall, /^T2 /);
  assert.match(h.step, /\bturn on Allow access to file URLs\b/, 'kontakten skal slås TIL (turn on)');
  assert.doesNotMatch(h.step, /\bturn off\b/i, 'trinnet må aldrig sige, at kontakten skal slås fra');
  assert.match(h.step, /only with the person's consent/, 'kun med personens samtykke');
  assert.match(h.step, /so ask first/, 'og det skal spørges først');
});

test('T5 chrome://-sider: alt, skrivebordsværktøjet ændrer, kræver personens samtykke', () => {
  const tab = { id: 5, url: 'chrome://settings/' };
  for (const signal of ['Cannot access chrome:// pages', 'Cannot access a chrome:// URL']) {
    const h = H(signal, tab);
    assert.match(h.wall, /^T5 /);
    assert.match(h.step, /anything it changes needs the person's consent\./, `samtykket mangler i trinnet for ${JSON.stringify(signal)}`);
    assert.doesNotMatch(h.step, /without (asking|consent)|no consent|does not need/i, 'trinnet må ikke fritage for samtykke');
    assert.match(h.step, /reversible step/, 'kun et fortrydeligt trin');
  }
});

test('no_desktop_tool: skrivebordsværktøjet hentes og sættes ikke op af agenten, og der gives ingen kommando, uanset væg', () => {
  const butik = { id: 12, url: 'https://chromewebstore.google.com/detail/x' };
  const syv = { id: 9, url: 'https://intern.example/' };
  const fremmedSide = 'The tab shows an extension page (chrome-extension:). Browser MCP does not open or act on its own extension pages. Nothing was sent. Use another tab.';
  const tilfaelde = [
    [H('The extensions gallery cannot be scripted.', butik), 'T1'],
    [H({ ok: false, error: 'file-access-off' }, { id: 3, url: 'https://upload.test/form' }), 'T2'],
    [H({ ok: false, error: 'file-chooser-without-node' }, { id: 4, url: 'https://upload.test/drop' }), 'T3'],
    [H('Cannot access chrome:// pages', { id: 5, url: 'chrome://settings/' }), 'T5'],
    [H(fremmedSide, { id: 7, url: `chrome-extension://${FREMMED}/options.html` }), 'T6'],
    [H('This page cannot be scripted due to an ExtensionsSettings policy.', syv), 'T7'],
    [H({ ok: false, error: 'window-covered' }, { id: 10, url: 'https://covered.test/' }), 'T17'],
  ];
  for (const [h, t] of tilfaelde) {
    const s = String(h.no_desktop_tool);
    assert.match(s, /https:\/\/computermcp\.dev/, `${t}: henvisningen til computermcp.dev mangler`);
    assert.match(s, /Do not fetch or set it up yourself, and give no command for it\./,
      `${t}: no_desktop_tool skal sige, at agenten ikke selv henter eller sætter det op, og ingen kommando: ${s}`);
    assert.doesNotMatch(s, /\bFetch and set it up yourself\b/i, `${t}: agenten må ikke bede om selv at hente og sætte det op`);
  }
});

// ── 2. INSTRUCTIONS: hver linje bærer sætningen om, hvem der afgør det ────────────────────────────────────────────────────────
test('chrome://-linjen: skrivebordsværktøjet tager trinnet med samtykke, og adgangskodesiderne er personens', () => {
  const l = linjeOm(/chrome:\/\/ pages cannot be scripted by any extension/);
  assert.match(l, /with the user's consent for anything it changes/, 'samtykket for alt, der ændres, mangler');
  assert.match(l, /Password pages \(chrome:\/\/settings\/passwords\) stay the user's\./, 'adgangskodesiderne skal forblive personens');
  assert.doesNotMatch(l, /\bmay be read\b/, 'skrivebordsværktøjet må ikke få lov at læse adgangskodesiderne');
});

test('T4 Gem som: skrivebordsværktøjet må skrive navnet, men Return/Enter til at gemme er personens trin', () => {
  const l = linjeOm(/A Save As dialog/);
  assert.match(l, /the desktop tool may type the name, but pressing Return or Enter to save is the user's step\./);
  assert.doesNotMatch(l, /\bpress Return or Enter\b/, 'skrivebordsværktøjet må ikke selv trykke Return/Enter');
});

test('T9 klientcertifikat: valget af certifikat er personens afgørelse', () => {
  const l = linjeOm(/A client certificate prompt/);
  assert.match(l, /choosing the certificate is the user's decision\./);
  assert.doesNotMatch(l, /the desktop tool (chooses|picks|selects)/i, 'skrivebordsværktøjet må ikke vælge certifikatet');
});

test('T10 Chrome Safe Storage: kun personen besvarer macOS-spørgsmålet', () => {
  const l = linjeOm(/Chrome Safe Storage/);
  assert.match(l, /only the user answers it\./);
  assert.doesNotMatch(l, /the desktop tool answers/i, 'skrivebordsværktøjet må ikke besvare nøglering-spørgsmålet');
});

test('T11 tilladelsesboks: agenten må trykke Block, men Allow er personens (omvendt er forbudt)', () => {
  const l = linjeOm(/A site permission prompt/);
  assert.match(l, /the agent may press Block; Allow is the user's, so ask with computer_ask_user\./);
  assert.doesNotMatch(l, /may press Allow|Block is the user's/, 'Allow og Block må ikke byttes om');
});

test('T12 macOS-tilladelse: kun personen giver rettigheden', () => {
  const l = linjeOm(/A macOS permission dialog/);
  assert.match(l, /only the user grants that permission\./);
  assert.doesNotMatch(l, /the desktop tool grants/i, 'skrivebordsværktøjet må ikke give macOS-rettigheder');
});

test('T13 downloadboblen: Keep for en markeret fil er personens afgørelse', () => {
  const l = linjeOm(/download bubble for a flagged file/);
  assert.match(l, /Keep is the user's decision\./);
  assert.doesNotMatch(l, /the desktop tool presses Keep/i, 'skrivebordsværktøjet må ikke selv trykke Keep');
});
