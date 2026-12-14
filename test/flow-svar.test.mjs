/**
 * Flowets svarlaeser (test/flow/svar.mjs): advarslen om en udvidelse uden parring maa ikke goere svaret ulaeseligt.
 *
 * MAALT 3/12-2026: flowet med 1.35-serveren mod butikkens 1.34-udvidelse (forproeven til npm-foerst, raekke 44) gav 52 roede,
 * fordi serveren laegger advarslen som et ekstra tekstfelt, og flowet laeste JSON af alle felter sat sammen. Spaerren mod
 * butikkens udvidelse kunne derfor aldrig blive groen. Proeverne her er roede med den gamle laesning.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';
import { laesSvar, erGammelAdvarsel, GAMMEL_ADVARSEL, sammenlign, vaerktoejsnavne, nyeVaerktoejer, tjekNye, aerligtNej, godtagNej, kodefiler, udledUndtagelse, standardOrd, ORDET_KOM_I } from './flow/svar.mjs';

const ROD = dirname(dirname(fileURLToPath(import.meta.url)));
const kilde = readFileSync(join(ROD, 'mcp-server', 'index.js'), 'utf8');
// 1.36.1 (8.3): konstanten er advarslens foerste saetning (resten bygges af gammelUdvidelseAdvarsel()); det er den, flowet skiller den fra paa.
const serverTekst = kilde.match(/const GAMMEL_UDVIDELSE_ADVARSEL = '([^']+)'/)?.[1];
// Saadan som serveren laegger den paa (index.js: svar.content.push({ type: 'text', text: '\n⚠️ ' + gammelUdvidelseAdvarsel(...) }))
const advarsel = { type: 'text', text: '\n⚠️ ' + serverTekst };
const svar = (...content) => ({ result: { content } });

test('serverens advarsel er den, flowet skiller fra (ordlyden og formen)', () => {
  assert.ok(serverTekst, 'fandt ikke GAMMEL_UDVIDELSE_ADVARSEL i mcp-server/index.js');
  assert.ok(serverTekst.startsWith(GAMMEL_ADVARSEL), `serverens tekst begynder ikke med flowets: ${serverTekst}`);
  assert.match(kilde, /content\.push\(\{ type: 'text', text: '\\n⚠️ ' \+ gammelUdvidelseAdvarsel\(svar\.isError !== true\) \}\)/, 'serveren laegger ikke advarslen paa i den form, proeven efterligner');
  assert.equal(erGammelAdvarsel(advarsel), true);
});

test('et svar med advarslen bagefter kan laeses, og advarslen taelles', () => {
  const r = laesSvar(svar({ type: 'text', text: '{"tabs":[],"session":"Claude 1"}' }, advarsel));
  assert.deepEqual(r.data, { tabs: [], session: 'Claude 1' });
  assert.equal(r.advaret, true);
  assert.ok(r.tekst.includes(GAMMEL_ADVARSEL), 'hele teksten skal stadig baere advarslen');
  // pairing-needed og ok:false skal stadig kunne ses, ogsaa med advarslen
  const p = laesSvar(svar({ type: 'text', text: '{"ok":false,"error":"pairing-needed","sent":false}' }, advarsel));
  assert.equal(p.data.error, 'pairing-needed');
});

test('uden advarslen er intet aendret, og en tekst, der blot naevner den, skilles ikke fra', () => {
  const r = laesSvar(svar({ type: 'text', text: '{"ok":true}' }));
  assert.deepEqual(r.data, { ok: true });
  assert.equal(r.advaret, false);
  const n = laesSvar(svar({ type: 'text', text: JSON.stringify({ note: serverTekst }) }));
  assert.equal(n.advaret, false);
  assert.equal(n.data.note, serverTekst);
  assert.equal(laesSvar(svar({ type: 'text', text: 'ikke json' })).data, null);
  assert.deepEqual(laesSvar({}), { tekst: '', data: null, advaret: false });
});

test('kalibrering: den gamle laesning (alle felter sat sammen) kunne ikke laese et advaret svar', () => {
  const content = [{ type: 'text', text: '{"tabs":[]}' }, advarsel];
  let gammel = null; try { gammel = JSON.parse(content.map((c) => c.text).join('\n')); } catch {}
  assert.equal(gammel, null);
});

test('flowets to kaldehjaelpere bruger svarlaeseren', () => {
  const run = readFileSync(join(ROD, 'test', 'flow', 'run.mjs'), 'utf8');
  for (const navn of ['const kald = async', 'const raaKald = async']) {
    const i = run.indexOf(navn);
    assert.ok(i >= 0, `${navn} findes ikke i run.mjs`);
    const krop = run.slice(i, run.indexOf('\n};', i));
    assert.match(krop, /laesSvar\(r\)/, `${navn} laeser ikke svaret med laesSvar`);
    assert.doesNotMatch(krop, /JSON\.parse\(tekst\)/, `${navn} laeser stadig JSON af hele teksten`);
  }
});

// ── Raekke 44: en udgivet udvidelse, der er aeldre end serveren (managerens krav 3/12 06.4x) ─────────────────────────────────────
// Listen kommer fra koden: serverens tools.js nu minus tools.js paa 1.34.0's udgivelse i git (tagget v1.34.0, naar det findes; ellers
// 7a1d19b7, som butikkens 1.34.0-pakke er bygget af - kvitteringen i plans). CI tjekker hele historikken ud (fetch-depth: 0).
const REF_134 = (() => {
  for (const ref of ['v1.34.0', '7a1d19b7']) {
    try { execFileSync('git', ['-C', ROD, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { stdio: 'ignore' }); return ref; } catch {}
  }
  return null;
})();
const toolsPaa = (ref) => execFileSync('git', ['-C', ROD, 'show', `${ref}:mcp-server/tools.js`], { encoding: 'utf8' });
const nu = vaerktoejsnavne(readFileSync(join(ROD, 'mcp-server', 'tools.js'), 'utf8'));

test('listen afledes af git: serverens vaerktoejer minus dem paa 1.34.0, kun nye navne', () => {
  assert.ok(REF_134, 'hverken v1.34.0 eller 7a1d19b7 findes i git - proeven kan ikke aflede listen (CI skal tjekke hele historikken ud)');
  const gamle = vaerktoejsnavne(toolsPaa(REF_134));
  assert.equal(gamle.size, 41, `1.34.0 havde 41 vaerktoejer, ${REF_134} giver ${gamle.size}`);
  const nye = nyeVaerktoejer({ serverVaerktoejer: nu, gamleVaerktoejer: gamle, udvidelse: '1.34.0', server: '1.35.0' });
  // Uafhaengigt regnet: hvert navn i nu, der ikke staar i 1.34.0-kilden som navn
  const forventet = [...nu].filter((n) => !toolsPaa(REF_134).includes(`'${n}'`) && !toolsPaa(REF_134).includes(`"${n}"`)).sort();
  assert.deepEqual([...nye].sort(), forventet);
  assert.ok(nye.size > 0 && nye.size === nu.size - [...nu].filter((n) => gamle.has(n)).length);
  assert.deepEqual(tjekNye(nye, gamle, nu), [], 'en afledt liste skal holde reglerne');
});

test('mutant «et 7. vaerktoej paa listen»: et gammelt vaerktoej paa listen er et brud', () => {
  const gamle = new Set(['browser_click', 'browser_navigate']);
  const server = new Set(['browser_click', 'browser_navigate', 'browser_pdf']);
  assert.deepEqual(tjekNye(new Set(['browser_pdf']), gamle, server), []);
  assert.equal(tjekNye(new Set(['browser_pdf', 'browser_click']), gamle, server).length, 1);
  assert.equal(tjekNye(new Set(['browser_pdf', 'browser_findes_ikke']), gamle, server).length, 1);
});

test('mutant «samme version»: undtagelsen gaelder kun en udvidelse, der er AELDRE end serveren', () => {
  const a = { serverVaerktoejer: new Set(['browser_click', 'browser_pdf']), gamleVaerktoejer: new Set(['browser_click']) };
  assert.deepEqual([...nyeVaerktoejer({ ...a, udvidelse: '1.34.0', server: '1.35.0' })], ['browser_pdf']);
  assert.equal(nyeVaerktoejer({ ...a, udvidelse: '1.35.0', server: '1.35.0' }).size, 0, 'samme version: ingen undtagelse');
  assert.equal(nyeVaerktoejer({ ...a, udvidelse: '1.36.0', server: '1.35.0' }).size, 0, 'nyere udvidelse: ingen undtagelse');
  assert.equal(nyeVaerktoejer({ ...a, udvidelse: null, server: '1.35.0' }).size, 0, 'ukendt version: ingen undtagelse');
  assert.equal(nyeVaerktoejer({ ...a, udvidelse: '1.34.0', server: null }).size, 0, 'ukendt serverversion: ingen undtagelse');
  assert.equal(sammenlign('1.34.9', '1.35.0'), -1);
  assert.equal(sammenlign('1.35.0', '1.35'), 0);
});

const AERLIGT = {
  browser_network: 'Error: browser_network exists in this server, but not in your Chrome extension.\n\nThe server can get a newer npm version',
  browser_batch: '{ "ok": false, "error": "batch-not-supported", "sent": false, "extension_version": "1.34.0", "needs": "1.35.0" }',
  browser_recording: '{ "ok": false, "error": "extension-too-old-for-recording", "sent": false, "extension_version": "1.34.0" }',
};

test('mutant «Unknown method godtages»: kun serverens aerlige nej godtages, aldrig den raa fejl', () => {
  for (const [navn, besked] of Object.entries(AERLIGT)) assert.equal(aerligtNej(navn, besked), true, navn);
  assert.equal(aerligtNej('browser_network', 'Error: Unknown method: network'), false);
  assert.equal(aerligtNej('browser_network', 'Error: Unknown method: network ⚠️ ' + GAMMEL_ADVARSEL), false);
  assert.equal(aerligtNej('browser_network', AERLIGT.browser_network.replace('browser_network', 'browser_pdf')), false, 'et andet vaerktoejs nej');
  assert.equal(aerligtNej('browser_batch', AERLIGT.browser_batch.replace('"sent": false', '"sent": true')), false, 'sendt er ikke et nej');
  assert.equal(aerligtNej('browser_network', 'Command timed out after 30000ms: network'), false);
});

test('mutant «et gammelt vaerktoej maa sige aerligt nej»: kun vaerktoejer paa den afledte liste', () => {
  const nye = new Set(['browser_network', 'browser_batch']);
  assert.equal(godtagNej({ navn: 'browser_network', besked: AERLIGT.browser_network, nye }), true);
  const klik = 'Error: browser_click exists in this server, but not in your Chrome extension.';
  assert.equal(godtagNej({ navn: 'browser_click', besked: klik, nye }), false, 'et gammelt vaerktoej skal virke, ikke sige nej');
  assert.equal(godtagNej({ navn: 'browser_network', besked: AERLIGT.browser_network, nye: new Set() }), false, 'uden liste ingen undtagelse');
  assert.equal(godtagNej({ navn: 'browser_network', besked: AERLIGT.browser_network, nye: undefined }), false);
});

test('aftrykket tages af de filer, den maalte udvidelse selv bruger (1.34 to, 1.35 tre)', () => {
  assert.deepEqual(kodefiler("const KODEFILER = ['background.js', 'offscreen.js'];"), ['background.js', 'offscreen.js']);
  assert.deepEqual(kodefiler(readFileSync(join(ROD, 'extension', 'offscreen.js'), 'utf8')), ['background.js', 'offscreen.js', 'parring-protokol.js']);
  assert.throws(() => kodefiler('ingen liste her'), /KODEFILER/);
});

test('flowet bruger reglerne: undtagelsen i proev, svarlaeseren i #klik-aerlighed og aftrykslisten i provide_feedback', () => {
  const run = readFileSync(join(ROD, 'test', 'flow', 'run.mjs'), 'utf8');
  const proev = run.slice(run.indexOf('async function proev('), run.indexOf('\n}\n', run.indexOf('async function proev(')));
  // Eksakt (review S1, mutant A): «|| NYE.has(vaerktoej)» i betingelsen ville goere enhver fejl i et nyt vaerktoej groen.
  assert.match(proev, /\n    if \(godtagNej\(\{ navn: vaerktoej, besked: e\?\.message, nye: NYE \}\)\) \{\n/);
  const klik = run.slice(run.indexOf("proev('#klik-aerlighed'"), run.indexOf('\n  });', run.indexOf("proev('#klik-aerlighed'")));
  assert.match(klik, /laesSvar\(raa\)/);
  assert.doesNotMatch(klik, /JSON\.parse/);
  assert.match(run, /for \(const fil of kodefiler\(readFileSync\(join\(udvidelsesMappe, 'offscreen\.js'\)/);
  // Koblingen til udledUndtagelse, ordret (review S1, mutanterne B-D): den maalte udvidelses eget manifest, repoets git, ref'en fra
  // miljoeet og serverens egen version og vaerktoejer - og en liste, der bryder reglerne, goer maalingen ugyldig.
  const blok = run.slice(run.indexOf('  if (process.env.BMCP_UDVIDELSE_KILDE) {'), run.indexOf('Serveren udstiller ${alle.length}'));
  assert.ok(blok.length > 100 && blok.length < 1400, 'blokken for en udgivet udvidelse findes ikke, hvor den skal');
  assert.ok(blok.includes("laesManifest: () => readFileSync(join(process.env.BMCP_UDVIDELSE_KILDE, 'manifest.json'), 'utf8'),"));
  assert.ok(blok.includes("gitShow: (spec) => execFileSync('git', ['-C', rod, 'show', spec], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }),"));
  assert.ok(blok.includes('ref: process.env.BMCP_UDVIDELSE_REF, serverVersion: SERVER_VERSION, serverVaerktoejer: new Set(alle) });'));
  assert.match(blok, /\n    if \(u\.ugyldig\.length\) \{\n      console\.log\(`UGYLDIG MAALING: [^\n]*\n      throw new Error\('ugyldig undtagelsesliste'\);/);
  assert.deepEqual(run.match(/^\s*(?:let )?NYE = [^\n]*$/gm).map((x) => x.trim()), ['let NYE = new Set();', 'NYE = u.nye;'], 'listen saettes kun fra udledUndtagelse');
  assert.match(run, /console\.log\(`AERLIGT-NEJ: \$\{nejListe\.length\}/, 'spaerrens log skal vise, hvor mange OK der var et aerligt nej');
});

// ── Review 3/12 (delta 7836ee0e..aed9aa33): S1 hele afledningen med laeserne givet ind, S2 koderne pr. vaerktoej, S3 ref'en ─────────
const falskGit = (filer, kald = []) => (spec) => { kald.push(spec); if (spec in filer) return filer[spec]; throw new Error(`fatal: ${spec}`); };
const GIT = {
  'v1.0.0:mcp-server/tools.js': "name: 'browser_click'", 'v1.0.0:extension/manifest.json': '{"version":"1.0.0"}',
  'v2.1.0:mcp-server/tools.js': "name: 'browser_click'", 'gammel:extension/manifest.json': '{"version":"0.9.0"}',
  'gammel:mcp-server/tools.js': "name: 'browser_x'", 'v0.5.0:mcp-server/tools.js': '// ingen vaerktoejer',
};
const SERVER = new Set(['browser_click', 'browser_pdf', 'browser_network']);
const udled = (o = {}) => udledUndtagelse({ laesManifest: () => '{"version":"1.0.0"}', gitShow: falskGit(GIT), serverVersion: '2.0.0',
  serverVaerktoejer: SERVER, ...o });

test('udledUndtagelse mod git: butikkens 1.34.0 (ref 7a1d19b7 eller v1.34.0) mod 1.35-serveren giver netop de nye vaerktoejer', () => {
  assert.ok(REF_134);
  const u = udledUndtagelse({ laesManifest: () => '{"version":"1.34.0"}', gitShow: (spec) => execFileSync('git', ['-C', ROD, 'show', spec], { encoding: 'utf8' }),
    ref: REF_134, serverVersion: '1.35.0', serverVaerktoejer: nu });
  const gamle = vaerktoejsnavne(toolsPaa(REF_134));
  assert.deepEqual([...u.nye].sort(), [...nu].filter((n) => !gamle.has(n)).sort());
  assert.deepEqual(u.ugyldig, []);
  assert.match(u.linje, /^UNDTAGELSE-AELDRE-UDVIDELSE: udvidelse 1\.34\.0 · server 1\.35\.0 · ref \S+ \(41 vaerktoejer\) · aerligt nej godtages for browser_/);
});

test('udledUndtagelse: hver usikker vej giver en TOM liste, aldrig en bredere (review S1, N1, S3)', () => {
  assert.deepEqual([...udled().nye].sort(), ['browser_network', 'browser_pdf'], 'grundtilfaeldet');
  const kald = [];
  const u1 = udled({ laesManifest: () => { throw new Error('ENOENT'); }, gitShow: falskGit(GIT, kald) });
  assert.equal(u1.nye.size, 0, 'intet manifest'); assert.deepEqual(kald, [], 'uden ref spoerges git ikke (N1: indekset)');
  assert.match(u1.linje, /ingen ref/);
  assert.equal(udled({ gitShow: () => { throw new Error('fatal'); } }).nye.size, 0, 'git kender ikke ref\'en');
  assert.match(udled({ gitShow: () => { throw new Error('fatal'); } }).linje, /findes ikke i git/);
  assert.equal(udled({ serverVersion: '1.0.0' }).nye.size, 0, 'samme version');
  assert.equal(udled({ laesManifest: () => '{"version":"2.1.0"}' }).nye.size, 0, 'nyere udvidelse');
  assert.equal(udled({ serverVersion: null }).nye.size, 0, 'serveren meldte ingen version');
  assert.deepEqual([...udled({ ref: 'v1.0.0' }).nye].sort(), ['browser_network', 'browser_pdf'], 'en ref givet i haanden med den maalte version');
  const u2 = udled({ ref: 'gammel' });
  assert.equal(u2.nye.size, 0, 'S3: en ref, hvis udvidelse ikke er den maalte, giver ingen undtagelse');
  assert.match(u2.linje, /ref gammel har udvidelsen 0\.9\.0, ikke den maalte 1\.0\.0/);
  assert.equal(udled({ ref: 'v1.0.0', laesManifest: () => { throw new Error('x'); } }).nye.size, 0, 'S3: ref uden laesbart manifest');
  assert.equal(udled({ laesManifest: () => '{"version":"0.5.0"}' }).nye.size, 0, 'tools.js uden vaerktoejer');
});

test('review S2: hver fejlkode er kun et aerligt nej for sit eget vaerktoej, og andre koder er det aldrig', () => {
  const svar = (kode) => `{"ok":false,"error":"${kode}","sent":false}`;
  assert.equal(aerligtNej('browser_batch', svar('batch-not-supported')), true);
  assert.equal(aerligtNej('browser_recording', svar('extension-too-old-for-recording')), true);
  assert.equal(aerligtNej('browser_network', svar('batch-not-supported')), false, 'batch-koden for et andet vaerktoej');
  assert.equal(aerligtNej('browser_recording', svar('batch-not-supported')), false);
  assert.equal(aerligtNej('browser_batch', svar('extension-too-old-for-recording')), false);
  for (const kode of ['extension-not-connected', 'profile-disconnected', 'pairing-needed', 'recording-failed', 'unknown-method']) {
    for (const navn of ['browser_batch', 'browser_recording', 'browser_network']) assert.equal(aerligtNej(navn, svar(kode)), false, `${navn}: ${kode}`);
  }
});

test('review S3: flow_nulstil_arv fjerner ogsaa ref\'en til undtagelsen', () => {
  const r = spawnSync('bash', ['-c', `. '${join(ROD, 'scripts/flow-daekning.sh')}'; BMCP_UDVIDELSE_REF=v1.0.0; flow_nulstil_arv; echo "[\${BMCP_UDVIDELSE_REF:-tom}]"`], { encoding: 'utf8' });
  assert.equal(r.stdout.trim(), '[tom]', 'en arvet BMCP_UDVIDELSE_REF overlevede nulstillingen');
});

// ── Delta-review 8/12 (D1): standardnavnet i flowet skal passe til det, der maales ─────────────────────────────────────────────────
// 1.36-broen sender programmets ord videre, saa kandidatens egen udvidelse giver «Agent N» (flowets klient hedder «flow»). Flowet maa hverken
// kraeve «Claude N» af kandidaten (roedt for en rigtig udvidelse) eller godtage begge (saa beviser det ikke, at ordet naar frem).

test('standardOrd: kandidatens egen server og udvidelse giver «Agent» - det er flowets bevis for, at ordet naar frem', () => {
  assert.equal(standardOrd({ udgivetUdvidelse: null, udgivetServer: null }), 'Agent');
});

test('standardOrd: en udgivet udvidelse eller server fra foer 1.36 kender ikke ordet, saa gruppen hedder «Claude»', () => {
  assert.equal(ORDET_KOM_I, '1.36.0');
  assert.equal(standardOrd({ udgivetUdvidelse: '1.35.0', udgivetServer: null }), 'Claude', 'butikkens 1.35-udvidelse bar ikke ordet videre');
  assert.equal(standardOrd({ udgivetUdvidelse: '1.34.0', udgivetServer: null }), 'Claude');
  assert.equal(standardOrd({ udgivetUdvidelse: null, udgivetServer: '1.35.0' }), 'Claude', 'npm-serveren 1.35 sender intet ord');
  assert.equal(standardOrd({ udgivetUdvidelse: '1.35.0', udgivetServer: '1.35.0' }), 'Claude');
  // Et led, der mangler, er nok: en ny udvidelse bag en gammel server, og omvendt.
  assert.equal(standardOrd({ udgivetUdvidelse: '1.36.0', udgivetServer: '1.35.0' }), 'Claude');
  assert.equal(standardOrd({ udgivetUdvidelse: '1.35.0', udgivetServer: '1.36.0' }), 'Claude');
});

test('standardOrd: fra 1.36.0 (og senere) kender det udgivne ordet, ogsaa naar kun det ene led er udgivet', () => {
  assert.equal(standardOrd({ udgivetUdvidelse: '1.36.0', udgivetServer: '1.36.0' }), 'Agent');
  assert.equal(standardOrd({ udgivetUdvidelse: '1.36.1', udgivetServer: null }), 'Agent');
  assert.equal(standardOrd({ udgivetUdvidelse: null, udgivetServer: '1.40.0' }), 'Agent');
  assert.equal(standardOrd({ udgivetUdvidelse: '2.0.0', udgivetServer: '1.36.0' }), 'Agent');
});

test('standardOrd: en tom eller ulaeselig udgivet version regnes for aeldre, aldrig for kandidaten', () => {
  assert.equal(standardOrd({ udgivetUdvidelse: '', udgivetServer: null }), 'Claude');
  assert.equal(standardOrd({ udgivetUdvidelse: null, udgivetServer: '' }), 'Claude');
});

test('flowets klient («flow») bliver til ordet «Agent» hos den aegte server - samme tekst som serverens egen klientEtiket', () => {
  const run = readFileSync(join(ROD, 'test', 'flow', 'run.mjs'), 'utf8');
  const klientNavn = /clientInfo: \{ name: '([^']+)'/.exec(run)?.[1];
  assert.equal(klientNavn, 'flow', 'flowets MCP-klient hedder ikke laengere «flow» - ordet skal regnes om');
  const start = kilde.indexOf('function klientEtiket(navn) {');
  assert.ok(start > 0, 'fandt ikke klientEtiket i mcp-server/index.js');
  const funktion = kilde.slice(start, kilde.indexOf('\n}\n', start) + 2);
  const klientEtiket = new Function(`${funktion}; return klientEtiket;`)();
  assert.equal(klientEtiket(klientNavn), 'Agent');
  // og baggrunden gor ordet til netop det navn, flowet forventer (extension/background.js: klientNavn + standardNavn)
  const bg = readFileSync(join(ROD, 'extension', 'background.js'), 'utf8');
  assert.match(bg, /function standardNavn\(s\) \{ return `\$\{s\.klient \|\| 'Claude'\} \$\{s\.nummer\}`; \}/);
  assert.match(bg, /const KLIENT_NAVNE = \[[^\]]*'Agent'\]/);
});

test('flowet forventer standardnavnet fra standardOrd - hverken en fast «Claude N» eller begge navne', () => {
  const run = readFileSync(join(ROD, 'test', 'flow', 'run.mjs'), 'utf8');
  const proev = run.slice(run.indexOf("proev('browser_set_group_label'"), run.indexOf("proev('browser_get_new_tab'"));
  assert.ok(proev.length > 200 && proev.length < 2000, 'fandt ikke gruppenavn-proeven, hvor den skal staa');
  assert.match(proev, /skalVaere\(new RegExp\(`\^\$\{STANDARDORD\} \\\\d\+\$`\)\.test\(t\.data\?\.label \|\| ''\)/);
  assert.doesNotMatch(proev, /Claude|Agent/, 'proeven maa ikke have et fast navn eller to navne i sig');
  assert.deepEqual(run.match(/^\s*const STANDARDORD = [^\n]*$/gm).map((x) => x.trim()), ['const STANDARDORD = standardOrd({'], 'ordet saettes kun fra standardOrd');
  // Koblingen ordret: den udgivne udvidelses EGET manifest og den udgivne servers EGEN version (handshake) - kandidaten er null.
  const blok = run.slice(run.indexOf('  const STANDARDORD = standardOrd({'), run.indexOf('GRUPPENAVN-FORVENTET'));
  assert.ok(blok.includes("udgivetUdvidelse: process.env.BMCP_UDVIDELSE_KILDE\n"));
  assert.ok(blok.includes("JSON.parse(readFileSync(join(process.env.BMCP_UDVIDELSE_KILDE, 'manifest.json'), 'utf8')).version || ''"));
  assert.ok(blok.includes('      : null,\n'));
  assert.ok(blok.includes("udgivetServer: process.env.BMCP_SERVER_INDEX ? (SERVER_VERSION || '') : null });"));
  assert.doesNotMatch(run, /\/\^Claude \\d\+\$\//, 'flowet har igen en fast «Claude N»-forventning');
});
