// To udvidelser, én server - regressionstest.
//
// MAALT 21/8 med lsof: paa hver af de fire aktive porte stod der 2 ESTABLISHED
// forbindelser. Chrome havde to Browser MCP-udvidelser indlaest samtidig (to
// "load unpacked"-kopier i ~/Downloads), og begge scanner det samme portspaend,
// saa begge forbandt til hver eneste MCP-server.
//
// Serveren havde kun én variabel - `let extensionSocket = null` - som hver ny
// forbindelse overskrev. Kommandoerne gik derfor til den udvidelse der forbandt
// SIDST, vilkaarligt hvilken, mens den anden koerte videre med sit eget sessions-
// kort og sine egne fane-grupper. Det saa ud som faner der forsvandt og sessioner
// der slog sig sammen. Værre endnu: et `terminate` fra den forkerte kopi (dens
// sidste fane lukkede) rev serveren ned under den udvidelse der loeste opgaven.
//
// Testen laeser de rigtige funktioner ud af mcp-server/index.js, saa den fanger
// det hvis nogen ruller registret tilbage til én socket.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const rod = dirname(dirname(fileURLToPath(import.meta.url)));
const kilde = readFileSync(join(rod, 'mcp-server/index.js'), 'utf8');

function udtraek(navn) {
  const start = kilde.indexOf(`function ${navn}(`);
  if (start === -1) throw new Error(`${navn}() findes ikke i index.js`);
  let dybde = 0, i = kilde.indexOf('{', start);
  for (; i < kilde.length; i++) {
    if (kilde[i] === '{') dybde++;
    else if (kilde[i] === '}' && --dybde === 0) break;
  }
  return kilde.slice(start, i + 1);
}

// 1.35 (#188, del 2a): gaten i liveConnections er parringens. Den udtrukne kilde faar den AEGTE parring, men med en midlertidig
// noeglemappe (en proeve maa ikke laese Gustavs egen), og den konstant, medForbindelsesNote bruger til de gamle udvidelser.
import { parringTilProeve } from './hjaelp/parring-sele.mjs';
// 1.36.1 (8.3): advarslen er en funktion af TOOLS (de vaerktoejer, en aeldre udvidelse ikke kender); den udtrukne kilde faar den AEGTE liste.
import { TOOLS } from '../mcp-server/tools.js';
const GAMMEL_ADVARSEL = /const GAMMEL_UDVIDELSE_ADVARSEL = ('[^\n]*');/.exec(kilde)?.[1];
if (!GAMMEL_ADVARSEL) throw new Error('GAMMEL_UDVIDELSE_ADVARSEL findes ikke i index.js');

function byg() {
  const parring = parringTilProeve();
  const src = ['lavBane', 'cmpVersion', 'aabneForbindelser', 'liveConnections', 'valgbare', 'activeConnection', 'distinctExtensions', 'forbindelsesAdvarsel', 'kraeverNyUdvidelse', 'svarLykkedes', 'gammelUdvidelseAdvarsel', 'medForbindelsesNote', 'profilKandidater']
    .map(udtraek).join('\n\n');
  // 1.31 (S1a): laasen og forbindelserne bor paa BANEN. Standardbanen bygges her med kildens
  // EGEN lavBane, saa den udtrukne kildekode muterer PRAECIS de felter produktionen har - ikke en kopi.
  const fabrik = new Function('parring', 'TOOLS', `
    // PARRINGSNOEGLE er ogsaa en modul-konstant i index.js, og liveConnections laeser den.
    // Den skal erklaeres her, ellers koerer den udtrukne kilde i en scope der ikke findes
    // i produktionen. null = ingen noegle, som er standarden.
    const PARRINGSNOEGLE = null;
    const GAMMEL_UDVIDELSE_ADVARSEL = ${GAMMEL_ADVARSEL};
    let kraeverNyUdvidelseListe = null;   // modul-variablen, kraeverNyUdvidelse() husker listen i
    ${src}
    const standardBane = lavBane('default');
    return {
      connections: standardBane.connections,
      valgNote: (t) => { standardBane.valgNote = t; },
      cmpVersion, liveConnections, activeConnection, distinctExtensions, forbindelsesAdvarsel, medForbindelsesNote,
      // Som sendTilBane: flaget, og (1.31) laasen til den installation kommandoen gik til.
      sendKommando: () => {
        const c = activeConnection();
        if (c && !standardBane.laas) standardBane.laas = { instans: c.instance || null, conn: c };
      },
      nyForbindelse: () => { if (!standardBane.laas) standardBane.laastForbindelse = null; },
    };`);
  return fabrik(parring, TOOLS);
}

const AABEN = 1, LUKKET = 3;
let seq = 0;
const forbind = (connections, { version = null, id = null, state = AABEN, since = ++seq, parring = undefined } = {}) => {
  const c = { ws: { readyState: state }, seq: ++seq, extensionId: id, version, name: 'Agent360 Browser MCP', since, parring };
  connections.add(c);
  return c;
};

// ── cmpVersion ──────────────────────────────────────────────────────────────


// Afgraenser `if (msg.type === '<type>') { ... }` med klamme-matchning i stedet for et
// fast tegnantal. MAALT 23/8: faste vinduer blev roede hver gang en kommentar voksede -
// altsaa af korrekte aendringer. Tre gange paa én aften.
function blokFor(kilde, type) {
  const i = kilde.indexOf(`msg.type === '${type}'`);
  if (i < 0) return '';
  let d = 0;
  for (let k = kilde.indexOf('{', i); k < kilde.length; k++) {
    if (kilde[k] === '{') d++;
    else if (kilde[k] === '}' && --d === 0) return kilde.slice(i, k + 1);
  }
  return kilde.slice(i);
}

test('cmpVersion sammenligner tal, ikke tekst', () => {
  const { cmpVersion } = byg();
  assert.equal(cmpVersion('1.27.1', '1.27.0'), 1);
  assert.equal(cmpVersion('1.27.0', '1.27.1'), -1);
  assert.equal(cmpVersion('1.27.0', '1.27.0'), 0);
  // Ren tekstsammenligning ville sige at 1.9.0 > 1.10.0. Det er praecis den fejl
  // der ville faa serveren til at vaelge den GAMLE udvidelse.
  assert.equal(cmpVersion('1.10.0', '1.9.0'), 1);
  assert.equal(cmpVersion('2.0.0', '1.99.99'), 1);
});

test('cmpVersion behandler manglende version som aeldst', () => {
  const { cmpVersion } = byg();
  assert.equal(cmpVersion(null, '0.0.1'), -1);
  assert.equal(cmpVersion(null, null), 0);
  assert.equal(cmpVersion('1.0.0', undefined), 1);
});

// ── activeConnection ────────────────────────────────────────────────────────

test('med to udvidelser vinder den nyeste - uanset hvem der forbandt sidst', () => {
  const { connections, activeConnection } = byg();
  const gammel = forbind(connections, { version: '1.27.0', id: 'kmbhc' });
  const ny = forbind(connections, { version: '1.27.1', id: 'hajof' });
  assert.equal(activeConnection(), ny, 'nyeste udgave skal vinde');
  // Og den maa ikke skifte fordi den gamle genforbinder bagefter.
  forbind(connections, { version: '1.27.0', id: 'kmbhc', since: 9999 });
  assert.equal(activeConnection().version, '1.27.1');
  assert.notEqual(activeConnection(), gammel);
});

test('en udvidelse uden haandtryk taber til en der har ét', () => {
  const { connections, activeConnection } = byg();
  forbind(connections, { version: null, id: null });          // fra foer v1.28
  const ny = forbind(connections, { version: '1.28.0', id: 'hajof' });
  assert.equal(activeConnection(), ny);
});

test('er der kun en gammel udvidelse, bruges den - ellers virker intet', () => {
  const { connections, activeConnection } = byg();
  const kun = forbind(connections, { version: null, id: null });
  assert.equal(activeConnection(), kun);
});

test('ved samme version vinder den der forbandt sidst', () => {
  const { connections, activeConnection } = byg();
  forbind(connections, { version: '1.28.0', id: 'a', since: 100 });
  const nyere = forbind(connections, { version: '1.28.0', id: 'b', since: 200 });
  assert.equal(activeConnection(), nyere);
});

test('lukkede sockets vaelges aldrig', () => {
  const { connections, activeConnection } = byg();
  forbind(connections, { version: '9.9.9', id: 'doed', state: LUKKET });
  const levende = forbind(connections, { version: '1.0.0', id: 'levende' });
  assert.equal(activeConnection(), levende, 'en doed socket med hoejere version maa ikke vinde');
});

test('uden forbindelser er der ingen aktiv - og det maa ikke kaste', () => {
  const { activeConnection } = byg();
  assert.equal(activeConnection(), null);
});

// ── distinctExtensions ──────────────────────────────────────────────────────

test('distinctExtensions ser to udvidelser som to', () => {
  const { connections, distinctExtensions } = byg();
  forbind(connections, { version: '1.27.0', id: 'kmbhc' });
  forbind(connections, { version: '1.27.1', id: 'hajof' });
  assert.equal(distinctExtensions().length, 2, 'konflikten skal kunne ses');
});

test('samme udvidelse der genforbinder taelles som én', () => {
  const { connections, distinctExtensions } = byg();
  forbind(connections, { version: '1.28.0', id: 'hajof' });
  forbind(connections, { version: '1.28.0', id: 'hajof' });
  assert.equal(distinctExtensions().length, 1, 'samme extensionId er samme udvidelse');
});

test('to gamle udvidelser uden id taelles stadig som to', () => {
  const { connections, distinctExtensions } = byg();
  forbind(connections, { version: null, id: null });
  forbind(connections, { version: null, id: null });
  assert.equal(distinctExtensions().length, 2, 'manglende id maa ikke skjule en konflikt');
});

test('doede forbindelser taeller ikke med i konflikten', () => {
  const { connections, distinctExtensions } = byg();
  forbind(connections, { version: '1.27.0', id: 'gammel', state: LUKKET });
  forbind(connections, { version: '1.28.0', id: 'ny' });
  assert.equal(distinctExtensions().length, 1, 'en afsluttet forbindelse er ikke en konflikt');
});

// ── kilde-kontrakter (fanger tilbagerulning) ────────────────────────────────

test('serveren holder ikke laengere én enkelt socket-variabel', () => {
  assert.ok(!/^let extensionSocket = null;$/m.test(kilde),
    'extensionSocket er tilbage - hver ny forbindelse overskriver den igen');
  assert.match(kilde, /connections: new Set\(\)/, 'forbindelses-registret mangler (paa banen, lavBane)');
});

test('terminate fra en inaktiv forbindelse lukker ikke serveren', () => {
  const blok = blokFor(kilde, 'terminate');
  assert.ok(blok, 'terminate-haandteringen findes');
  assert.match(blok, /activeConnection\(bane\) !== conn/,
    'uden denne gate kan en sidelaebende gammel udvidelse rive serveren ned');
  const gateIdx = blok.indexOf('activeConnection(bane) !== conn');
  const shutIdx = blok.indexOf('gracefulShutdown');
  assert.ok(gateIdx < shutIdx, 'gaten skal ligge FOER nedlukningen');
});

test('haandtrykket sendes rent faktisk fra udvidelsen', () => {
  const off = readFileSync(join(rod, 'extension/offscreen.js'), 'utf8');
  assert.match(off, /type: 'hello'/, 'offscreen.js sender ikke hello');
  // 1.35 (#188, del 2b): den foerste hilsen (nonce) sendes i onopen; den fulde (version og identitet) bygges ét sted og sendes efter beviset.
  assert.match(off, /version: minVersion\(\)/, 'hello baerer ingen version');
  assert.match(off, /id = chrome\.runtime\.id/, 'hello baerer ingen identitet');
  assert.match(off, /extensionId: id/, 'hello baerer ingen identitet');
  // Skal startes i onopen, ellers naar det aldrig frem foer foerste kommando.
  const i = off.indexOf('ws.onopen');
  const blok = off.slice(i, off.indexOf('ws.onmessage', i));
  assert.match(blok, /sendFoersteHilsen\(ws, st\)/, 'hello skal sendes i onopen');
});

test('serveren laeser haandtrykket og tjekker for konflikt bagefter', () => {
  assert.match(kilde, /msg\.type === 'hello'/, 'serveren laeser ikke hello');
  const i = kilde.indexOf("msg.type === 'hello'");
  // Vinduet afgraenses af handleren selv, ikke af et fast tegnantal - samme rettelse som
  // i testen nedenfor. MAALT 19/9: med slice(i, i + 1400) blev testen roed saa snart
  // parringsgaten blev tilfoejet, selv om advarslen stod praecis hvor den skulle. Blokken
  // slutter hvor den NAESTE beskedtype begynder - ikke ved det foerste `return`, for
  // parringsgaten har sit eget.
  const blok = kilde.slice(i, kilde.indexOf("msg.type === '", i + 10));
  assert.match(blok, /advarOmKonflikt\(conn, bane\)/, 'konflikten tjekkes ikke naar versionen bliver kendt');
});

test('konflikten opdages allerede ved opkoblingen - uden haandtryk', () => {
  // Alle udgivne udgaver af udvidelsen er fra foer haandtrykket. Ventede serveren
  // paa hello, ville konflikten foerst kunne ses efter at brugeren havde opdateret -
  // altsaa aldrig, for det er netop det de ikke har gjort.
  // Vinduet afgraenses af handleren selv, ikke af et fast tegnantal. MAALT 23/8:
  // med slice(i, i + 2400) blev testen roed saa snart Origin-gaten blev tilfoejet -
  // altsaa af en KORREKT sikkerhedsrettelse.
  const i = kilde.indexOf("server.on('connection'");
  let d = 0, slut = i;
  for (let k = kilde.indexOf('{', i); k < kilde.length; k++) {
    if (kilde[k] === '{') d++;
    else if (kilde[k] === '}' && --d === 0) { slut = k + 1; break; }
  }
  const blok = kilde.slice(i, slut);
  assert.match(blok, /req\?\.headers\?\.origin/, 'Origin laeses ikke ved opkobling');
  assert.match(blok, /chrome-extension/, 'Origin-moenstret mangler');
  assert.match(blok, /advarOmKonflikt\(conn, bane\)/, 'der advares ikke ved opkobling');
});

test('Origin-moenstret accepterer et aegte udvidelses-id og afviser skrald', () => {
  // Bruger kildens EGEN linje, saa testen ikke gentager moenstret og dermed
  // kunne bestaa selv hvis kilden brugte et andet.
  const linje = kilde.split('\n').find(l => l.includes('const fraOrigin ='));
  assert.ok(linje, 'fandt ikke fraOrigin-linjen i index.js');
  const f = new Function('origin', `${linje.trim()} return fraOrigin;`);
  assert.equal(f('chrome-extension://kmbhcaepmhecgjelbdlminacenpgfhdn'), 'kmbhcaepmhecgjelbdlminacenpgfhdn');
  assert.equal(f('chrome-extension://hajoflaeddibfgccjbenalpbflamonpn'), 'hajoflaeddibfgccjbenalpbflamonpn');
  assert.equal(f('http://evil.example'), null, 'kun chrome-extension-origins maa give et id');
  assert.equal(f(''), null, 'ingen origin → intet id');
  assert.equal(f('chrome-extension://forkort'), null, 'et id er 32 tegn');
  assert.equal(f('chrome-extension://KMBHCAEPMHECGJELBDLMINACENPGFHDN'), null, 'udvidelses-id er altid smaa bogstaver a-p');
});

test('samme konflikt gentages ikke ved hvert hello', () => {
  const i = kilde.indexOf('function advarOmKonflikt(');
  const blok = kilde.slice(i, i + 900);
  assert.match(blok, /sidsteKonfliktNoegle/, 'uden en noegle skriges der ved hver eneste besked');
  assert.match(blok, /if \(alle\.length < 2\) return/, 'der maa ikke advares naar der kun er én udvidelse');
  assert.match(blok, /WARNING/, 'konflikten siges ikke hoejt');
});

// ── laasen: valget maa ikke skifte midt i et forloeb ────────────────────────
//
// MAALT 21/8 i flow-harnessen mod aegte Chrome: uden laas skiftede den aktive
// udvidelse EFTER foerste kommando. navigate aabnede en fane hos udvidelse A;
// et oejeblik senere overtog B, som ikke kendte fanen og lavede en about:blank.
// 21 af 43 vaerktoejer faldt med "Cannot access contents of url about:blank".
// Faner hoerer til den udvidelse der aabnede dem - skifter man, strander de.

test('den aktive udvidelse skifter ikke naar en anden forbinder bagefter', () => {
  const b = byg();
  const foerste = forbind(b.connections, { version: null, id: 'A' });
  assert.equal(b.activeConnection(), foerste, 'foerste forbindelse vaelges');
  b.sendKommando();                                   // navigate → fane aabnet hos A
  forbind(b.connections, { version: '9.9.9', id: 'B' }); // B forbinder og er "nyere"
  assert.equal(b.activeConnection(), foerste,
    'B overtog efter at A havde aabnet en fane - fanen strander og alt derefter rammer about:blank');
});

test('foer foerste kommando maa en bedre udvidelse godt komme til', () => {
  const b = byg();
  forbind(b.connections, { version: null, id: 'A' });
  b.activeConnection();          // laasen saettes
  b.nyForbindelse();               // ny forbindelse, ingen kommando sendt endnu
  const bedre = forbind(b.connections, { version: '1.28.0', id: 'B' });
  assert.equal(b.activeConnection(), bedre, 'ingen faner i spil endnu - den bedre skal vinde');
});

// 1.31 (S3, #58): her stod «doer den laaste forbindelse, vaelges der forfra» - og kommandoen gik stille til en anden profil.
// Nu er banen laast til installationen: activeConnection svarer null, og kaldet faar profile-disconnected (test/profilvalg).
test('doer den laaste forbindelse, vaelges der IKKE stille en anden', () => {
  const b = byg();
  const foerste = forbind(b.connections, { version: null, id: 'A' });
  b.activeConnection(); b.sendKommando();
  foerste.ws.readyState = LUKKET;                     // udvidelsen forsvandt
  forbind(b.connections, { version: '1.28.0', id: 'B' });
  assert.equal(b.activeConnection(), null, 'en anden forbindelse overtog stille efter den laaste');
});

test('laasen findes i kilden og er ikke bare en kommentar', () => {
  assert.match(kilde, /laastForbindelse: null,/, 'laas-feltet mangler paa banen');
  const blok = udtraek('activeConnection');
  // 1.35 (#188): laasen skal ogsaa gennem parringens gate - liveConnections kraever readyState 1 og en bevist (eller gammel) forbindelse.
  // 1.35.1 (S6): valget gaar gennem valgbare, som kun vaelger blandt liveConnections.
  assert.match(udtraek('valgbare'), /const live = liveConnections\(bane\);/, 'valgbare springer gaten over');
  assert.match(blok, /if \(bane\.laastForbindelse && valgbare\(bane\)\.includes\(bane\.laastForbindelse\)\) return bane\.laastForbindelse;/,
    'laasen tjekkes ikke foerst i activeConnection');
  assert.match(blok, /bane\.laastForbindelse = best;/, 'valget gemmes ikke');
  // 1.31 (S3, R115): mellem bindingen af kaldet og afsendelsen saettes laasen til installationen (flaget er vaek).
  // 1.37 (9.5): kaldets post faar flere felter (forsegl), saa de faste felter holdes, og resten maa komme efter dem.
  assert.match(kilde, /pending\.set\(id, \{ id, bane, conn, timer, resolve, reject(?:, [^{}]*)? \}\);[\s\S]{0,700}?if \(!bane\.laas\) \{[\s\S]{0,900}?conn\.ws\.send/,
    'laasen saettes ikke naar en kommando faktisk sendes');
});


// ── pin: noedudgang naar to udvidelser ikke kan slaas fra ───────────────────

test('BROWSER_MCP_EXTENSION_ID binder serveren til én bestemt udvidelse', () => {
  assert.match(kilde, /const PINNET_UDVIDELSE = \(process\.env\.BROWSER_MCP_EXTENSION_ID/,
    'pin-variablen mangler');
  const i = kilde.indexOf("server.on('connection'");
  const blok = kilde.slice(i, i + 2600);
  assert.match(blok, /if \(PINNET_UDVIDELSE && fraOrigin && fraOrigin !== PINNET_UDVIDELSE\)/,
    'pinnen tjekkes ikke ved opkobling');
  assert.match(blok, /ws\.close\(/, 'en afvist udvidelse skal lukkes ned, ikke bare ignoreres');
  // Uden pin maa INTET afvises - ellers braekker den normale enkelt-udvidelses-sti.
  const gate = blok.slice(blok.indexOf('if (PINNET_UDVIDELSE'));
  assert.ok(gate.indexOf('PINNET_UDVIDELSE &&') < gate.indexOf('!=='),
    'pin-tjekket skal kortslutte naar ingen pin er sat');
});

test('pin-gaten ligger FOER forbindelsen registreres', () => {
  // Vinduet afgraenses af handleren selv, ikke af et fast tegnantal. MAALT 23/8:
  // med slice(i, i + 2400) blev testen roed saa snart Origin-gaten blev tilfoejet -
  // altsaa af en KORREKT sikkerhedsrettelse.
  const i = kilde.indexOf("server.on('connection'");
  let d = 0, slut = i;
  for (let k = kilde.indexOf('{', i); k < kilde.length; k++) {
    if (kilde[k] === '{') d++;
    else if (kilde[k] === '}' && --d === 0) { slut = k + 1; break; }
  }
  const blok = kilde.slice(i, slut);
  assert.ok(blok.indexOf('PINNET_UDVIDELSE &&') < blok.indexOf('connections.add(conn)'),
    'en afvist udvidelse maa aldrig naa ind i registret - saa ville den taelle som en konflikt');
});

// ── Skaev-vinduet: server og udvidelse opdateres ad hver sin vej ──────
//
// MAALT 22/8: den nye server kan sende otte metoder en 1.25.0-udvidelse ikke kender
// (click_xy, double_click, right_click, extract_list, reattach_debugger + de tre
// udklipsholder-vaerktoejer, alle fra v1.26.0). Udvidelsen svarer `Unknown method: X`,
// og det er ALT brugeren ser. Vinduet er garanteret: npm er oejeblikkeligt, Chrome Web
// Store kraever godkendelse, Chrome-download og aktivering. Serveren VED at udvidelsen er gammel - den sendte intet
// haandtryk - saa den kan forklare i stedet for at forvirre.

function funktionsKilde(navn) {
  const i = kilde.indexOf(`function ${navn}(`);
  assert.ok(i >= 0, `${navn} findes ikke i serveren`);
  let d = 0, j = kilde.indexOf('{', i);
  for (; j < kilde.length; j++) { if (kilde[j] === '{') d++; else if (kilde[j] === '}' && --d === 0) break; }
  return kilde.slice(i, j + 1);
}

function bygForklaring(version, server = '9.9.9') {
  const a = kilde.indexOf('const ERSTATNINGER');
  const i = kilde.indexOf('function forklarSkaevhed');
  let d = 0, j = kilde.indexOf('{', i);
  for (; j < kilde.length; j++) { if (kilde[j] === '{') d++; else if (kilde[j] === '}' && --d === 0) break; }
  // 1.33 (4.1): raadet naevner serverens egen version (PKG_VERSION). 3/12 (1.35): serverens egen cmpVersion afgoer «aeldre end serveren».
  return new Function('activeConnection', 'PKG_VERSION', funktionsKilde('cmpVersion') + '\n' + kilde.slice(a, j + 1) + '; return forklarSkaevhed;')(
    () => (version === undefined ? null : { version }), server,
  );
}

test('gammel udvidelse: ukendt metode forklares, ikke bare rapporteres', () => {
  const f = bygForklaring(null);
  const svar = f('Unknown method: double_click');
  assert.match(svar, /Chrome Web Store/, 'brugeren faar ikke at vide hvorfor');
  assert.match(svar, /review approval.*Chrome download or activation/s, 'de tre trin skal forklares');
  assert.doesNotMatch(svar, /1-3 days|within hours|passes by itself/, 'intet tidsloefte');
  assert.match(svar, /Older installed versions must first reach 1\.34/, 'rettelsen skal selv installeres foerst');
  assert.match(svar, /Until then: /, 'ingen erstatning tilbudt');
  assert.ok(!svar.startsWith('Error: Unknown method'), 'den gaadefulde besked staar stadig');
  assert.match(svar, /npx @agent360\/browser-mcp@9\.9\.9 install/, 'raadet skal bruge serverens egen version (4.1)');
});

// 1.35-review (2/12): parringens note om en udvidelse, der er for gammel til at parre, lovede «1-3 days after a release» - den sti, 1.34 havde
// fjernet fra alle sine opdateringsraad, og ingen proeve daekkede den. Noten er en sammenkaedning af tekststrenge i kilden; den evalueres her,
// saa regelen maaler den tekst agenten faar, ikke kildens linjeskift.
function parringsNote() {
  const i = kilde.indexOf("error: 'extension-too-old-to-pair'");
  assert.ok(i > 0, 'extension-too-old-to-pair findes ikke i serveren - proeven maaler intet');
  const a = kilde.indexOf('note: ', i) + 'note: '.length;
  const z = kilde.indexOf('});', a);
  // Review af deltaet (2/12, fund 1): begrundelsen afhaenger af flaget (`grund`); den evalueres med hver af de to tekster.
  const grunde = ['GAMMEL_GRUND_PARRET', 'GAMMEL_GRUND_VENTER'].map((navn) => {
    const g = kilde.indexOf(`const ${navn} = `);
    assert.ok(g > 0, `${navn} findes ikke i serveren`);
    return new Function(`return (${kilde.slice(g + `const ${navn} = `.length, kilde.indexOf(';\n', g))});`)();
  });
  return grunde.map((grund) => new Function('grund', `return (${kilde.slice(a, z)});`)(grund)).join('\n');
}

test('en udvidelse, der er for gammel til at parre: raadet lover ingen tid og forklarer de tre trin', () => {
  const note = parringsNote();
  assert.match(note, /store approval, Chrome download and activation are separate steps/, 'de tre trin skal forklares (som i 1.34)');
  assert.match(note, /reloading cannot fetch an unapproved version/, 'reload henter ikke en ikke-godkendt version');
  assert.doesNotMatch(note, /1-3 days|within hours|passes by itself|by itself|\b\d+ days?\b/, 'intet tidsloefte');
});

// Review af deltaet (2/12, fund 1): «This computer has already completed a pairing» stod ogsaa, naar maskinen ikke havde parret, og en
// nyere udvidelse ventede. Begge begrundelser skal findes, hver med sin paastand.
test('en udvidelse, der er for gammel til at parre: noten har en begrundelse for hver af de to grunde', () => {
  const note = parringsNote();
  assert.match(note, /This computer has already completed a pairing/);
  assert.match(note, /A newer Browser MCP extension \(likely in another Chrome profile\) is waiting to pair on the same port/);
});

test('alle otte metoder fra v1.26.0 har en erstatning', () => {
  const f = bygForklaring(null);
  for (const m of ['double_click', 'right_click', 'click_xy', 'extract_list',
                   'reattach_debugger']) {
    assert.match(f(`Unknown method: ${m}`), /Until then: /, `${m} mangler en erstatning`);
  }
});

test('ny udvidelse: en ukendt metode er en AEGTE fejl og bortforklares ikke', () => {
  // Samme version som serveren, eller nyere: metoden burde findes, saa fejlen staar raat.
  assert.equal(bygForklaring('1.28.0', '1.28.0')('Unknown method: hokuspokus'), 'Error: Unknown method: hokuspokus');
  assert.equal(bygForklaring('1.35.0', '1.35.0')('Unknown method: network'), 'Error: Unknown method: network');
  assert.equal(bygForklaring('1.36.0', '1.35.0')('Unknown method: network'), 'Error: Unknown method: network');
});

// 3/12-2026 (1.35, raekke 44 - npm foer butikken): MAALT med 1.35-serveren mod butikkens 1.34.0. Udvidelsen melder sin version, saa
// forklaringen udeblev, og agenten fik «Error: Unknown method: network» for browser_network, browser_pdf, browser_emulate og
// browser_set_group_label. En udvidelse, der er AELDRE end serveren, er for gammel, ogsaa naar den melder sin version.
test('en udvidelse, der melder en version aeldre end serverens: ukendt metode forklares (npm foer butikken)', () => {
  for (const m of ['network', 'pdf', 'emulate', 'set_group_label']) {
    const svar = bygForklaring('1.34.0', '1.35.0')(`Unknown method: ${m}`);
    assert.ok(svar.startsWith(`Error: browser_${m} exists in this server, but not in your Chrome extension.`), `${m}: ${svar.slice(0, 120)}`);
    assert.match(svar, /npx @agent360\/browser-mcp@1\.35\.0 install/, 'raadet skal bruge serverens egen version');
    assert.doesNotMatch(svar, /^Error: Unknown method/);
  }
});

test('almindelige fejl roeres ikke', () => {
  for (const v of [null, '1.28.0']) {
    assert.equal(bygForklaring(v)('Command timed out after 30000ms: click'),
      'Error: Command timed out after 30000ms: click');
  }
});

// ── Fejlfinder-konflikten skal naa AGENTEN, ikke kun stderr ──────────────────
//
// MAALT 17/9 mod Stripe Dashboard: en time med "Debugger attach failed after 3 attempts
// ... attach resolved but Chrome shows tab not attached (ghost)". Aarsagen var kendt - to
// Browser MCP-udvidelser slaas om fejlfinderen, og Chrome tillader kun én pr. fane - men
// fejlteksten naevnte den ikke. Den pegede paa siden ("the page may be continuously
// reloading"), saa den der laeste den ledte det forkerte sted i en time.
//
// Udvidelsen KAN ikke vide hvor mange udvidelser der er forbundet. Serveren kan, og den
// har allerede forklaringen liggende i stderr hvor ingen agent ser den. Derfor hoerer
// rettelsen her: naar serveren videregiver en fastgoerelses-fejl OG kender konflikten,
// skal den staa foerst, med begge remedier.
function forklaringMedUdvidelser(antal) {
  const a = kilde.indexOf('const ERSTATNINGER');
  const i = kilde.indexOf('function forklarSkaevhed');
  let d = 0, j = kilde.indexOf('{', i);
  for (; j < kilde.length; j++) { if (kilde[j] === '{') d++; else if (kilde[j] === '}' && --d === 0) break; }
  const liste = Array.from({ length: antal }, (_, n) => ({ extensionId: `udvidelse${n + 1}`, version: '1.29.1' }));
  return new Function('activeConnection', 'distinctExtensions',
    kilde.slice(a, j + 1) + '; return forklarSkaevhed;')(
    () => liste[0] || null, () => liste,
  );
}

test('to udvidelser: fastgoerelses-fejlen navngiver konflikten foer siden', () => {
  const f = forklaringMedUdvidelser(2);
  const svar = f('Debugger attach failed after 3 attempts (tab 42). Last: attach resolved but Chrome shows tab not attached (ghost - page likely mid-reload).');
  assert.match(svar, /to|2 Browser MCP|udvidelser/i,
    'fejlen naevner ikke at der er mere end én udvidelse - den der laeser den, leder i siden');
  assert.match(svar, /BROWSER_MCP_EXTENSION_ID/,
    'fejlen giver ikke den vej ud der ikke kraever at man genstarter Chrome');
  assert.match(svar, /chrome:\/\/extensions/,
    'fejlen giver ikke den anden remedie: slaa alle paa naer én fra');
});

test('én udvidelse: samme fejl faar IKKE en konflikt-forklaring paaduttet', () => {
  const f = forklaringMedUdvidelser(1);
  const svar = f('Debugger attach failed after 3 attempts (tab 42). Last: attach resolved but Chrome shows tab not attached.');
  assert.doesNotMatch(svar, /BROWSER_MCP_EXTENSION_ID/,
    'med kun én udvidelse er konflikten ikke forklaringen, og en falsk forklaring er vaerre end ingen');
});

// ── #58: samme udvidelse i flere profiler ──────────────────────────────────

test('tre profiler med samme udvidelses-id giver en advarsel med antallet - ikke hvilken profil', () => {
  const { connections, forbindelsesAdvarsel } = byg();
  for (let i = 0; i < 3; i++) forbind(connections, { version: '1.30.2', id: 'kmbhcaepmhecgjelbdlminacenpgfhdn' });
  const a = forbindelsesAdvarsel();
  assert.match(a, /^3 Browser MCP extension connections are open to this server, 3 of them from the same extension \(kmbhcaepmhecgjelbdlminacenpgfhdn\)\./);
  // R62 (Astra): to forbindelser fra samme id beviser kun to forbindelser - profilerne er et eksempel, ikke en diagnose.
  assert.match(a, /That means the same extension is connected more than once, for instance from several Chrome profiles or browsers\./);
  assert.doesNotMatch(a, /That is the extension enabled in more than one/);
  assert.match(a, /this server cannot tell which profile that is/);
  assert.match(a, /keep the extension enabled in that profile only/);
});

test('ingen advarsel ved én forbindelse, ved forskellige udvidelser, eller naar dubletten er lukket', () => {
  const b = byg();
  forbind(b.connections, { id: 'a' });
  assert.equal(b.forbindelsesAdvarsel(), null);
  forbind(b.connections, { id: 'b' });
  assert.equal(b.forbindelsesAdvarsel(), null, 'to forskellige udvidelser daekkes af den gamle konfliktadvarsel');
  forbind(b.connections, { id: 'a', state: LUKKET });
  assert.equal(b.forbindelsesAdvarsel(), null, 'en lukket forbindelse taeller ikke');
  forbind(b.connections, { id: 'a' });
  assert.match(b.forbindelsesAdvarsel(), /^3 .*2 of them from the same extension \(a\)/);
});

test('agenten faar advarslen i vaerktoejssvaret én gang pr. aendring', () => {
  const { connections, medForbindelsesNote } = byg();
  const svar = () => medForbindelsesNote({ content: [{ type: 'text', text: '{}' }] }).content.length;
  // 1.35 (#188): forbindelserne er beviste (en 1.35-udvidelse). En gammel udvidelse faar sin egen advarsel i HVERT svar (parring-server.test).
  const bevist = { tilstand: 'bevist' };
  forbind(connections, { id: 'a', parring: bevist });
  assert.equal(svar(), 1);
  const to = forbind(connections, { id: 'a', parring: bevist });
  assert.equal(svar(), 2, 'advarslen kom ikke med i svaret');
  assert.equal(svar(), 1, 'samme advarsel gentages i hvert svar');
  forbind(connections, { id: 'a', parring: bevist });
  assert.equal(svar(), 2, 'et nyt antal er en ny advarsel');
  to.ws.readyState = LUKKET;
  forbind(connections, { id: 'b', state: LUKKET, parring: bevist });
  assert.equal(svar(), 2, 'antallet aendrede sig fra 3 til 2, og det skal siges');
});

test('alle tre svarveje i vaerktoejskaldet gaar gennem medForbindelsesNote, og stderr faar den ogsaa', () => {
  // R63 (Astra): alle svar - ogsaa de tidlige (afvist upload, ukendt vaerktoej, browser_about) - gaar gennem én indpakning.
  // 1.32 (S5): indpakningen faar den bane kaldet gik til (en partition har sine egne noter); den er stadig den eneste vej ud.
  // 1.35 (browser_batch): indpakningen faar ogsaa klientens afbrydelsessignal (extra.signal) og lægger en opgivet batchs svar foran det
  // naeste svar paa banen - men svaret gaar stadig ud ad præcis ÉN vej, medForbindelsesNote, og et trin i en batch gaar ikke gennem den.
  assert.match(kilde, /mcpServer\.setRequestHandler\(CallToolRequestSchema, async \(request, extra\) => \{\n  const kald = \{ bane: standardBane, signal: extra\?\.signal \};\n  const svar = await kaldVaerktoej\(request, kald\);\n[\s\S]*?  return taet\(medForbindelsesNote\(svar, kald\.bane\)\);\n\}\);/);
  assert.equal((kilde.match(/setRequestHandler\(CallToolRequestSchema/g) || []).length, 1);
  assert.equal((kilde.match(/medForbindelsesNote\(/g) || []).length, 2, 'kun definitionen og indpakningen - ingen svarvej skal huske den selv');
  assert.match(udtraek('advarOmKonflikt'), /const profiler = [^;]*forbindelsesAdvarsel\(bane\);[\s\S]*process\.stderr\.write\(`\[MCP\] WARNING: \$\{profiler\}/);
});

test('teksterne siger det samme som koden: antallet, ikke profilen, og id-pinningen skelner ikke profiler', async () => {
  const laes = (f) => readFileSync(join(rod, f), 'utf8');
  assert.match(laes('mcp-server/tools.js'), /It checks the install \(old extension, more than one connected\)/);
  // The tool text is short; the answer itself says that the same extension counts too (forbindelsesAdvarsel, in the findings).
  assert.match(laes('mcp-server/index.js'), /the same extension is connected more than once, for instance from several Chrome profiles or browsers/);
  for (const f of ['README.md', 'mcp-server/README.md']) {
    const t = laes(f);
    assert.match(t, /detects \*\*more than one Browser MCP extension connected at once\*\*, also the same extension connected more than once \(for instance from several Chrome profiles or browsers\)/, f);
    assert.match(t, /It cannot tell Chrome profiles apart: the Chrome Web Store extension has the same id in every profile\. `BROWSER_MCP_PROFILE` does that\./, f);
    // 1.31 (S3): betegnelsen er et valg, ikke en noegle - det skal staa der, fordi hilsenen er usigneret.
    assert.match(t, /The name is a choice, not a key: the extension's greeting\s+is not signed/, f);
    assert.match(t, /are labels for choosing a Chrome profile, not credentials/, f);
  }
  assert.match(laes('content/browsermcp-docs-tools.md'), /also the same extension connected more than once \(for instance from several Chrome profiles or browsers\)/);
  const m = laes('content/browsermcp-docs-capability-matrix.md');
  assert.match(m, /\| A second Chrome profile \| \*\*From 1\.31, by name\.\*\*/);
  assert.match(m, /Extensions before 1\.31 report no name: with one of those in more than one profile, every command goes to one of them, and the server cannot tell which\./);
  assert.doesNotMatch(m, /A second Chrome profile \| Not supported today/, 'matrixen siger stadig at en anden profil ikke understoettes');
  assert.doesNotMatch(m, /tracked as issue #10/, '#10 er lukket; #58 er det aabne');
});

// R62 (Opus, maalt mod den aegte server): lukkede den forbindelse serveren styrede, gik kommandoerne stille videre til en
// anden profil, og fanelisten var tom. Og stderr tav ved en ny forbindelse efter en lukning.
// 1.31 (S3): noten om et skift, der allerede var sket, er vaek - banen skifter ikke stille (test/profilvalg.test.mjs).
// Noten om valget ved foerste kommando siges én gang.
test('valget ved foerste kommando siges i naeste svar - én gang', () => {
  const { connections, medForbindelsesNote, valgNote } = byg();
  forbind(connections, { id: 'a' });
  valgNote('2 Browser MCP installations are connected to this chat');
  const tekst = () => medForbindelsesNote({ content: [{ type: 'text', text: '{}' }] }).content.map((c) => c.text).join('\n');
  assert.match(tekst(), /2 Browser MCP installations are connected to this chat/);
  assert.doesNotMatch(tekst(), /installations are connected/, 'noten gentages');
  assert.doesNotMatch(kilde, /commands now ' \+\s*'go to another one/, 'den gamle efter-skiftet-note er tilbage');
});

test('stderr-advarslen nulstilles ved en lukning, naar der ikke laengere er dubletter', () => {
  const luk = kilde.slice(kilde.indexOf("afvisVentende('the extension disconnected');"), kilde.indexOf("afvisVentende('the extension disconnected');") + 700);
  assert.match(luk, /if \(!forbindelsesAdvarsel\(bane\)\) bane\.sidsteProfilAdvarsel = '';/);
});

// ── Chrome Web Store: spaerren er Chromes, overdragelsen er vores ────────────
// MAALT 4/11 i Gustavs eget Chrome: paa butikkens sider OG paa udviklerkonsollen svarer Chrome
// ordret «The extensions gallery cannot be scripted.» - og de fem ord loeb raat igennem til
// agenten. Det kostede uger: i stedet for at overdrage siden byggede vi en hel ekstra Chrome-
// profil med fejlfinder-port, som til sidst aabnede sine vinduer paa en SLUKKET skaerm.
// Fejlen skal baere vejen videre: naviger her, overdrag siden til et skrivebords-vaerktoej, og
// find vinduet paa fanegruppens navn, som staar i vinduestitlen.
test('butiks-spaerren forklares som en overdragelse, ikke som et afslag', () => {
  const f = bygForklaring(null);
  const svar = f('The extensions gallery cannot be scripted.');
  assert.match(svar, /Chrome's own rule/, 'siger ikke at det er Chromes regel');
  assert.match(svar, /not a permission you can grant/, 'agenten kan tro at brugeren kan give lov');
  assert.match(svar, /browser_navigate, browser_list_tabs and browser_switch_tab/,
    'siger ikke hvad der STADIG virker - saa opgiver agenten hele fanen');
  assert.match(svar, /HAND OVER to a desktop-level tool/, 'overdragelsen mangler - det er hele pointen');
  assert.match(svar, /"session" field that browser_list_tabs returns/,
    'siger ikke hvordan det andet vaerktoej finder NETOP denne fane');
  assert.match(svar, /Read again/, 'beder ikke agenten laese igen, mens Chrome bygger traeet (3-15 s, maalt 5/11)');
  assert.doesNotMatch(svar, /to the front first/, 'beder stadig agenten tage skaermen - fejldiagnosen fra 4/11');
  assert.match(svar, /hand the step to the person/, 'gaetter stadig koordinater i stedet for at give trinnet til personen');
  // 7/12 (Gustav: «husk computermcp kan tage over hvor browsermcp ikke kan naa»): upload af en pakke i konsollen gik i staa,
  // fordi raadet kun naevnte laesning og tryk. Filvaelgeren paa butikkens sider hoerer ogsaa til skrivebords-vaerktoejet.
  assert.match(svar, /browser_upload_file and browser_drop_file cannot attach a file here either/, 'upload paa butikkens sider er ikke naevnt');
  assert.match(svar, /exact path of the file/, 'siger ikke at personen skal have den praecise sti, naar vaerktoejet afviser');
  // 7/12 kl. 10.4x (Gustav: «gør så browsermcp / computermcp har evnerne … så ikke den går i stå igen»): fire uploads gik i staa
  // paa ting, raadet ikke naevnte. Filvinduet er sin egen proces paa macOS; Chromes eget kald laegger vinduet forrest; en bred
  // soegning paa tvaers af Chrome-vinduer loeb ud; og en upload, der bliver i «Behandler …», hjaelper det ikke at gentage.
  assert.match(svar, /com\.apple\.appkit\.xpc\.openAndSavePanelService: send its keys to that process/,
    'siger ikke, at filvinduets taster skal til panel-processen (taster til Chrome ramte Chrome selv, 7/12)');
  assert.match(svar, /browser_switch_tab with bring_to_front true \(with the person's consent, as always\)/,
    'naevner ikke den vej, der lagde netop fanens vindue forrest (menuvejen spurgte personen to gange, 7/12)');
  assert.match(svar, /Search narrowly in the desktop tool/, 'advarer ikke mod en bred soegning, der loeber ud foer vinduet');
  assert.match(svar, /two minutes after it was chosen, stop\. Uploading the same file again did not help/,
    'siger ikke, at en upload, der bliver haengende, ikke skal gentages i en loekke');
  assert.match(svar, /Do not build a second Chrome profile/,
    'advarer ikke mod netop den omvej vi selv byggede i uger');
});

test('butiks-raadet kun ved Chromes egen fejl, og trin 1 lover ikke gruppenavnet (Codex F2/F3, 22/11)', () => {
  const f = bygForklaring(null);
  // F2: en lokal skrivefejl, hvis sti tilfaeldigvis rummer saetningen, er stadig en skrivefejl.
  const sti = f("EACCES: permission denied, mkdir 'The extensions gallery cannot be scripted./screenshots'");
  assert.doesNotMatch(sti, /HAND OVER/, 'en filsti med saetningen gav butiksraadet - substring-match er tilbage');
  // Udvidelsens egen indpakning af debuggerAttach skal stadig genkendes.
  const indpakket = f('Debugger attach failed after 3 attempts (tab 12). Last: The extensions gallery cannot be scripted.. If persistent: reload the tab');
  assert.match(indpakket, /HAND OVER/, 'udvidelsens debugger-indpakning genkendes ikke laengere');
  // X5 (30/11, MAALT i isoleret Chrome): execute_script saetter «The code was not run (nothing was sent): » foran indpakningen,
  // og raadet udeblev. Det skal komme, og svaret skal stadig sige, at koden ikke koerte.
  const ikkeKoert = f('The code was not run (nothing was sent): Debugger attach failed after 3 attempts (tab 12). Last: The extensions gallery cannot be scripted.. If persistent: reload the tab');
  assert.match(ikkeKoert, /HAND OVER/, 'execute_script paa butikken faar ikke overdragelsen');
  assert.match(ikkeKoert, /The code was not run \(nothing was sent\)/, 'svaret mister, at koden ikke koerte');
  // Og kun den ene saetning skrælles: en anden fejl, der citerer spaerren, er stadig sin egen.
  assert.doesNotMatch(f('The code was not run (nothing was sent): EACCES The extensions gallery cannot be scripted. here'), /HAND OVER/,
    'en fremmed fejl med saetningen midt i gav butiksraadet');
  // F3: en fane aabnet med eget_vindue har ingen gruppe, saa gruppenavnet alene finder ikke vinduet.
  assert.match(f('The extensions gallery cannot be scripted.'), /the group label alone does not identify the window/,
    'trin 1 lover stadig, at gruppenavnet udpeger vinduet');
});

test('raadet naevner konsollen, ikke kun butikken', () => {
  // Spaerren daekker BEGGE domaener (maalt 4/11; indtil da stod konsollen som umaalt).
  assert.match(bygForklaring(null)('The extensions gallery cannot be scripted.'),
    /chrome\.google\.com\/webstore\/devconsole/, 'konsollen naevnes ikke, saa den fejl skal findes forfra');
});

// 3/12 (review N5): forklaringen skal laese versionen paa den bane, kaldet koerte paa (partition eller batch), ikke paa
// standardbanen. En aeldre udvidelse paa en partition fik den raa fejl, naar standardbanens udvidelse var lige saa ny som serveren.
function bygForklaringPaaBaner(versioner, server = '1.35.0') {
  const a = kilde.indexOf('const ERSTATNINGER');
  const i = kilde.indexOf('function forklarSkaevhed');
  let d = 0, j = kilde.indexOf('{', i);
  for (; j < kilde.length; j++) { if (kilde[j] === '{') d++; else if (kilde[j] === '}' && --d === 0) break; }
  return new Function('activeConnection', 'PKG_VERSION', funktionsKilde('cmpVersion') + '\n' + kilde.slice(a, j + 1) + '; return forklarSkaevhed;')(
    (bane) => ({ version: versioner[bane ?? 'standard'] }), server,
  );
}

test('N5: en aeldre udvidelse paa kaldets egen bane faar forklaringen, ogsaa naar standardbanens er ny', () => {
  const f = bygForklaringPaaBaner({ standard: '1.35.0', p1: '1.34.0' });
  assert.match(f('Unknown method: network', 'p1'), /exists in this server, but not in your Chrome extension/,
    'kaldet koerte paa en bane med 1.34.0, men forklaringen laeste standardbanens 1.35.0 og gav den raa fejl');
  assert.equal(f('Unknown method: network', 'standard'), 'Error: Unknown method: network',
    'standardbanens udvidelse er lige saa ny som serveren: en ukendt metode er en aegte fejl');
  assert.equal(f('Unknown method: network'), 'Error: Unknown method: network', 'uden bane gaelder standardbanen');
});

test('N5: kaldets bane sendes med til forklaringen', () => {
  assert.ok(kilde.includes('forklarSkaevhed(err.message, kald.bane)'),
    'fejlsvaret i kaldVaerktoej giver ikke kaldets bane videre til forklarSkaevhed');
});
