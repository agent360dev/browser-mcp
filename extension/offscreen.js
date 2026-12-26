/**
 * Offscreen Document — Persistent WebSocket bridge (multi-session)
 *
 * Scans port range 9876-9895 and maintains connections to ALL active
 * MCP servers. Each Claude Code session gets its own port automatically.
 * Passes port ID with every command so background.js can track tab ownership.
 *
 * Flow: MCP Server(s) ←(WS)→ this ←(chrome.runtime.sendMessage)→ Service Worker → Chrome APIs
 */

// Et offscreen-dokument har IKKE chrome.runtime.getManifest() — kaldet kaster
// "chrome.runtime.getManifest is not a function". Versionen kommer derfor med i
// dokumentets egen URL, sat af background.js da dokumentet blev oprettet. Det er
// samtidig den rigtige semantik: et dokument oprettet af en aeldre udgave baerer
// den aeldre version, saa `offscreenSvarer()` kan se forskel paa "svarer" og
// "er den udgave vi koerer nu".
// Plan 1.10 / R2 (Astra): versionsnummeret beviser ikke hvilken KODE der koerer - to kopier med samme nummer kan vaere
// forskellige, og udgivelsens flowtest kunne derfor godkendes mod gammel kode. Udvidelsen sender derfor et fingeraftryk af
// sin egen background.js. Kun et hash, og kun til 127.0.0.1: ingen kode forlader maskinen.
// MAALT 12/9: aftrykket daekkede kun background.js. Samme dag aendrede offscreen.js sig, og den aendring var USYNLIG for
// udgivelsens spaerre - en gammel kopi af broen kunne passere som kandidaten. Begge kodefiler taeller nu med, i fast
// raekkefoelge. Det er stadig en byggekontrol: filerne laeses fra den indlaeste udvidelses egen mappe, saa aftrykket
// beviser hvilke FILER der er indlaest - ikke hvilken kode der koerer i et gammelt offscreen-dokument.
// 1.35 (#188, del 2b): aftrykket daekker ogsaa parring-protokol.js. Den fil er selve beviset, og en gammel eller aendret kopi af den skal
// ikke kunne passere som kandidaten. Raekkefoelgen er fast, og flowtesten (test/flow/run.mjs) og kode-aftryk.test.mjs bruger den samme.
const KODEFILER = ['background.js', 'offscreen.js', 'parring-protokol.js'];

// 1.35 (#188, del 2b): PARRINGEN. Udvidelsen udfoerer ingen kommando for en server, der ikke har bevist, at den kender en noegle, som
// kun denne installation og serveren har (designet: DESIGN-PARRING-188.md, 4.2-4.7). 1.30.0's parring blev trukket tilbage i 1.30.1,
// fordi noeglen blev sendt i hilsenen til enhver server paa en port i spaendet; her sendes aldrig en hemmelighed: foerste hilsen
// har kun en tilfaeldig nonce, serveren beviser sig FOERST, og noeglen ligger i IndexedDB som en grundnoegle, der ikke kan tages ud.
// Protokollen (kodning, MAC'er, noegleafledning) er i parring-protokol.js, som serveren ogsaa bruger; den indlaeses med et dynamisk import, saa
// dette dokument stadig er et almindeligt script (offscreen.html uaendret).
let kodeAftrykCache = null;
async function kodeAftryk() {
  if (kodeAftrykCache) return kodeAftrykCache;
  try {
    const dele = [];
    for (const fil of KODEFILER) {
      const svar = await fetch(chrome.runtime.getURL(fil));
      dele.push(new Uint8Array(await svar.arrayBuffer()));
    }
    const samlet = new Uint8Array(dele.reduce((n, d) => n + d.length, 0));
    let i = 0;
    for (const d of dele) { samlet.set(d, i); i += d.length; }
    const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', samlet));
    kodeAftrykCache = Array.from(bytes.slice(0, 6)).map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch (e) {
    console.warn('[Offscreen] kunne ikke beregne kode-aftrykket:', e?.message || e);
  }
  return kodeAftrykCache;
}

function minVersion() {
  try { return new URLSearchParams(location.search).get('v') || null; } catch { return null; }
}

// Portomraadet kommer fra dokumentets egen adresse, sat af background.js ud fra chrome.storage.local.
// Standarden er 9876-9895. En isoleret testbrowser kan flytte den UDEN at repoets filer aendrer sig, saa
// kode-aftrykket - og dermed udgivelsens spaerre - er uroert. Vagten staar begge steder: en vaerdi er kun gyldig
// hvis den er to tal i et fornuftigt spaend. (Astra 12/9.)
function portOmraade() {
  try {
    const v = new URLSearchParams(location.search).get('porte');
    const m = /^(\d{4,5})-(\d{4,5})$/.exec(v || '');
    if (m) {
      const fra = Number(m[1]), til = Number(m[2]);
      if (fra >= 1024 && til <= 65535 && til >= fra && til - fra < 200) return [fra, til];
    }
  } catch {}
  return [9876, 9895];
}
const [BASE_PORT, MAX_PORT] = portOmraade();

// 1.31 (#58): installationens id (&i=) og betegnelse (&p=) kommer ogsaa fra adressen, sat af background.js, som har lageret
// (et offscreen-dokument har kun chrome.runtime). Id'et aendres aldrig i dokumentets levetid; betegnelsen kan omdoebes med
// en runtime-besked (se bmcp_profil nederst), og saa faar serveren en ny hilsen. En ugyldig vaerdi sendes som null.
const PROFIL_MOENSTER = /^[A-Za-z0-9._-]{1,32}$/;
function fraAdressen(navn, moenster) {
  try {
    const v = new URLSearchParams(location.search).get(navn);
    return v && moenster.test(v) ? v : null;
  } catch { return null; }
}
const MIN_INSTANS = fraAdressen('i', /^[0-9a-f]{16}$/);
let minProfil = fraAdressen('p', PROFIL_MOENSTER);
const connections = new Map(); // port → WebSocket

// 1.32 (S4): hver forbindelse faar en GENERATION. Sessionerne i background.js er noeglet paa porten, og Astra MAALTE (R107), at
// en forsinket frigivelse fra en lukket forbindelse lukkede fanen i en NY session paa samme port. Med generationen paa hver
// kommando og hver frigivelse (session_disconnect, terminate_mcp_session) gaelder en frigivelse kun den forbindelse, den blev
// bestilt for. Dokumentets tilfaeldige del goer, at et genskabt offscreen-dokument ikke genbruger et gammelt dokuments numre.
const DOKUMENT_GEN = (() => {
  try {
    const b = new Uint8Array(4);
    crypto.getRandomValues(b);
    return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  } catch { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
})();
let forbindelsesNr = 0;
const genAf = new WeakMap();   // WebSocket -> generation

// ── Hvorfor porte foerst PROBES med fetch, og ikke bare aabnes (MAALT 22/8) ──────
//
// Chrome bremser nye WebSocket-haandtryk. Formlen staar i Chromiums egen kilde
// (services/network/websocket_throttler.cc):
//
//     forsinkelse = rand(1000..5000) ms × 2^min(p + f/(s+1), 16) / 65536
//
// p = haandtryk i luften lige nu · f = mislykkede · s = lykkedes. Bremsen er
// PER RENDERER-PROCES, ikke per adresse — at sprede sig over 20 porte hjaelper
// altsaa ingenting. Og den her funktion aabnede foer 20 WebSockets i ét smaek
// hvert 2. sekund, hvoraf de fleste var mod doede porte. Det satte baade p og f
// i vejret og laaste eksponenten paa loftet, saa HVER forbindelse betalte den
// maksimale straf paa op til 5 sekunder.
//
// Dertil kom vores egen faelde: connectTimeout stod paa 2000 ms — UNDER bremsens
// maksimum. Vi draebte altsaa systematisk forbindelser der bare stod og ventede,
// og Chromiums header siger det rent ud: at destruere en PendingConnection uden
// at haandtrykket er fuldfoert TAELLER SOM EN FEJL. Hvert drab gjorde bremsen
// haardere, hvilket draebte flere. En spiral vi selv drev.
//
// Maalt effekt: den 10. chat var 15,5 sekunder om at komme op, og 5 af 19 kom
// aldrig inden for 22 sekunder.
//
// Rettelsen er to ting:
//   1. Find levende porte med et almindeligt HTTP-kald. En ws-server svarer
//      "426 Upgrade Required" paa et GET; en doed port afviser. HTTP-kald taeller
//      IKKE med i WebSocket-bremsen — maalt: 100 fejlede HTTP-probes kostede nul,
//      400 fejlede WS-forsoeg kostede 14 sekunder. Vi aabner nu kun WebSockets
//      mod porte vi VED der sidder en server paa, saa f falder til ~0.
//   2. connectTimeout haevet over bremsens 5-sekunders loft, saa vi ikke laengere
//      draeber vores egne ventende forbindelser.
//
// Sidegevinst: det er sikrere. Foer aabnede udvidelsen blindt en WebSocket mod
// hvad der nu maatte lytte paa 9876-9895.
const PROBE_TIMEOUT_MS = 400;
let skanner = false;

async function harServer(port) {
  try {
    const svar = await fetch(`http://127.0.0.1:${port}/`, {
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      cache: 'no-store',
    });
    return svar.status === 426;   // ws-serverens svar paa et almindeligt GET
  } catch {
    return false;                 // afvist, timeout eller ingen der lytter
  }
}

// ⛔ MAALT 23/9: laasen kunne blive staaende for evigt.
//
// `skanner` frigives i `finally`, og det daekker exceptions - men IKKE et loefte der aldrig
// afgoeres. Haenger én probe, afgoeres `Promise.all` aldrig, `finally` naas aldrig, og saa
// returnerer HVER senere skanning med det samme. Broen er doed indtil udvidelsen genstartes.
//
// Maalt i en isoleret browser: `skanner: true`, `forbindelser: 0`, og en probe der ikke
// svarede. Og det rammer ikke kun proever - et offscreen-dokument er aldrig synligt, saa
// Chrome kan fryse det, og et frosset dokument fyrer heller ikke sin egen afbryder-timer.
// Én haengning ville altsaa vaere nok til at en bruger holdt op med at finde servere.
//
// Sikkerhedsventilen frigiver laasen efter et stykke tid uanset hvad. Er dokumentet frosset,
// fyrer den foerst naar det taes op igen - og saa genoptager skanningen, i stedet for at
// vaere doed. Det er hele forskellen paa «en daarlig periode» og «vaek til genstart».
const SCAN_MAX_MS = 15000;
// Porte med en probe i luften. Uden den kan ventilen fordoble antallet af haengende kald.
const iLuften = new Set();
// MAALT 26/9 af Astra (A#16): ventilen slipper laasen, en ny skanning tager den, og naar den gamle endelig
// afgoeres, slap dens `finally` laasen midt i den nye. Hver skanning faar et nummer; kun ejeren slipper.
let skanEjer = 0;

async function scanPorts() {
  if (skanner) return;            // skanningen er nu asynkron; undgaa overlap
  skanner = true;
  const mig = ++skanEjer;
  const ventil = setTimeout(() => { if (skanEjer === mig) skanner = false; }, SCAN_MAX_MS);
  try {
    const kandidater = [];
    for (let port = BASE_PORT; port <= MAX_PORT; port++) {
      const existing = connections.get(port);
      if (existing && (existing.readyState === WebSocket.OPEN || existing.readyState === WebSocket.CONNECTING)) {
        continue;
      }
      // 1.35 (#188): en port, der netop har afvist et bevis (en falsk server), proeves ikke igen foer pausen er gaaet. Ellers aabner og lukker
      // vi en forbindelse hvert 2. sekund mod noget, der kun kan have onde hensigter.
      if ((afvisteIndtil.get(port) || 0) > Date.now()) continue;
      kandidater.push(port);
    }
    if (!kandidater.length) return;

    // ⛔ MAALT 23/9: sikkerhedsventilen alene gjorde det VAERRE. Den slipper laasen efter 15 s,
    // en ny skanning starter - og haenger proberne, hober de sig op. Chrome tillader kun et
    // lille antal samtidige forbindelser per vaert, saa de haengende kald aeder pladserne og
    // INTET kommer igennem derefter. 0 af 12 koersler efter at ventilen kom ind, mod groen
    // foer den.
    //
    // Derfor: en port der allerede har en probe i luften, probes ikke igen. Ventilen maa gerne
    // slippe laasen - men den maa ikke kunne fordoble antallet af haengende kald.
    const nye = kandidater.filter((p) => !iLuften.has(p));
    for (const p of nye) iLuften.add(p);
    const levende = await Promise.all(
      nye.map(async (port) => {
        try { return (await harServer(port)) ? port : null; }
        finally { iLuften.delete(port); }
      }),
    );
    await baggrundTjekket;   // ingen forbindelse, foer det er afgjort, om udvidelsen skal genindlaeses
    for (const port of levende) {
      if (port !== null) tryConnect(port);
    }
  } finally {
    clearTimeout(ventil);
    if (skanEjer === mig) skanner = false;
  }
}

// ── Parringen (1.35, #188): tilstanden pr. forbindelse ──────────────────────────────────────────────────────────────────────────
//
// En forbindelse er BEVIST, naar serveren har bevist, at den kender noeglen til dens server-id (auth_ok), eller naar en parring med koden er
// gennemfoert og kvitteringen er tjekket (pair_ok). Foer da: ingen `method` udfoeres, intet profilnavn, ingen version og intet aftryk
// sendes, og forbindelsen taelles ikke i ikonets tal og melder ingen `session_disconnect`. Tilstande:
//   ny -> hilst -> auth-sendt -> bevist                          (vi har en noegle til serverens id, og beviset holder)
//   hilst -> uden-noegle (no_key) -> tilbud ...                 (vi har ingen noegle: vejen tilbage efter «Remove»)
//   hilst / uden-noegle -> tilbud (pair_pub sendt, venter paa koden) -> kode-sendt -> bekraeftet -> bevist
//   hilst / uden-noegle -> tilbud-afvist                        (vi HAR en noegle til det id: en ny parring med kode godtages aldrig, 4.3)
//   hilst / uden-noegle -> lokal -> lokal-sendt -> lokal-bekraeftet -> bevist   (1.35.1: parringen uden et menneske, se «Den lokale vej»)
//                          lokal -> tilbud (ingen noegle) / tilbud-afvist (vi har en noegle): forsoegene er brugt
//   afvist                                                       (serverens bevis passede ikke: lukket, alarm, pause)
const forb = new WeakMap();                     // WebSocket -> { port, gen, tilstand, serverId, nonceE, ... }
const alarmer = new Map();                      // port -> tidspunkt: et program paa porten udgav sig for serveren og blev afvist (siges i popuppen)
const afvisteIndtil = new Map();                // port -> tidspunkt: scanningen proever ikke porten igen foer
const AFVIST_PAUSE_MS = 30000;
const PARRET_NYLIG_MS = 30 * 24 * 3600 * 1000;  // 4.3: «paret og bevist inden for 30 dage»
const SENEST_OPDATERES_EFTER_MS = 3600 * 1000;  // «senest bevist» skrives hoejst én gang i timen pr. server
let sidsteParring = null;                       // { port, tid }: en parring blev gennemfoert for nylig (popuppen siger det)
let vedvarendeLager = null;                     // svaret paa navigator.storage.persist(): true, false eller ukendt (null). Kun i status: popuppen siger intet om det
// Review R3: lukker en forbindelse paa grund af lageret, forsvinder dens raekke. Derfor huskes udfaldet pr. port i et minut, og en lagerfejl
// har sit eget felt i status, som popuppen viser i stedet for installationshjaelpen.
const UDFALD_MS = 60000;
const udfald = new Map();                       // port -> { art, tid }: «kvittering-forkert» eller «gem-fejlede» (forbindelsen er lukket)
let lagerFejlTid = 0;                           // sidste gang noeglelageret ikke kunne laeses
function husUdfald(port, art) { udfald.set(port, { art, tid: Date.now() }); }
function noterLagerFejl(e) {
  lagerFejlTid = Date.now();
  console.warn('[Offscreen] the key store cannot be read:', e?.message || e);
}

const erBevist = (ws) => !!ws && forb.get(ws)?.tilstand === 'bevist';
const VENTER_PAA_KODE = new Set(['tilbud', 'kode-sendt', 'bekraeftet']);
const venterPaaKode = (ws) => !!ws && VENTER_PAA_KODE.has(forb.get(ws)?.tilstand);

// 4.4: en server, der ikke taler parring (en aeldre server), faar hver kommando afvist med denne tekst, og intet udfoeres.
const SERVER_FOR_GAMMEL = 'server-too-old: This extension needs Browser MCP server 1.35 or newer. Restart your AI client to start the ' +
  'newest server; if its MCP config pins an older version (such as @1.34.0), change it to @latest first. If this message stays, the ' +
  'new server is not on npm yet.';

// Protokolmodulet indlaeses ved behov. Et fejlet forsoeg huskes ikke, saa naeste haandtryk proever igen.
let protokolLoefte = null;
function protokol() {
  if (!protokolLoefte) {
    protokolLoefte = import('./parring-protokol.js');
    protokolLoefte.catch(() => { protokolLoefte = null; });
  }
  return protokolLoefte;
}
protokol().catch(() => {});   // varm op: foerste hilsen skal ikke vente paa en hentning

// ── Noeglelageret: IndexedDB under udvidelsens egen oprindelse (4.5) ───────────────────────────────────────────────────────────
// K gemmes som en HKDF-grundnoegle (CryptoKey, extractable: false) noeglet paa server-id. Siden kode og de isolerede verdener har
// deres egen IndexedDB og kan ikke naa den; heller ikke koden her kan laese K ud igen, kun bruge den til at udlede haandtrykkets noegle.
const LAGER_NAVN = 'bmcp-parring';
const LAGER_VERSION = 2;
const LAGER_STORE = 'noegler';
// «Senest bevist» bor i en EGEN post, der ikke er noeglen (review R1b): «Remove» sletter noeglen, men ikke tidspunktet, saa advarslen inden for
// 30 dage (4.3) staar ved en ny anmodning, ogsaa efter en Remove. Version 2 lagde den til; et lager fra version 1 faar den ved aabning.
const BEVIST_STORE = 'bevist';
let lagerLoefte = null;
function aabnLager() {
  if (lagerLoefte) return lagerLoefte;
  lagerLoefte = new Promise((ok, fejl) => {
    const r = indexedDB.open(LAGER_NAVN, LAGER_VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      for (const navn of [LAGER_STORE, BEVIST_STORE]) if (!db.objectStoreNames.contains(navn)) db.createObjectStore(navn, { keyPath: 'serverId' });
    };
    r.onsuccess = () => {
      const db = r.result;
      db.onversionchange = () => { try { db.close(); } catch (e) { console.warn('[Offscreen] could not close the key store:', e?.message || e); } lagerLoefte = null; };
      db.onclose = () => { lagerLoefte = null; };
      ok(db);
    };
    r.onerror = () => fejl(r.error || new Error('the key store could not be opened'));
    r.onblocked = () => fejl(new Error('the key store is blocked'));
  });
  lagerLoefte.catch(() => { lagerLoefte = null; });
  return lagerLoefte;
}
// Én transaktion: `brug(store)` giver en foresporgsel, og svaret er dens resultat, naar transaktionen er fuldfoert. Med en liste af lagre faar
// `brug` transaktionen selv, saa to poster skrives samlet eller slet ikke.
async function lagerKald(tilstand, brug, store = LAGER_STORE) {
  const db = await aabnLager();
  return new Promise((ok, fejl) => {
    let svar;
    const tx = db.transaction(store, tilstand);
    tx.oncomplete = () => ok(svar);
    tx.onerror = () => fejl(tx.error || new Error('the key store failed'));
    tx.onabort = () => fejl(tx.error || new Error('the key store was aborted'));
    const req = brug(Array.isArray(store) ? tx : tx.objectStore(store));
    if (req) req.onsuccess = () => { svar = req.result; };
  });
}
const hentNoegle = async (serverId) => (await lagerKald('readonly', (s) => s.get(serverId))) || null;
const alleNoegler = async () => (await lagerKald('readonly', (s) => s.getAll())) || [];
const alleBevist = async () => (await lagerKald('readonly', (s) => s.getAll(), BEVIST_STORE)) || [];
// «Remove» er brugerens nej (1.35.1, S5): noeglen slettes, og server-id'et maerkes `fjernet` i den post, der overlever sletningen, i samme
// transaktion. Saa laenge maerket staar, proeves den lokale vej aldrig for det id; kun en indsat kode parrer igen og fjerner maerket.
async function fjernNoegle(serverId) {
  try { await fjernetMaerke('saet', serverId); } catch (e) { console.warn('[Offscreen] the copy of the Remove mark was not saved:', e?.message || e); }
  return lagerKald('readwrite', (tx) => {
    tx.objectStore(LAGER_STORE).delete(serverId);
    const s = tx.objectStore(BEVIST_STORE), r = s.get(serverId);
    r.onsuccess = () => { s.put({ serverId, senest: Number(r.result?.senest) || 0, fjernet: Date.now() }); };
    return null;
  }, [LAGER_STORE, BEVIST_STORE]);
}
// 10.12 g: Chrome may clear IndexedDB when the disk is full, and the mark went with it. A copy lives in chrome.storage.local, which only the
// background can reach. Clearing all of the extension's data still removes both. A background that cannot read its copy answers ok:false, and
// that throws: no local attempt then, only the code (maaProeveLokalt).
async function fjernetMaerke(op, serverId) {
  const svar = await sendTilBaggrund({ type: 'bmcp_fjernet', op, serverId });
  if (svar?.ok === false) throw new Error(`the Remove mark could not be used (${svar.fejl || 'no reason'})`);
  return svar?.fjernet === true;
}
// A key that is still here was made by a code AFTER the removal (Remove deletes the key), so a leftover copy means nothing then.
async function erFjernet(serverId) {
  if ((await lagerKald('readonly', (s) => s.get(serverId), BEVIST_STORE))?.fjernet) return true;
  if (await hentNoegle(serverId)) return false;
  await maerkerKopieret;
  return fjernetMaerke('hent', serverId);
}
// Marks from 1.35.1-1.37, and marks whose copy failed, are copied when the document starts.
async function kopierMaerker() {
  try {
    for (const b of await alleBevist()) if (b.fjernet) await fjernetMaerke('saet', b.serverId);
  } catch (e) { console.warn('[Offscreen] the Remove marks were not copied:', e?.message || e); }
}
function bedOmVedvarendeLager() {
  try {
    const s = navigator.storage;
    if (s && typeof s.persist === 'function') Promise.resolve(s.persist()).then((v) => { vedvarendeLager = v === true; }, () => {});
  } catch { /* intet lager-API i proever */ }
}
// S6: hvordan noeglen blev til. Feltet findes kun i en post, der er lavet lokalt; mangler det, er noeglen lavet med en kode (ogsaa hver post
// fra 1.35.0). Erstatter et lokalt forsoeg en noegle, arver den nye den gamles vaerdi, saa et menneskes kode ikke glemmes undervejs.
const viaFor = (rec) => (rec?.via === 'local' ? 'local' : 'code');
// En parring med kode rydder maerket fra «Remove» (S5). En lokal parring gemmer intet, hvis maerket er sat imens.
async function gemNoegle(serverId, kNoegle, { lokal = false, via = 'code' } = {}) {
  bedOmVedvarendeLager();
  const nu = Date.now();
  let fjernet = false;
  await lagerKald('readwrite', (tx) => {
    const b = tx.objectStore(BEVIST_STORE), r = b.get(serverId);
    r.onsuccess = () => {
      fjernet = Boolean(r.result?.fjernet);
      if (fjernet && lokal) return;
      if (fjernet) b.put({ serverId, senest: Number(r.result.senest) || 0 });
      tx.objectStore(LAGER_STORE).put({ serverId, k: kNoegle, oprettet: nu, senest: nu, ...(via === 'local' ? { via } : {}) });
    };
    return null;
  }, [LAGER_STORE, BEVIST_STORE]);
  if (fjernet && lokal) throw new Error('the server was removed by the user');
  if (!lokal) {
    await maerkerKopieret;   // a copy still on its way must not land after this
    try { await fjernetMaerke('ryd', serverId); } catch (e) { console.warn('[Offscreen] the copy of the Remove mark was not cleared:', e?.message || e); }
  }
}
// 1.35.1: skal en lokal parring erstatte en noegle, vi har, gemmes den nye som `ny` ved siden af den gamle, foer serveren faar vores svar.
// Serveren gemmer sin foerst; falder forbindelsen, foer kvitteringen er her, staar den ene side ellers med den gamle noegle og den anden
// med den nye, og kun et menneske kunne loese det. Den gamle bliver, til kvitteringen (eller naeste haandtryk) har vist, at den nye gaelder.
const gemNyNoegle = (serverId, kNoegle) => lagerKald('readwrite', (s) => {
  const r = s.get(serverId);
  r.onsuccess = () => { if (r.result) s.put({ ...r.result, ny: kNoegle }); };
  return null;
});
// «Senest bevist» bruges kun til advarslen i popuppen (4.3). Et slaaet fejl her aendrer intet ved beviset. Den staar i sin egen post (BEVIST_STORE),
// som «Remove» ikke roerer.
function noterBevist(serverId) {
  return lagerKald('readwrite', (s) => {
    const r = s.get(serverId);
    r.onsuccess = () => {
      const rec = r.result;
      // Resten af posten bevares: et sent bevis maa ikke fjerne maerket fra «Remove» (`fjernet`, S5).
      if (!rec || Date.now() - (rec.senest || 0) > SENEST_OPDATERES_EFTER_MS) s.put({ ...rec, serverId, senest: Date.now() });
    };
    return null;
  }, BEVIST_STORE).catch((e) => console.warn('[Offscreen] could not note the time of the proof:', e?.message || e));
}
bedOmVedvarendeLager();

// ── Hilsenerne ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

function lukSokkel(ws) {
  try { ws.close(); } catch (e) { console.warn('[Offscreen] could not close the connection:', e?.message || e); }
}
const sendJson = (ws, o) => { try { ws.send(JSON.stringify(o)); return true; } catch (e) { console.warn('[Offscreen] could not send:', e?.message || e); return false; } };

// Den foerste hilsen er KUN pairing, instans og en tilfaeldig nonce (4.2.1): intet profilnavn, ingen version, intet aftryk.
async function sendFoersteHilsen(ws, st) {
  const P = await protokol();
  if (ws.readyState !== WebSocket.OPEN) return;
  if (!MIN_INSTANS) {
    // Uden en installations-id kan serveren ikke genkende os, og en parring kan ikke noegles. Intet sendes.
    console.warn('[Offscreen] the document address has no installation id: it cannot pair, so it does not stay connected');
    afvisteIndtil.set(st.port, Date.now() + AFVIST_PAUSE_MS);
    lukSokkel(ws);
    return;
  }
  st.nonceE = P.lavNonce();
  st.tilstand = 'hilst';
  st.hilsenTid = Date.now();
  // `local: 1` (1.35.1): denne udvidelse kan parre uden kode. En server uden den vej ser bort fra feltet og tilbyder koden som foer.
  sendJson(ws, { type: 'hello', pairing: P.PROTOKOL_VERSION, instance: MIN_INSTANS, nonce_e: P.tilB64u(st.nonceE), local: 1 });
  kodeAftryk();   // regnes nu, saa det er klart, naar beviset er i hus. Intet sendes foer.
}

// Den fulde hilsen: foerst naar serveren har bevist sig (og vi har bevist os), og kun da gaar profilnavn, version, aftryk og evner afsted.
// 1.35 (browser_batch, §6.3): batch_safe betyder, at denne udvidelse har pausen («Stop all agents») og dialogvagten, som en batch hviler
// paa. Serveren afviser browser_batch uden flaget - evnen afgoer, ikke versionsnummeret (som dialog_leave_page).
// #133: recording betyder, at denne udvidelse kan optage (browser_recording, koderen nedenfor). Uden flaget afviser serveren start.
// #90 (1.36): dialog_action_required betyder, at denne udvidelse ikke svarer en confirm eller prompt uden action. Uden flaget sender
// serveren intet handle_dialog uden action (en aeldre udvidelse ville acceptere confirm'en).
function byggFuldHilsen() {
  const kode = kodeAftrykCache;
  let id = null;
  try { id = chrome.runtime.id; } catch (e) { console.warn('[Offscreen] could not build the handshake:', e?.message || e); }
  return { type: 'hello', extensionId: id, version: minVersion(), name: null, kode, instance: MIN_INSTANS, profile: minProfil,
    dialog_leave_page: true, batch_safe: true, recording: true, recording_frames: true, dialog_action_required: true };
}
function sendFuldHilsen(ws) {
  const hilsen = byggFuldHilsen();
  sendJson(ws, hilsen);
  // MAALT 12/9 af Astra: hentningen af filerne kan tage laenge. Hilsenen venter ikke paa den; aftrykket EFTERSENDES, naar det er klart -
  // men kun til en forbindelse, der er bevist paa det tidspunkt.
  if (!hilsen.kode) {
    kodeAftryk().then((k) => {
      if (!k || ws.readyState !== WebSocket.OPEN || !erBevist(ws)) return;
      sendJson(ws, { type: 'kode', kode: k });
    });
  }
}

function bevisFaerdig(ws, st) {
  st.tilstand = 'bevist';
  st.noeglepar = null; st.tilbud = null; st.forslag = null;
  clearTimeout(st.lokalLoft);
  alarmer.delete(st.port);
  afvisteIndtil.delete(st.port);
  opgivet.delete(st.port);
  udfald.delete(st.port);
  sendFuldHilsen(ws);
  noterBevist(st.serverId);
  console.log(`[Offscreen] The server on port ${st.port} proved the key (${[...connections.values()].filter(erBevist).length} proved)`);
  updateStatus();
}

// Serverens bevis passede ikke, selv om vi har en noegle til dens id: en falsk server (eller en med en anden K). Forbindelsen lukkes,
// og popuppen siger det EN gang pr. port. Intet er udfoert, og intet profilnavn eller aftryk er sendt.
function afvisServer(ws, st) {
  st.tilstand = 'afvist';
  if (!alarmer.has(st.port)) alarmer.set(st.port, Date.now());
  afvisteIndtil.set(st.port, Date.now() + AFVIST_PAUSE_MS);
  console.warn(`[Offscreen] The program on port ${st.port} did not prove the key and was refused`);
  lukSokkel(ws);
}

function lukUbevist(ws, st, grund) {
  console.warn(`[Offscreen] Closed the connection on port ${st.port}: ${grund}`);
  st.tilstand = 'afvist';
  lukSokkel(ws);
}

const felterForHaandtryk = (st, serverId, nonceS) => ({ serverId, port: st.port, instans: MIN_INSTANS, nonceE: st.nonceE, nonceS });

async function haandterAuth(P, ws, st, msg) {
  if (st.tilstand !== 'hilst') return;
  const serverId = msg.server_id, nonceS = P.fraB64u(msg.nonce_s, 16), macS = P.fraB64u(msg.mac_s, 32);
  if (!P.gyldigServerId(serverId) || !nonceS || !macS) return;
  st.serverId = serverId;
  let rec;
  try { rec = await hentNoegle(serverId); } catch (e) {
    // Kan vi ikke laese lageret, ved vi ikke, om vi har en noegle. Et no_key ville aabne for en ny parring, saa forbindelsen lukkes.
    // R3: popuppen siger det, og scanneren proever ikke porten igen hvert 2. sekund.
    noterLagerFejl(e);
    afvisteIndtil.set(st.port, Date.now() + AFVIST_PAUSE_MS);
    return lukUbevist(ws, st, `the key store cannot be read (${e?.message || e})`);
  }
  if (!rec) {
    // 4.4 (N1): ingen noegle til dette id er ikke en alarm. Serveren faar et no_key og tilbyder en parring.
    st.tilstand = 'uden-noegle';
    sendJson(ws, { type: 'no_key' });
    return;
  }
  let k = rec.k;
  let hs = await P.afledHaandtryksnoegle(k);
  const felter = felterForHaandtryk(st, serverId, nonceS);
  // Beviset tjekkes med den port, DENNE forbindelse blev aabnet til (st.port). En mellemmand, der videresender et haandtryk fra en anden
  // port, har et bevis, der staar paa den anden port.
  if (!(await P.tjekServerBevis(hs, macS, felter))) {
    // 1.35.1: en lokal erstatning, hvis kvittering aldrig naaede frem (gemNyNoegle). Holder beviset under den nye noegle, er det den, der gaelder.
    if (!rec.ny) return afvisServer(ws, st);
    k = rec.ny;
    hs = await P.afledHaandtryksnoegle(k);
    if (!(await P.tjekServerBevis(hs, macS, felter))) return afvisServer(ws, st);
    try { await gemNoegle(serverId, rec.ny, { lokal: true, via: viaFor(rec) }); } catch (e) { return lukUbevist(ws, st, `the key could not be saved (${e?.message || e})`); }
  }
  st.nonceS = nonceS;
  // 1.37 (row 9.5): the session key of this connection, derived ONCE, from the same K as the proof (a value is sealed with it, see udfoerKommando).
  st.sess = await P.afledSessionsnoegle(k);
  st.tilstand = 'auth-sendt';
  sendJson(ws, { type: 'auth_e', mac_e: P.tilB64u(await P.udvidelsesBevis(hs, felter)) });
}

async function haandterTilbud(P, ws, st, msg) {
  if (st.tilstand !== 'hilst' && st.tilstand !== 'uden-noegle') return;
  const serverId = msg.server_id, nonceS = P.fraB64u(msg.nonce_s, 16), pubS = P.fraB64u(msg.pub_s, 65);
  if (!P.gyldigServerId(serverId) || !nonceS || !pubS || pubS[0] !== 4) return;
  const lokalTil = Date.now() + LOKAL_LOFT_MS;   // P18: loftet regnes fra tilbuddet, saa ogsaa lagerlaesning, noeglepar og koetid taeller med
  // Sat FOER lageret laeses: gemmer en anden forbindelse noeglen til samme id imens, skal genaabnMedServerId ogsaa finde denne. Ellers parrede
  // den en gang til uden at vide, at noeglen nu findes.
  st.serverId = serverId;
  let rec;
  try { rec = await hentNoegle(serverId); } catch (e) {
    noterLagerFejl(e);
    afvisteIndtil.set(st.port, Date.now() + AFVIST_PAUSE_MS);
    return lukUbevist(ws, st, `the key store cannot be read (${e?.message || e})`);
  }
  // Er noeglen gemt, EFTER at vi hilste, blev en anden server med samme id (og samme noeglemappe) parret, mens dette tilbud var undervejs.
  // Serveren har noeglen nu. Forbindelsen aabnes igen, saa den faar en udfordring i stedet for at staa stille, til et menneske griber ind.
  // Det sker hoejst én gang pr. gemt noegle: den naeste hilsen er senere end den. En tid i fremtiden (uret er stillet tilbage) taeller ikke.
  if (rec && rec.oprettet >= st.hilsenTid && rec.oprettet <= Date.now()) {
    lukUbevist(ws, st, 'another connection paired with this server meanwhile: connecting again');
    scanPorts().catch(() => {});
    return;
  }
  const lokalt = msg.local === 1 && await maaProeveLokalt(serverId, Boolean(rec), ws);
  if (rec && !lokalt) {
    // 4.3 (T6): en parring med kode for et server-id, vi allerede har en noegle til, godtages aldrig. Brugeren skal trykke «Remove» foerst.
    // Der svares intet; forbindelsen staar stille, til serveren lukker den.
    st.tilstand = 'tilbud-afvist';
    updateStatus();
    return;
  }
  st.tilbud = { nonceS, pubS };
  st.noeglepar = await P.lavNoeglepar();
  st.resultat = null;
  st.harNoegle = Boolean(rec);
  st.via = rec ? viaFor(rec) : 'local';   // S6: det, en lokal noegle paa denne forbindelse gemmes som
  st.tilstand = lokalt ? 'lokal' : 'tilbud';
  // `local: 1` i svaret siger til serveren, at et lokalt forsoeg foelger. Uden det venter dens agentkald ikke paa ét.
  sendJson(ws, { type: 'pair_pub', pub_e: P.tilB64u(st.noeglepar.offentlig), ...(lokalt ? { local: 1 } : {}) });
  if (lokalt) {
    st.lokalLoft = setTimeout(() => lokalLoftNaaet(ws, st), Math.max(0, lokalTil - Date.now()));
    stilILokalKoe(ws);
  }
  updateStatus();
}

// ── Den lokale vej (1.35.1): parringen uden et menneske ─────────────────────────────────────────────────────────────────────────
//
// Koden beviser, at mennesket ser baade agenten og popuppen. Det samme kan vises uden mennesket: udvidelsen laegger en tilfaeldig hemmelighed
// i sit eget lager (chrome.storage.local, en fil kun brugeren kan laese), og den server, der koerer som samme bruger, laeser den og bruger den
// paa kodens plads i det samme haandtryk (ECDH, HKDF med eget maerke, serveren beviser foerst). Hemmeligheden sendes ALDRIG paa forbindelsen,
// gaelder ét forsoeg paa én forbindelse (posten baerer begge nonces, porten og instansen) og slettes, naar forsoeget er slut.
//
//  - Ét forsoeg ad gangen i hele udvidelsen; et forsoeg, der slog fejl, gaar bagest i koeen, saa ét program ikke kan holde de andre ude.
//    Pladsen holdes, til noeglen er gemt: serverprocesser med samme server-id deler én noeglefil, og to parringer oven i hinanden kunne
//    ellers ende med hver sin noegle paa de to sider.
//  - Hoejst LOKAL_FORSOEG pr. forbindelse, alle inden for LOKAL_LOFT_MS fra tilbuddet (koetiden taeller med, P18). Derefter koden som foer,
//    men kun hvis vi ingen noegle har: har vi en, ender hver fejl, frist og lukning i «tilbud-afvist», og en indsat kode tages aldrig (S3).
//  - Hverken ikonet eller popuppen siger noget, foer forsoegene er brugt (tilstandene staar ikke i VENTER_PAA_KODE).
const LOKAL_FORSOEG = 3;
// MAALT 23/12 paa en travl Mac (load 270): serverens opslag tog over 1,5 s, og med 3 og 5 s her endte en parring, der ville vaere lykkedes, med
// en kode til et menneske. Tiderne koster kun ventetid, naar maskinen er langsom: et opslag, der er faerdigt, svarer med det samme.
const LOKAL_FRIST_MS = 7000;   // saa laenge venter ét forsoeg hoejst paa serverens bevis; mere end laeserens frist (6 s) i lokal-hemmelighed.js
const LOKAL_LOFT_MS = 20000;   // alle forsoeg paa én forbindelse, regnet fra dens tilbud - ogsaa ventetiden paa kvitteringen
const LOKAL_UMULIG_MS = 20000; // efter `no-access-level` loves der ingen lokale forsoeg saa laenge; skal vaere mindre end serverens LOKAL_IGEN_MS (30 s) i mcp-server/parring.js
const LOKALE_TILSTANDE = new Set(['lokal', 'lokal-sendt', 'lokal-bekraeftet']);
const lokalKoe = [];
let lokalIGang = false;
let lokalUmuligIndtil = 0;

// Maa den lokale vej proeves for dette server-id? Ikke efter «Remove» (S5), og ikke som erstatning, mens en anden forbindelse med samme
// server-id er bevist (S3). Kan maerket ikke laeses, er svaret nej: saa er det koden. Og ikke lige efter, at lageret ikke kunne lukkes for
// websider (S4): `pair_pub.local` faar serveren til at lade agentens kald vente, saa det sendes kun, naar forsoeget faktisk kan foelge.
async function maaProeveLokalt(serverId, harNoegle, ws) {
  if (Date.now() < lokalUmuligIndtil) return false;
  if (harNoegle && [...connections.values()].some((w) => w !== ws && erBevist(w) && forb.get(w).serverId === serverId)) return false;
  try { return !(await erFjernet(serverId)); } catch (e) { noterLagerFejl(e); return false; }
}

function stilILokalKoe(ws) { lokalKoe.push(ws); lokalTur(); }
function lokalTur() {
  if (lokalIGang || !lokalKoe.length) return;
  lokalIGang = true;
  const ws = lokalKoe.shift();
  lokaltForsoeg(ws, forb.get(ws)).catch((e) => { console.warn('[Offscreen] the local pairing failed:', e?.message || e); })
    .finally(() => { lokalIGang = false; lokalTur(); });
}

async function lokaltForsoeg(ws, st) {
  if (ws.readyState !== WebSocket.OPEN || st.tilstand !== 'lokal') return;
  const P = await protokol();
  // Situationen kan have aendret sig i koeen: en anden forbindelse er bevist, eller brugeren har trykket «Remove».
  const maa = await maaProeveLokalt(st.serverId, st.harNoegle, ws);
  if (ws.readyState !== WebSocket.OPEN || st.tilstand !== 'lokal') return;
  if (!maa) return lokalOpgivet(ws, st);
  const forsoeg = { nr: ++st.lokaleForsoeg, hemmelighed: P.tilB64u(P.tilfaeldige(32)), slut: null, gemmer: false };
  const slutning = new Promise((r) => { forsoeg.slut = r; });
  // Er vores svar sendt, gemmer serveren maaske noeglen nu: pladsen holdes da, til kvitteringen er behandlet, eller loftet lukker forbindelsen.
  const frist = setTimeout(() => { if (st.tilstand !== 'lokal-bekraeftet') forsoeg.slut(); }, LOKAL_FRIST_MS);
  st.lokal = forsoeg;
  let skrevet = null;
  try {
    const post = { instans: MIN_INSTANS, port: st.port, nonce: `${P.tilB64u(st.nonceE)}.${P.tilB64u(st.tilbud.nonceS)}`,
      hemmelighed: forsoeg.hemmelighed, tid: Date.now() };
    // Skrivningen sendes kun én gang: et nyt forsoeg i sendTilBaggrund kunne lande EFTER sletningen nedenfor og efterlade hemmeligheden.
    // Den venter paa oprydningen fra opstarten (ellers kunne den slette DENNE hemmelighed), og er forsoeget slut imens, skrives intet.
    const skriver = opryddet.then(() => (st.lokal === forsoeg && st.tilstand === 'lokal'
      ? sendTilBaggrund({ type: 'bmcp_lokal', op: 'skriv', post }, { forsoeg: 1 }) : { ok: false, fejl: 'late' }))
      .catch((e) => ({ ok: false, fejl: String(e?.message || e) }));
    skrevet = await Promise.race([skriver, slutning]);
    if (skrevet?.ok && ws.readyState === WebSocket.OPEN && st.tilstand === 'lokal') {
      st.tilstand = 'lokal-sendt';
      if (sendJson(ws, { type: 'pair_ready', local: 1, n: forsoeg.nr })) await slutning;
    }
  } finally {
    clearTimeout(frist);
    st.lokal = null;
    await sletLokalHemmelighed();
  }
  // `no-access-level`: lageret kunne ikke lukkes for websider, og intet er skrevet (S4). Det bliver ikke bedre af at proeve igen med det samme.
  const umulig = skrevet?.fejl === 'no-access-level';
  if (umulig) lokalUmuligIndtil = Date.now() + LOKAL_UMULIG_MS;
  // Bevist, afvist, opgivet eller lukket: faerdig.
  if (ws.readyState !== WebSocket.OPEN || (st.tilstand !== 'lokal' && st.tilstand !== 'lokal-sendt')) return;
  st.tilstand = 'lokal';
  if (umulig || st.lokaleForsoeg >= LOKAL_FORSOEG) return lokalOpgivet(ws, st);
  stilILokalKoe(ws);
}

function lokalOpgivet(ws, st) {
  console.log(`[Offscreen] The program on port ${st.port} could not pair by itself`);
  clearTimeout(st.lokalLoft);
  opgivetPause(st);
  st.tilstand = st.harNoegle ? 'tilbud-afvist' : 'tilbud';
  updateStatus();
}

// P18: loftet er naaet. Venter vi kun paa kvitteringen, har serveren maaske gemt noeglen: forbindelsen lukkes, og den naeste retter det selv
// (serveren sender en udfordring under den nye noegle; vi har den som `ny`, eller vi svarer no_key og faar et nyt tilbud).
function lokalLoftNaaet(ws, st) {
  if (ws.readyState !== WebSocket.OPEN || !LOKALE_TILSTANDE.has(st.tilstand)) return;
  if (st.tilstand === 'lokal-bekraeftet') lukUbevist(ws, st, 'no receipt of the local pairing in time');
  else lokalOpgivet(ws, st);
  st.lokal?.slut();
}

// En parring, der falder EFTER bekraeftelsen, ville scanneren ellers gentage hvert 2. sekund, og intet menneske er med til at stoppe det.
function lokalPause(st) { afvisteIndtil.set(st.port, Date.now() + AFVIST_PAUSE_MS); }

// 10.12 b: a port whose local attempts are used up. The first time there is no pause: a real server closes with 1013 to try again, or its agent is
// restarted on the same port, and both must connect at once. Only a port that gives up again and again waits, 10 s longer each time, up to
// AFVIST_PAUSE_MS. A proof forgets the count (bevisFaerdig), and so does a quiet OPGIVET_GLEM_MS.
const OPGIVET_TRIN_MS = 10000;
const OPGIVET_GLEM_MS = 10 * 60 * 1000;
const opgivet = new Map();   // port -> { antal, tid }
function opgivetPause(st) {
  const nu = Date.now(), foer = opgivet.get(st.port);
  const antal = foer && nu - foer.tid < OPGIVET_GLEM_MS ? foer.antal + 1 : 1;
  opgivet.set(st.port, { antal, tid: nu });
  if (antal > 1) afvisteIndtil.set(st.port, nu + Math.min((antal - 1) * OPGIVET_TRIN_MS, AFVIST_PAUSE_MS));
}

// Fejler sletningen, er hemmeligheden stadig brugt eller foraeldet: den passer kun til forbindelsens egne nonces.
async function sletLokalHemmelighed() {
  try { await sendTilBaggrund({ type: 'bmcp_lokal', op: 'slet' }); } catch (e) { console.warn('[Offscreen] could not clear the local secret:', e?.message || e); }
}
const opryddet = sletLokalHemmelighed();   // en rest fra et dokument, der blev lukket midt i et forsoeg
const maerkerKopieret = kopierMaerker();   // 10.12 g

async function haandterBevis(P, ws, st, msg) {
  const lokal = st.tilstand === 'lokal-sendt' ? st.lokal : null;
  if (!lokal && st.tilstand !== 'kode-sendt') return;
  // Et sent svar paa et tidligere forsoeg er ikke et forkert bevis: serveren gentager forsoegets nummer. Og et sent lokalt bevis er ikke
  // svaret paa en kode, brugeren har indsat imens.
  if (lokal ? msg.n !== lokal.nr : msg.local === 1) return;
  const macS = P.fraB64u(msg.mac_s, 32);
  if (!macS) return;
  const t = st.tilbud;
  let kNoegle, hs, udskrift;
  try {
    udskrift = P.parringsUdskrift({ ...felterForHaandtryk(st, st.serverId, t.nonceS), pubE: st.noeglepar.offentlig, pubS: t.pubS });
    const ecdh = await P.ecdhHemmelighed(st.noeglepar.privat, t.pubS);
    const K = await P.parringsNoegle(ecdh, lokal ? lokal.hemmelighed : st.kode, udskrift, lokal ? P.MAERKE_PARRING_LOKAL : P.MAERKE_PARRING);
    kNoegle = await P.importerK(K);   // ikke udtraekkelig: det er den, der gemmes
    hs = await P.afledHaandtryksnoegle(kNoegle);
    K.fill(0); ecdh.fill(0);
  } catch (e) {
    console.warn('[Offscreen] the pairing proof could not be computed:', e?.message || e);
    if (lokal) return lokal.slut();
    st.tilstand = 'tilbud'; st.resultat = { art: 'forkert-kode' };
    updateStatus();
    return;
  }
  // Serverens bevis under K skal holde, FOER vi svarer. En forkert kode giver et bevis, der ikke passer, og saa sendes intet videre.
  const holder = await P.tjekParMac(hs, macS, P.ROLLE_PAR_SERVER, udskrift);
  if (lokal && (st.lokal !== lokal || st.tilstand !== 'lokal-sendt')) return;   // fristen gik imens
  if (!holder) {
    // Et program, der siger, at det har laest hemmeligheden, og tager fejl, kan ikke vaere en server, der koerer som brugeren. Det lukkes med
    // pausen og faar ikke koden tilbudt paa denne forbindelse.
    if (lokal) return afvisServer(ws, st);
    st.tilstand = 'tilbud'; st.resultat = { art: 'forkert-kode' };
    updateStatus();
    return;
  }
  const macE = await P.parMac(hs, P.ROLLE_PAR_UDVIDELSE, udskrift, macS);
  const sess = await P.afledSessionsnoegle(kNoegle);   // 1.37 (row 9.5): the session key, as in haandterAuth; before the checks below, so nothing is awaited after them
  if (lokal) {
    if (st.harNoegle) {
      // Foerst nu, efter serverens bevis, maa noget om erstatningen gemmes - og kun, hvis ingen anden forbindelse er bevist imens.
      if (!(await maaProeveLokalt(st.serverId, true, ws))) return lokal.slut();
      try { await gemNyNoegle(st.serverId, kNoegle); } catch (e) { noterLagerFejl(e); return lokal.slut(); }
    }
    if (st.lokal !== lokal || st.tilstand !== 'lokal-sendt' || ws.readyState !== WebSocket.OPEN) return;
  }
  st.forslag = { kNoegle, hs, udskrift, macS, macE, sess, lokal: Boolean(lokal), via: lokal ? st.via : 'code' };
  st.tilstand = lokal ? 'lokal-bekraeftet' : 'bekraeftet';
  // S6: erstatter den lokale noegle en, brugeren har indsat en kode til, faar serveren det at vide; den har selv mistet sin noegle og ved det ikke.
  sendJson(ws, { type: 'pair_confirm', mac_e: P.tilB64u(macE), ...(lokal && st.harNoegle && st.via === 'code' ? { via: 'code' } : {}) });
}

async function haandterKvittering(P, ws, st, msg) {
  if (st.tilstand !== 'bekraeftet' && st.tilstand !== 'lokal-bekraeftet') return;
  // Kvitteringen er her: loftet gaelder ikke laengere, og pladsen holdes, til noeglen er gemt - ogsaa hvis forbindelsen lukker imens.
  clearTimeout(st.lokalLoft);
  const lokal = st.lokal;
  if (lokal) lokal.gemmer = true;
  try { await gemParringen(P, ws, st, msg); } finally { lokal?.slut(); }
}

async function gemParringen(P, ws, st, msg) {
  const f = st.forslag;
  const macOk = P.fraB64u(msg.mac_ok, 32);
  // Noeglen gemmes FOERST, naar kvitteringen er tjekket (design 4.2.6): en kvittering, der ikke holder, gemmer intet.
  if (!macOk || !(await P.tjekParMac(f.hs, macOk, P.ROLLE_PAR_KVITTERING, f.udskrift, f.macS, f.macE))) {
    st.resultat = { art: 'kvittering-forkert' };
    husUdfald(st.port, 'kvittering-forkert');
    if (f.lokal) lokalPause(st);
    return lukUbevist(ws, st, 'the receipt of the pairing did not hold');
  }
  try { await gemNoegle(st.serverId, f.kNoegle, { lokal: f.lokal, via: f.via }); } catch (e) {
    st.resultat = { art: 'gem-fejlede' };
    husUdfald(st.port, 'gem-fejlede');
    if (f.lokal) lokalPause(st);
    return lukUbevist(ws, st, `the key could not be saved (${e?.message || e})`);
  }
  sidsteParring = { port: st.port, tid: Date.now() };
  st.sess = f.sess;
  // Lukkede forbindelsen, mens noeglen blev gemt, er den ikke bevist; scanneren aabner en ny, som noeglen beviser.
  if (ws.readyState === WebSocket.OPEN) bevisFaerdig(ws, st);
  // 4.4: en ny noegle er gemt, saa alle ANDRE forbindelser med samme server-id lukkes og aabnes igen; de har ventet paa en kode, som nu er
  // brugt, og moedes nu af serveren med en udfordring, som den nye noegle besvarer.
  genaabnMedServerId(st.serverId, ws);
}

function genaabnMedServerId(serverId, undtagen) {
  let nogen = false;
  for (const w of [...connections.values()]) {
    if (w === undtagen || forb.get(w)?.serverId !== serverId) continue;
    nogen = true;
    lukSokkel(w);
  }
  if (nogen) scanPorts().catch(() => {});
}

function haandterAfvist(ws, st, msg) {
  if (st.tilstand === 'lokal-sendt') {
    // Serveren fandt ikke hemmeligheden (eller afviste af en anden grund): forsoeget er brugt, og intet siges i popuppen.
    if (msg.n === undefined || msg.n === st.lokal?.nr) st.lokal?.slut();
    return;
  }
  // Et sent `local-not-found` hoerer til et forsoeg, der er opgivet: det siger intet om en kode.
  if (msg.reason === 'local-not-found') return;
  if (st.tilstand === 'lokal-bekraeftet') {
    // Serveren afviste EFTER vores bekraeftelse (fx `store-failed`). Uden pausen gentog scanneren hele parringen hvert 2. sekund.
    lokalPause(st);
    return lukUbevist(ws, st, `the program refused the local pairing (${String(msg.reason || 'no reason').slice(0, 40)})`);
  }
  if (!VENTER_PAA_KODE.has(st.tilstand)) return;
  const kendt = ['no-code', 'code-expired', 'code-used', 'store-failed'];
  st.tilstand = 'tilbud';
  st.forslag = null;
  st.resultat = { art: kendt.includes(msg.reason) ? msg.reason : 'afvist' };
  updateStatus();
}

function haandterKodeBrugt(ws, st) {
  if (st.tilstand !== 'tilbud' && st.tilstand !== 'kode-sendt') return;
  st.tilstand = 'tilbud';
  st.resultat = { art: 'code-used' };
  updateStatus();
}

async function behandl(ws, st, msg) {
  if (ws.readyState !== WebSocket.OPEN) return;
  // En kommando er en besked med en `method`. Den udfoeres kun paa en bevist forbindelse; alt andet faar «server-too-old», og intet
  // udfoeres (en aeldre server, eller et program, der sender kommandoer foer det har bevist noget). En besked med baade method og
  // type behandles kun som kommando, aldrig som haandtryk.
  if (typeof msg.method === 'string') {
    if (st.tilstand === 'bevist') { udfoerKommando(ws, st, msg).catch(() => {}); return; }
    if (msg.id !== undefined) sendJson(ws, { id: msg.id, error: SERVER_FOR_GAMMEL });
    return;
  }
  const P = await protokol();
  switch (msg.type) {
    case 'auth': return haandterAuth(P, ws, st, msg);
    case 'auth_ok':
      if (st.tilstand === 'auth-sendt') bevisFaerdig(ws, st);
      return;
    case 'pair_offer': return haandterTilbud(P, ws, st, msg);
    case 'pair_proof': return haandterBevis(P, ws, st, msg);
    case 'pair_ok': return haandterKvittering(P, ws, st, msg);
    case 'pair_refused': return haandterAfvist(ws, st, msg);
    case 'code_used': return haandterKodeBrugt(ws, st);
    case 'recording_written':   // 10.17: serveren har skrevet et billede (mode "frames"); kun paa den beviste forbindelse, optagelsen koerer paa
      if (st.tilstand === 'bevist') optKvittering(ws, msg);
      return;
    default: return;   // intet andet gaar igennem, foer forbindelsen er bevist
  }
}

async function udfoerKommando(ws, st, cmd) {
  const { id, method, params, pid, keepTabs, klient } = cmd;
  try {
    // Include port so background.js knows which session owns this command
    // 30/11 (1.34): gennem sendTilBaggrund - et nyt forsoeg, naar Chromes baggrundsdel ikke lytter, og ellers en forklaring til agenten.
    const result = await sendTilBaggrund({
      type: 'mcp_command',
      port: st.port,
      pid,
      keepTabs,   // #95: serverens BROWSER_MCP_KEEP_TABS - sand/falsk; en aeldre server sender ingenting, og det er falsk
      klient,     // 1.36: programmets ord (Claude/Codex/...) fra serverens MCP-haandtryk; en server foer 1.36 sender intet, og saa hedder gruppen «Claude N» som foer
      gen: st.gen,
      method,
      params: params || {},
    });

    if (result && result.__error) {
      // 1.37 (row 2.4): a wall that came as an error also names the tab it was on, so the server can say where the desktop tool takes over.
      sendJson(ws, result.tab_id !== undefined ? { id, error: result.__error, tab_id: result.tab_id, url: result.url } : { id, error: result.__error });
    } else {
      sendJson(ws, { id, result: await forsegl(st, id, method, result) });
    }
  } catch (err) {
    sendJson(ws, { id, error: err.message || String(err) });
  }
}

// 1.37 (row 9.5, «Gem i nøglering»): the one answer that carries a value, browser_secret_to_keychain after the person's tap. The background hands the value
// to this page in `__forsegl`; it leaves only sealed (AES-GCM, the session key of THIS connection, the role of the extension, bound to the command's id),
// and only on a connection that has proven the key. No key, no value: the answer is secret-needs-pairing and nothing goes. A value never travels
// in the clear on the socket, and `__forsegl` itself is never sent on.
async function forsegl(st, id, method, result) {
  if (!result || typeof result !== 'object' || !('__forsegl' in result)) return result;
  const { __forsegl, ...rest } = result;
  const vaerdi = __forsegl && typeof __forsegl.vaerdi === 'string' ? __forsegl.vaerdi : null;
  result.__forsegl = null;
  const nej = (error) => ({ ok: false, error, sent: false, note: error === 'secret-needs-pairing'
    ? 'The connection is not paired with this server by a proven key, so the value is not sent. Nothing was saved.' : 'The value could not be sealed. Nothing was saved.' });
  if (method !== 'secret_to_keychain' || !vaerdi) return nej('secret-failed');
  if (st.tilstand !== 'bevist' || !st.sess) return nej('secret-needs-pairing');
  try {
    const P = await protokol();
    return { ...rest, sealed: await P.krypterVaerdi(st.sess, P.ROLLE_VAERDI_UDVIDELSE, 'keychain:' + id, vaerdi) };
  } catch { return nej('secret-failed'); }
}

function tryConnect(port) {
  // ⛔ MAALT 1/10 af Astra (uafhaengigt review af 1.30.1-kandidaten): scanPorts kalder tryConnect EFTER en `await`.
  // Hang en probe laenge nok til at sikkerhedsventilen slap laasen, naaede en ny skanning at forbinde til porten;
  // og naar den gamle skannings probe svarede, forbandt den igen og `connections.set` OVERSKREV den foerste sokkel
  // uden at lukke den. Den forældreløse sokkel kunne senere udløse `session_disconnect` for en LEVENDE session, og saa
  // lukker releaseSession sessionens faner (maalt af Astra). Derfor tjekkes kortet her, ved forbindelsen, og ikke kun
  // naar kandidaterne blev samlet (test/dobbelt-sokkel.test.mjs).
  const eksisterende = connections.get(port);
  if (eksisterende && (eksisterende.readyState === WebSocket.OPEN || eksisterende.readyState === WebSocket.CONNECTING)) return;
  let ws;
  try {
    ws = new WebSocket(`ws://127.0.0.1:${port}`);
  } catch {
    return;
  }

  // MAALT 21/8: en og samme udvidelse stod med TO aabne forbindelser til den samme
  // server. Aarsagen laa her: forbindelsen blev foerst skrevet i kortet i onopen.
  // scanPorts koerer hvert 2. sekund og springer kun over hvis kortet allerede har
  // en forbindelse der er OPEN eller CONNECTING — men i vinduet mellem `new WebSocket`
  // og onopen stod der intet i kortet. Naeste scan lavede derfor endnu en. Den foerste
  // blev forældreloes: aldrig lukket, aldrig i kortet, men fuldt aaben.
  // Registrering med det samme lukker vinduet.
  connections.set(port, ws);
  const gen = `${DOKUMENT_GEN}-${++forbindelsesNr}`;
  genAf.set(ws, gen);
  const st = { port, gen, tilstand: 'ny', serverId: null, nonceE: null, nonceS: null, noeglepar: null, tilbud: null, forslag: null,
    kode: null, resultat: null, kae: Promise.resolve(), harNoegle: false, via: 'local', lokaleForsoeg: 0, lokal: null, lokalLoft: null };
  forb.set(ws, st);

  // 8000, ikke 2000: Chromes bremse kan lovligt holde et haandtryk i op til 5000 ms,
  // og at lukke ned foer det taeller som en fejl der goer bremsen haardere. Se blokken
  // over scanPorts. En haengende port koster nu en plads i 8 sekunder — scanPorts
  // springer allerede CONNECTING over, saa det blokerer intet.
  const connectTimeout = setTimeout(() => {
    if (ws.readyState !== WebSocket.OPEN) ws.close();
  }, 8000);

  ws.onopen = async () => {
    clearTimeout(connectTimeout);
    connections.set(port, ws);   // stadig vores? scanPorts har ikke lavet en nyere

    // ── Haandtrykket (1.35, #188) ─────────────────────────────────────────────────────────────────────────────────────────
    // Foer 1.35 sendte udvidelsen sin fulde hilsen (profilnavn, version, id, aftryk, evner) til HVER port, der svarede 426, og udfoerte
    // hver kommando derfra. Nu er den foerste hilsen kun en nonce, og alt det andet sendes foerst efter beviset (sendFuldHilsen).
    // Identitets-haandtrykket fra 21/8 (to indlaeste udvidelser, serveren skal kunne se forskel) lever videre i den fulde hilsen.
    try {
      await sendFoersteHilsen(ws, st);
    } catch (e) {
      console.warn('[Offscreen] could not start the handshake:', e?.message || e);
      lukSokkel(ws);
      return;
    }
    console.log(`[Offscreen] Opened a connection to the MCP server on port ${port}; waiting for its proof`);
  };

  ws.onmessage = (event) => {
    let msg;
    try { msg = JSON.parse(event.data); } catch { return; }
    // 26/9: `null` er gyldig JSON - kun objekter er beskeder.
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return;
    // Beskederne behandles én ad gangen, i den raekkefoelge de kom: haandtrykket kraever det, og en kommando lige efter beviset skal vente paa
    // det. En kommando selv koeres ikke i kaeden (den kan vare laenge og maa ikke holde de andre tilbage), se behandl.
    st.kae = st.kae.then(() => behandl(ws, st, msg)).catch((e) => { console.warn('[Offscreen] message error:', e?.message || e); });
    return st.kae;
  };

  ws.onclose = () => {
    clearTimeout(connectTimeout);
    optForbindelseLukket(ws);   // #133: en optagelse, der skubbede paa denne forbindelse, slutter (connection-closed)
    clearTimeout(st.lokalLoft);
    // 1.35.1: et lokalt forsoeg slutter med forbindelsen, og hemmeligheden slettes - men gemmes noeglen netop nu, slutter det foerst bagefter.
    if (!st.lokal?.gemmer) st.lokal?.slut();
    if (connections.get(port) === ws) {
      const varBevist = erBevist(ws);
      connections.delete(port);
      st.tilstand = st.tilstand === 'afvist' ? 'afvist' : 'lukket';
      st.noeglepar = null; st.forslag = null; st.sess = null;
      console.log(`[Offscreen] Disconnected from port ${port} (${connections.size} remaining)`);
      updateStatus();
      // Notify background to release tabs for this session - kun hvis forbindelsen var bevist: en uproeved forbindelse har aldrig
      // faaet en kommando og har ingen session.
      if (varBevist) chrome.runtime.sendMessage({ type: 'session_disconnect', port, gen }).catch(() => {});
    }
  };

  ws.onerror = () => {
    clearTimeout(connectTimeout);
    ws.close();
  };
}

// 30/11-2026: «Could not establish connection. Receiving end does not exist.» betyder, at Chrome ikke fandt en lytter i
// udvidelsens baggrundsdel (service workeren). Beskeden er altsaa IKKE leveret, og kommandoen er IKKE udfoert. Maalt 29/11 i
// Gustavs Chrome: hvert kald fra denne og mindst én anden chat, og fra en frisk 1.33.0-server, svarede saadan fra 12.55, til Chrome
// genstartede 21.42, og agenterne fik kun Chromes raa ord. Chrome melder kun dette, naar ingen lytter fik beskeden (Chromium:
// extension_message_port.cc, CloseChannel uden port_was_created_), saa et nyt forsoeg efter en kort pause er sikkert; lykkes det heller ikke,
// faar agenten en forklaring og et naeste skridt. Alle andre fejl sendes uaendret videre.
const BAGGRUND_IKKE_NAAET = /Receiving end does not exist/i;
async function sendTilBaggrund(besked, { forsoeg = 2, pauseMs = 500 } = {}) {
  for (let i = 1; ; i++) {
    try {
      return await chrome.runtime.sendMessage(besked);
    } catch (err) {
      const tekst = (err && err.message) || String(err);
      if (!BAGGRUND_IKKE_NAAET.test(tekst)) throw err;
      if (i >= forsoeg) {
        throw new Error('Browser MCP\'s background part in Chrome did not answer (Chrome: "' + tekst + '"), so the command was NOT run. '
          + 'Reload the extension in chrome://extensions (the reload arrow on Agent360 Browser MCP) or restart Chrome, then try again.');
      }
      await new Promise((r) => setTimeout(r, pauseMs));
    }
  }
}

// ── En gammel baggrundsdel efter en opdatering (1.35.1) ────────────────────────────────────────────────────────────────────────
// Maalt 24/12-2026 i en rigtig Chrome: skiftes udvidelsens filer, mens Chrome er lukket, starter Chrome den GAMLE service worker sammen med de
// nye sider, ogsaa efter endnu en genstart. Nye beskeder til baggrunden (den lokale parring) faar saa intet svar, og brugeren skal bruge en kode.
// Broen er en side og derfor altid ny: den spoerger baggrunden, hvilken version dens kode er, og genindlaeser udvidelsen, hvis den er en
// anden. En genindlaesning afregistrerer den gamle service worker. Hoejst én gang pr. version (maerket i localStorage; kan det ikke
// gemmes, genindlaeses der ikke). En baggrund, der ikke svarer, er ikke et bevis for en gammel: saa sker der intet. Kommer svaret foerst efter
// ventetiden, og er en forbindelse allerede bevist, genindlaeses der heller ikke: en agent kan vaere i gang, og det naeste dokument proever igen.
const GENINDLAEST = 'bmcpGenindlaest';
const GENINDLAESNING_VENTER = 'bmcpGenindlaesningVenter';
const BAGGRUND_TJEK_MS = 3000;
async function genindlaesGammelBaggrund() {
  const min = minVersion();
  if (!min) return false;
  const svar = await sendTilBaggrund({ type: 'bmcp_identitet' });
  if (svar?.ok !== true) return false;
  if (svar.kode === min) {
    localStorage.removeItem(GENINDLAEST);
    localStorage.removeItem(GENINDLAESNING_VENTER);
    return false;
  }
  if (localStorage.getItem(GENINDLAEST) === min) {
    // Another document may have ordered the reload, which the background performs after 500 ms. Its sockets must not open in that gap.
    // An abandoned request expires within the existing startup budget; the version marker still prevents a reload loop.
    const rest = Number(localStorage.getItem(GENINDLAESNING_VENTER)) - Date.now();
    if (rest > 0) await new Promise((ok) => setTimeout(ok, Math.min(rest, BAGGRUND_TJEK_MS)));
    return false;
  }
  if ([...connections.values()].some(erBevist)) return false;
  localStorage.setItem(GENINDLAESNING_VENTER, String(Date.now() + BAGGRUND_TJEK_MS));
  localStorage.setItem(GENINDLAEST, min);
  console.warn(`[Offscreen] Chrome still runs the background part of an older version (${svar.kode || 'before 1.35.1'}): reloading the extension once to finish the update to ${min}`);
  // Porten 0 er ingen forbindelse: baggrundens reload_extension er den samme vej, som serveren bruger efter en opdatering med npx.
  const r = await sendTilBaggrund({ type: 'mcp_command', port: 0, gen: `${DOKUMENT_GEN}-0`, method: 'reload_extension', params: {} });
  if (r?.ok === true) return true;
  localStorage.removeItem(GENINDLAEST);   // afvist, fx af «Stop all agents»: det naeste dokument proever igen
  localStorage.removeItem(GENINDLAESNING_VENTER);
  return false;
}

// Ikonets tal og portlisten gaelder kun BEVISTE forbindelser (design 7, nr. 18), og `venter` er de forbindelser, der venter paa en kode:
// baggrunden saetter et maerke paa ikonet, mens en parring venter.
function updateStatus() {
  const bevist = [...connections].filter(([, w]) => erBevist(w));
  const count = bevist.length;
  const venter = [...connections.values()].filter(venterPaaKode).length;
  chrome.runtime.sendMessage({
    type: 'ws_status',
    connected: count > 0,
    count,
    ports: bevist.map(([p]) => p),
    venter,
  }).catch(() => {});
}

// ── Popuppen, gennem baggrunden (1.35, #188) ─────────────────────────────────────────────────────────────────────────────────────
// Popuppen sender `bmcp_parring` til baggrunden, som tjekker, at den kommer fra popup.html uden fane, og sender `bmcp_bro_parring` videre hertil.
// Denne lytter tager KUN imod baggrunden: en kode fra en anden afsender (en anden side i udvidelsen, en fane) faar intet til at ske.

const OP_STATUS = 'status', OP_KODE = 'kode', OP_FJERN = 'fjern';

async function parringsStatus() {
  // R3: et lager, der ikke kan laeses, er en besked til brugeren, ikke et tomt kort: status svarer alligevel, med lagerfejl sat.
  const laes = async (hent) => { try { return await hent(); } catch (e) { noterLagerFejl(e); return []; } };
  const noegler = await laes(alleNoegler);
  const bevisteTider = await laes(alleBevist);
  const nu = Date.now();
  const liste = [...connections].map(([port, w]) => ({ port, w, st: forb.get(w) })).filter((x) => x.st);
  const kort = (id) => (typeof id === 'string' ? id.slice(0, 8) : null);
  // Review R1b: tidspunktet for seneste bevis staar i sin egen post, der overlever «Remove». Er en noegle i lageret, tager vi den seneste af de to.
  const bevistTid = new Map(bevisteTider.map((b) => [b.serverId, Number(b.senest) || 0]));
  const senestFor = (n) => Math.max(Number(n.senest) || 0, bevistTid.get(n.serverId) || 0);
  for (const [port, u] of [...udfald]) if (nu - u.tid >= UDFALD_MS) udfald.delete(port);
  return {
    ok: true,
    venter: liste.filter((x) => venterPaaKode(x.w)).map((x) => ({ port: x.port, server: kort(x.st.serverId), art: x.st.resultat?.art || (x.st.tilstand === 'tilbud' ? 'venter' : 'sendt') })),
    // Review R1a: staar en forbindelse med samme server-id bevist LIGE NU, er tilbuddet fra en anden port en falsk server, og popuppen maa ikke raade til Remove.
    afviste: liste.filter((x) => x.st.tilstand === 'tilbud-afvist').map((x) => ({ port: x.port, server: kort(x.st.serverId),
      bevistPaa: liste.find((y) => y !== x && erBevist(y.w) && y.st.serverId === x.st.serverId)?.port ?? null })),
    alarmer: [...alarmer.keys()].map((port) => ({ port })),
    // Review R3: en forbindelse, der er lukket paa grund af en kvittering, der ikke holdt, eller en gemning, der fejlede (i et minut).
    udfald: [...udfald].map(([port, u]) => ({ port, art: u.art })),
    lagerfejl: nu - lagerFejlTid < UDFALD_MS,
    parret: sidsteParring && nu - sidsteParring.tid < 60000 ? { port: sidsteParring.port } : null,
    servere: noegler.map((n) => ({
      server: kort(n.serverId),
      port: liste.find((x) => erBevist(x.w) && x.st.serverId === n.serverId)?.port ?? null,
      senest: senestFor(n),
    })),
    nylig: noegler.some((n) => nu - senestFor(n) < PARRET_NYLIG_MS) || bevisteTider.some((b) => nu - (Number(b.senest) || 0) < PARRET_NYLIG_MS),
    vedvarende: vedvarendeLager,
  };
}

async function parringsKode(raa, port) {
  const P = await protokol();
  const kode = P.normaliserKode(raa);
  if (!kode) return { ok: false, fejl: 'not-a-code' };
  // `port` er en bestemt forbindelse, popuppen peger paa, eller null for dem alle: koden hoerer til ET program, og udvidelsen ved ikke hvilket.
  const maal = [...connections].filter(([p, w]) => (port === null || p === port) && (forb.get(w)?.tilstand === 'tilbud' || forb.get(w)?.tilstand === 'kode-sendt'));
  if (!maal.length) return { ok: false, fejl: 'nothing-waiting' };
  const sendt = [];
  for (const [p, w] of maal) {
    const st = forb.get(w);
    st.kode = kode; st.tilstand = 'kode-sendt'; st.resultat = null;
    udfald.delete(p);
    if (sendJson(w, { type: 'pair_ready' })) sendt.push(p);
  }
  updateStatus();
  return { ok: true, sendt };
}

async function parringsFjern(prefix) {
  const noegler = await alleNoegler();
  const m = noegler.filter((n) => typeof n.serverId === 'string' && n.serverId.startsWith(prefix));
  if (m.length !== 1) return { ok: false, fejl: m.length ? 'ambiguous' : 'not-found' };
  const serverId = m[0].serverId;
  await fjernNoegle(serverId);
  sidsteParring = null;   // «Paired. … is connected.» maa ikke blive staaende, efter at serveren er fjernet
  // «Remove» betyder, at denne installation ikke laengere stoler paa serveren: alle forbindelser med dens id lukkes (ogsaa de beviste), og
  // naeste haandtryk moedes af serveren med et no_key og en ny parring.
  for (const w of [...connections.values()]) {
    if (forb.get(w)?.serverId === serverId) lukSokkel(w);
  }
  scanPorts().catch(() => {});
  return { ok: true };
}

async function parringsOp(msg) {
  if (msg.op === OP_STATUS) return parringsStatus();
  if (msg.op === OP_KODE) {
    const port = msg.port === undefined || msg.port === null ? null : (Number.isInteger(msg.port) ? msg.port : NaN);   // NaN matcher ingen port
    return parringsKode(typeof msg.kode === 'string' ? msg.kode : '', port);
  }
  if (msg.op === OP_FJERN) {
    if (typeof msg.server !== 'string' || !/^[0-9a-f]{8}$/.test(msg.server)) return { ok: false, fejl: 'not-found' };
    return parringsFjern(msg.server);
  }
  return { ok: false, fejl: 'unknown-operation' };
}

// Svar paa hjerteslaget. Uden dette svar kan background.js ikke skelne et levende
// dokument fra et der findes men aldrig fik sit script indlaest — og saa bliver et
// doedt dokument aldrig erstattet.
// 1.35 (#188, F8): broens beskeder (ping, frakobling, nyt profilnavn) tages kun fra udvidelsen selv og aldrig fra en fane: en
// indsproejtet funktion i en side har udvidelsens id, men altid en fane.
function fraUdvidelsenSelv(sender) {
  try { return !!sender && sender.id === chrome.runtime.id && !sender.tab; } catch { return false; }
}
// 1.35 (#188): parringens beskeder tages kun fra BAGGRUNDEN. En service worker har ingen side-adresse i alle Chrome-udgaver, saa en afsender
// uden adresse godtages; en afsender MED en adresse skal vaere background.js, saa popuppen (popup.html) og dette dokument selv ikke kan
// give ordre direkte.
function fraBaggrunden(sender) {
  if (!fraUdvidelsenSelv(sender)) return false;
  if (sender.url === undefined || sender.url === null) return true;
  try {
    const dok = new URL(String(sender.url));
    const egen = new URL(chrome.runtime.getURL('background.js'));
    return dok.protocol === egen.protocol && dok.host === egen.host && dok.pathname === egen.pathname;
  } catch { return false; }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type !== 'bmcp_ping') return;
  if (!fraUdvidelsenSelv(sender)) return;
  // MAALT 22/8: svaret var bare { ok: true }. Det fortalte om broen var I LIVE, ikke
  // om den var OPDATERET — og det er to forskellige spoergsmaal. En bro fra en aeldre
  // udgave svarer lige saa villigt paa ping, saa ensureOffscreen regnede den for rask
  // og udskiftede den aldrig. Resultatet: kode-aendringer slog aldrig igennem uden en
  // fuld genstart af Chrome, heller ikke efter "Genindlaes" paa chrome://extensions.
  // Versionen med i svaret goer forskellen synlig.
  sendResponse({ ok: true, version: minVersion() });
  return true;
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type !== 'bmcp_bro_parring') return;
  if (!fraBaggrunden(sender)) return;
  parringsOp(msg).then(sendResponse, (e) => sendResponse({ ok: false, fejl: 'internal', note: String(e?.message || e).slice(0, 120) }));
  return true;
});

// Listen for terminate signals from background.js (sent when last tab in a session closes)
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg.type !== 'terminate_mcp_session' || typeof msg.port !== 'number') return;
  if (!fraUdvidelsenSelv(sender)) return;
  const ws = connections.get(msg.port);
  if (!ws) return;
  // 1.32 (S4): bestilt for en anden forbindelse (den, der havde porten, da sessionen blev tom)? Saa lukkes ikke den forbindelse,
  // der har porten nu. Uden generation (en baggrund fra foer 1.32) som foer.
  if (typeof msg.gen === 'string' && msg.gen !== genAf.get(ws)) return;
  try {
    // terminate faar kun en server, der har bevist sig.
    if (ws.readyState === WebSocket.OPEN && erBevist(ws)) {
      ws.send(JSON.stringify({ type: 'terminate' }));
    }
  } catch {}
  try { ws.close(); } catch {}
  // ws.onclose handler removes from connections + notifies background
});

// 1.31 (#58): omdoebning fra popuppen. Den nye betegnelse sendes som en ny hilsen paa ALLE aabne forbindelser - med samme
// instans - og serveren opdaterer kun betegnelsen. Forbindelserne roeres ikke, saa ingen chats igangvaerende kald afbrydes.
// 1.35 (#188): kun de BEVISTE forbindelser faar den. En uproeved forbindelse faar profilnavnet foerst i sin fulde hilsen efter beviset (og da
// det nye navn).
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type !== 'bmcp_profil') return;
  if (!fraUdvidelsenSelv(sender)) return;
  const ny = typeof msg.profile === 'string' && PROFIL_MOENSTER.test(msg.profile) ? msg.profile : null;
  if (ny === minProfil) return;
  minProfil = ny;
  const hilsen = JSON.stringify(byggFuldHilsen());
  for (const ws of connections.values()) {
    if (ws.readyState !== WebSocket.OPEN || !erBevist(ws)) continue;
    try { ws.send(hilsen); } catch (e) { console.warn('[Offscreen] kunne ikke sende den nye hilsen:', e?.message || e); }
  }
});

// ── #133 optagelse: MP4-skriveren (start) ─────────────────────────────────────────────────────────────────────────────────────────
// En fragmenteret MP4 (H.264, ét videospor, ingen lyd), skrevet forfra og aldrig omskrevet: hovedet (ftyp + moov) og derefter ét
// moof + mdat pr. fragment. Maalt 2/12 (M2): saadan en fil afspilles, viser laengden og kan spoles i Apples afspiller, ffprobe og Chrome,
// og en afbrudt fil kan ses op til sidste hele fragment. Porteret fra maaleredskabet (i133/ext-maaling/mux.js), med tre aendringer:
//  - spor-hovederne (tkhd, mdhd) og mvhd har varighed 0 i hovedet: med varigheden ogsaa i tkhd/mdhd viste Apple dobbelt laengde (M2);
//  - mvex starter med en `free`-plads af samme stoerrelse som en `mehd`. Ved stop skriver serveren laengden ind paa stedet (S11):
//    16 byte, faste felter, intet flyttes. En afbrudt fil har stadig `free` og varighed 0, og afspilles som den maalte live-fil;
//  - tfdt er den loebende sum af varighederne (ikke billedets raa tidspunkt), saa fragment n+1 starter praecis, hvor fragment n slutter.
// Tidsskalaen er millisekunder. Kun rene funktioner: proeverne skaerer blokken ud og koerer den (test/optagelse-mp4.test.mjs).
const MP4_TIDSSKALA = 1000;
const MP4_MEHD_STOERRELSE = 16;   // 8 (stoerrelse + type) + 4 (version + flag) + 4 (varighed, version 0)
function mp4Saml(dele) {
  let n = 0;
  for (const d of dele) n += d.length;
  const ud = new Uint8Array(n);
  let i = 0;
  for (const d of dele) { ud.set(d, i); i += d.length; }
  return ud;
}
const mp4B = (...a) => Uint8Array.from(a);
const mp4U16 = (n) => mp4B((n >> 8) & 255, n & 255);
const mp4U32 = (n) => mp4B((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
const mp4U64 = (n) => mp4Saml([mp4U32(Math.floor(n / 4294967296)), mp4U32(n >>> 0)]);
const mp4Nul = (n) => new Uint8Array(n);
const mp4Tekst = (t) => new TextEncoder().encode(t);
function mp4Aeske(type, ...indhold) {
  const krop = mp4Saml(indhold);
  return mp4Saml([mp4U32(8 + krop.length), mp4Tekst(type), krop]);
}
function mp4FuldAeske(type, version, flag, ...indhold) {
  return mp4Aeske(type, mp4B(version, (flag >> 16) & 255, (flag >> 8) & 255, flag & 255), ...indhold);
}
const MP4_MATRIX = () => mp4Saml([mp4U32(0x00010000), mp4U32(0), mp4U32(0), mp4U32(0), mp4U32(0x00010000), mp4U32(0), mp4U32(0), mp4U32(0), mp4U32(0x40000000)]);

/** Filens hoved: ftyp + moov. `avcC` er koderens decoderConfig.description (H.264-parametrene). */
function mp4Hoved({ width, height, avcC }) {
  const ftyp = mp4Aeske('ftyp', mp4Tekst('iso5'), mp4U32(512), ...['iso5', 'iso6', 'mp41', 'avc1', 'isom'].map(mp4Tekst));
  const mvhd = mp4FuldAeske('mvhd', 0, 0, mp4U32(0), mp4U32(0), mp4U32(MP4_TIDSSKALA), mp4U32(0), mp4U32(0x00010000), mp4U16(0x0100), mp4U16(0),
    mp4Nul(8), MP4_MATRIX(), mp4Nul(24), mp4U32(2));
  const tkhd = mp4FuldAeske('tkhd', 0, 3, mp4U32(0), mp4U32(0), mp4U32(1), mp4U32(0), mp4U32(0), mp4Nul(8), mp4U16(0), mp4U16(0), mp4U16(0), mp4U16(0),
    MP4_MATRIX(), mp4U32(width << 16 >>> 0), mp4U32(height << 16 >>> 0));
  const mdhd = mp4FuldAeske('mdhd', 0, 0, mp4U32(0), mp4U32(0), mp4U32(MP4_TIDSSKALA), mp4U32(0), mp4U16(0x55c4), mp4U16(0));
  const hdlr = mp4FuldAeske('hdlr', 0, 0, mp4U32(0), mp4Tekst('vide'), mp4Nul(12), mp4Tekst('VideoHandler\0'));
  const vmhd = mp4FuldAeske('vmhd', 0, 1, mp4U16(0), mp4U16(0), mp4U16(0), mp4U16(0));
  const dinf = mp4Aeske('dinf', mp4FuldAeske('dref', 0, 0, mp4U32(1), mp4FuldAeske('url ', 0, 1)));
  const avc1 = mp4Aeske('avc1', mp4Nul(6), mp4U16(1), mp4U16(0), mp4U16(0), mp4Nul(12), mp4U16(width), mp4U16(height), mp4U32(0x00480000), mp4U32(0x00480000),
    mp4U32(0), mp4U16(1), mp4Nul(32), mp4U16(0x18), mp4U16(0xffff), mp4Aeske('avcC', avcC));
  const stbl = mp4Aeske('stbl', mp4FuldAeske('stsd', 0, 0, mp4U32(1), avc1), mp4FuldAeske('stts', 0, 0, mp4U32(0)), mp4FuldAeske('stsc', 0, 0, mp4U32(0)),
    mp4FuldAeske('stsz', 0, 0, mp4U32(0), mp4U32(0)), mp4FuldAeske('stco', 0, 0, mp4U32(0)));
  const trak = mp4Aeske('trak', tkhd, mp4Aeske('mdia', mdhd, hdlr, mp4Aeske('minf', vmhd, dinf, stbl)));
  const plads = mp4Aeske('free', mp4Nul(MP4_MEHD_STOERRELSE - 8));
  const mvex = mp4Aeske('mvex', plads, mp4FuldAeske('trex', 0, 0, mp4U32(1), mp4U32(1), mp4U32(0), mp4U32(0), mp4U32(0)));
  return mp4Saml([ftyp, mp4Aeske('moov', mvhd, trak, mvex)]);
}

/** Ét fragment: moof + mdat. `samples`: [{ data (laengde-praefikset H.264), key, dur (ms) }]; `baseTime` i ms. */
function mp4Fragment({ seq, baseTime, samples }) {
  const SYNC = 0x02000000, IKKE_SYNC = 0x01010000;
  const moof = (dataOffset) => mp4Aeske('moof', mp4FuldAeske('mfhd', 0, 0, mp4U32(seq)),
    mp4Aeske('traf', mp4FuldAeske('tfhd', 0, 0x020000, mp4U32(1)), mp4FuldAeske('tfdt', 1, 0, mp4U64(baseTime)),
      mp4FuldAeske('trun', 0, 0x000701, mp4U32(samples.length), mp4U32(dataOffset),
        ...samples.flatMap((s) => [mp4U32(s.dur), mp4U32(s.data.length), mp4U32(s.key ? SYNC : IKKE_SYNC)]))));
  const laengde = moof(0).length;
  return mp4Saml([moof(laengde + 8), mp4Aeske('mdat', ...samples.map((s) => s.data))]);
}
// ── #133 optagelse: MP4-skriveren (slut) ──────────────────────────────────────────────────────────────────────────────────────────
// ── #133 optagelse: koderen (start) ───────────────────────────────────────────────────────────────────────────────────────────────
// browser_recording: service workeren fanger billeder af sessionens fane og sender dem hertil; her tegnes de i en fast kasse, kodes
// (WebCodecs VideoEncoder, H.264, 1 Mbit/s) og skrives som fragmenter med MP4-skriveren ovenfor. Hvert fragment SKUBBES straks til
// serveren paa den forbindelse, start kom fra (B2), og intet gemmes bagefter: hukommelsen er flad (maalt 0,8-6,7 MB over 20 min).
// Designet: DESIGN-OPTAGELSE-133.md §7 og REVIEW-DESIGN-133-EFTER-MAALINGER-0212.md (B2, S1, S3, S4, S5, S10, S12, S13).
//  - Kassen er fast for hele optagelsen (S5); hvert billede passes ind med formen bevaret, saa en ny vinduesstoerrelse aldrig straekker.
//  - Noeglebillede, naar der er gaaet mindst 2 s OG fragmentet har mindst 4 billeder (S1, T13: et fragment er hoejst max(2 s, 4 billeder)).
//    Et hjerteslag koder sidste billede igen som noeglebillede efter 2 s uden billeder, saa fragmentet lukkes, og filens laengde foelger uret.
//  - Koderens koe over 2: billedet droppes (S4). bufferedAmount over 8 MB: server-not-keeping-up (B2).
//  - Koderens fejl: encoder-error (S3); en ny avcC: encoder-config-changed (S13). Filen slutter ved sidste hele fragment.
//  - 10 s uden tik fra service workeren: extension-background-restarted (S10).
//  - Tiden er performance.now(), altid stigende (S12): et ur, der stilles, flytter intet.
//  - Et fragment taelles foerst (sekvens, tfdt), naar det er sendt. Et fragment, der ikke kunne sendes, efterlader intet hul i filen.
// Niveauet (S5): 4.0 Baseline (maalt M2: afspilles i alle afspillere), ellers 5.0 Main (stoettetabellen M2; Baseline 5.0 stod ikke i den).
// 10.18 (#159): kassen er hoejst 1920 x 1920 = 14.400 makroblokke. Niveau 4.0 tillader 8192 i et billede (1280 x 1280 er 6400, 1920 x 1080 er
// 8160), 5.0 tillader 22.080. Et niveau, billedet er for stort til, proeves aldrig: isConfigSupported er ikke spurgt om standarden, og en
// fil med et for lavt niveau kan en afspiller afvise. Kan Chrome ikke det niveau, der er brug for, afvises start med grunden.
const OPT_KODE = { bitrate: 1_000_000, codecs: ['avc1.42E028', 'avc1.4D4032'] };
const OPT_NIVEAU = { 'avc1.42E028': { navn: '4.0', blokke: 8192 }, 'avc1.4D4032': { navn: '5.0', blokke: 22080 } };
const OPT_KASSE_LOFT = 1920;
const OPT_GRAENSER = {
  noegleMs: 2000,          // S1: noeglebillede tidligst efter 2 s ...
  noegleBilleder: 4,       // ... og naar fragmentet har 4 billeder
  hjerteslagMs: 2000,      // S1: uden billeder i 2 s kodes sidste billede igen som noeglebillede
  koe: 2,                  // S4: koderens koe over dette: billedet droppes
  buffer: 8 * 1024 * 1024, // B2: sokkel-bufferen over dette: server-not-keeping-up
  tikMs: 10000,            // S10: saa laenge uden tik fra service workeren
  flushMs: 3000,           // saa laenge ventes paa koderens sidste billeder ved slut
  kvitMs: 30000,           // 10.17: saa laenge maa serveren vaere om at skrive ét billede: server-not-keeping-up
  statsMs: 900,            // tallene skubbes alene, naar intet andet er skubbet saa laenge
};
// Grunde, hvor koderens sidste billeder ikke hentes: koderen er i stykker, eller de kan ikke naa frem.
const OPT_UDEN_FLUSH = new Set(['encoder-error', 'encoder-config-changed', 'connection-closed', 'server-not-keeping-up']);
let opt = null;   // den ene optagelse i dokumentet

const optNu = () => performance.now();
function optB64(u8) {
  if (typeof u8.toBase64 === 'function') return u8.toBase64();
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}
function optFraB64(b64) {
  if (typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(b64);
  const bin = atob(b64);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8;
}
const optBytes = (d) => (ArrayBuffer.isView(d) ? new Uint8Array(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength)) : new Uint8Array(d.slice(0)));
const optSamme = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// Forbindelsen, start kom fra: samme sokkel, samme generation, aaben og bevist. Ellers skubbes intet (B2).
function optSokkel(o) {
  const ws = connections.get(o.port);
  if (!ws || ws !== o.ws || genAf.get(ws) !== o.gen || ws.readyState !== WebSocket.OPEN || !erBevist(ws)) return null;
  return ws;
}

function optTal(o) {
  if (o.frames) return { ...o.swStats };   // 10.17: serveren taeller selv de billeder, den har skrevet
  return { ...o.swStats, frames: o.billeder, keyframes: o.noegler, heartbeats: o.hjerteslag, dropped_frames: o.droppet,
    width: o.W, height: o.H };
}

// Ét skub: { id, seq, data?, stats, end? }. seq taelles foerst, naar beskeden er sendt. Data gemmes ikke bagefter.
function optSend(o, data, end, billede = null) {
  const ws = optSokkel(o);
  if (!ws) return false;
  const besked = { type: 'recording_data', id: o.id, seq: o.seq + 1, stats: optTal(o) };
  if (data) besked.data = optB64(data);
  if (billede) { besked.frame = billede.data; besked.timestamp = billede.timestamp; }
  if (end) besked.end = end;
  if (!sendJson(ws, besked)) return false;
  o.seq++;
  o.sidsteSkub = optNu();
  return true;
}

// Lukker det aabne fragment og skubber det. `naesteTs` er tidspunktet for billedet efter det sidste (dets varighed slutter dér).
// Kan det ikke skubbes (forbindelsen er vaek, eller serveren foelger ikke med), slutter optagelsen, og fragmentet taelles ikke med.
function optLukFragment(o, naesteTs, end = null) {
  const cur = o.aabne;
  o.aabne = [];
  if (!cur.length) return end ? optSend(o, null, end) : true;
  if (!end) {
    const ws = optSokkel(o);
    if (!ws) { optAfslut(o, 'connection-closed'); return false; }
    if (ws.bufferedAmount > OPT_GRAENSER.buffer) { optAfslut(o, 'server-not-keeping-up'); return false; }
  }
  const samples = cur.map((s, i) => ({ data: s.data, key: s.key, dur: Math.max(1, (i + 1 < cur.length ? cur[i + 1].ts : naesteTs) - s.ts) }));
  const frag = mp4Fragment({ seq: o.fragSeq, baseTime: o.tfdt, samples });
  const stykke = o.hovedSendt ? frag : mp4Saml([mp4Hoved({ width: o.W, height: o.H, avcC: o.avcC }), frag]);
  if (!optSend(o, stykke, end)) {
    if (!end) optAfslut(o, 'connection-closed');
    return false;
  }
  o.fragSeq++;
  o.tfdt += samples.reduce((a, s) => a + s.dur, 0);
  o.hovedSendt = true;
  return true;
}

function optOutput(o, chunk, meta) {
  if (o.udLukket) return;
  const beskrivelse = meta?.decoderConfig?.description;
  if (beskrivelse) {
    const avcC = optBytes(beskrivelse);
    if (!o.avcC) o.avcC = avcC;
    else if (!optSamme(o.avcC, avcC)) { optAfslut(o, 'encoder-config-changed'); return; }   // S13
  }
  if (!o.avcC) { optAfslut(o, 'encoder-error'); return; }
  const data = new Uint8Array(chunk.byteLength);
  chunk.copyTo(data);
  const s = { data, key: chunk.type === 'key', ts: Math.round(chunk.timestamp / 1000) };
  // Et fragment begynder altid med et noeglebillede; et nyt noeglebillede lukker det forrige (da kendes det sidste billedes varighed).
  if (s.key && o.aabne.length) optLukFragment(o, s.ts);
  // Et billede, der ikke er et noeglebillede, kan ikke staa foerst i et fragment: det springes over, og naeste billede bliver et.
  if (!s.key && !o.aabne.length) { o.sidsteNoegleTs = null; return; }
  o.aabne.push(s);
}

// Koder det, der staar paa laerredet. Tidspunktet er performance.now() fra start, altid stigende (S12).
function optKod(o, { hjerteslag = false } = {}) {
  let ts = Math.round(optNu() - o.t0);
  if (ts <= o.sidsteTs) ts = o.sidsteTs + 1;
  const noegle = o.sidsteNoegleTs === null || hjerteslag
    || (ts - o.sidsteNoegleTs >= OPT_GRAENSER.noegleMs && o.iFragment >= OPT_GRAENSER.noegleBilleder);
  const frame = new VideoFrame(o.laerred, { timestamp: ts * 1000 });
  try {
    o.enc.encode(frame, { keyFrame: noegle });
  } catch {
    optAfslut(o, 'encoder-error');
    return false;
  } finally { frame.close(); }
  o.sidsteTs = ts;
  if (noegle) { o.sidsteNoegleTs = ts; o.iFragment = 1; o.noegler++; } else o.iFragment++;
  o.sidsteBillede = optNu();
  return true;
}

async function optStart(m) {
  if (opt && !opt.slut) return { ok: false, error: 'recording-running', note: 'A recording is already running in this browser. Nothing was recorded.' };
  const ws = connections.get(m.port);
  if (!ws || genAf.get(ws) !== m.gen || ws.readyState !== WebSocket.OPEN || !erBevist(ws)) {
    return { ok: false, error: 'connection-closed', note: 'The connection this start came on is no longer open, so there is nowhere to send the video. Nothing was recorded.' };
  }
  if (m.mode === 'frames') return optStartBilleder(m, ws);
  const W = Number(m.width), H = Number(m.height);
  if (typeof m.id !== 'string' || !m.id || !(Number.isInteger(W) && Number.isInteger(H) && W >= 16 && H >= 16 && W <= OPT_KASSE_LOFT && H <= OPT_KASSE_LOFT)) {
    return { ok: false, error: 'invalid-argument', note: 'The recording id or the video size is not valid. Nothing was recorded.' };
  }
  if (typeof VideoEncoder !== 'function') {
    return { ok: false, error: 'encoder-unsupported', note: 'This Chrome has no video encoder (WebCodecs). Nothing was recorded.' };
  }
  let config = null;
  const blokke = Math.ceil(W / 16) * Math.ceil(H / 16);
  const mulige = OPT_KODE.codecs.filter((c) => blokke <= OPT_NIVEAU[c].blokke);
  for (const codec of mulige) {
    const c = { codec, width: W, height: H, bitrate: OPT_KODE.bitrate, framerate: Math.max(1, Number(m.fps) || 2), bitrateMode: 'constant',
      latencyMode: 'quality', avc: { format: 'avc' } };
    try { if ((await VideoEncoder.isConfigSupported(c))?.supported === true) { config = c; break; } } catch { /* naeste niveau */ }
  }
  if (!config) {
    return { ok: false, error: 'encoder-unsupported', note: `This Chrome cannot encode H.264 video at ${W}x${H} (${mulige.length > 1 ? 'levels' : 'level'} ${mulige.map((c) => OPT_NIVEAU[c].navn).join(' and ')}). ` +
      `${mulige.length > 1 ? '' : 'A smaller max_width needs a lower level. '}Nothing was recorded.` };
  }
  // To start paa samme tid: kun den foerste faar optagelsen (der blev ventet ovenfor).
  if (opt && !opt.slut) return { ok: false, error: 'recording-running', note: 'A recording is already running in this browser. Nothing was recorded.' };
  const laerred = new OffscreenCanvas(W, H);
  const tegn = laerred.getContext('2d', { alpha: false });
  tegn.fillStyle = '#000';
  tegn.fillRect(0, 0, W, H);
  const o = { id: m.id, port: m.port, gen: m.gen, ws, W, H, laerred, tegn, enc: null, codec: config.codec, avcC: null, hovedSendt: false,
    aabne: [], fragSeq: 1, tfdt: 0, seq: 0, t0: optNu(), sidsteTs: -1, sidsteNoegleTs: null, iFragment: 0, sidsteBillede: 0,
    harBillede: false, billeder: 0, noegler: 0, hjerteslag: 0, droppet: 0, swStats: {}, sidsteTik: optNu(), sidsteSkub: 0,
    slut: false, udLukket: false, grund: null, slutLoefte: null, vagt: null };
  o.enc = new VideoEncoder({ output: (chunk, meta) => optOutput(o, chunk, meta), error: () => optAfslut(o, 'encoder-error') });
  o.enc.configure(config);
  o.vagt = setInterval(() => optVagt(o), 1000);
  opt = o;
  return { ok: true, codec: config.codec };
}

// 10.17 (mode "frames"): ingen koder og intet laerred. Hvert billede fra Chrome skubbes uaendret, og svaret til service workeren kommer
// foerst, naar serveren har skrevet filen (recording_written): dér kvitterer den til Chrome. Tik, slutgrunde og vagt er videoens.
function optStartBilleder(m, ws) {
  if (typeof m.id !== 'string' || !m.id) return { ok: false, error: 'invalid-argument', note: 'The recording id is not valid. Nothing was recorded.' };
  const o = { id: m.id, port: m.port, gen: m.gen, ws, frames: true, enc: null, aabne: [], seq: 0, t0: optNu(), swStats: {}, sidsteTik: optNu(),
    sidsteSkub: 0, kvit: new Map(), harBillede: false, slut: false, udLukket: true, grund: null, slutLoefte: null, vagt: null };
  o.vagt = setInterval(() => optVagt(o), 1000);
  opt = o;
  return { ok: true };
}
function optFilbillede(o, m) {
  const ws = optSokkel(o);
  if (!ws) { optAfslut(o, 'connection-closed'); return { kendt: false, grund: o.grund }; }
  if (ws.bufferedAmount > OPT_GRAENSER.buffer) { optAfslut(o, 'server-not-keeping-up'); return { kendt: false, grund: o.grund }; }
  if (!optSend(o, null, null, { data: String(m.data || ''), timestamp: m.timestamp ?? null })) {
    optAfslut(o, 'connection-closed');
    return { kendt: false, grund: o.grund };
  }
  const seq = o.seq;
  return new Promise((ok) => o.kvit.set(seq, { siden: optNu(), ok }));
}
function optKvittering(ws, msg) {
  const o = opt;
  if (!o || !o.frames || o.slut || o.ws !== ws || msg.id !== o.id) return;
  const k = o.kvit.get(msg.seq);
  if (!k) return;
  o.kvit.delete(msg.seq);
  k.ok({ ok: true, written: true });
}

async function optBillede(m) {
  const o = opt;
  if (!o || o.id !== m.id || o.slut) return { kendt: false, grund: o && o.id === m.id ? o.grund : null };
  if (o.frames) return optFilbillede(o, m);
  if (o.enc.encodeQueueSize > OPT_GRAENSER.koe) { o.droppet++; return { ok: true, dropped: true }; }   // S4
  let bmp = null;
  try {
    bmp = await createImageBitmap(new Blob([optFraB64(String(m.data || ''))], { type: 'image/jpeg' }));
  } catch {
    o.droppet++;
    return { ok: true, dropped: true };
  }
  try {
    if (o !== opt || o.slut) return { kendt: false, grund: o.grund };
    // S5: passet ind i kassen med formen bevaret; resten er sort.
    const f = Math.min(o.W / bmp.width, o.H / bmp.height);
    const w = Math.round(bmp.width * f), h = Math.round(bmp.height * f);
    o.tegn.fillStyle = '#000';
    o.tegn.fillRect(0, 0, o.W, o.H);
    o.tegn.drawImage(bmp, Math.floor((o.W - w) / 2), Math.floor((o.H - h) / 2), w, h);
  } finally { try { bmp.close(); } catch { /* lukket */ } }
  if (!optKod(o)) return { kendt: false, grund: o.grund };
  o.harBillede = true;
  o.billeder++;
  return { ok: true };
}

// Hvert sekund: vagten over service workerens tik (S10) og hjerteslaget (S1).
function optVagt(o) {
  if (o !== opt || o.slut) return;
  const nu = optNu();
  if (nu - o.sidsteTik > OPT_GRAENSER.tikMs) { optAfslut(o, 'extension-background-restarted'); return; }
  if (o.frames) {
    for (const k of o.kvit.values()) if (nu - k.siden > OPT_GRAENSER.kvitMs) { optAfslut(o, 'server-not-keeping-up'); return; }
    return;
  }
  if (o.harBillede && nu - o.sidsteBillede >= OPT_GRAENSER.hjerteslagMs && o.enc.encodeQueueSize <= OPT_GRAENSER.koe) {
    if (optKod(o, { hjerteslag: true })) o.hjerteslag++;
  }
}

function optTik(m) {
  const o = opt;
  if (!o || o.id !== m.id || o.slut) return { kendt: false, grund: o && o.id === m.id ? o.grund : null };
  o.sidsteTik = optNu();
  if (m.stats && typeof m.stats === 'object') o.swStats = m.stats;
  // Tallene naar serveren, ogsaa naar der ingen billeder kommer (status: «covered», «dialog», ventetiden).
  if (optNu() - o.sidsteSkub >= OPT_GRAENSER.statsMs) optSend(o, null, null);
  return { kendt: true };
}

// Afslutter: koderens sidste billeder hentes (ikke naar koderen er i stykker, eller de ikke kan naa frem), det aabne fragment lukkes og
// skubbes med grunden. Var det dokumentet selv, der sluttede, faar service workeren besked (bmcp_rec_ended), saa dens loekke stopper.
function optAfslut(o, grund, { fraSW = false, stats = null } = {}) {
  if (o.slut) return o.slutLoefte;
  o.slut = true;
  o.grund = grund;
  clearInterval(o.vagt);
  if (stats && typeof stats === 'object') o.swStats = stats;
  if (OPT_UDEN_FLUSH.has(grund)) o.udLukket = true;
  if (o.frames) { for (const k of o.kvit.values()) k.ok({ kendt: false, grund }); o.kvit.clear(); }
  o.slutLoefte = (async () => {
    if (!o.udLukket && o.enc.state === 'configured') {
      let ur;
      try { await Promise.race([o.enc.flush(), new Promise((ok) => { ur = setTimeout(ok, OPT_GRAENSER.flushMs); })]); } catch { /* koderen er lukket */ }
      clearTimeout(ur);
    }
    o.udLukket = true;
    try { o.enc?.close(); } catch { /* lukket */ }
    // Det sidste billede vises til nu (hoejst et hjerteslag), saa filens laengde foelger uret.
    const sidste = o.aabne.at(-1);
    const naeste = sidste ? Math.max(sidste.ts + 1, Math.min(Math.round(optNu() - o.t0), sidste.ts + OPT_GRAENSER.hjerteslagMs)) : 0;
    optLukFragment(o, naeste, grund);
    o.aabne = [];
    o.laerred = null; o.tegn = null;
    if (!fraSW) Promise.resolve().then(() => chrome.runtime.sendMessage({ type: 'bmcp_rec_ended', id: o.id, reason: grund })).catch(() => {});
    return { ok: true };
  })();
  return o.slutLoefte;
}

// Forbindelsen, start kom fra, er lukket: der kan ikke skubbes mere, og serveren har selv lukket filen (connection-closed).
function optForbindelseLukket(ws) {
  if (opt && !opt.slut && opt.ws === ws) optAfslut(opt, 'connection-closed');
}

chrome.runtime.onMessage.addListener((m, sender, sendResponse) => {
  const t = m?.type;
  if (t !== 'bmcp_rec_start' && t !== 'bmcp_rec_frame' && t !== 'bmcp_rec_tick' && t !== 'bmcp_rec_end') return;
  if (!fraBaggrunden(sender)) return;
  let arbejde;
  if (t === 'bmcp_rec_start') arbejde = optStart(m);
  else if (t === 'bmcp_rec_frame') arbejde = optBillede(m);
  else if (t === 'bmcp_rec_tick') arbejde = Promise.resolve(optTik(m));
  else {
    const o = opt;
    arbejde = !o || o.id !== m.id ? Promise.resolve({ ok: false, kendt: false })
      : optAfslut(o, typeof m.reason === 'string' ? m.reason : 'stop', { fraSW: true, stats: m.stats });
  }
  arbejde.then(sendResponse, (e) => sendResponse({ ok: false, error: 'recording-failed', note: String(e?.message || e).slice(0, 200) }));
  return true;
});
// ── #133 optagelse: koderen (slut) ────────────────────────────────────────────────────────────────────────────────────────────────

// ── 2.5c download: stykkerne (start) ──────────────────────────────────────────────────────────────────────────────────────────
// browser_download: the service worker hands over one piece of the file at a time (bmcp_dl_chunk), and this document pushes it to the server on the
// connection the command came from (`download_data`, the same road as the recording). The answer to the service worker comes when the socket has room
// again: while more than DL_KOE_MAKS bytes wait in the socket's own queue, the answer is held back, so the service worker never runs ahead of the server.
const DL_KOE_MAKS = 4 * 1024 * 1024;
const DL_VENT_MS = 15000;
const DL_TIK_MS = 10;
async function dlStykke(m) {
  const ws = connections.get(m.port);
  if (!ws || genAf.get(ws) !== m.gen || ws.readyState !== WebSocket.OPEN || !erBevist(ws)) {
    return { ok: false, error: 'connection-closed' };
  }
  if (typeof m.id !== 'string' || !m.id || !Number.isInteger(m.seq) || m.seq < 1) return { ok: false, error: 'invalid-argument' };
  const o = { type: 'download_data', id: m.id, seq: m.seq };
  if (typeof m.data === 'string' && m.data) o.data = m.data;
  if (m.end === 'eof') o.end = 'eof';
  if (!sendJson(ws, o)) return { ok: false, error: 'connection-closed' };
  const slut = Date.now() + DL_VENT_MS;
  while (ws.bufferedAmount > DL_KOE_MAKS) {
    if (ws.readyState !== WebSocket.OPEN) return { ok: false, error: 'connection-closed' };
    if (Date.now() >= slut) return { ok: false, error: 'server-not-keeping-up' };
    await new Promise((ok) => setTimeout(ok, DL_TIK_MS));
  }
  return { ok: true };
}
chrome.runtime.onMessage.addListener((m, sender, sendResponse) => {
  if (m?.type !== 'bmcp_dl_chunk') return;
  if (!fraBaggrunden(sender)) return;
  dlStykke(m).then(sendResponse, () => sendResponse({ ok: false, error: 'connection-closed' }));
  return true;
});
// ── 2.5c download: stykkerne (slut) ───────────────────────────────────────────────────────────────────────────────────────────

// Afgjort, naar baggrunden er tjekket, dog senest efter BAGGRUND_TJEK_MS. Er en genindlaesning bestilt, ventes tiden ud: dokumentet lukkes forinden.
const baggrundTjekket = new Promise((ok) => {
  setTimeout(ok, BAGGRUND_TJEK_MS);
  genindlaesGammelBaggrund().then((genindlaeser) => { if (!genindlaeser) ok(); }, ok);
});

// Initial scan + frequent rescan for new servers
scanPorts();
setInterval(scanPorts, 2000);
